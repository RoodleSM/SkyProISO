/** Tela inicial nova (abas Jogos/Mídia). Só interface: biblioteca, sessão, loja e apps vêm do renderer. */
import type { Game } from "./../core/api.js";

export interface HomeDeps {
  signedIn(): boolean; library(): Promise<Game[]>; store(): Promise<Game[]>; recents(): Game[];
  play(g: Game): void; page(p: "lib" | "store" | "acc"): void; menu(): void;
  avatar(): { src?: string; name: string }; remote(): string | undefined;
}
interface Desk {
  homeInfo?(): Promise<{ apps: string[]; disk?: { total: number; free: number; live: boolean } }>;
  steamPrices?(o: { ids: string[] }): Promise<Record<string, string>>;
  launchApp?(o: { name: string }): Promise<{ ok: boolean }>;
}
const desk = () => (window as unknown as { gfnDesktop?: Desk }).gfnDesktop;
const APPS: Record<string, [string, string]> = {
  browser: ["Navegador", "🌐"], discord: ["Discord (web)", "💬"], spotify: ["Spotify", "🎵"],
  obs: ["OBS Studio", "⏺"], installer: ["Instalar no PC", "⬇"],
};
const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, cls = "", text = "") => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
const btn = (cls: string, label: string, run: () => void) => { const b = el("button", cls) as HTMLButtonElement; b.type = "button"; b.title = label; b.setAttribute("aria-label", label); b.onclick = run; return b; };
const steamId = (g: Game) => /\/apps\/(\d+)\//.exec(g.imageUrl ?? "")?.[1];
const wide = (g: Game) => (steamId(g) ? g.imageUrl!.replace(/library_600x900(_2x)?/, "header") : g.imageUrl);
function cover(box: HTMLElement, g: Game, url = g.imageUrl) {
  const name = el("span", "nh-name", g.title); box.append(name);
  if (!url) return;
  const i = document.createElement("img"); i.alt = ""; i.referrerPolicy = "no-referrer"; i.src = url;
  i.onload = () => name.remove(); i.onerror = () => i.remove(); box.prepend(i);
}

