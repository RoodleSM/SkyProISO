import type { StreamSession } from "../engine/stream.js";
import type { GamepadState } from "../engine/input.js";
import { connectedStandardPads, isGuidePressed, mergeStates, padBitmap, sameState, toGamepadState, type PadLike } from "./gamepad.js";

export interface PadInputOptions {
  /** Pad virtual (se ativo e com algum toque ou habilitado). */
  virtual?: () => PadLike | undefined;
  /** Botão Guide de um controle físico. */
  onGuide?: () => void;
  /** true enquanto o menu rápido está aberto: o jogo recebe o controle zerado. */
  blocked?: () => boolean;
  getPads?: () => ArrayLike<PadLike | null>;
  intervalMs?: number;
  now?: () => number;
}

/** Enquanto um analógico/gatilho/botão está ativo, reenvia o estado a cada 100 ms (o servidor espera fluxo contínuo, como um controle real). */
const REPEAT_MS = 100;
const isActive = (g: GamepadState) => g.buttons !== 0 || g.leftTrigger !== 0 || g.rightTrigger !== 0 || g.leftStickX !== 0 || g.leftStickY !== 0 || g.rightStickX !== 0 || g.rightStickY !== 0;

const neutral = (slot: number, bitmap: number): GamepadState => ({ controllerId: slot, bitmap, buttons: 0, leftTrigger: 0, rightTrigger: 0, leftStickX: 0, leftStickY: 0, rightStickX: 0, rightStickY: 0 });

/**
 * Lê controles físicos (Bluetooth/USB, via Gamepad API) e o pad virtual e envia só mudanças.
 * Com controle físico presente, o virtual é somado ao slot 0; sem ele, o virtual vira o slot 0.
 */
export function attachPads(stream: StreamSession, o: PadInputOptions = {}): () => void {
  const last = new Map<number, GamepadState>();
  const sentAt = new Map<number, number>();
  const now = o.now ?? (() => Date.now());
  let lastCount = 0;
  let guideLatched = false;
  const getPads = o.getPads ?? (() => navigator.getGamepads() as unknown as ArrayLike<PadLike | null>);

  const poll = () => {
    // Pausado (app em segundo plano): o servidor já foi zerado. Esquece o último estado para reenviar ao voltar.
    if (stream.isPaused) { last.clear(); sentAt.clear(); lastCount = 0; return; }
    const real = connectedStandardPads(getPads());
    const guide = real.some(isGuidePressed);
    if (guide && !guideLatched) o.onGuide?.();
    guideLatched = guide;
    const blocked = o.blocked?.() === true;
    const phys = blocked ? [] : real;
    const virt = blocked ? undefined : o.virtual?.();
    const count = Math.max(phys.length, virt ? 1 : 0);
    const bitmap = padBitmap(count);
    for (let slot = count; slot < lastCount; slot++) { stream.sendGamepad(neutral(slot, bitmap)); last.delete(slot); sentAt.delete(slot); }
    for (let slot = 0; slot < count; slot++) {
      let state = phys[slot] ? toGamepadState(phys[slot], slot, bitmap) : toGamepadState(virt!, slot, bitmap);
      if (slot === 0 && phys[0] && virt) state = mergeStates(state, toGamepadState(virt, 0, bitmap));
      const t = now();
      const due = isActive(state) && t - (sentAt.get(slot) ?? 0) >= REPEAT_MS;
      if ((!sameState(last.get(slot), state) || due) && stream.sendGamepad(state)) { last.set(slot, state); sentAt.set(slot, t); }
    }
    lastCount = count;
  };
  const timer = setInterval(poll, o.intervalMs ?? 8);
  return () => clearInterval(timer);
}
