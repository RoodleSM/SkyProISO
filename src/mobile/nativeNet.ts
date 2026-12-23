import type { FetchLike } from "../engine/auth.js";
import type { SocketLike } from "../engine/signaling.js";
import type { GfnNativePlugin } from "./native.js";

/** fetch() que passa pelo HTTP nativo (sem CORS, com cabeçalhos livres). */
export function nativeFetch(native: Pick<GfnNativePlugin, "http">): FetchLike {
  return async (url, init = {}) => {
    const headers: Record<string, string> = {};
    const h = init.headers;
    if (h) for (const [k, v] of Object.entries(h as Record<string, string>)) headers[k] = String(v);
    const body = init.body === undefined ? undefined : String(init.body);
    const r = await native.http({ url, method: init.method ?? "GET", headers, body, timeoutMs: 30_000 });
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => r.body,
      json: async () => JSON.parse(r.body),
    };
  };
}

type Listen = GfnNativePlugin["addListener"];

/** WebSocket nativo. Cada instância tem um id; os eventos do plugin são filtrados por ele. */
export function nativeSocketFactory(native: Pick<GfnNativePlugin, "wsOpen" | "wsSend" | "wsClose"> & { addListener: Listen }, newId: () => string = () => globalThis.crypto.randomUUID()) {
  return (): SocketLike => {
    const id = newId();
    let onMsg: (t: string) => void = () => undefined;
    let onClose: (c: number) => void = () => undefined;
    const handles: Promise<{ remove(): Promise<void> }>[] = [];
    let closed = false;
    const cleanup = () => { for (const h of handles.splice(0)) void h.then((x) => x.remove()).catch(() => undefined); };
    return {
      onMessage: (cb) => { onMsg = cb; },
      onClose: (cb) => { onClose = cb; },
      async open(url, protocols, headers, timeoutMs) {
        handles.push(native.addListener("wsMessage", (e) => { if (e.id === id) onMsg(e.text); }));
        handles.push(native.addListener("wsClose", (e) => { if (e.id === id && !closed) { closed = true; cleanup(); onClose(e.code); } }));
        try { await native.wsOpen({ id, url, protocols, headers, timeoutMs }); } catch (e) { closed = true; cleanup(); throw e; }
      },
      send(text) { void native.wsSend({ id, text }).catch(() => undefined); },
      close() { if (closed) return; closed = true; cleanup(); void native.wsClose({ id }).catch(() => undefined); },
    };
  };
}
