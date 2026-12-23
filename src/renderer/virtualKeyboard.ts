import { virtualKey } from "./keymap.js";

export type KeySink = (vk: number, pressed: boolean, modifiers: number) => void;

const MOD_BIT: Record<string, number> = { ShiftLeft: 1, ControlLeft: 2, AltLeft: 4, MetaLeft: 8 };
export const isStickyMod = (code: string) => code in MOD_BIT;
type ModState = "off" | "once" | "lock";

/**
 * Lógica do teclado virtual (sem DOM).
 * - Tecla comum: envia "pressionada" ao encostar e "solta" ao soltar (segurar e multitoque funcionam, como nos jogos).
 * - Shift/Ctrl/Alt/Win: 1 toque = vale só para a próxima tecla ("once"); 2º toque = travado ("lock", p.ex. correr com Shift); 3º = solta.
 */
export class VirtualKeyboardModel {
  private mods = new Map<string, ModState>();
  private held = new Map<string, number>();     // code → VK pressionado (teclas comuns)
  constructor(private sink: KeySink) {}

  state(code: string): ModState { return this.mods.get(code) ?? "off"; }

  private mask(except?: string): number {
    let m = 0;
    for (const [code, st] of this.mods) if (st !== "off" && code !== except) m |= MOD_BIT[code];
    return m;
  }

  private sendMod(code: string, pressed: boolean) {
    const vk = virtualKey(code);
    if (vk !== undefined) this.sink(vk, pressed, this.mask(code));
  }

  tapModifier(code: string) {
    if (!isStickyMod(code)) return;
    const cur = this.state(code);
    if (cur === "off") { this.mods.set(code, "once"); this.sendMod(code, true); }
    else if (cur === "once") this.mods.set(code, "lock");
    else { this.sendMod(code, false); this.mods.delete(code); }
  }

  down(code: string) {
    const vk = virtualKey(code);
    if (vk === undefined || this.held.has(code)) return;
    this.held.set(code, vk);
    this.sink(vk, true, this.mask());
  }

  up(code: string) {
    const vk = this.held.get(code);
    if (vk === undefined) return;
    this.held.delete(code);
    this.sink(vk, false, this.mask());
    // modificadores "once" valem só para esta tecla
    for (const [m, st] of [...this.mods]) if (st === "once") { this.sendMod(m, false); this.mods.delete(m); }
  }

  releaseAll() {
    for (const [code, vk] of [...this.held]) { this.held.delete(code); this.sink(vk, false, 0); }
    for (const m of [...this.mods.keys()]) { this.sendMod(m, false); this.mods.delete(m); }
  }

  get active() { return this.held.size > 0 || this.mods.size > 0; }
}

interface Key { code: string; label: string; w?: number }
const k = (code: string, label: string, w = 1): Key => ({ code, label, w });
const letters = (s: string) => [...s].map((c) => k(`Key${c}`, c));

const MAIN: Key[][] = [
  [k("Escape", "Esc"), ...[..."1234567890"].map((d) => k(`Digit${d}`, d)), k("Minus", "-"), k("Equal", "="), k("Backspace", "⌫", 1.6)],
  [k("Tab", "Tab", 1.4), ...letters("QWERTYUIOP"), k("BracketLeft", "["), k("BracketRight", "]"), k("Backslash", "\\", 1.2)],
  [k("CapsLock", "Caps", 1.6), ...letters("ASDFGHJKL"), k("Semicolon", ";"), k("Quote", "'"), k("Enter", "Enter", 1.8)],
  [k("ShiftLeft", "Shift", 2.2), ...letters("ZXCVBNM"), k("Comma", ","), k("Period", "."), k("Slash", "/"), k("ArrowUp", "↑")],
  [k("ControlLeft", "Ctrl", 1.5), k("MetaLeft", "Win", 1.3), k("AltLeft", "Alt", 1.3), k("Space", "Espaço", 6), k("Fn", "F1-12", 1.6), k("ArrowLeft", "←"), k("ArrowDown", "↓"), k("ArrowRight", "→")],
];
const FN: Key[][] = [
  [k("Escape", "Esc"), ...Array.from({ length: 12 }, (_, i) => k(`F${i + 1}`, `F${i + 1}`))],
  [k("Insert", "Ins"), k("Delete", "Del"), k("Home", "Home"), k("End", "End"), k("PageUp", "PgUp"), k("PageDown", "PgDn"), k("PrintScreen", "PrtSc"), k("Pause", "Pause"), k("NumLock", "NumLk"), k("ScrollLock", "ScrLk")],
  [...[..."1234567890"].map((d) => k(`Numpad${d}`, `N${d}`)), k("NumpadAdd", "N+"), k("NumpadSubtract", "N-"), k("NumpadMultiply", "N*"), k("NumpadDivide", "N/")],
  [k("ShiftLeft", "Shift", 2.2), k("ControlLeft", "Ctrl", 1.5), k("AltLeft", "Alt", 1.3), k("MetaLeft", "Win", 1.3), k("ContextMenu", "Menu"), k("Backquote", "`"), k("NumpadDecimal", "N."), k("NumpadEnter", "NEnter", 1.6)],
  [k("Main", "ABC", 2), k("Space", "Espaço", 6), k("ArrowLeft", "←"), k("ArrowDown", "↓"), k("ArrowUp", "↑"), k("ArrowRight", "→")],
];

export interface VirtualKeyboardUi { model: VirtualKeyboardModel; setVisible(v: boolean): void; readonly visible: boolean; destroy(): void }

