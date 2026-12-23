import { profileFromIdToken, type AuthProfile } from "./profile.js";
import { GfnEngine } from "../engine/engine.js";
import { SignalingClient } from "../engine/signaling.js";
import type { Incoming, SignalingEvents, SocketLike } from "../engine/signaling.js";
import { EngineError } from "../engine/types.js";
import type { DeviceChallenge, SessionInfo, StreamSettings } from "../engine/types.js";
import type { Challenge, Game, PreparedSession, Progress, SignalingIncoming } from "./api.js";
import type { Catalog } from "./catalog.js";
import type { GfnLibrary, AccountConnection, SyncPhase } from "../engine/library.js";
import type { SettingsStore } from "./settings.js";

export interface SignalingLike {
  connect(timeoutMs?: number): Promise<void>;
  sendPeerInfo(w: number, h: number): void;
  sendPeer(payload: unknown): void;
  close(): void;
}

export interface Emitters {
  challenge(c: Challenge): void;
  progress(p: Progress): void;
  signaling(m: SignalingIncoming): void;
  signalingError(message: string): void;
}

/** Guarda o código de login pendente: se o app recarregar enquanto o usuário aprova no navegador, o login continua. */
export interface PendingLoginStore {
  load(): Promise<DeviceChallenge | undefined>;
  save(c: DeviceChallenge): Promise<void>;
  clear(): Promise<void>;
}

/** Recebimento local do retorno do login da loja (listener em localhost, no app nativo) e abertura do login no navegador. */
export interface LinkHost {
  listen(): Promise<{ port: number; onCallback(cb: (r: { platform?: string; error?: string }) => void): () => void; stop(): Promise<void> }>;
  openLoginPage(url: string): Promise<void>;
}

export interface ControllerDeps {
  library?: GfnLibrary;
  link?: LinkHost;
  pending?: PendingLoginStore;
  engine: GfnEngine;
  catalog: Catalog;
  settings: SettingsStore;
  emit: Emitters;
  /** Fábrica de WebSocket (processo principal do Electron). */
  socketFactory: () => SocketLike;
  signalingFactory?: (info: SessionInfo, ev: SignalingEvents) => SignalingLike;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const abortableSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new EngineError("cancelled", "Cancelled"));
    const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new EngineError("cancelled", "Cancelled")); };
    signal.addEventListener("abort", onAbort, { once: true });
  });

/** Só abre páginas https da NVIDIA (URL de verificação do login). */
export function isAllowedExternal(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password && (u.hostname === "nvidia.com" || u.hostname.endsWith(".nvidia.com"));
  } catch { return false; }
}

const APP_ID = /^\d{1,12}$/;

/** Toda a lógica do processo principal, sem depender do Electron (testável). */
export class AppController {
  private active?: { info: SessionInfo; signaling?: SignalingLike };
  private loginAbort?: AbortController;
  private prepareAbort?: AbortController;
  private busy = false;
  constructor(private d: ControllerDeps) {}

  get activeSessionId() { return this.active?.info.sessionId; }
  /** true enquanto há sessão ativa ou sendo alocada. */
  get working() { return this.busy || !!this.active; }

  async authStatus() { return { signedIn: await this.d.engine.restore() }; }

  /** Nome/e-mail/foto da conta, lidos do id_token salvo; null se não houver login. */
  async authProfile(): Promise<AuthProfile | null> {
    const t = await this.d.engine.store.load();
    return t ? profileFromIdToken(t.idToken) ?? {} : null;
  }

  async hasPendingLogin(): Promise<boolean> {
    const c = await this.d.pending?.load().catch(() => undefined);
    return !!c && c.expiresAt > Date.now();
  }

