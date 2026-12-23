import { createMobileApi } from "../mobile/api.js";
import type { GfnNativePlugin } from "../mobile/native.js";

/** Ponte exposta pelo preload do Electron (electron/preload.cjs). */
interface DesktopBridge extends Omit<GfnNativePlugin, "addListener" | "vibrate"> {
  toggleFullscreen(): Promise<void>;
  exit(): Promise<void>;
  on(event: string, cb: (data: any) => void): () => void;
}
declare global { interface Window { gfnDesktop: DesktopBridge } }

const d = window.gfnDesktop;
const native = {
  ...d,
  vibrate: async () => undefined, // PC não vibra
  addListener: async (event: string, cb: (data: any) => void) => { const off = d.on(event, cb); return { remove: async () => off() }; },
} as unknown as GfnNativePlugin;

// No PC não existe botão Voltar: Esc fora do stream faz o mesmo papel (dentro do stream o Esc vai para o jogo).
const api = createMobileApi(native, undefined, {
  onBack: (cb) => window.addEventListener("keydown", (e) => { if (e.code === "Escape" && !e.defaultPrevented && !document.pointerLockElement) cb(); }),
  exit: () => void d.exit(),
});
window.gfn = Object.assign(api, { toggleFullscreen: () => void d.toggleFullscreen() });
