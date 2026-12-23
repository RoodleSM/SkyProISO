import type { PendingLoginStore } from "../core/controller.js";
import type { DeviceChallenge } from "../engine/types.js";
import type { GfnNativePlugin } from "./native.js";

const KEY = "pending-login";

/** Código de dispositivo pendente, no mesmo cofre dos tokens. */
export class SecurePendingLogin implements PendingLoginStore {
  constructor(private native: Pick<GfnNativePlugin, "secureGet" | "secureSet" | "secureRemove">) {}
  async load(): Promise<DeviceChallenge | undefined> {
    try {
      const { value } = await this.native.secureGet({ key: KEY });
      if (!value) return undefined;
      const c = JSON.parse(value);
      const ok = ["deviceCode", "userCode", "verificationUri", "verificationUriComplete"].every((k) => typeof c?.[k] === "string" && c[k]);
      return ok && Number.isFinite(c.expiresAt) && Number.isFinite(c.intervalSeconds) ? (c as DeviceChallenge) : undefined;
    } catch { return undefined; }
  }
  async save(c: DeviceChallenge) { await this.native.secureSet({ key: KEY, value: JSON.stringify(c) }); }
  async clear() { await this.native.secureRemove({ key: KEY }); }
}
