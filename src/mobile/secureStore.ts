import type { TokenStore } from "../engine/engine.js";
import type { AuthTokens } from "../engine/types.js";
import type { GfnNativePlugin } from "./native.js";

const KEY = "tokens";

/** Tokens só no cofre do sistema (safeStorage); nunca em localStorage nem em texto puro. */
export class SecureTokenStore implements TokenStore {
  private memory?: AuthTokens;
  constructor(private native: Pick<GfnNativePlugin, "secureGet" | "secureSet" | "secureRemove">) {}

  async load(): Promise<AuthTokens | undefined> {
    if (this.memory) return this.memory;
    try {
      const { value } = await this.native.secureGet({ key: KEY });
      if (!value) return undefined;
      const t = JSON.parse(value);
      if (typeof t?.accessToken === "string" && Number.isFinite(t.expiresAt)) return (this.memory = t as AuthTokens);
    } catch { /* corrompido ou indisponível: pede login */ }
    return undefined;
  }
  async save(t: AuthTokens) {
    this.memory = t;
    try { await this.native.secureSet({ key: KEY, value: JSON.stringify(t) }); } catch { /* fica só em memória */ }
  }
  async clear() {
    this.memory = undefined;
    try { await this.native.secureRemove({ key: KEY }); } catch { /* ignora */ }
  }
}