const POS_KEY = "skypro.vkPos";
const WIDTHS = [380, 480, 600, 720, 860, 1000];
interface Pos { x: number; y: number; w: number }
const loadPos = (): Pos | null => {
  try { const v = JSON.parse(localStorage.getItem(POS_KEY) ?? "null"); return v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.w) ? v : null; } catch { return null; }
};
const savePos = (p: Pos) => { try { localStorage.setItem(POS_KEY, JSON.stringify(p)); } catch { /* sem armazenamento */ } };

/** Teclado flutuante: arraste pela barra de cima, mude o tamanho com − / + e feche no ×. A posição fica salva. */
export function mountVirtualKeyboard(root: HTMLElement, sink: KeySink, haptic: (ms: number) => void = () => undefined, onClose: () => void = () => undefined): VirtualKeyboardUi {
  const model = new VirtualKeyboardModel(sink);
  const el = document.createElement("div");
  el.className = "vkb floating";
  el.hidden = true;
  const bar = document.createElement("div"); bar.className = "vkbar";
  const body = document.createElement("div"); body.className = "vkbody";
  el.append(bar, body);
  let layer: "main" | "fn" = "main";
  const pos: Pos = loadPos() ?? { x: NaN, y: NaN, w: 720 };

  const place = () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.max(300, Math.min(pos.w, vw - 12));
    el.style.width = `${w}px`; el.style.setProperty("--vkw", `${w}px`);
    const r = el.getBoundingClientRect();
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) { pos.x = (vw - w) / 2; pos.y = vh - r.height - 14; } // primeira vez: embaixo, centralizado
    pos.x = Math.min(Math.max(0, pos.x), Math.max(0, vw - w));
    pos.y = Math.min(Math.max(0, pos.y), Math.max(0, vh - r.height));
    el.style.left = `${pos.x}px`; el.style.top = `${pos.y}px`;
  };

  // barra: alça de arrastar + tamanho + fechar
  const grip = document.createElement("span"); grip.className = "vkgrip"; grip.textContent = "⠿ Teclado · arraste para mover";
  const mkBtn = (txt: string, label: string, fn: () => void) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = txt; b.title = label; b.setAttribute("aria-label", label);
    b.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); });
    b.addEventListener("click", (e) => { e.stopPropagation(); haptic(6); fn(); });
    return b;
  };
  const resize = (dir: number) => {
    const i = WIDTHS.findIndex((w) => w >= pos.w - 1);
    pos.w = WIDTHS[Math.min(WIDTHS.length - 1, Math.max(0, (i < 0 ? WIDTHS.length - 1 : i) + dir))];
    place(); savePos(pos);
  };
  bar.append(grip, mkBtn("−", "Teclado menor", () => resize(-1)), mkBtn("+", "Teclado maior", () => resize(1)), mkBtn("×", "Fechar teclado", () => onClose()));
  let drag: { id: number; dx: number; dy: number } | undefined;
  bar.addEventListener("pointerdown", (e) => {
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault(); e.stopPropagation();
    drag = { id: e.pointerId, dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    bar.setPointerCapture(e.pointerId); el.classList.add("moving");
  });
  bar.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    pos.x = e.clientX - drag.dx; pos.y = e.clientY - drag.dy; place();
  });
  const endDrag = (e: PointerEvent) => { if (drag && e.pointerId === drag.id) { drag = undefined; el.classList.remove("moving"); savePos(pos); } };
  bar.addEventListener("pointerup", endDrag);
  bar.addEventListener("pointercancel", endDrag);
  const onResize = () => { if (!el.hidden) place(); };
  window.addEventListener("resize", onResize);

  const refresh = () => {
    body.querySelectorAll<HTMLElement>(".vk[data-mod]").forEach((b) => { b.dataset.state = model.state(b.dataset.code!); });
  };
  const render = () => {
    body.replaceChildren();
    for (const row of layer === "main" ? MAIN : FN) {
      const r = document.createElement("div");
      r.className = "vkrow";
      for (const key of row) {
        const b = document.createElement("div");
        b.className = "vk";
        b.textContent = key.label;
        b.dataset.code = key.code;
        b.style.flex = String(key.w ?? 1);
        if (isStickyMod(key.code)) b.dataset.mod = "1";
        const ids = new Set<number>();
        b.addEventListener("pointerdown", (e) => {
          e.preventDefault(); e.stopPropagation();
          haptic(6);
          if (key.code === "Fn" || key.code === "Main") { layer = key.code === "Fn" ? "fn" : "main"; render(); place(); return; }
          b.setPointerCapture(e.pointerId); ids.add(e.pointerId);
          if (isStickyMod(key.code)) { model.tapModifier(key.code); refresh(); return; }
          if (ids.size === 1) { model.down(key.code); b.classList.add("on"); }
        });
        const end = (e: PointerEvent) => {
          if (!ids.delete(e.pointerId) || isStickyMod(key.code)) return;
          if (ids.size === 0) { model.up(key.code); b.classList.remove("on"); refresh(); }
        };
        b.addEventListener("pointerup", end);
        b.addEventListener("pointercancel", end);
        b.addEventListener("lostpointercapture", end);
        r.append(b);
      }
      body.append(r);
    }
    refresh();
  };
  render();
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  root.append(el);
  return {
    model,
    get visible() { return !el.hidden; },
    setVisible(v) {
      el.hidden = !v;
      if (v) place();
      else { model.releaseAll(); layer = "main"; render(); }
    },
    destroy() { model.releaseAll(); window.removeEventListener("resize", onResize); el.remove(); },
  };
}