  /** `resume`: continua o login pendente (salvo) em vez de pedir um código novo. */
  async login(resume = false): Promise<void> {
    this.loginAbort?.abort();
    const abort = (this.loginAbort = new AbortController());
    const sleep = this.d.sleep ?? abortableSleep;
    const auth = this.d.engine.auth;
    let challenge = resume ? await this.d.pending?.load().catch(() => undefined) : undefined;
    if (challenge && challenge.expiresAt <= Date.now()) { await this.d.pending?.clear().catch(() => undefined); challenge = undefined; }
    if (!challenge) {
      challenge = await auth.startLogin();
      await this.d.pending?.save(challenge).catch(() => undefined);
    }
    this.d.emit.challenge({
      userCode: challenge.userCode, verificationUri: challenge.verificationUri,
      verificationUriComplete: challenge.verificationUriComplete, expiresAt: challenge.expiresAt,
    });
    let finished = false;
    let softErrors = 0;
    try {
      for (;;) {
        let r;
        try {
          r = await auth.pollLogin(challenge);
        } catch (e) {
          // Rede indisponível (ex.: o app acabou de voltar do navegador e a rede ainda reconecta): tenta de novo até o código expirar.
          if (abort.signal.aborted) throw new EngineError("cancelled", "Login cancelled");
          if (challenge.expiresAt <= Date.now()) throw e;
          await sleep(2000, abort.signal);
          continue;
        }
        if (abort.signal.aborted) throw new EngineError("cancelled", "Login cancelled");
        if (r.status === "authorized") {
          await this.d.engine.store.save(r.tokens);
          finished = true;
          await this.d.engine.restore();
          return;
        }
        if (r.status === "pending" || r.status === "slow_down") { await sleep(r.retryAfterMs, abort.signal); continue; }
        if (r.status === "error" && ++softErrors <= 5) { await sleep(2000, abort.signal); continue; }
        finished = true;
        throw new EngineError(`login_${r.status}`, r.error);
      }
    } finally {
      // Cancelado pelo usuário/novo login: descarta. Recarga do app (a página some sem passar aqui): o código segue salvo.
      if (finished || (abort.signal.aborted && this.loginAbort === abort)) await this.d.pending?.clear().catch(() => undefined);
      if (this.loginAbort === abort) this.loginAbort = undefined;
    }
  }

  cancelLogin() { this.loginAbort?.abort(); }

  async logout() {
    await this.stop().catch(() => undefined);
    await this.d.engine.logout();
  }

  catalog(query: string): Promise<Game[]> { return this.d.catalog.list(typeof query === "string" ? query.slice(0, 100) : ""); }

  private lib(): GfnLibrary {
    if (!this.d.library) throw new EngineError("unsupported", "Biblioteca indisponível");
    return this.d.library;
  }
  private checkProvider(p: unknown): string {
    if (typeof p !== "string" || !/^[A-Za-z0-9_ -]{2,32}$/.test(p)) throw new EngineError("invalid", "Loja inválida");
    return p;
  }

  async storeClient(): Promise<{ id: string; title: string }> { return this.lib().storeClient("STEAM"); }

  async library(): Promise<Game[]> {
    return (await this.lib().library()).map((g) => ({ id: g.id, title: g.title, store: g.stores.length > 1 ? `${g.store} +${g.stores.length - 1}` : g.store, imageUrl: g.imageUrl }));
  }
  accounts(): Promise<AccountConnection[]> { return this.lib().accounts(); }

  private linkAbort?: AbortController;
  async linkAccount(provider: string): Promise<AccountConnection> {
    const p = this.checkProvider(provider);
    const host = this.d.link;
    if (!host) throw new EngineError("unsupported", "Vincular contas não é suportado aqui");
    this.linkAbort?.abort();
    const abort = (this.linkAbort = new AbortController());
    const l = await host.listen();
    let failure: string | undefined;
    const off = l.onCallback((r) => { if (r.error) { failure = r.error; abort.abort(); } });
    try {
      const url = await this.lib().linkUrl(p, `http://localhost:${l.port}/`);
      await host.openLoginPage(url);
      return await this.lib().waitConnected(p, { signal: abort.signal });
    } catch (e) {
      if (failure) throw new EngineError("link_failed", `A loja recusou o vínculo (${String(failure).slice(0, 60)})`);
      throw e;
    } finally {
      off();
      await l.stop().catch(() => undefined);
      if (this.linkAbort === abort) this.linkAbort = undefined;
    }
  }
  cancelLink() { this.linkAbort?.abort(); }
  syncAccount(provider: string): Promise<{ phase: SyncPhase; account?: AccountConnection }> { return this.lib().sync(this.checkProvider(provider)); }
  unlinkAccount(provider: string) { return this.lib().unlink(this.checkProvider(provider)); }

  settings() { return this.d.settings.get(); }
  setSettings(partial: Partial<StreamSettings>) { return this.d.settings.set(partial as Record<string, unknown>); }

