/**
 * Menu rápido (F1 / botão Guide), no layout do PS5: fundo com a arte do jogo, relógio, cinco cartões
 * (jogo, conquistas + temporizador, notificações, amigos, acessórios) e barra de 10 ícones embaixo.
 * Funciona dentro e fora do jogo e em navegador comum (só usa DOM, teclado, mouse, toque e Gamepad API).
 * Só desenha; o que cada botão faz vem de quem chama (`build`).
 */
export interface QmPanel {
  cls: string;
  /** "div": o cartão é um contêiner e cada <button> dentro dele vira um item navegável (ex.: controles de música). */
  tag?: "button" | "div";
  /** Preenche o cartão (ícone, textos...). */
  fill(card: HTMLElement): void;
  /** Chamado a cada segundo com o menu aberto (ex.: temporizador). */
  tick?(card: HTMLElement): void;
  run?(): void;
}
export interface QmItem {
  label: string; icon: string; run(): void;
  danger?: boolean; active?: boolean;
  dot?: "alert" | "online"; avatar?: { src?: string; c1: string; c2: string };
  /** Pede um segundo toque antes de executar (ex.: encerrar jogo). */
  confirm?: string;
  /** Fecha o menu antes de executar (padrão: sim). */
  keepOpen?: boolean;
}
export interface QmContent { bg?: string; panels: QmPanel[]; items: QmItem[] }

export interface QuickMenu { open(): void; close(): void; toggle(): void; readonly isOpen: boolean }

export const qmEl = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const el = qmEl;
const clockText = () => new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });

