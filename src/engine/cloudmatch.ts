const randomUUID = () => globalThis.crypto.randomUUID();
import {
  BROWSER_UA, DEFAULT_STREAMING_BASE, DEFAULT_STUN, GFN_CLIENT_VERSION, LCARS_CLIENT_ID,
} from "./constants.js";
import { AuthTokens, DEFAULT_SETTINGS, EngineError, IceServer, SessionInfo, SessionPhase, StreamSettings } from "./types.js";
import { FetchLike, serviceToken } from "./auth.js";
import { parseResolution } from "./util.js";
export { parseResolution };

const num = (v: any): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof v !== "boolean" && Number.isFinite(n) ? Math.trunc(n) : undefined;
};
const firstString = (v: any): string | undefined =>
  typeof v === "string" && v ? v : Array.isArray(v) ? v.find((x) => typeof x === "string" && x) : undefined;

export function sessionPhase(status: number): SessionPhase {
  switch (status) {
    case 1: return "preparing";
    case 2: return "ready";
    case 3: return "streaming";
    case 4: case 5: return "paused";
    case 6: return "resuming";
    case 7: return "finished";
    default: return status > 3 ? "failed" : "requesting";
  }
}

/** Corpo do POST /v2/session no modo WebRTC (allianceWebrtcCompatibility do OpenNOW). */
export function buildCreateBody(appId: string, settings: StreamSettings, deviceId: string, opts: { title?: string; accountLinked?: boolean; timezoneOffsetMs?: number } = {}) {
  const [width, height] = parseResolution(settings.resolution);
  const dpi = settings.screenDpi && settings.screenDpi >= 72 && settings.screenDpi <= 480 ? Math.round(settings.screenDpi) : 96;
  const color = settings.colorQuality === "10bit_420" ? 1 : 0;
  const features = {
    reflex: settings.cloudGsync || settings.fps >= 120,
    bitDepth: color,
    cloudGsync: settings.cloudGsync,
    enabledL4S: false,
    mouseMovementFlags: 0,
    trueHdr: false,
    supportedHidDevices: 0,
    profile: 0,
    fallbackToLogicalResolution: false,
    hidDevices: null,
    chromaFormat: 0,
    prefilterMode: 0,
    prefilterSharpness: 0,
    prefilterNoiseReduction: 0,
    hudStreamingMode: 0,
    dlssOverrides: null,
  };
  return {
    sessionRequestData: {
      appId: Number.parseInt(appId, 10) || 0,
      internalTitle: opts.title ?? null,
      availableSupportedControllers: [2],
      preferredController: 2,
      networkTestSessionId: null,
      parentSessionId: null,
      clientIdentification: "GFN-PC",
      deviceHashId: deviceId,
      clientVersion: "30.0",
      sdkVersion: "1.0",
      streamerVersion: 1,
      clientPlatformName: "browser",
      clientRequestMonitorSettings: [{
        monitorId: 0, positionX: 0, positionY: 0,
        widthInPixels: width, heightInPixels: height, framesPerSecond: settings.fps,
        sdrHdrMode: 0, displayData: null, hdr10PlusGamingData: null, dpi,
      }],
      useOps: true,
      audioMode: 2,
      metaData: [
        { key: "wssignaling", value: "1" },
        { key: "SubSessionId", value: randomUUID() },
        { key: "surroundAudioInfo", value: "2" },
        { key: "GSStreamerType", value: "WebRTC" },
      ],
      sdrHdrMode: 0,
      clientDisplayHdrCapabilities: null,
      surroundAudioInfo: 0,
      remoteControllersBitmap: 1,
      clientTimezoneOffset: opts.timezoneOffsetMs ?? -new Date().getTimezoneOffset() * 60_000,
      enhancedStreamMode: 1,
      appLaunchMode: 1,
      secureRTSPSupported: false,
      partnerCustomData: null,
      accountLinked: opts.accountLinked ?? false,
      enablePersistingInGameSettings: settings.enablePersistingInGameSettings,
      userAge: 25,
      requestedStreamingFeatures: features,
    },
  };
}