export function createHome(d: HomeDeps) {
  let seq = 0;
  const fail = (box: HTMLElement, msg: string) => box.replaceChildren(el("p", "nh-msg", msg));

  function openGame(g: Game, price: string) {
    const dlg = el("dialog", "nh-game") as HTMLDialogElement;
    const art = el("div", "nh-gart"); cover(art, g, wide(g));
    const row = el("div", "nh-grow");
    const play = btn("nh-play", "Jogar", () => { dlg.close(); d.play(g); }); play.textContent = "Jogar";
    const close = btn("nh-pill", "Voltar", () => dlg.close()); close.textContent = "Voltar";
    row.append(play, close);
    dlg.append(art, el("h2", "", g.title), el("p", "", [g.store !== "Unknown" ? g.store : "", ...(g.genres ?? []).slice(0, 4)].filter(Boolean).join(", ")), el("p", "nh-price", price), row);
    dlg.onclose = () => dlg.remove(); document.body.append(dlg); dlg.showModal(); play.focus();
  }

  async function games(n: number) {
    const row = $("nh-games");
    if (!d.signedIn()) { const b = btn("nh-enter", "Entrar", () => d.page("acc")); b.textContent = "Entrar para ver seus jogos"; row.replaceChildren(b); return; }
    try {
      const list = await d.library(); if (n !== seq) return;
      const order = d.recents().map((g) => g.id);
      const rank = (g: Game) => (order.indexOf(g.id) + 1) || 999;
      row.replaceChildren(...[...list].sort((a, b) => rank(a) - rank(b)).map((g) => { const b = btn("nh-tile", g.title, () => d.play(g)); cover(b, g); return b; }));
      if (!list.length) fail(row, "Biblioteca vazia.");
    } catch { if (n === seq) fail(row, "Não foi possível carregar a biblioteca."); }
  }

  async function store(n: number) {
    const box = $("nh-store");
    try {
      const list = (await d.store()).slice(0, 3); if (n !== seq) return;
      const ids = list.map(steamId).filter((x): x is string => !!x);
      const prices: Record<string, string> = (await desk()?.steamPrices?.({ ids }).catch(() => ({}))) ?? {};
      if (n !== seq) return;
      box.replaceChildren(...list.map((g) => {
        const price = prices[steamId(g) ?? ""] ?? (g.free ? "Grátis" : "Preço indisponível");
        const b = btn("nh-card", `${g.title}: ${price}`, () => openGame(g, price)); cover(b, g, wide(g)); b.append(el("span", "nh-tag", price)); return b;
      }));
    } catch { if (n === seq) fail(box, "Loja indisponível sem conexão."); }
  }

  async function system(n: number) {
    const info = await desk()?.homeInfo?.().catch(() => undefined); if (n !== seq) return;
    const apps = info?.apps ?? [];
    $("nh-apps").replaceChildren(...apps.filter((a) => APPS[a]).map((a) => {
      const [label, icon] = APPS[a];
      const b = btn("nh-card nh-app", label, () => void desk()?.launchApp?.({ name: a }));
      b.append(el("i", "", icon), el("b", "", label)); return b;
    }));
    if (!apps.length) fail($("nh-apps"), "Nenhum aplicativo instalado foi encontrado.");
    const disk = info?.disk, gb = (v: number) => Math.round(v / 1e9);
    $("nh-disk-t").textContent = disk?.live ? "Espaço do modo ao vivo (RAM)" : "Armazenamento do console";
    $("nh-disk-s").textContent = disk ? `${gb(disk.total - disk.free)} GB / ${gb(disk.total)} GB` : "Indisponível aqui";
    $("nh-bar").style.width = disk ? `${(100 * (disk.total - disk.free)) / disk.total}%` : "0";
    const notes: string[] = [];
    if (!navigator.onLine) notes.push("Sem conexão com a internet.");
    if (!d.signedIn()) notes.push("Entre na conta NVIDIA para jogar.");
    if (d.remote()) notes.push(`${d.remote()} está aberto na nuvem.`);
    if (disk && disk.free < disk.total * 0.1) notes.push("Pouco espaço livre.");
    $("nh-note-s").textContent = notes.length ? `${notes.length} ${notes.length === 1 ? "nova" : "novas"}` : "Nenhuma";
    $("nh-note").onclick = () => { $("nh-notes").textContent = notes.join("\n") || "Tudo em dia."; $("nh-notes").hidden = !$("nh-notes").hidden; };
  }

  function tab(media: boolean) {
    $("nh").classList.toggle("media", media);
    $("nh-t-games").classList.toggle("on", !media); $("nh-t-media").classList.toggle("on", media);
  }
  function render() {
    const n = ++seq;
    const a = d.avatar(), av = $("nh-user");
    av.replaceChildren(a.src ? Object.assign(document.createElement("img"), { src: a.src, alt: "", referrerPolicy: "no-referrer" }) : el("span", "", a.name.slice(0, 1).toUpperCase()));
    void games(n); void store(n); void system(n);
  }
  const clock = () => { $("nh-clock").textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
  clock(); setInterval(clock, 5000);
  const fit = () => $("nh-stage").style.setProperty("--s", String(Math.min(innerWidth / 1672, innerHeight / 941)));
  fit(); addEventListener("resize", fit);
  $("nh-t-games").onclick = () => tab(false); $("nh-t-media").onclick = () => tab(true);
  $("nh-search").onclick = () => { d.page("store"); $("search").focus(); };
  $("nh-cfg").onclick = () => $("btn-settings").click();
  $("nh-user").onclick = () => d.page("acc");
  $("nh-self").onclick = () => tab(false);
  $("nh-all").onclick = () => d.page("lib");
  $("nh-pad").onclick = () => $("btn-bt")?.click();
  $("nh-more").onclick = () => d.page("store");
  $("nh-dots").onclick = () => d.menu();
  $("nh-now").onclick = () => { const g = d.recents()[0]; if (g) d.play(g); else d.page("lib"); };
  return { render };
}

/** Setas do teclado e controle: move o foco para o item mais próximo naquela direção. */
export function spatialNav(back: () => void) {
  const root = () => document.querySelector<HTMLElement>("dialog[open]") ?? document.querySelector<HTMLElement>(".view:not([hidden])")!;
  const busy = () => root().id === "view-stream" || !$("qm").hidden;
  function move(dx: number, dy: number) {
    const all = [...root().querySelectorAll<HTMLElement>("button,input,select,[tabindex]")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !(e as HTMLButtonElement).disabled);
    const cur = document.activeElement as HTMLElement;
    if (!all.includes(cur)) { all[0]?.focus(); return; }
    const c = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const [x, y] = c(cur);
    let best: HTMLElement | undefined, score = Infinity;
    for (const e of all) {
      const [ex, ey] = c(e), along = (ex - x) * dx + (ey - y) * dy, side = Math.abs((ex - x) * dy) + Math.abs((ey - y) * dx);
      if (e !== cur && along > 4 && along + side * 3 < score) { best = e; score = along + side * 3; }
    }
    best?.focus(); best?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  const DIR: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  addEventListener("keydown", (e) => {
    if (busy() || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
    if (DIR[e.key]) { e.preventDefault(); e.stopImmediatePropagation(); move(...DIR[e.key]); }
  }, true);
  let held = "";
  setInterval(() => {
    const p = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
    const on = (i: number) => !!p?.buttons[i]?.pressed, ax = p?.axes[0] ?? 0, ay = p?.axes[1] ?? 0;
    const k = on(14) || ax < -0.6 ? "ArrowLeft" : on(15) || ax > 0.6 ? "ArrowRight" : on(12) || ay < -0.6 ? "ArrowUp" : on(13) || ay > 0.6 ? "ArrowDown" : on(0) ? "A" : on(1) ? "B" : "";
    if (k !== held && k && !busy() && document.hasFocus()) {
      if (DIR[k]) move(...DIR[k]);
      else if (k === "A") (document.activeElement as HTMLElement)?.click();
      else { const dl = document.querySelector<HTMLDialogElement>("dialog[open]"); if (dl) dl.close(); else back(); }
    }
    held = k;
  }, 90);
}