export function createQuickMenu(root: HTMLElement, build: () => QmContent, hooks: { onOpen?(): void; onClose?(): void; canOpen?(): boolean } = {}): QuickMenu {
  let isOpen = false;
  let rows: HTMLButtonElement[][] = [];
  let pos = { r: 0, c: 0 };
  let raf = 0;
  let armed: { btn: HTMLButtonElement; timer: number } | undefined;
  let ticks: Array<() => void> = [];

  const disarm = () => {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed.btn.classList.remove("armed");
    const l = armed.btn.querySelector(".qm-lbl"); if (l) l.textContent = armed.btn.dataset.label ?? "";
    armed = undefined;
  };

  const focusAt = (r: number, c: number) => {
    if (!rows.length) return;
    r = Math.min(rows.length - 1, Math.max(0, r));
    c = Math.min(rows[r].length - 1, Math.max(0, c));
    pos = { r, c };
    rows[r][c]?.focus({ preventScroll: false });
    rows[r][c]?.scrollIntoView({ block: "nearest", inline: "center" });
  };

  const move = (dr: number, dc: number) => {
    disarm();
    if (dr) {
      const nr = Math.min(rows.length - 1, Math.max(0, pos.r + dr));
      focusAt(nr, Math.min(pos.c, rows[nr].length - 1));
    } else focusAt(pos.r, pos.c + dc);
  };

  function render() {
    const { bg, panels, items } = build();
    rows = []; ticks = [];
    root.replaceChildren();
    const bgBox = el("div", "qm-bg");
    if (bg) { const img = el("img"); img.alt = ""; img.referrerPolicy = "no-referrer"; img.src = bg; img.addEventListener("error", () => img.remove()); bgBox.append(img); }
    root.append(bgBox, el("div", "qm-veil"), el("div", "qm-clock", clockText()));
    const cardsBox = el("div", "qm-cards");
    const cardRow: HTMLButtonElement[] = [];
    for (const p of panels) {
      const isBox = p.tag === "div";
      const card = isBox ? el("div", `qm-card ${p.cls}`) : el("button", `qm-card ${p.cls}`);
      if (card instanceof HTMLButtonElement) card.type = "button";
      p.fill(card);
      if (p.tick) { const t = p.tick; t(card); ticks.push(() => t(card)); }
      if (isBox) {
        for (const b of Array.from(card.querySelectorAll<HTMLButtonElement>("button"))) {
          b.addEventListener("focus", () => { pos = { r: 0, c: cardRow.indexOf(b) }; });
          cardRow.push(b);
        }
      } else {
        const btn = card as HTMLButtonElement;
        btn.addEventListener("click", () => { if (p.run) { close(); p.run(); } });
        btn.addEventListener("focus", () => { pos = { r: 0, c: cardRow.indexOf(btn) }; });
        cardRow.push(btn);
      }
      cardsBox.append(card);
    }
    const bar = el("div", "qm-bar");
    const itemRow: HTMLButtonElement[] = [];
    for (const it of items) {
      const b = el("button", `qm-item${it.danger ? " danger" : ""}${it.active ? " active" : ""}`);
      b.type = "button"; b.setAttribute("aria-label", it.label); b.dataset.label = it.label;
      const ic = el("span", "qm-ic");
      if (it.avatar) {
        ic.classList.add("qm-av");
        ic.style.background = `linear-gradient(135deg, ${it.avatar.c1}, ${it.avatar.c2})`;
        if (it.avatar.src) { const im = el("img"); im.alt = ""; im.src = it.avatar.src; ic.append(im); } else ic.innerHTML = it.icon;
      } else ic.innerHTML = it.icon;
      if (it.dot) ic.append(el("i", `qm-dot ${it.dot}`));
      b.append(ic, el("span", "qm-lbl", it.label), el("span", "qm-under"));
      b.addEventListener("click", () => {
        if (it.confirm && armed?.btn !== b) {
          disarm();
          b.classList.add("armed");
          const l = b.querySelector(".qm-lbl"); if (l) l.textContent = it.confirm;
          armed = { btn: b, timer: window.setTimeout(disarm, 4000) };
          return;
        }
        disarm();
        if (!it.keepOpen) close();
        it.run();
      });
      b.addEventListener("focus", () => { const r = rows.findIndex((row) => row.includes(b)); if (r >= 0) pos = { r, c: rows[r].indexOf(b) }; });
      bar.append(b); itemRow.push(b);
    }
    rows.push(cardRow, itemRow);
    root.append(cardsBox, bar, el("div", "qm-hint", "← → ↑ ↓ navegar  ·  Enter escolher  ·  Esc ou F1 fechar  ·  menu v2"));
    focusAt(0, 0);
  }

  // ---------- teclado: registrado em captura, antes do repasse de teclas ao jogo ----------
  window.addEventListener("keydown", (e) => {
    if (e.code === "F1") {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) toggle();
      return;
    }
    if (!isOpen) return;
    // Menu aberto: nenhuma tecla chega ao jogo.
    switch (e.code) {
      case "Escape": e.preventDefault(); e.stopImmediatePropagation(); close(); return;
      case "ArrowLeft": move(0, -1); break;
      case "ArrowRight": move(0, 1); break;
      case "ArrowUp": move(-1, 0); break;
      case "ArrowDown": move(1, 0); break;
      case "Enter": case "NumpadEnter": case "Space": // o botão focado reage ao clique nativo
        e.stopImmediatePropagation(); return;
      default: e.stopImmediatePropagation(); return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  // ---------- controle: direcional/analógico, A confirma, B fecha ----------
  const prev = new Map<string, boolean>();
  let nextRepeat = 0;
  const pollPad = () => {
    if (!isOpen) return;
    const pads = [...(navigator.getGamepads?.() ?? [])].filter((p): p is Gamepad => !!p && p.mapping === "standard");
    const down = (name: string, v: boolean) => { const was = prev.get(name) ?? false; prev.set(name, v); return v && !was; };
    const now = performance.now();
    let l = false, r = false, u = false, d = false, a = false, b = false;
    for (const p of pads) {
      const bt = (i: number) => !!p.buttons[i]?.pressed;
      l ||= bt(14) || p.axes[0] < -0.6; r ||= bt(15) || p.axes[0] > 0.6;
      u ||= bt(12) || p.axes[1] < -0.6; d ||= bt(13) || p.axes[1] > 0.6;
      a ||= bt(0); b ||= bt(1);
    }
    const dir = l || r || u || d;
    if (dir && now >= nextRepeat) { move(u ? -1 : d ? 1 : 0, l ? -1 : r ? 1 : 0); nextRepeat = now + (prev.get("dir") ? 170 : 350); } else if (!dir) nextRepeat = 0;
    prev.set("dir", dir);
    if (down("a", a)) (document.activeElement as HTMLElement | null)?.click();
    if (down("b", b)) close();
    raf = requestAnimationFrame(pollPad);
  };

  function open() {
    if (isOpen || hooks.canOpen?.() === false) return;
    isOpen = true;
    prev.clear();
    // Segura A/B que já estavam apertados ao abrir (evita confirmar sem querer).
    for (const p of navigator.getGamepads?.() ?? []) if (p) { if (p.buttons[0]?.pressed) prev.set("a", true); if (p.buttons[1]?.pressed) prev.set("b", true); }
    render();
    root.hidden = false;
    root.classList.remove("closing");
    hooks.onOpen?.();
    raf = requestAnimationFrame(pollPad);
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    disarm();
    cancelAnimationFrame(raf);
    root.classList.add("closing");
    window.setTimeout(() => { if (!isOpen) { root.hidden = true; root.classList.remove("closing"); root.replaceChildren(); } }, 180);
    (document.activeElement as HTMLElement | null)?.blur?.();
    hooks.onClose?.();
  }
  function toggle() { isOpen ? close() : open(); }

  root.addEventListener("click", (e) => { if (e.target === root) close(); });
  setInterval(() => { if (!isOpen) return; const c = root.querySelector(".qm-clock"); if (c) c.textContent = clockText(); for (const t of ticks) t(); }, 1000);

  return { open, close, toggle, get isOpen() { return isOpen; } };
}

export const QM_ICONS = {
  rec: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.500" fill="currentColor"/></svg>',
  mprev: '<svg viewBox="0 0 24 24"><path d="M6 5v14M19 5.500v13L9 12z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mnext: '<svg viewBox="0 0 24 24"><path d="M18 5v14M5 5.500v13L15 12z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mplay: '<svg viewBox="0 0 24 24"><path d="M7 4.500v15L20 12z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  mpause: '<svg viewBox="0 0 24 24"><rect x="6" y="4.500" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.500" width="4" height="15" rx="1" fill="currentColor"/></svg>',
  apps: '<svg viewBox="0 0 24 24"><rect x="3" y="9" width="14" height="11" rx="2.200" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 6h14v11M10 3h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-6 6v4l-2 3.500h16L18 13V9a6 6 0 0 0-6-6z" fill="currentColor"/><path d="M9.500 19.500a2.600 2.600 0 0 0 5 0z" fill="currentColor"/></svg>',
  friends: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.200" fill="currentColor"/><circle cx="5.500" cy="10" r="2.400" fill="currentColor"/><circle cx="18.500" cy="10" r="2.400" fill="currentColor"/><path d="M6.500 20c.3-3.600 2.600-5.500 5.500-5.500s5.200 1.900 5.500 5.500zM1.500 18c.2-2.400 1.800-3.800 4-3.800.9 0 1.600.2 2.200.6-1.200 1-1.900 2.200-2.200 3.200zM22.500 18c-.2-2.400-1.800-3.800-4-3.800-.9 0-1.600.2-2.200.6 1.200 1 1.900 2.200 2.200 3.200z" fill="currentColor"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linejoin="round"/><circle cx="6.500" cy="18" r="3" fill="currentColor"/><circle cx="17.500" cy="16" r="3" fill="currentColor"/></svg>',
  volume: '<svg viewBox="0 0 24 24"><path d="M3 9.500h4l5-4v13l-5-4H3z" fill="currentColor"/><path d="M15.500 8.500a5 5 0 0 1 0 7M18 6a8.500 8.500 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M7 3h10v6a5 5 0 0 1-10 0z" fill="currentColor"/><path d="M7 5H3.500c0 3 1.200 4.800 3.700 5M17 5h3.500c0 3-1.200 4.800-3.700 5M12 14v4M8 21h8M9 18h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  headset: '<svg viewBox="0 0 48 48"><path d="M8 28v-6a16 16 0 0 1 32 0v6" fill="none" stroke="currentColor" stroke-width="3.500" stroke-linecap="round"/><rect x="5" y="26" width="9" height="15" rx="4" fill="currentColor"/><rect x="34" y="26" width="9" height="15" rx="4" fill="currentColor"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M12 3.2 2.5 11.6c-.5.4-.2 1.2.4 1.2H5V20c0 .6.4 1 1 1h4v-5.5h4V21h4c.6 0 1-.4 1-1v-7.2h2.1c.6 0 .9-.8.4-1.2z" fill="currentColor"/></svg>',
  lib: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2.2" fill="currentColor"/><rect x="13" y="3" width="8" height="8" rx="2.2" fill="currentColor"/><rect x="3" y="13" width="8" height="8" rx="2.2" fill="currentColor"/><rect x="13" y="13" width="8" height="8" rx="2.2" fill="currentColor"/></svg>',
  store: '<svg viewBox="0 0 24 24"><path d="M5.2 8h13.6c.6 0 1.1.5 1.1 1.1l-.8 10.5c-.1.8-.7 1.4-1.5 1.4H6.4c-.8 0-1.4-.6-1.5-1.4L4.1 9.1C4.1 8.5 4.6 8 5.2 8z" fill="currentColor"/><path d="M8.5 8V7a3.5 3.5 0 0 1 7 0v1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 21c.6-4.2 3.6-6.5 8-6.5s7.4 2.300 8 6.500z" fill="currentColor"/></svg>',
  wifi: '<svg viewBox="0 0 24 24"><path d="M2 8.8a15 15 0 0 1 20 0M5 12.3a10.5 10.5 0 0 1 14 0M8.2 15.7a6 6 0 0 1 7.6 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/></svg>',
  bt: '<svg viewBox="0 0 24 24"><path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  browser: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 12h17M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.6-4-9s1.4-6.6 4-9z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.8v3M12 18.200v3M2.800 12h3M18.200 12h3M5.500 5.500l2.100 2.100M16.400 16.400l2.100 2.100M18.500 5.500l-2.100 2.100M7.600 16.400l-2.100 2.100" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  minimize: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2.400" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7.500 4.800v14.400L19.500 12z" fill="currentColor"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><rect x="2.500" y="6" width="19" height="12" rx="2.400" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6.500 10h1M10.500 10h1M14.500 10h1M17.500 10h0M7 14h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  stats: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-8M21 20H3" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>',
  pad: '<svg viewBox="0 0 24 24"><path d="M7 7h10c2.400 0 3.600 1.600 4.200 4.600l.6 3.400c.3 2-.7 3.400-2.400 3.400-1 0-1.800-.5-2.500-1.500L16 15.500H8l-.9 1.400c-.7 1-1.500 1.500-2.500 1.500-1.700 0-2.700-1.400-2.400-3.400l.6-3.400C3.400 8.600 4.600 7 7 7z" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="5.500" y="5.500" width="13" height="13" rx="2.400" fill="currentColor"/></svg>',
  power: '<svg viewBox="0 0 24 24"><path d="M12 3v8.500M6.800 6.500a8 8 0 1 0 10.400 0" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>',
};
