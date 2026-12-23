/** Controle de volume do sistema (botão Volume do menu). Usa o pactl via processo principal; sem ele, controla o áudio do jogo. */
import { parseVolume, parseMuted, parseSinks, type AudioSink } from "../core/audio.js";

interface AudioBridge {
  audioStatus(): Promise<{ available: boolean; vol?: string; mute?: string; sinks?: string; short?: string; def?: string }>;
  audioVolume(o: { percent: number }): Promise<{ ok: boolean; err?: string }>;
  audioMute(o: { muted: boolean | "toggle" }): Promise<{ ok: boolean; err?: string }>;
  audioOutput(o: { name: string }): Promise<{ ok: boolean; err?: string }>;
}
const bridge = (window as unknown as { gfnDesktop?: Partial<AudioBridge> }).gfnDesktop;
interface St { volume: number; muted: boolean; sinks: AudioSink[]; system: boolean }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const VOL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5h4l5-4v13l-5-4H3z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const video = () => document.getElementById("video") as HTMLVideoElement | null;

async function read(): Promise<St | null> {
  if (bridge?.audioStatus) {
    const s = await bridge.audioStatus().catch(() => null);
    const v = s?.available ? parseVolume(s.vol ?? "") : null;
    if (s && v !== null) return { volume: v, muted: parseMuted(s.mute ?? ""), sinks: parseSinks(s.sinks ?? "", s.short ?? "", s.def ?? ""), system: true };
  }
  const v = video();
  return v ? { volume: Math.round(v.volume * 100), muted: v.muted, sinks: [], system: false } : null;
}

function init() {
  const dlg = el("dialog", "wifi vol"); dlg.id = "volume";
  const card = el("div", "wf-card"); dlg.append(card);
  const head = el("header", "wf-head"); const ico = el("span", "wf-ico"); ico.innerHTML = VOL_ICON;
  const titles = el("div", "wf-titles"); titles.append(el("h3", "", "Volume"));
  const sub = el("p", "wf-state", ""); titles.append(sub);
  const x = el("button", "wf-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Fechar");
  head.append(ico, titles, x);
  const row = el("div", "vol-row");
  const minus = el("button", "wf-btn vol-step", "−"); minus.type = "button"; minus.setAttribute("aria-label", "Diminuir volume");
  const slider = el("input"); slider.type = "range"; slider.min = "0"; slider.max = "100"; slider.step = "1"; slider.setAttribute("aria-label", "Volume");
  const plus = el("button", "wf-btn vol-step", "+"); plus.type = "button"; plus.setAttribute("aria-label", "Aumentar volume");
  const pct = el("span", "vol-pct", "0%");
  row.append(minus, slider, plus, pct);
  const outs = el("ul", "wf-list"); outs.setAttribute("role", "listbox");
  const outTitle = el("p", "wf-plabel", "Saída de áudio");
  const msg = el("p", "wf-msg"); msg.hidden = true;
  const foot = el("footer", "wf-foot");
  const mute = el("button", "wf-btn", "Silenciar"); mute.type = "button";
  const close = el("button", "wf-btn", "Fechar"); close.type = "button";
  foot.append(mute, el("i", "wf-sp"), close);
  card.append(head, row, outTitle, outs, msg, foot);
  document.body.append(dlg);

  let st: St | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let hold = 0; // evita que a atualização automática brigue com o ajuste em andamento
  const say = (t: string) => { msg.textContent = t; msg.hidden = !t; msg.className = "wf-msg err"; };

  const paint = () => {
    if (!st) return;
    sub.textContent = st.system ? "Saída de áudio do sistema" : "Volume do jogo";
    if (Date.now() > hold) slider.value = String(st.volume);
    pct.textContent = st.muted ? "Mudo" : `${st.volume}%`;
    mute.textContent = st.muted ? "Ativar som" : "Silenciar";
    outs.replaceChildren(); outTitle.hidden = outs.hidden = !st.sinks.length;
    for (const s of st.sinks) {
      const li = el("li"); const b = el("button", "wf-net" + (s.current ? " use" : "")); b.type = "button"; b.setAttribute("role", "option");
      b.append(el("span", "wf-name", s.label), el("span", "wf-tag", s.current ? "Em uso" : ""));
      b.addEventListener("click", async () => {
        if (s.current) return;
        const r = await bridge?.audioOutput?.({ name: s.name }).catch(() => ({ ok: false }));
        if (!r?.ok) say("Não consegui trocar a saída de áudio."); else say("");
        await refresh();
      });
      li.append(b); outs.append(li);
    }
  };
  const refresh = async () => { st = await read(); if (!st) { say("Controle de volume indisponível."); return; } paint(); };

  let pending: ReturnType<typeof setTimeout> | undefined;
  const apply = (p: number) => {
    p = Math.max(0, Math.min(100, Math.round(p)));
    slider.value = String(p); pct.textContent = `${p}%`; hold = Date.now() + 1500;
    if (st) { st.volume = p; if (p > 0) st.muted = false; }
    clearTimeout(pending);
    pending = setTimeout(async () => {
      if (st?.system) { const r = await bridge!.audioVolume!({ percent: p }).catch(() => ({ ok: false })); if (!r.ok) say("Não consegui mudar o volume."); else if (p > 0 && bridge?.audioMute) await bridge.audioMute({ muted: false }).catch(() => undefined); }
      else { const v = video(); if (v) { v.volume = p / 100; if (p > 0) v.muted = false; } }
      void refresh();
    }, 120);
  };
  slider.addEventListener("input", () => apply(Number(slider.value)));
  minus.addEventListener("click", () => apply(Number(slider.value) - 5));
  plus.addEventListener("click", () => apply(Number(slider.value) + 5));
  mute.addEventListener("click", async () => {
    if (st?.system) await bridge!.audioMute!({ muted: "toggle" }).catch(() => undefined);
    else { const v = video(); if (v) v.muted = !v.muted; }
    await refresh();
  });
  for (const c of [close, x]) c.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => { clearInterval(timer); timer = undefined; clearTimeout(pending); say(""); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  // O menu (F1) dispara este evento; se ninguém tratar, ele cai no plano B dele.
  window.addEventListener("skypro:volume", (e) => {
    e.preventDefault();
    if (dlg.open) return;
    say(""); dlg.showModal(); slider.focus(); void refresh();
    timer = setInterval(() => void refresh(), 4000);
  });
}
init();
