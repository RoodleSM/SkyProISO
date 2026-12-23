// Animações de navegação e "modo gelatina". Nada aqui toca o DOM ao ser importado (os testes rodam no Node).
// Regras: estilos só via CSSOM (a CSP bloqueia style="" no HTML); as animações em si ficam no styles.css.
import type { UiPrefs } from "./prefs.js";

export type MotionPrefs = Pick<UiPrefs, "anim" | "jelly">;

const root = () => document.documentElement;
/** Transições de tela, indicador deslizante, entrada dos cartões. */
export const animOn = () => root().dataset.anim === "on";
/** Modo gelatina: tudo elástico (estica, quica, balança). */
export const jellyOn = () => root().dataset.jelly === "on";
/** Alguma animação ligada (menus e janelas animam se qualquer um dos dois estiver ligado). */
export const motionOn = () => animOn() || jellyOn();

export function applyMotion(p: MotionPrefs) {
  root().dataset.anim = p.anim ? "on" : "off";
  root().dataset.jelly = p.jelly ? "on" : "off";
}

// ---------- partes puras ----------

/** Um passo da mola amortecida (por quadro): posição x puxada de volta a 0 com oscilação. */
export function springStep(s: { x: number; v: number }, k = 0.12, c = 0.18) {
  s.v += -k * s.x - c * s.v;
  s.x += s.v;
  return s;
}

/** Empurrão que a rolagem dá na mola: o conteúdo "fica para trás" (sentido oposto ao movimento), limitado. */
export function scrollKick(x: number, delta: number, max = 16, gain = 0.6) {
  return Math.max(-max, Math.min(max, x + delta * gain));
}

/** Gelatina "gooey": a borda da frente anda primeiro e a de trás vem esticando. Devolve qual propriedade é qual. */
export function gooeyEdges(axis: "x" | "y", forward: boolean) {
  const [a, b] = axis === "x" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  return forward ? { lead: b, trail: a } : { lead: a, trail: b };
}

/** Quanto cada item da lista acompanha a mola: os de baixo se deslocam mais, e a lista "se estica". */
export const wave = (i: number, n: number) => 0.45 + (0.55 * i) / Math.max(1, n - 1);

const SPRING = "cubic-bezier(.34,1.56,.64,1)";
const SPRING_SOFT = "cubic-bezier(.3,1.25,.5,1)";
const EASE = "cubic-bezier(.16,1,.3,1)";

// ---------- indicador deslizante (aba ativa) ----------

/** Posiciona `ind` sob `target` dentro de `box`. Com `animate`, a pílula desliza (e, na gelatina, estica ao andar). */
export function placeIndicator(ind: HTMLElement, box: HTMLElement, target: HTMLElement, axis: "x" | "y", animate: boolean, forward: boolean) {
  const x = axis === "x";
  const size = x ? target.offsetWidth : target.offsetHeight;
  if (!size) return;                                   // contêiner escondido: tenta de novo quando aparecer
  const start = x ? target.offsetLeft : target.offsetTop;
  const total = x ? box.clientWidth : box.clientHeight;
  const [a, b] = x ? (["left", "right"] as const) : (["top", "bottom"] as const);
  const go = animate && motionOn() && ind.classList.contains("ready");
  if (go) {
    const e = gooeyEdges(axis, forward);
    ind.style.transition = jellyOn()
      ? `${e.lead} .38s ${SPRING}, ${e.trail} .58s .05s ${SPRING_SOFT}`
      : `${a} .34s ${EASE}, ${b} .34s ${EASE}`;
  } else {
    ind.style.transition = "none";
  }
  ind.style.setProperty(a, `${start}px`);
  ind.style.setProperty(b, `${total - start - size}px`);
  if (!go) { void ind.offsetWidth; ind.style.transition = ""; }
  ind.classList.add("ready");
}

// ---------- entrada escalonada ----------

