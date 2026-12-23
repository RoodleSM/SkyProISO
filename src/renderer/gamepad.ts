import type { GamepadState } from "../engine/input.js";

// Gamepad API ("standard" mapping) → estado XInput usado pelo protocolo (igual ao ControllerInput.cpp).
const BUTTON_BITS: Record<number, number> = {
  0: 0x1000, 1: 0x2000, 2: 0x4000, 3: 0x8000,
  4: 0x0100, 5: 0x0200, 8: 0x0020, 9: 0x0010, 10: 0x0040, 11: 0x0080,
  12: 0x0001, 13: 0x0002, 14: 0x0004, 15: 0x0008,
};

export interface PadLike {
  index: number; connected: boolean; mapping: string;
  buttons: ArrayLike<{ pressed: boolean; value: number }>;
  axes: ArrayLike<number>;
}

/** Deadzone radial (percentual 0..1) preservando a direção, como radialDeadzone() do OpenNOW. */
export function radialDeadzone(x: number, y: number, deadzone: number): [number, number] {
  const nx = Math.max(-1, Math.min(1, x)), ny = Math.max(-1, Math.min(1, y));
  const mag = Math.hypot(nx, ny);
  if (mag <= deadzone) return [0, 0];
  const f = ((mag - deadzone) / (1 - deadzone)) / mag;
  return [Math.max(-1, Math.min(1, nx * f)), Math.max(-1, Math.min(1, ny * f))];
}

const i16 = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
const u8 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);

/** Slots publicados (0..3) na ordem dos pads conectados com mapping "standard". */
export function connectedStandardPads(pads: ArrayLike<PadLike | null>): PadLike[] {
  const out: PadLike[] = [];
  for (let i = 0; i < pads.length && out.length < 4; i++) {
    const p = pads[i];
    if (p && p.connected && p.mapping === "standard") out.push(p);
  }
  return out;
}

/** bitmap = (1<<slot)|(1<<(slot+8)) para cada controle presente (ControllerInput::gamepadBitmap). */
export function padBitmap(count: number): number {
  let b = 0;
  for (let s = 0; s < Math.min(count, 4); s++) b |= (1 << s) | (1 << (s + 8));
  return b;
}

export function toGamepadState(pad: PadLike, slot: number, bitmap: number, deadzone = 0.1): GamepadState {
  let buttons = 0;
  for (const [i, bit] of Object.entries(BUTTON_BITS)) if (pad.buttons[+i]?.pressed) buttons |= bit;
  const [lx, ly] = radialDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, deadzone);
  const [rx, ry] = radialDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, deadzone);
  return {
    controllerId: slot, bitmap, buttons,
    leftTrigger: u8(pad.buttons[6]?.value ?? 0), rightTrigger: u8(pad.buttons[7]?.value ?? 0),
    leftStickX: i16(lx), leftStickY: -i16(ly), rightStickX: i16(rx), rightStickY: -i16(ry), // Y: cima = positivo
  };
}

export const sameState = (a: GamepadState | undefined, b: GamepadState) =>
  !!a && a.bitmap === b.bitmap && a.buttons === b.buttons && a.leftTrigger === b.leftTrigger && a.rightTrigger === b.rightTrigger &&
  a.leftStickX === b.leftStickX && a.leftStickY === b.leftStickY && a.rightStickX === b.rightStickX && a.rightStickY === b.rightStickY;

/** Botão Guide (índice 16) abre o menu local em vez de ir para o jogo. */
export const isGuidePressed = (pad: PadLike) => !!pad.buttons[16]?.pressed;

/**
 * Junta o controle físico (slot 0) com o virtual: botões em OR, gatilhos pelo maior valor
 * e, em cada analógico, vence o que estiver mais inclinado.
 */
export function mergeStates(a: GamepadState, b: GamepadState): GamepadState {
  const pick = (x1: number, y1: number, x2: number, y2: number): [number, number] => (Math.hypot(x2, y2) > Math.hypot(x1, y1) ? [x2, y2] : [x1, y1]);
  const [lx, ly] = pick(a.leftStickX, a.leftStickY, b.leftStickX, b.leftStickY);
  const [rx, ry] = pick(a.rightStickX, a.rightStickY, b.rightStickX, b.rightStickY);
  return {
    controllerId: a.controllerId, bitmap: a.bitmap | b.bitmap, buttons: a.buttons | b.buttons,
    leftTrigger: Math.max(a.leftTrigger, b.leftTrigger), rightTrigger: Math.max(a.rightTrigger, b.rightTrigger),
    leftStickX: lx, leftStickY: ly, rightStickX: rx, rightStickY: ry,
  };
}