  async prepare(appId: string, title?: string): Promise<PreparedSession> {
    if (typeof appId !== "string" || !APP_ID.test(appId)) throw new EngineError("invalid_app_id", "Invalid game id");
    if (this.busy || this.active) throw new EngineError("session_busy", "A session is already starting or running");
    this.busy = true;
    const abort = (this.prepareAbort = new AbortController());
    try {
      const info = await this.d.engine.prepare(appId, {
        title: typeof title === "string" ? title.slice(0, 120) : undefined,
        settings: this.d.settings.get(),
        signal: abort.signal,
        onProgress: (s) => this.d.emit.progress({ phase: s.phase, queuePosition: s.queuePosition, seatSetupStep: s.seatSetupStep }),
      });
      this.active = { info };
      return { sessionId: info.sessionId, appId: info.appId, iceServers: info.iceServers };
    } finally {
      this.busy = false;
      if (this.prepareAbort === abort) this.prepareAbort = undefined;
    }
  }

  /** Sessão que ficou aberta na nuvem (app em segundo plano/fechado). */
  async remoteSession(): Promise<{ appId: string; phase: string } | null> {
    if (this.active) return null;
    const s = await this.d.engine.remoteSession().catch(() => undefined);
    return s ? { appId: s.appId, phase: s.phase } : null;
  }
  async endRemoteSession(): Promise<void> {
    if (this.busy || this.active) throw new EngineError("session_busy", "Uma sessão está em uso");
    await this.d.engine.endRemoteSessions();
  }

  /** Esquece a sessão local e fecha o signaling, mas deixa a rig aberta na nuvem. */
  release() {
    const a = this.active;
    this.active = undefined;
    a?.signaling?.close();
  }

  cancelPrepare() { this.prepareAbort?.abort(); }

  /** O URL e o ID de sessão vêm do estado do main, nunca do renderer. */
  async openSignaling(): Promise<void> {
    const a = this.active;
    if (!a?.info.signalingUrl) throw new EngineError("no_session", "No active session");
    a.signaling?.close();
    const ev: SignalingEvents = {
      onMessage: (m: Incoming) => this.d.emit.signaling(m as SignalingIncoming),
      onError: (e) => this.d.emit.signalingError(e.message),
    };
    // Ao retomar uma sessão em segundo plano a nuvem pode demorar a aceitar o signaling (HTTP 404/5xx no WebSocket).
    // Tenta de novo, a cada vez com o endereço atualizado da sessão, em vez de falhar na primeira.
    const RETRYABLE = /404|502|503|504|timeout|timed out|ECONNRESET|ECONNREFUSED|socket hang up/i;
    const MAX_TRIES = 6;
    for (let attempt = 1; ; attempt++) {
      const info = a.info;
      const client = this.d.signalingFactory
        ? this.d.signalingFactory(info, ev)
        : new SignalingClient(info.sessionId, info.signalingUrl!, ev, this.d.socketFactory());
      a.signaling = client;
      try { await client.connect(); return; } catch (e) {
        client.close();
        a.signaling = undefined;
        if (attempt >= MAX_TRIES || !RETRYABLE.test((e as Error).message) || this.active !== a) throw e;
        await new Promise<void>((r) => setTimeout(r, Math.min(1000 * attempt, 4000)));
        if (this.active !== a) throw e;
        try {
          const fresh = await this.d.engine.cloudmatch.poll(info);
          if (fresh.signalingUrl) a.info = { ...info, signalingUrl: fresh.signalingUrl, media: fresh.media ?? info.media };
        } catch { /* sem rede por um instante: tenta com o endereço que já temos */ }
      }
    }
  }
  sendInfo(w: unknown, h: unknown) {
    if (Number.isInteger(w) && Number.isInteger(h) && (w as number) > 0 && (h as number) > 0) this.active?.signaling?.sendPeerInfo(w as number, h as number);
  }
  sendPeer(payload: unknown) { if (payload && typeof payload === "object") this.active?.signaling?.sendPeer(payload); }
  closeSignaling() { this.active?.signaling?.close(); if (this.active) this.active.signaling = undefined; }

  /** Encerra o signaling e apaga a sessão na nuvem (idempotente). */
  async stop(): Promise<void> {
    this.cancelPrepare();
    const a = this.active;
    if (!a) return;
    this.active = undefined;
    a.signaling?.close();
    await this.d.engine.cloudmatch.stop(a.info);
  }
}