/** Corpo do PUT que retoma uma sessão já existente (não renegocia codec/resolução; igual ao build_resume_body do OpenNOW). */
export function buildResumeBody(appId: string, settings: StreamSettings, deviceId: string) {
  const src: any = buildCreateBody(appId, settings, deviceId).sessionRequestData;
  const keep = ["appId", "audioMode", "remoteControllersBitmap", "availableSupportedControllers", "preferredController", "networkTestSessionId", "clientVersion", "deviceHashId", "internalTitle", "clientPlatformName", "surroundAudioInfo", "clientTimezoneOffset", "clientIdentification", "parentSessionId", "streamerVersion", "secureRTSPSupported", "sdkVersion", "enhancedStreamMode", "appLaunchMode", "enablePersistingInGameSettings"];
  const req: Record<string, unknown> = {};
  for (const k of keep) req[k] = src[k];
  req.sdrHdrMode = 0;
  req.metaData = src.metaData.filter((m: any) => m.key !== "clientPhysicalResolution");
  return { action: 2, data: "RESUME", sessionRequestData: req, metaData: null, adUpdates: null };
}

/** Headers do CloudMatch para NVIDIA + WebRTC (cloudmatch_headers + apply_session_client_identity). */
export function cloudmatchHeaders(token: string, deviceId: string): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Authorization: `GFNJWT ${token}`,
    "Content-Type": "application/json",
    "nv-client-id": LCARS_CLIENT_ID,
    "nv-client-streamer": "WEBRTC",
    "nv-client-type": "BROWSER",
    "nv-client-version": GFN_CLIENT_VERSION,
    "nv-browser-type": "CHROME",
    "nv-device-os": "WINDOWS",
    "nv-device-type": "DESKTOP",
    "nv-device-make": "UNKNOWN",
    "nv-device-model": "UNKNOWN",
    "x-device-id": deviceId,
    "x-nv-client-identity": BROWSER_UA,
  };
}

function validWssUrl(raw: string): URL | undefined {
  try {
    const u = new URL(raw);
    return u.protocol === "wss:" && u.hostname && !u.username && !u.password && !u.hash ? u : undefined;
  } catch { return undefined; }
}

/** Porta de webrtc_signaling_endpoint(): usage 14/16 → wss://host/path. */
export function signalingEndpoint(c: any): string | undefined {
  const usage = num(c?.usage);
  if (usage !== 14 && usage !== 16) return undefined;
  const resource = typeof c.resourcePath === "string" && c.resourcePath ? c.resourcePath : "/nvst/";
  const rtsp = /^rtsps?:\/\//.test(resource);
  const absolute = rtsp || /^(wss|https):\/\//.test(resource);
  let url: URL;
  try {
    if (absolute) {
      url = rtsp ? new URL(`wss://${resource.split("://")[1]}`) : new URL(resource);
      url.protocol = "wss:";
      if (rtsp) { url.port = ""; url.pathname = "/nvst/"; url.search = ""; }
    } else {
      if (resource.includes("://") || !resource.startsWith("/")) return undefined;
      const host = firstString(c.ip);
      if (!host || host === "0.0.0.0" || host === "::") return undefined;
      url = new URL(`wss://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}`);
      url.pathname = resource;
      const native = usage === 16 || [1, 6].includes(num(c.appLevelProtocol) ?? -1);
      const port = num(c.port);
      if (!native && port !== undefined) {
        if (port < 1 || port > 65535) return undefined;
        url.port = String(port);
      }
    }
  } catch { return undefined; }
  return validWssUrl(url.toString()) ? url.toString() : undefined;
}

