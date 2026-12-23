import type { StreamSession } from "../engine/stream.js";
import { isModifierCode, modifierMask, mouseButton, virtualKey, wheelUnits } from "./keymap.js";

export interface CaptureCallbacks {
  toggleStats(): void;
  toggleFullscreen(): void;
  requestExit(): void;
}

/**
 * Captura teclado e mouse (físicos, via Bluetooth/USB) e encaminha ao stream. Atalhos locais são consumidos antes
 * do encaminhamento e nunca vazam para o jogo. Perder o foco solta tudo.
 */
export function attachCapture(stream: StreamSession, video: HTMLVideoElement, cb: CaptureCallbacks): () => void {
  const held = new Map<string, number>();        // code → VK salvo no keydown
  const heldButtons = new Set<number>();
  const consumed = new Set<string>();            // keydowns locais cujo keyup também é local
  const locked = () => document.pointerLockElement === video;

  const onKeyDown = (e: KeyboardEvent) => {
    let local: (() => void) | undefined;
    if (e.code === "F3") local = cb.toggleStats;
    else if (e.code === "F11") local = cb.toggleFullscreen;
    else if (e.code === "KeyQ" && e.ctrlKey && e.shiftKey) local = cb.requestExit;
    if (local) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { consumed.add(e.code); local(); } return; }
    const vk = virtualKey(e.code);
    if (vk === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat || held.has(e.code)) return;
    held.set(e.code, vk);
    stream.sendKey(vk, true, modifierMask(e.code, e));
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (consumed.delete(e.code)) { e.preventDefault(); return; }
    const vk = held.get(e.code);
    if (vk === undefined) return;
    e.preventDefault(); e.stopPropagation();
    held.delete(e.code);
    // O modificador em si não conta na máscara; os demais refletem o estado atual.
    stream.sendKey(vk, false, isModifierCode(e.code) ? modifierMask(e.code, e) : modifierMask(e.code, e));
  };
  const onMouseDown = (e: MouseEvent) => {
    if ((e as any).sourceCapabilities?.firesTouchEvents) return; // toque é tratado pelo trackpad
    if (!locked()) {
      // Primeiro clique só captura o mouse (não vai ao jogo).
      const p: any = video.requestPointerLock({ unadjustedMovement: true } as any);
      p?.catch?.(() => video.requestPointerLock());
      return;
    }
    const b = mouseButton(e.button);
    if (b === undefined) return;
    e.preventDefault();
    heldButtons.add(b);
    stream.sendMouseButton(b, true);
  };
  const onMouseUp = (e: MouseEvent) => {
    const b = mouseButton(e.button);
    if (b === undefined || !heldButtons.delete(b)) return;
    e.preventDefault();
    stream.sendMouseButton(b, false);
  };
  const onMouseMove = (e: MouseEvent) => { if (locked() && (e.movementX || e.movementY)) stream.sendMouseMove(e.movementX, e.movementY); };
  const onWheel = (e: WheelEvent) => {
    if (!locked()) return;
    e.preventDefault();
    stream.sendWheel(wheelUnits(e.deltaX, e.deltaMode) * -1, wheelUnits(e.deltaY, e.deltaMode));
  };
  const releaseMouse = () => { for (const b of heldButtons) stream.sendMouseButton(b, false); heldButtons.clear(); };
  const onLockChange = () => { if (!locked()) releaseMouse(); };
  const onBlur = () => { held.clear(); heldButtons.clear(); stream.setPaused(true); };
  const onFocus = () => stream.setPaused(false);
  const onVisibility = () => (document.hidden ? onBlur() : onFocus());
  const noMenu = (e: Event) => e.preventDefault();

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  video.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mouseup", onMouseUp, true);
  document.addEventListener("mousemove", onMouseMove);
  video.addEventListener("wheel", onWheel, { passive: false });
  video.addEventListener("contextmenu", noMenu);
  document.addEventListener("pointerlockchange", onLockChange);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    video.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mouseup", onMouseUp, true);
    document.removeEventListener("mousemove", onMouseMove);
    video.removeEventListener("wheel", onWheel);
    video.removeEventListener("contextmenu", noMenu);
    document.removeEventListener("pointerlockchange", onLockChange);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
    if (document.pointerLockElement === video) document.exitPointerLock();
  };
}
