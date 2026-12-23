// KeyboardEvent.code (posição física, layout-independente) → Windows virtual key.
// O layout remoto (keyboardLayout da sessão) compõe os caracteres; o cliente só envia a posição.

const table: Record<string, number> = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, NumpadEnter: 0x0d, Pause: 0x13, CapsLock: 0x14, Escape: 0x1b, Space: 0x20,
  PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24, ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  PrintScreen: 0x2c, Insert: 0x2d, Delete: 0x2e, MetaLeft: 0x5b, MetaRight: 0x5c, ContextMenu: 0x5d,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d, NumpadDecimal: 0x6e, NumpadDivide: 0x6f,
  NumLock: 0x90, ScrollLock: 0x91,
  ShiftLeft: 0xa0, ShiftRight: 0xa1, ControlLeft: 0xa2, ControlRight: 0xa3, AltLeft: 0xa4, AltRight: 0xa5,
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe, Slash: 0xbf, Backquote: 0xc0,
  BracketLeft: 0xdb, Backslash: 0xdc, BracketRight: 0xdd, Quote: 0xde, IntlBackslash: 0xe2,
  IntlRo: 0xc1, NumpadComma: 0xc2,
};
for (let i = 0; i < 26; i++) table[`Key${String.fromCharCode(65 + i)}`] = 0x41 + i;
for (let i = 0; i < 10; i++) { table[`Digit${i}`] = 0x30 + i; table[`Numpad${i}`] = 0x60 + i; }
for (let i = 1; i <= 24; i++) table[`F${i}`] = 0x6f + i;

export function virtualKey(code: string): number | undefined { return table[code]; }

export interface ModifierState { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }

const MODIFIER_CODES = new Set(["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"]);

/**
 * Máscara de modificadores enviada junto da tecla: shift=1, ctrl=2, alt=4, meta=8.
 * A própria tecla modificadora não entra na máscara (igual ao cliente Qt do OpenNOW).
 * AltGr (Ctrl+Alt) fica como 0x06 naturalmente.
 */
export function modifierMask(code: string, m: ModifierState): number {
  let r = 0;
  if (m.shiftKey && code !== "ShiftLeft" && code !== "ShiftRight") r |= 0x01;
  if (m.ctrlKey && code !== "ControlLeft" && code !== "ControlRight") r |= 0x02;
  if (m.altKey && code !== "AltLeft" && code !== "AltRight") r |= 0x04;
  if (m.metaKey && code !== "MetaLeft" && code !== "MetaRight") r |= 0x08;
  return r;
}
export const isModifierCode = (code: string) => MODIFIER_CODES.has(code);

/** MouseEvent.button → botão do protocolo (1 esq, 2 meio, 3 dir, 4 voltar, 5 avançar). */
export function mouseButton(jsButton: number): number | undefined {
  return jsButton >= 0 && jsButton <= 4 ? jsButton === 1 ? 2 : jsButton === 2 ? 3 : jsButton === 0 ? 1 : jsButton + 1 : undefined;
}

/** WheelEvent → unidades de 120 por "notch", positivo = para cima (como o angleDelta do Qt). */
export function wheelUnits(delta: number, deltaMode: number): number {
  const scale = deltaMode === 1 ? 40 : deltaMode === 2 ? 360 : 1.2;
  return Math.max(-32768, Math.min(32767, Math.round(-delta * scale)));
}
