import type { PadLike } from "./gamepad.js";

/** Índices do mapeamento "standard" da Gamepad API. */
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;

/** Modelo do gamepad virtual (sem DOM): vira um PadLike e reaproveita toda a conversão XInput. */
export class VirtualPadModel {
  private down = new Set<number>();
  private axes = [0, 0, 0, 0];

  setButton(index: number, pressed: boolean) { pressed ? this.down.add(index) : this.down.delete(index); }
  /** x,y em -1..1 com y positivo para BAIXO (convenção da Gamepad API). */
  setStick(which: "left" | "right", x: number, y: number) {
    const o = which === "left" ? 0 : 2;
    this.axes[o] = Math.max(-1, Math.min(1, x));
    this.axes[o + 1] = Math.max(-1, Math.min(1, y));
  }
  releaseAll() { this.down.clear(); this.axes = [0, 0, 0, 0]; }
  get active() { return this.down.size > 0 || this.axes.some((a) => a !== 0); }

  snapshot(): PadLike {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: this.down.has(i), value: this.down.has(i) ? 1 : 0 }));
    return { index: 0, connected: true, mapping: "standard", buttons, axes: [...this.axes] };
  }
}

/** Posição do toque dentro do analógico → eixo normalizado, limitado ao raio. */
export function stickVector(dx: number, dy: number, radius: number): [number, number] {
  const mag = Math.hypot(dx, dy);
  if (mag === 0 || radius <= 0) return [0, 0];
  const k = Math.min(1, mag / radius) / mag;
  return [dx * k, dy * k];
}

export interface VirtualPadUi {
  model: VirtualPadModel;
  setVisible(v: boolean): void;
  destroy(): void;
}

const BUTTONS: { cls: string; label: string; idx: number }[] = [
  { cls: "a", label: "A", idx: BTN.A }, { cls: "b", label: "B", idx: BTN.B },
  { cls: "x", label: "X", idx: BTN.X }, { cls: "y", label: "Y", idx: BTN.Y },
  { cls: "lb", label: "LB", idx: BTN.LB }, { cls: "rb", label: "RB", idx: BTN.RB },
  { cls: "lt", label: "LT", idx: BTN.LT }, { cls: "rt", label: "RT", idx: BTN.RT },
  { cls: "back", label: "◀", idx: BTN.BACK }, { cls: "start", label: "☰", idx: BTN.START },
  { cls: "l3", label: "L3", idx: BTN.L3 }, { cls: "r3", label: "R3", idx: BTN.R3 },
  { cls: "up", label: "▲", idx: BTN.UP }, { cls: "down", label: "▼", idx: BTN.DOWN },
  { cls: "left", label: "◀", idx: BTN.LEFT }, { cls: "right", label: "▶", idx: BTN.RIGHT },
];

/** Constrói o overlay multitoque. Cada controle captura o próprio ponteiro, então vários dedos funcionam juntos. */
export function mountVirtualPad(root: HTMLElement, haptic: (ms: number) => void = () => undefined): VirtualPadUi {
  const model = new VirtualPadModel();
  const el = document.createElement("div");
  el.className = "vpad";
  el.hidden = true;
  const cleanups: (() => void)[] = [];

  for (const b of BUTTONS) {
    const btn = document.createElement("div");
    btn.className = `vbtn ${b.cls}`;
    btn.textContent = b.label;
    btn.dataset.btn = String(b.idx);
    const ids = new Set<number>();
    const set = (on: boolean) => { model.setButton(b.idx, on); btn.classList.toggle("on", on); };
    btn.addEventListener("pointerdown", (e) => { e.preventDefault(); btn.setPointerCapture(e.pointerId); ids.add(e.pointerId); if (ids.size === 1) { set(true); haptic(8); } });
    const up = (e: PointerEvent) => { if (ids.delete(e.pointerId) && ids.size === 0) set(false); };
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("lostpointercapture", up);
    el.append(btn);
  }

  for (const which of ["left", "right"] as const) {
    const base = document.createElement("div");
    base.className = `vstick ${which}`;
    const knob = document.createElement("div");
    knob.className = "knob";
    base.append(knob);
    let id: number | undefined;
    const move = (e: PointerEvent) => {
      const r = base.getBoundingClientRect();
      const radius = r.width / 2;
      const [x, y] = stickVector(e.clientX - (r.left + radius), e.clientY - (r.top + radius), radius * 0.8);
      model.setStick(which, x, y);
      knob.style.transform = `translate(${x * radius * 0.8}px, ${y * radius * 0.8}px)`;
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = undefined;
      model.setStick(which, 0, 0);
      knob.style.transform = "";
    };
    base.addEventListener("pointerdown", (e) => { if (id !== undefined) return; e.preventDefault(); id = e.pointerId; base.setPointerCapture(id); move(e); });
    base.addEventListener("pointermove", (e) => { if (e.pointerId === id) move(e); });
    base.addEventListener("pointerup", end);
    base.addEventListener("pointercancel", end);
    base.addEventListener("lostpointercapture", end);
    el.append(base);
  }

  el.addEventListener("contextmenu", (e) => e.preventDefault());
  root.append(el);
  return {
    model,
    setVisible(v) { el.hidden = !v; if (!v) { model.releaseAll(); el.querySelectorAll(".on").forEach((n) => n.classList.remove("on")); el.querySelectorAll<HTMLElement>(".knob").forEach((k) => (k.style.transform = "")); } },
    destroy() { for (const c of cleanups) c(); model.releaseAll(); el.remove(); },
  };
}
