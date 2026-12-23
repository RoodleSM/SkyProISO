/** Tela gráfica de Bluetooth (SkyOS): parear e conectar controles, teclados, mouses e fones sem usar o terminal. */
import { buildDevices, parseController, parseDevices, friendlyBtError, KIND_LABEL, type BtController, type BtDevice, type BtKind } from "../core/bluetooth.js";

type Res = { ok: boolean; err: string };
interface BtBridge {
  btStatus(): Promise<{ available: boolean; show?: string }>;
  btPower(o: { on: boolean }): Promise<Res>;
  btScan(o: { discover?: boolean }): Promise<{ ok: boolean; devices: string; infos: Record<string, string> }>;
  btConnect(o: { mac: string }): Promise<Res>;
  btDisconnect(o: { mac: string }): Promise<Res>;
  btRemove(o: { mac: string }): Promise<Res>;
  btPair(o: { mac: string }): Promise<Res>;
  on(event: string, cb: (data: any) => void): () => void;
}
const bridge = (window as unknown as { gfnDesktop?: BtBridge }).gfnDesktop;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const BT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const KIND_ICON: Record<BtKind, string> = {
  gamepad: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10c2.4 0 3.6 1.6 4.2 4.6l.6 3.4c.3 2-.7 3.4-2.4 3.4-1 0-1.8-.5-2.5-1.5L16 15.5H8l-.9 1.4c-.7 1-1.5 1.5-2.5 1.5-1.7 0-2.7-1.4-2.4-3.4l.6-3.4C3.4 8.6 4.6 7 7 7z" fill="currentColor"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7 14h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  mouse: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="3" width="11" height="18" rx="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3" fill="none" stroke="currentColor" stroke-width="2"/><rect x="2.5" y="14" width="4.5" height="7" rx="2" fill="currentColor"/><rect x="17" y="14" width="4.5" height="7" rx="2" fill="currentColor"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M11 18.5h2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  other: BT_ICON,
};

