import type { StreamSettings } from "../engine/types.js";
import { DEFAULT_SETTINGS } from "../engine/types.js";

/** Armazenamento chave/valor síncrono (localStorage no app; Map nos testes). */
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

const RESOLUTIONS = new Set(["1280x720", "1920x1080", "2560x1440", "3840x2160"]);
const FPS = new Set([30, 60, 90, 120]);

/** Valida configurações vindas do renderer; valores inválidos são descartados. */
export function sanitizeSettings(input: Partial<StreamSettings> & Record<string, unknown>, base: StreamSettings): StreamSettings {
  const out = { ...base };
  if (typeof input.resolution === "string" && RESOLUTIONS.has(input.resolution)) out.resolution = input.resolution;
  if (typeof input.fps === "number" && FPS.has(input.fps)) out.fps = input.fps;
  if (typeof input.maxBitrateKbps === "number" && Number.isFinite(input.maxBitrateKbps)) out.maxBitrateKbps = Math.min(Math.max(Math.trunc(input.maxBitrateKbps), 5000), 150_000);
  if (input.codec === "H264" || input.codec === "H265") out.codec = input.codec;
  if (input.colorQuality === "8bit_420" || input.colorQuality === "10bit_420") out.colorQuality = input.colorQuality;
  if (typeof input.keyboardLayout === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9_]{2,8})?$/.test(input.keyboardLayout)) out.keyboardLayout = input.keyboardLayout;
  if (typeof input.gameLanguage === "string" && /^[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8})*$/.test(input.gameLanguage)) out.gameLanguage = input.gameLanguage;
  if (typeof input.enablePersistingInGameSettings === "boolean") out.enablePersistingInGameSettings = input.enablePersistingInGameSettings;
  if (typeof input.cloudGsync === "boolean") out.cloudGsync = input.cloudGsync;
  return out;
}

export class SettingsStore {
  private value: StreamSettings;
  constructor(private kv: KV, private key = "gfn.settings") {
    let saved: any = {};
    try { saved = JSON.parse(kv.getItem(key) ?? "{}"); } catch { /* padrão */ }
    // Padrão do celular: 1080p60 costuma ser o melhor equilíbrio em 5G/Wi-Fi.
    this.value = sanitizeSettings(saved, { ...DEFAULT_SETTINGS });
  }
  get() { return this.value; }
  set(partial: Record<string, unknown>) {
    this.value = sanitizeSettings(partial as any, this.value);
    try { this.kv.setItem(this.key, JSON.stringify(this.value)); } catch { /* sem armazenamento: vale só nesta execução */ }
    return this.value;
  }
}

export function loadDeviceId(kv: KV, key = "gfn.deviceId"): string {
  try { const v = kv.getItem(key); if (v && /^[0-9a-f]{32}$/.test(v)) return v; } catch { /* cria novo */ }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  try { kv.setItem(key, id); } catch { /* ignora */ }
  return id;
}