export function selectSignaling(connections: any[]): string | undefined {
  const isWeb = (c: any) => {
    const r = typeof c.resourcePath === "string" ? c.resourcePath : "";
    return r.startsWith("wss://") || r.startsWith("https://") ||
      (num(c.usage) === 14 && ![1, 6].includes(num(c.appLevelProtocol) ?? -1) && !/^rtsps?:\/\//.test(r));
  };
  const ordered = [
    ...connections.filter(isWeb),
    ...connections.filter((c) => num(c.usage) === 14),
    ...connections.filter((c) => num(c.usage) === 16),
  ];
  for (const c of ordered) { const u = signalingEndpoint(c); if (u) return u; }
  return undefined;
}

function mediaInfo(c: any): { ip: string; port: number } | undefined {
  const ip = firstString(c?.ip) ?? (() => { try { return new URL(c.resourcePath).hostname; } catch { return undefined; } })();
  const port = num(c?.port) ?? (() => { try { return num(new URL(c.resourcePath).port); } catch { return undefined; } })();
  return ip && port && port >= 1 && port <= 65535 ? { ip, port } : undefined;
}

export function normalizeIceServers(session: any): IceServer[] {
  const out: IceServer[] = [];
  for (const e of session?.iceServerConfiguration?.iceServers ?? []) {
    const urls = Array.isArray(e.urls) ? e.urls.filter((u: any) => typeof u === "string") : typeof e.urls === "string" ? [e.urls] : [];
    if (urls.length) out.push({ urls, username: e.username ?? undefined, credential: e.credential ?? undefined });
  }
  return out.length ? out : [
    { urls: [DEFAULT_STUN] }, { urls: ["stun:stun.l.google.com:19302"] }, { urls: ["stun:stun1.l.google.com:19302"] },
  ];
}

export function parseSession(payload: any, fallbackBase: string, fallbackAppId: string): SessionInfo {
  const s = payload?.session;
  if (!s || typeof s.sessionId !== "string" || !s.sessionId) throw new EngineError("session_error", "CloudMatch response did not include a session ID");
  const status = num(s.status) ?? 0;
  const connections: any[] = Array.isArray(s.connectionInfo) ? s.connectionInfo : [];
  const controlHost = firstString(s.sessionControlInfo?.ip);
  const controlPort = num(s.sessionControlInfo?.port);
  let controlBase = fallbackBase;
  if (controlHost && (controlPort === undefined || controlPort === 443) && /\.nvidiagrid\.net$/.test(controlHost)) {
    controlBase = `https://${controlHost}/`;
  }
  const queue = [s.seatSetupInfo?.queuePosition, s.queuePosition].map(num).find((n) => n !== undefined && n > 0);
  const media = [2, 17].map((u) => connections.filter((c) => num(c.usage) === u).map(mediaInfo).find(Boolean)).find(Boolean);
  return {
    sessionId: s.sessionId,
    status,
    phase: sessionPhase(status),
    appId: firstString(s.sessionRequestData?.appId) ?? String(s.sessionRequestData?.appId ?? fallbackAppId),
    controlBase,
    queuePosition: queue,
    seatSetupStep: num(s.seatSetupInfo?.seatSetupStep),
    signalingUrl: selectSignaling(connections),
    media,
    iceServers: normalizeIceServers(s),
    raw: payload,
  };
}

export interface CloudMatchOptions {
  tokens: () => AuthTokens | Promise<AuthTokens>;
  deviceId: string;
  fetch?: FetchLike;
  baseUrl?: string;
  settings?: Partial<StreamSettings>;
}

function checkResponse(context: string, status: number, payload: any, ok: boolean): any {
  const code = num(payload?.requestStatus?.statusCode);
  if (!ok) {
    if (status === 401) throw new EngineError("auth_required", `${context}: not authorized`);
    if (status === 404) throw new EngineError("session_not_found", "The requested session no longer exists");
    if (code === 11 || payload?.requestStatus?.statusDescription?.includes?.("SESSION_LIMIT")) {
      throw new EngineError("session_conflict", "An existing session blocks a new one");
    }
    throw new EngineError("cloudmatch_http_error", `${context} (HTTP ${status}${payload?.requestStatus?.statusDescription ? `: ${payload.requestStatus.statusDescription}` : ""})`);
  }
  if (code === 11 || String(payload?.requestStatus?.statusDescription ?? "").includes("SESSION_LIMIT")) {
    throw new EngineError("session_conflict", "An existing session blocks a new one");
  }
  if (code !== 1 && code !== 34) throw new EngineError("session_error", payload?.requestStatus?.statusDescription ?? "CloudMatch rejected the request");
  return payload;
}

export class CloudMatchClient {
  private f: FetchLike;
  private base: string;
  private settings: StreamSettings;
  constructor(private opts: CloudMatchOptions) {
    this.f = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.base = opts.baseUrl ?? DEFAULT_STREAMING_BASE;
    this.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
  }

  private async headers() {
    return cloudmatchHeaders(serviceToken(await this.opts.tokens()), this.opts.deviceId);
  }

  private async call(context: string, method: string, url: string, body?: unknown) {
    const res = await this.f(url, { method, headers: await this.headers(), body: body === undefined ? undefined : JSON.stringify(body) });
    const payload = await res.json().catch(() => undefined);
    return { status: res.status, payload, ok: res.ok, context };
  }

  /** POST /v2/session — aloca a rig. Use waitUntilReady() depois. */
  async create(appId: string, opts: { title?: string; settings?: Partial<StreamSettings> } = {}): Promise<SessionInfo> {
    const settings = { ...this.settings, ...opts.settings };
    const body = buildCreateBody(appId, settings, this.opts.deviceId, { title: opts.title });
    const url = new URL("v2/session", this.base);
    url.searchParams.set("keyboardLayout", settings.keyboardLayout);
    url.searchParams.set("languageCode", settings.gameLanguage);
    const r = await this.call("Session creation failed", "POST", url.toString(), body);
    return parseSession(checkResponse(r.context, r.status, r.payload, r.ok), this.base, appId);
  }

  async poll(info: Pick<SessionInfo, "sessionId" | "controlBase" | "appId">): Promise<SessionInfo> {
    const url = new URL(`v2/session/${encodeURIComponent(info.sessionId)}`, info.controlBase);
    const r = await this.call("Session polling failed", "GET", url.toString());
    return parseSession(checkResponse(r.context, r.status, r.payload, r.ok), info.controlBase, info.appId);
  }

  /** Faz poll até a sessão ficar pronta (status 2/3) com signalingUrl. */
  async waitUntilReady(
    info: SessionInfo,
    o: { intervalMs?: number; timeoutMs?: number; signal?: AbortSignal; onProgress?: (s: SessionInfo) => void; sleep?: (ms: number) => Promise<void> } = {},
  ): Promise<SessionInfo> {
    const interval = o.intervalMs ?? 2000;
    const deadline = Date.now() + (o.timeoutMs ?? 15 * 60_000);
    const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let current = info;
    let lowest = info.queuePosition;
    for (;;) {
      if (o.signal?.aborted) throw new EngineError("cancelled", "Session start cancelled");
      // Mostra sempre a menor posição de fila já vista (como o cliente oficial).
      if (current.queuePosition !== undefined) {
        lowest = lowest === undefined ? current.queuePosition : Math.min(lowest, current.queuePosition);
        current = { ...current, queuePosition: lowest };
      }
      o.onProgress?.(current);
      if (current.phase === "failed" || current.phase === "finished") {
        throw new EngineError("session_failed", `Session ended during setup (status ${current.status})`);
      }
      if ((current.phase === "ready" || current.phase === "streaming") && current.signalingUrl) return current;
      if (Date.now() >= deadline) throw new EngineError("session_timeout", "Timed out waiting for the session");
      await sleep(interval);
      const next = await this.poll(current);
      current = next;
    }
  }

  /** GET /v2/session — sessões já abertas desta conta (inclui a que ficou em segundo plano). */
  async listActive(): Promise<SessionInfo[]> {
    const r = await this.call("Active-session discovery failed", "GET", new URL("v2/session", this.base).toString());
    const payload = checkResponse(r.context, r.status, r.payload, r.ok);
    const out: SessionInfo[] = [];
    for (const s of Array.isArray(payload?.sessions) ? payload.sessions : []) {
      try {
        const info = parseSession({ session: s }, this.base, "0");
        if (info.phase !== "finished") out.push(info);
      } catch { /* entrada inválida */ }
    }
    return out;
  }

  /** Retoma uma sessão existente (PUT RESUME quando pausada/em andamento) e devolve o estado atual. */
  async resume(info: SessionInfo, settings: Partial<StreamSettings> = {}): Promise<SessionInfo> {
    const cur = await this.poll(info);
    if (cur.status >= 2 && cur.status <= 5) {
      const s = { ...this.settings, ...settings };
      const url = new URL(`v2/session/${encodeURIComponent(cur.sessionId)}`, cur.controlBase);
      url.searchParams.set("keyboardLayout", s.keyboardLayout);
      url.searchParams.set("languageCode", s.gameLanguage);
      const r = await this.call("Session claim failed", "PUT", url.toString(), buildResumeBody(cur.appId, s, this.opts.deviceId));
      const payload = checkResponse(r.context, r.status, r.payload, r.ok);
      // Depois do claim a nuvem pode trocar o endereço de signaling; o `cur` de antes do PUT fica velho.
      // Usa a resposta do PUT e uma consulta nova (como o OpenNOW), nunca o estado anterior ao claim.
      let fresh = cur;
      try { if (payload?.session) { const p = parseSession(payload, cur.controlBase, cur.appId); if (p.signalingUrl) fresh = { ...p, controlBase: cur.controlBase }; } } catch { /* usa o poll */ }
      try { const p = await this.poll(fresh); if (p.signalingUrl) fresh = p; } catch { /* mantém o que já temos */ }
      return fresh;
    } else if (cur.status !== 1 && cur.status !== 6) {
      throw new EngineError("session_not_resumable", "Esta sessão não pode mais ser retomada");
    }
    return cur;
  }

  /** DELETE /v2/session/{id}. Idempotente: 404 conta como encerrada. */
  async stop(info: Pick<SessionInfo, "sessionId" | "controlBase">): Promise<void> {
    const url = new URL(`v2/session/${encodeURIComponent(info.sessionId)}`, info.controlBase);
    const res = await this.f(url.toString(), { method: "DELETE", headers: await this.headers() });
    if (res.status === 404) return;
    if (!res.ok) throw new EngineError("session_stop_failed", `Session stop failed (HTTP ${res.status})`);
  }
}
