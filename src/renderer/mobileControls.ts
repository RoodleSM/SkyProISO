import type { StreamSession } from "../engine/stream.js";
import type { KV } from "../core/settings.js";
import { attachPads } from "./padInput.js";
import { Trackpad, attachTrackpad } from "./touch.js";
import { mountVirtualPad } from "./virtualPad.js";
import { mountVirtualKeyboard } from "./virtualKeyboard.js";
import { loadPrefs, savePrefs, type UiPrefs } from "./prefs.js";

export interface MobileControls {
  prefs: UiPrefs;
  setPad(on: boolean): void;
  setTrackpad(on: boolean): void;
  setSensitivity(v: number): void;
  setPadOpacity(v: number): void;
  setStretch(on: boolean): void;
  /** Modo gelatina (menus elásticos): vale no app inteiro. */
  setJelly(on: boolean): void;
  /** Teclado virtual (não persistido: começa fechado). Esconde o gamepad virtual enquanto aberto. */
  setKeyboard(on: boolean): void;
  readonly keyboardOpen: boolean;
  detach(): void;
}

export interface MobileControlsOptions {
  stream: StreamSession;
  /** Área sob o vídeo que recebe os toques do trackpad. */
  surface: HTMLElement;
  /** Contêiner onde o gamepad virtual é montado. */
  padRoot: HTMLElement;
  /** Contêiner do teclado virtual (padrão: padRoot). */
  keyboardRoot?: HTMLElement;
  kv: KV;
  haptic?: (ms: number) => void;
  onGuide?: () => void;
  blocked?: () => boolean;
  video?: HTMLVideoElement;
}

/** Junta trackpad por toque + gamepad virtual + controles físicos num só ciclo de vida. */
export function attachMobileControls(o: MobileControlsOptions): MobileControls {
  const prefs = loadPrefs(o.kv);
  const sink = {
    move: (dx: number, dy: number) => o.stream.sendMouseMove(dx, dy),
    button: (b: number, p: boolean) => o.stream.sendMouseButton(b, p),
    wheel: (dx: number, dy: number) => o.stream.sendWheel(dx, dy),
  };
  const trackpad = new Trackpad(sink, { sensitivity: prefs.sensitivity });
  const detachTouch = attachTrackpad(o.surface, trackpad);
  const pad = mountVirtualPad(o.padRoot, o.haptic);
  let closeKb = () => undefined as void;
  const kb = mountVirtualKeyboard(o.keyboardRoot ?? o.padRoot, (vk, pressed, mods) => o.stream.sendKey(vk, pressed, mods), o.haptic, () => closeKb());
  const detachPads = attachPads(o.stream, { virtual: () => (prefs.pad && !kb.visible ? pad.model.snapshot() : undefined), onGuide: o.onGuide, blocked: o.blocked });

  const apply = () => {
    pad.setVisible(prefs.pad && !kb.visible);
    o.surface.style.pointerEvents = prefs.trackpad ? "auto" : "none";
    if (!prefs.trackpad) trackpad.cancel();
    o.surface.parentElement?.classList.toggle("stretch", prefs.stretch);
    o.padRoot.style.setProperty("--vpad-opacity", String(prefs.padOpacity));
  };
  apply();
  closeKb = () => { kb.setVisible(false); apply(); };
  const save = () => { savePrefs(o.kv, prefs); apply(); };

  return {
    prefs,
    setPad(on) { prefs.pad = on; save(); },
    setTrackpad(on) { prefs.trackpad = on; save(); },
    setSensitivity(v) { prefs.sensitivity = Math.min(4, Math.max(0.5, v)); trackpad.sensitivity = prefs.sensitivity; save(); },
    setStretch(on) { prefs.stretch = on; save(); },
    setJelly(on) { prefs.jelly = on; save(); },
    setPadOpacity(v) { prefs.padOpacity = Math.min(1, Math.max(0.2, v)); save(); },
    setKeyboard(on) { kb.setVisible(on); apply(); },
    get keyboardOpen() { return kb.visible; },
    detach() { detachTouch(); detachPads(); pad.destroy(); kb.destroy(); },
  };
}