/** Cartões entram um depois do outro (só os primeiros). Os nós devem ser recém-criados. */
export function stagger(els: Iterable<Element>, max = 14) {
  let i = 0;
  for (const el of els) {
    if (i > max) break;
    (el as HTMLElement).style.setProperty("--i", String(i++));
    el.classList.add("pop");
  }
}

/** Reinicia uma animação de entrada de página/tela. */
export function replay(el: HTMLElement, cls: string, ms = 800) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), ms);
}

// ---------- mostrar/esconder com animação ----------

const timers = new WeakMap<HTMLElement, number>();
export const isShown = (el: HTMLElement) => !el.hidden && !el.classList.contains("closing");

export function setShown(el: HTMLElement, shown: boolean) {
  window.clearTimeout(timers.get(el));
  if (shown) { el.classList.remove("closing"); el.hidden = false; return; }
  if (el.hidden) return;
  if (!motionOn()) { el.hidden = true; return; }
  el.classList.add("closing");
  timers.set(el, window.setTimeout(() => { el.hidden = true; el.classList.remove("closing"); }, jellyOn() ? 260 : 170));
}

/** Fecha um <dialog> com animação de saída (a abertura é só CSS). */
export function closeDialog(d: HTMLDialogElement, value?: string) {
  if (!d.open || d.classList.contains("closing")) return;
  if (!motionOn()) { d.close(value); return; }
  d.classList.add("closing");
  window.setTimeout(() => { d.classList.remove("closing"); d.close(value); }, jellyOn() ? 320 : 200);
}

// ---------- gelatina: toque que amassa, soltar que balança ----------

const PRESS = "button, .sw";
const SKIP = "#vpad-root, #kb-root, #touch-surface, .vpad, .vkb";
const ROWS = ".srow, .opt";

export function wobble(el: Element) {
  el.classList.remove("jwob");
  void (el as HTMLElement).offsetWidth;
  el.classList.add("jwob");
  window.setTimeout(() => el.classList.remove("jwob"), 760);
}

/** Delegação global: no modo gelatina, botões e chaves amassam ao tocar e balançam ao soltar; linhas balançam ao mudar. */
export function attachJelly() {
  const pressed = new Set<Element>();
  document.addEventListener("pointerdown", (e) => {
    if (!jellyOn()) return;
    const t = e.target as Element | null;
    const el = t?.closest?.(PRESS);
    if (!el || el.closest(SKIP) || (el as HTMLButtonElement).disabled) return;
    el.classList.add("jpress");
    pressed.add(el);
  }, { passive: true });
  const release = () => {
    for (const el of pressed) { el.classList.remove("jpress"); if (jellyOn()) wobble(el); }
    pressed.clear();
  };
  document.addEventListener("pointerup", release, { passive: true });
  document.addEventListener("pointercancel", release, { passive: true });
  document.addEventListener("change", (e) => {
    if (!jellyOn()) return;
    const row = (e.target as Element | null)?.closest?.(ROWS);
    if (row && !row.closest(SKIP)) wobble(row);
  }, { passive: true });
}

/** Rolagem com gelatina: os itens ficam para trás e balançam até assentar (mola). */
export function attachJellyScroll(scroller: HTMLElement, items: () => HTMLElement[]) {
  let last = scroller.scrollTop;
  const s = { x: 0, v: 0 };
  let raf = 0;
  const tick = () => {
    raf = 0;
    springStep(s);
    const list = items();
    list.forEach((el, i) => { el.style.transform = `translateY(${(s.x * wave(i, list.length)).toFixed(2)}px)`; });
    if (Math.abs(s.x) > 0.05 || Math.abs(s.v) > 0.05) raf = requestAnimationFrame(tick);
    else { s.x = s.v = 0; list.forEach((el) => (el.style.transform = "")); }
  };
  scroller.addEventListener("scroll", () => {
    const d = scroller.scrollTop - last;
    last = scroller.scrollTop;
    if (!d || !jellyOn()) return;
    s.x = scrollKick(s.x, d);
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
}
