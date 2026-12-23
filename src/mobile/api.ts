import { GfnEngine } from "../engine/engine.js";
import { CALLBACK_PORTS, GfnLibrary } from "../engine/library.js";
import { AppController, isAllowedExternal, type LinkHost } from "../core/controller.js";
import { Catalog } from "../core/catalog.js";
import { SettingsStore, loadDeviceId, type KV } from "../core/settings.js";
import type { Challenge, MobileApi, Progress, SignalingIncoming } from "../core/api.js";
import type { GfnNativePlugin } from "./native.js";
import { nativeFetch, nativeSocketFactory } from "./nativeNet.js";
import { SecureTokenStore } from "./secureStore.js";
import { SecurePendingLogin } from "./pendingLogin.js";

class Bus<T> {
  private subs = new Set<(v: T) => void>();
  on(cb: (v: T) => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  emit(v: T) { for (const s of [...this.subs]) s(v); }
}

const memoryKV = (): KV => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; };
export function safeKV(): KV { try { localStorage.getItem("x"); return localStorage; } catch { return memoryKV(); } }

/**
 * Implementa a interface `GfnApi`: tudo roda dentro do renderer:
 * o AppController é o mesmo código; a rede passa pelo plugin nativo.
 */
/** Eventos da plataforma fora da ponte de rede: tecla Esc (voltar) e sair do app. */
export interface PlatformHost {
  onBack(cb: () => void): void;
  exit(): void;
}

export function createMobileApi(native: GfnNativePlugin, kv: KV = safeKV(), host?: PlatformHost): MobileApi {
  const challenge = new Bus<Challenge>(), progress = new Bus<Progress>(), sig = new Bus<SignalingIncoming>(), sigErr = new Bus<string>(), back = new Bus<void>();
  const fetchFn = nativeFetch(native);
  const engine = new GfnEngine({ deviceId: loadDeviceId(kv), tokenStore: new SecureTokenStore(native), fetch: fetchFn });
  const link: LinkHost = {
    async listen() {
      const subs = new Set<(r: { platform?: string; error?: string }) => void>();
      const handle = await native.addListener("linkCallback", (r) => subs.forEach((cb) => cb(r)));
      try {
        const { port } = await native.linkListen({ ports: CALLBACK_PORTS });
        return {
          port,
          onCallback: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
          stop: async () => { await handle.remove().catch(() => undefined); await native.linkStop().catch(() => undefined); },
        };
      } catch (e) { await handle.remove().catch(() => undefined); throw e; }
    },
    openLoginPage: (url) => native.openLoginPage({ url }),
  };
  const c = new AppController({
    engine,
    library: new GfnLibrary({ token: () => engine.serviceToken(), fetch: fetchFn }),
    link,
    pending: new SecurePendingLogin(native),
    catalog: new Catalog(fetchFn),
    settings: new SettingsStore(kv),
    socketFactory: nativeSocketFactory(native),
    emit: { challenge: (v) => challenge.emit(v), progress: (v) => progress.emit(v), signaling: (v) => sig.emit(v), signalingError: (v) => sigErr.emit(v) },
  });
  host?.onBack(() => back.emit());
  return {
    auth: {
      status: () => c.authStatus(),
      profile: () => c.authProfile(),
      login: (resume) => c.login(!!resume),
      hasPending: () => c.hasPendingLogin(),
      cancel: async () => c.cancelLogin(),
      logout: () => c.logout(),
      onChallenge: (cb) => challenge.on(cb),
    },
    openExternal: async (url) => { if (isAllowedExternal(url)) await native.openExternal({ url }); },
    catalog: { list: (q) => c.catalog(q) },
    library: { list: () => c.library(), storeClient: () => c.storeClient() },
    accounts: {
      list: () => c.accounts(),
      link: (p) => c.linkAccount(p),
      cancelLink: async () => c.cancelLink(),
      sync: (p) => c.syncAccount(p),
      unlink: (p) => c.unlinkAccount(p),
    },
    session: {
      prepare: (id, title) => c.prepare(id, title),
      cancel: async () => c.cancelPrepare(),
      stop: () => c.stop(),
      remote: () => c.remoteSession(),
      endRemote: () => c.endRemoteSession(),
      release: async () => c.release(),
      onProgress: (cb) => progress.on(cb),
    },
    signaling: {
      open: () => c.openSignaling(),
      sendInfo: (w, h) => c.sendInfo(w, h),
      sendPeer: (p) => c.sendPeer(p),
      close: () => c.closeSignaling(),
      onMessage: (cb) => sig.on(cb),
      onError: (cb) => sigErr.on(cb),
    },
    settings: { get: async () => c.settings(), set: async (p) => c.setSettings(p) },
    setFullscreen: (on) => void native.setImmersive({ on }).catch(() => undefined),
    onBack: (cb) => back.on(cb),
    vibrate: (ms) => void native.vibrate({ ms }).catch(() => undefined),
    exitApp: () => host?.exit(),
  };
}
