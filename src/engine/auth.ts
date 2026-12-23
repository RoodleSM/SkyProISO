const randomUUID = () => globalThis.crypto.randomUUID();
import { AUTH_CLIENT_ID, AUTH_UA, DEFAULT_IDP_ID, ENDPOINTS, ORIGIN, SCOPES } from "./constants.js";
import { AuthTokens, DeviceChallenge, DevicePollResult, EngineError } from "./types.js";

export type FetchLike = (url: string, init?: any) => Promise<{
  ok: boolean; status: number; json(): Promise<any>; text(): Promise<string>;
}>;

export interface DeviceAuthOptions {
  /** ID estável do dispositivo; persista entre execuções. */
  deviceId?: string;
  idpId?: string;
  fetch?: FetchLike;
  endpoints?: Partial<typeof ENDPOINTS>;
  now?: () => number;
}

const form = (data: Record<string, string>) => new URLSearchParams(data).toString();

/** Login por device flow (QR/código) + refresh, igual ao OpenNOW (gfn.rs). */
export class DeviceAuth {
  readonly deviceId: string;
  private f: FetchLike;
  private ep: typeof ENDPOINTS;
  private idp: string;
  private now: () => number;

  constructor(opts: DeviceAuthOptions = {}) {
    this.deviceId = opts.deviceId ?? randomUUID().replace(/-/g, "");
    this.f = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.ep = { ...ENDPOINTS, ...opts.endpoints };
    this.idp = opts.idpId ?? DEFAULT_IDP_ID;
    this.now = opts.now ?? Date.now;
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: ORIGIN,
      Referer: `${ORIGIN}/`,
      "User-Agent": AUTH_UA,
    };
  }

  async startLogin(): Promise<DeviceChallenge> {
    const res = await this.f(this.ep.deviceAuthorize, {
      method: "POST",
      headers: {
        ...this.headers(),
        "x-device-id": this.deviceId,
        "nv-client-id": AUTH_CLIENT_ID,
        "nv-client-streamer": "WEBRTC",
        "nv-client-type": "BROWSER",
        "nv-client-platform-name": "browser",
        "nv-browser-type": "CHROME",
        "nv-device-os": "STEAMOS",
        "nv-device-type": "CONSOLE",
        "nv-device-model": "STEAMDECK",
        "nv-device-make": "VALVE",
      },
      body: form({
        client_id: AUTH_CLIENT_ID,
        scope: SCOPES,
        device_id: this.deviceId,
        display_name: "gfn-engine",
        idp_id: this.idp,
      }),
    });
    if (!res.ok) throw new EngineError("device_authorize_failed", `Device authorization failed (${res.status})`);
    const p = await res.json();
    for (const k of ["device_code", "user_code", "verification_uri", "verification_uri_complete"]) {
      if (typeof p[k] !== "string" || !p[k]) throw new EngineError("device_authorize_invalid", `Missing ${k}`);
    }
    const life = Number.isInteger(p.expires_in) && p.expires_in > 0 && p.expires_in <= 3600 ? p.expires_in : 600;
    return {
      deviceCode: p.device_code,
      userCode: p.user_code,
      verificationUri: p.verification_uri,
      verificationUriComplete: p.verification_uri_complete,
      intervalSeconds: Math.min(Number.isInteger(p.interval) && p.interval > 0 ? p.interval : 5, 3600),
      expiresAt: this.now() + life * 1000,
    };
  }

  /** Uma tentativa de poll. O chamador espera retryAfterMs entre chamadas. */
  async pollLogin(challenge: DeviceChallenge): Promise<DevicePollResult> {
    if (this.now() >= challenge.expiresAt) return { status: "expired", error: "Login expired" };
    const res = await this.f(this.ep.token, {
      method: "POST",
      headers: this.headers(),
      body: form({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: challenge.deviceCode,
        client_id: AUTH_CLIENT_ID,
      }),
    });
    const p = await res.json().catch(() => ({}));
    if (!res.ok) {
      switch (p.error) {
        case "authorization_pending":
          return { status: "pending", retryAfterMs: challenge.intervalSeconds * 1000 };
        case "slow_down":
          challenge.intervalSeconds = Math.min(challenge.intervalSeconds + 5, 3600);
          return { status: "slow_down", retryAfterMs: challenge.intervalSeconds * 1000 };
        case "expired_token":
          return { status: "expired", error: "Login expired" };
        case "access_denied":
          return { status: "access_denied", error: "Login declined" };
        default:
          return { status: "error", error: "Token exchange failed" };
      }
    }
    return { status: "authorized", tokens: this.toTokens(p) };
  }

  /** Conveniência: faz o loop de poll até autorizar. */
  async waitForLogin(challenge: DeviceChallenge, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<AuthTokens> {
    for (;;) {
      const r = await this.pollLogin(challenge);
      if (r.status === "authorized") return r.tokens;
      if (r.status === "pending" || r.status === "slow_down") {
        await sleep(r.retryAfterMs);
        continue;
      }
      throw new EngineError(`login_${r.status}`, r.error);
    }
  }

  async refresh(tokens: AuthTokens): Promise<AuthTokens> {
    if (!tokens.refreshToken) throw new EngineError("session_refresh_failed", "No refresh token");
    const res = await this.f(this.ep.token, {
      method: "POST",
      headers: this.headers(),
      body: form({ grant_type: "refresh_token", refresh_token: tokens.refreshToken, client_id: AUTH_CLIENT_ID }),
    });
    const p = await res.json().catch(() => ({}));
    if (!res.ok) {
      const revoked = p.error === "invalid_grant" || p.error === "invalid_token";
      throw new EngineError(revoked ? "session_revoked" : "session_refresh_failed", `Token refresh failed (${res.status})`);
    }
    const next = this.toTokens(p);
    // O servidor pode omitir refresh/id token: mantém os anteriores.
    return { ...next, refreshToken: next.refreshToken ?? tokens.refreshToken, idToken: next.idToken ?? tokens.idToken };
  }

  /** Renova só se faltar menos de `windowMs` para expirar. */
  async ensureFresh(tokens: AuthTokens, windowMs = 10 * 60_000): Promise<AuthTokens> {
    return tokens.expiresAt - this.now() > windowMs ? tokens : this.refresh(tokens);
  }

  private toTokens(p: any): AuthTokens {
    if (typeof p.access_token !== "string" || !p.access_token) throw new EngineError("token_invalid", "Missing access_token");
    const lifetime = Number(p.expires_in);
    return {
      accessToken: p.access_token,
      refreshToken: typeof p.refresh_token === "string" ? p.refresh_token : undefined,
      idToken: typeof p.id_token === "string" ? p.id_token : undefined,
      expiresAt: this.now() + (Number.isFinite(lifetime) && lifetime > 0 ? lifetime : 3600) * 1000,
    };
  }
}

/** Token usado no header `Authorization: GFNJWT` (o id_token tem prioridade). */
export const serviceToken = (t: AuthTokens): string => t.idToken ?? t.accessToken;
