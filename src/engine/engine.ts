import { DeviceAuth, FetchLike, serviceToken } from "./auth.js";
import { ENDPOINTS } from "./constants.js";
import { CloudMatchClient } from "./cloudmatch.js";
import { AuthTokens, DEFAULT_SETTINGS, DeviceChallenge, EngineError, SessionInfo, StreamSettings } from "./types.js";

export interface TokenStore {
  load(): Promise<AuthTokens | undefined> | AuthTokens | undefined;
  save(tokens: AuthTokens): Promise<void> | void;
  clear(): Promise<void> | void;
}

export class MemoryTokenStore implements TokenStore {
  private t?: AuthTokens;
  load() { return this.t; }
  save(t: AuthTokens) { this.t = t; }
  clear() { this.t = undefined; }
}

export interface EngineOptions {
  deviceId?: string;
  tokenStore?: TokenStore;
  settings?: Partial<StreamSettings>;
  fetch?: FetchLike;
  baseUrl?: string;
  authEndpoints?: Partial<typeof ENDPOINTS>;
}

/** Fachada: login → sessão (CloudMatch) → stream (WebRTC) → stop. */
export class GfnEngine {
  readonly auth: DeviceAuth;
  readonly store: TokenStore;
  private cm: CloudMatchClient;
  private settings: StreamSettings;
  private tokens?: AuthTokens;

  constructor(private opts: EngineOptions) {
    this.store = opts.tokenStore ?? new MemoryTokenStore();
    this.auth = new DeviceAuth({ deviceId: opts.deviceId, fetch: opts.fetch, endpoints: opts.authEndpoints });
    this.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
    this.cm = new CloudMatchClient({
      tokens: () => this.currentTokens(),
      deviceId: this.auth.deviceId,
      fetch: opts.fetch,
      baseUrl: opts.baseUrl,
      settings: this.settings,
    });
  }

  private async currentTokens(): Promise<AuthTokens> {
    this.tokens ??= await this.store.load();
    if (!this.tokens) throw new EngineError("auth_required", "Sign in first");
    const fresh = await this.auth.ensureFresh(this.tokens);
    if (fresh !== this.tokens) { this.tokens = fresh; await this.store.save(fresh); }
    return fresh;
  }

  /** Token (id_token com prioridade) já renovado, para os serviços de biblioteca/contas. */
  async serviceToken(): Promise<string> { return serviceToken(await this.currentTokens()); }

  get signedIn() { return !!this.tokens; }

  /** Login: mostre `userCode`/`verificationUriComplete` (QR) ao usuário e aguarde. */
  async login(show: (c: DeviceChallenge) => void): Promise<void> {
    const challenge = await this.auth.startLogin();
    show(challenge);
    this.tokens = await this.auth.waitForLogin(challenge);
    await this.store.save(this.tokens);
  }

  async restore(): Promise<boolean> {
    this.tokens = await this.store.load();
    if (!this.tokens) return false;
    try { await this.currentTokens(); return true; } catch (e) {
      // Só um token realmente revogado desloga. Sem rede/erro do servidor, o login guardado é mantido (login permanente).
      if ((e as EngineError).code === "session_revoked") { this.tokens = undefined; await this.store.clear(); return false; }
      return true;
    }
  }

  async logout() { this.tokens = undefined; await this.store.clear(); }

  /**
   * Abre a sessão do jogo. Se já existe uma sessão aberta (ex.: o app foi para segundo plano):
   * é o mesmo jogo → retoma; é outro → encerra e cria a nova. Nunca falha com "sessão existente".
   */
  async prepare(appId: string, o: { title?: string; settings?: Partial<StreamSettings>; signal?: AbortSignal; onProgress?: (s: SessionInfo) => void; sleep?: (ms: number) => Promise<void> } = {}): Promise<SessionInfo> {
    const settings = { ...this.settings, ...o.settings };
    const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const existing = await this.cm.listActive().catch(() => [] as SessionInfo[]);
    const same = existing.find((s) => s.appId === appId && s.phase !== "failed");
    if (same) {
      try {
        const cur = await this.cm.resume(same, settings);
        return await this.cm.waitUntilReady(cur, { signal: o.signal, onProgress: o.onProgress });
      } catch (e) {
        if ((e as EngineError).code === "cancelled") throw e;
        await this.cm.stop(same).catch(() => undefined);   // não deu para retomar: recomeça do zero
        await sleep(2000);
      }
    }
    for (const s of existing) if (s !== same) { await this.cm.stop(s).catch(() => undefined); await sleep(2000); }
    let created: SessionInfo;
    try {
      created = await this.cm.create(appId, { title: o.title, settings });
    } catch (e) {
      if ((e as EngineError).code !== "session_conflict") throw e;
      // Há uma sessão que a listagem não mostrou: encerra todas as visíveis e tenta de novo uma vez.
      for (const s of await this.cm.listActive().catch(() => [] as SessionInfo[])) await this.cm.stop(s).catch(() => undefined);
      await sleep(3000);
      created = await this.cm.create(appId, { title: o.title, settings });
    }
    try {
      return await this.cm.waitUntilReady(created, { signal: o.signal, onProgress: o.onProgress });
    } catch (e) {
      // Nunca deixa uma rig alocada para trás se a partida falhar.
      await this.cm.stop(created).catch(() => undefined);
      throw e;
    }
  }

  /** Sessão aberta na nuvem (se houver), para oferecer "Retomar". */
  async remoteSession(): Promise<SessionInfo | undefined> {
    return (await this.cm.listActive()).find((s) => s.phase !== "failed");
  }
  async endRemoteSessions(): Promise<void> {
    for (const s of await this.cm.listActive()) await this.cm.stop(s);
  }

  get cloudmatch() { return this.cm; }
}