async function init() {
  if (!bridge) return;
  const br: BtBridge = bridge;
  // O bluetoothd pode demorar uns segundos para subir: tenta algumas vezes antes de desistir.
  let ctl: BtController | null = null;
  for (let i = 0; i < 4 && !ctl?.present; i++) {
    const s = await br.btStatus().catch(() => ({ available: false } as { available: boolean; show?: string }));
    if (!s.available) return; // sem BlueZ (Windows, ou Linux sem bluetoothctl): não mostra nada
    ctl = parseController(s.show ?? "");
    if (!ctl.present) await new Promise((r) => setTimeout(r, 4000));
  }
  if (!ctl?.present) return; // sem adaptador Bluetooth

  const dlg = el("dialog", "wifi bt"); dlg.id = "bt";
  const card = el("div", "wf-card"); dlg.append(card);
  const head = el("header", "wf-head"); const icon = el("span", "wf-ico"); icon.innerHTML = BT_ICON;
  const titles = el("div", "wf-titles"); titles.append(el("h3", "", "Bluetooth"));
  const stateLine = el("p", "wf-state", "Procurando aparelhos…"); titles.append(stateLine);
  const closeX = el("button", "wf-x", "×"); closeX.type = "button"; closeX.setAttribute("aria-label", "Fechar");
  head.append(icon, titles, closeX);
  const help = el("p", "bt-help", "Para parear um controle, segure o botão de pareamento até a luz piscar rápido (PlayStation: botões PS + Share; Xbox: botão de sincronizar no topo).");
  const list = el("ul", "wf-list"); list.setAttribute("role", "listbox");
  const msg = el("p", "wf-msg"); msg.hidden = true; msg.setAttribute("role", "status");
  const foot = el("footer", "wf-foot");
  const refresh = el("button", "wf-btn", "Procurar aparelhos"); refresh.type = "button";
  const powerBtn = el("button", "wf-btn", "Ligar o Bluetooth"); powerBtn.type = "button"; powerBtn.hidden = true;
  const close = el("button", "wf-btn", "Fechar"); close.type = "button";
  foot.append(refresh, powerBtn, el("i", "wf-sp"), close);
  card.append(head, help, list, msg, foot);
  document.body.append(dlg);

  let devices: BtDevice[] = [];
  let busy = false, scanning = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let offPairing: (() => void) | undefined;

  const setMsg = (t: string, kind: "" | "err" | "ok" = "") => { msg.textContent = t; msg.hidden = !t; msg.className = "wf-msg " + kind; };
  const setBusy = (b: boolean) => { busy = b; dlg.classList.toggle("busy", b); for (const x of [refresh, powerBtn]) x.disabled = b; for (const x of list.querySelectorAll("button")) (x as HTMLButtonElement).disabled = b; };

  const renderState = () => {
    if (!ctl) return;
    const connected = devices.filter((d) => d.connected).length;
    stateLine.textContent = !ctl.powered ? "O Bluetooth está desligado." : scanning ? "Procurando aparelhos…" : connected ? `${connected} aparelho${connected > 1 ? "s" : ""} conectado${connected > 1 ? "s" : ""}.` : "Escolha um aparelho para conectar.";
    stateLine.classList.toggle("ok", ctl.powered && connected > 0);
    powerBtn.hidden = ctl.powered;
    help.hidden = !ctl.powered;
  };

  const renderList = () => {
    list.replaceChildren();
    if (!ctl?.powered) return;
    if (!devices.length) { list.append(el("li", "wf-empty", scanning ? "Procurando aparelhos…" : "Nenhum aparelho encontrado. Coloque o seu em modo de pareamento e toque em Procurar.")); return; }
    for (const d of devices) {
      const li = el("li", "bt-row");
      const b = el("button", "wf-net" + (d.connected ? " use" : "")); b.type = "button"; b.setAttribute("role", "option");
      const ic = el("span", "wf-sig bt-ic"); ic.innerHTML = KIND_ICON[d.kind];
      const name = el("span", "wf-name"); name.textContent = d.name;
      const sub = el("small", "bt-kind", KIND_LABEL[d.kind]); name.append(sub);
      const tag = el("span", "wf-tag", d.connected ? "Conectado" : d.paired ? "Pareado" : "");
      b.append(ic, name, tag);
      b.addEventListener("click", () => void onPick(d));
      li.append(b);
      if (d.paired || d.connected) {
        const sec = el("button", "bt-sec", d.connected ? "Desconectar" : "Esquecer"); sec.type = "button";
        sec.addEventListener("click", () => void (d.connected ? onDisconnect(d) : onForget(d)));
        li.append(sec);
      }
      list.append(li);
    }
  };

  const loadState = async () => { const s = await br.btStatus().catch(() => null); if (s?.available) ctl = parseController(s.show ?? ""); renderState(); };
  const scan = async (discover = true) => {
    if (scanning || busy) return;
    scanning = true; renderState(); renderList();
    try {
      await loadState();
      if (ctl?.powered) {
        const r = await br.btScan({ discover });
        devices = buildDevices(parseDevices(r.devices), r.infos);
      } else devices = [];
    } finally { scanning = false; renderState(); renderList(); }
  };

  const run = async (label: string, fn: () => Promise<Res>, okText: string) => {
    setBusy(true); setMsg(label);
    const r = await fn().catch((e: unknown) => ({ ok: false, err: String(e) }));
    setBusy(false);
    setMsg(r.ok ? okText : friendlyBtError(r.err), r.ok ? "ok" : "err");
    return r.ok;
  };
  async function onPick(d: BtDevice) {
    if (busy || d.connected) return;
    if (d.paired) {
      if (await run(`Conectando a ${d.name}…`, () => br.btConnect({ mac: d.mac }), `${d.name} conectado.`)) { await scan(false); window.dispatchEvent(new CustomEvent("skyos-bt-connected")); }
      return;
    }
    offPairing?.();
    offPairing = br.on("btPairing", (ev: { mac: string; passkey: string }) => { if (ev.mac === d.mac) setMsg(`Digite ${ev.passkey} no teclado do aparelho e aperte Enter.`); });
    const ok = await run(`Pareando com ${d.name}… Mantenha o aparelho em modo de pareamento.`, () => br.btPair({ mac: d.mac }), `${d.name} pareado e conectado.`);
    offPairing?.(); offPairing = undefined;
    await scan(false);
    if (ok) window.dispatchEvent(new CustomEvent("skyos-bt-connected"));
  }
  async function onDisconnect(d: BtDevice) { if (!busy && await run(`Desconectando ${d.name}…`, () => br.btDisconnect({ mac: d.mac }), `${d.name} desconectado.`)) await scan(false); }
  async function onForget(d: BtDevice) { if (!busy && await run(`Esquecendo ${d.name}…`, () => br.btRemove({ mac: d.mac }), `${d.name} removido.`)) await scan(false); }

  refresh.addEventListener("click", () => { setMsg(""); void scan(true); });
  powerBtn.addEventListener("click", async () => { setBusy(true); setMsg("Ligando o Bluetooth…"); const r = await br.btPower({ on: true }); setBusy(false); if (!r.ok) setMsg(friendlyBtError(r.err), "err"); else setMsg(""); await scan(true); });
  for (const c of [close, closeX]) c.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => { clearInterval(timer); timer = undefined; offPairing?.(); offPairing = undefined; setMsg(""); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  const open = () => {
    if (dlg.open) return;
    devices = []; setMsg(""); dlg.showModal(); void scan(true);
    timer = setInterval(() => { if (!busy) void scan(false); }, 10000); // só atualiza a lista; a busca ativa é no botão
  };

  // ---- pontos de entrada: barra lateral (antes do Wi-Fi) e ícone de Bluetooth da barra de baixo ----
  const anchor = document.getElementById("btn-wifi") ?? document.getElementById("btn-settings");
  if (anchor) {
    const b = el("button", "nav"); b.id = "btn-bt"; b.type = "button"; b.title = "Bluetooth"; b.setAttribute("aria-label", "Bluetooth");
    b.innerHTML = `${BT_ICON}<span>Bluetooth</span>`; b.addEventListener("click", open); anchor.before(b);
  }
  const stIcon = document.getElementById("st-bt");
  if (stIcon) { stIcon.style.cursor = "pointer"; stIcon.title = "Bluetooth"; stIcon.addEventListener("click", open); }
}
void init();
