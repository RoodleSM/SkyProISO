/** Gestos de trackpad (puro, sem DOM): recebe eventos de ponteiro e emite ações de mouse. */
export interface TrackpadSink {
  move(dx: number, dy: number): void;
  button(button: number, pressed: boolean): void;
  /** unidades de 120/notch, positivo = para cima */
  wheel(dx: number, dy: number): void;
}

export interface TrackpadOptions {
  sensitivity?: number;   // multiplicador do movimento
  tapMs?: number;         // duração máx. de um toque
  doubleMs?: number;      // janela para toque-e-segurar (arrastar)
  slopPx?: number;        // tolerância antes de virar movimento
  wheelFactor?: number;
}

interface Pt { x: number; y: number; sx: number; sy: number }

export const MOUSE = { left: 1, middle: 2, right: 3 } as const;

/**
 * - 1 dedo arrastando: move o cursor (relativo)
 * - toque rápido: clique esquerdo
 * - toque + segurar/arrastar logo em seguida: botão esquerdo pressionado (arrastar)
 * - toque com 2 dedos: clique direito
 * - 2 dedos arrastando: rolagem
 */
export class Trackpad {
  private pts = new Map<number, Pt>();
  private maxPts = 0;
  private moved = false;
  private downAt = 0;
  private lastTapAt = -Infinity;
  private dragging = false;
  private remX = 0;
  private remY = 0;
  private wheelRem = 0;
  readonly o: Required<TrackpadOptions>;

  constructor(private sink: TrackpadSink, o: TrackpadOptions = {}) {
    this.o = { sensitivity: 1.6, tapMs: 260, doubleMs: 320, slopPx: 8, wheelFactor: 6, ...o };
  }

  set sensitivity(v: number) { this.o.sensitivity = v; }

  down(id: number, x: number, y: number, t: number) {
    this.pts.set(id, { x, y, sx: x, sy: y });
    this.maxPts = Math.max(this.maxPts, this.pts.size);
    if (this.pts.size === 1) {
      this.moved = false; this.downAt = t; this.remX = this.remY = 0;
      if (t - this.lastTapAt <= this.o.doubleMs) { this.dragging = true; this.sink.button(MOUSE.left, true); }
    } else if (this.pts.size === 2) {
      if (this.dragging) { this.dragging = false; this.sink.button(MOUSE.left, false); }
      this.moved = false; this.downAt = t; this.wheelRem = 0;
    }
  }

  move(id: number, x: number, y: number) {
    const p = this.pts.get(id);
    if (!p) return;
    const dx = x - p.x, dy = y - p.y;
    p.x = x; p.y = y;
    if (!this.moved && Math.hypot(x - p.sx, y - p.sy) < this.o.slopPx) return;
    this.moved = true;
    if (this.pts.size === 1) {
      this.remX += dx * this.o.sensitivity; this.remY += dy * this.o.sensitivity;
      const ix = Math.trunc(this.remX), iy = Math.trunc(this.remY);
      this.remX -= ix; this.remY -= iy;
      if (ix || iy) this.sink.move(ix, iy);
    } else if (this.pts.size === 2) {
      // movimento médio dos dois dedos; rolagem "natural" (dedo desce → conteúdo desce → roda para cima)
      this.wheelRem += (dy / 2) * this.o.wheelFactor;
      const w = Math.trunc(this.wheelRem);
      this.wheelRem -= w;
      if (w) this.sink.wheel(0, w);
    }
  }

  up(id: number, t: number) {
    if (!this.pts.delete(id)) return;
    if (this.pts.size > 0) return;
    const quick = t - this.downAt <= this.o.tapMs && !this.moved;
    if (this.dragging) {
      this.dragging = false;
      this.sink.button(MOUSE.left, false);
      this.lastTapAt = -Infinity;
    } else if (quick && this.maxPts === 1) {
      this.sink.button(MOUSE.left, true); this.sink.button(MOUSE.left, false);
      this.lastTapAt = t;
    } else if (quick && this.maxPts === 2) {
      this.sink.button(MOUSE.right, true); this.sink.button(MOUSE.right, false);
    }
    this.maxPts = 0; this.moved = false;
  }

  /** Solta tudo (perda de foco, troca de modo, cancelamento do sistema). */
  cancel() {
    if (this.dragging) this.sink.button(MOUSE.left, false);
    this.pts.clear(); this.dragging = false; this.maxPts = 0; this.moved = false;
  }
}

/** Liga um Trackpad aos eventos de ponteiro (somente toque) de um elemento. */
export function attachTrackpad(el: HTMLElement, tp: Trackpad): () => void {
  const isTouch = (e: PointerEvent) => e.pointerType === "touch";
  const down = (e: PointerEvent) => { if (!isTouch(e)) return; e.preventDefault(); el.setPointerCapture(e.pointerId); tp.down(e.pointerId, e.clientX, e.clientY, e.timeStamp); };
  const move = (e: PointerEvent) => { if (isTouch(e)) { e.preventDefault(); tp.move(e.pointerId, e.clientX, e.clientY); } };
  const up = (e: PointerEvent) => { if (isTouch(e)) tp.up(e.pointerId, e.timeStamp); };
  const cancel = () => tp.cancel();
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", cancel);
  return () => {
    el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", cancel);
    tp.cancel();
  };
}
