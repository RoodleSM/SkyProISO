/** Tela gráfica de Wi-Fi (SkyOS). Usa o NetworkManager via processo principal; só aparece se o `nmcli` existir. */
import { parseNetworks, parseState, signalBars, friendlyWifiError, type WifiNetwork, type WifiState } from "../core/wifi.js";

interface WifiBridge {
  wifiStatus(): Promise<{ available: boolean; devices?: string; radio?: string }>;
  wifiScan(o: { rescan?: boolean }): Promise<{ ok: boolean; out: string; err: string }>;
  wifiConnect(o: { ssid: string; password?: string }): Promise<{ ok: boolean; err: string }>;
  wifiRadio(o: { on: boolean }): Promise<{ ok: boolean; err: string }>;
  wifiDisconnect?(): Promise<{ ok: boolean; err: string }>;
}
const bridge = (window as unknown as { gfnDesktop?: WifiBridge }).gfnDesktop;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const WIFI_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8.8a15 15 0 0 1 20 0M5 12.3a10.5 10.5 0 0 1 14 0M8.2 15.7a6 6 0 0 1 7.6 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/></svg>';
const LOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" fill="currentColor"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const bars = (n: number) => `<svg class="wf-bars" viewBox="0 0 20 20" aria-hidden="true">${[0, 1, 2, 3].map((i) => `<rect x="${1 + i * 5}" y="${15 - i * 4}" width="3.2" height="${4 + i * 4}" rx="1" class="${i < n ? "on" : ""}"/>`).join("")}</svg>`;

async function init() {
  if (!bridge) return;
  const first = await bridge.wifiStatus().catch(() => ({ available: false }));
  if (!first.available) return; // sem NetworkManager (Windows, ou Linux sem nmcli): não mostra nada

  // ---- diálogo ----
  const dlg = el("dialog", "wifi"); dlg.id = "wifi";
  const card = el("div", "wf-card"); dlg.append(card);
  const head = el("header", "wf-head"); const icon = el("span", "wf-ico"); icon.innerHTML = WIFI_ICON;
  const titles = el("div", "wf-titles"); titles.append(el("h3", "", "Conectar ao Wi-Fi"));
  const stateLine = el("p", "wf-state", "Procurando redes…"); titles.append(stateLine);
  const closeX = el("button", "wf-x", "×"); closeX.type = "button"; closeX.setAttribute("aria-label", "Fechar");
  head.append(icon, titles, closeX);
  const list = el("ul", "wf-list"); list.setAttribute("role", "listbox");
  const passBox = el("div", "wf-pass"); passBox.hidden = true;
  const passLabel = el("label", "wf-plabel"); const passInput = el("input"); passInput.type = "password"; passInput.autocomplete = "off"; passInput.placeholder = "Digite a senha";
  passInput.spellcheck = false; passInput.maxLength = 128; passInput.id = "wf-pw";
  passLabel.htmlFor = "wf-pw";
  const pwRow = el("div", "wf-pwrow"); const eye = el("button", "wf-eye", "Mostrar"); eye.type = "button";
  const go = el("button", "wf-go", "Conectar"); go.type = "button";
  pwRow.append(passInput, eye, go); passBox.append(passLabel, pwRow);
  const msg = el("p", "wf-msg"); msg.hidden = true; msg.setAttribute("role", "status");
  const foot = el("footer", "wf-foot");
  const refresh = el("button", "wf-btn", "Atualizar"); refresh.type = "button";
  const radioBtn = el("button", "wf-btn", "Ligar o Wi-Fi"); radioBtn.type = "button"; radioBtn.hidden = true;
  const disc = el("button", "wf-btn", "Desconectar"); disc.type = "button"; disc.hidden = true;
  const close = el("button", "wf-btn", "Fechar"); close.type = "button";
  foot.append(refresh, disc, radioBtn, el("i", "wf-sp"), close);
  card.append(head, list, passBox, msg, foot);
  document.body.append(dlg);

  let state: WifiState | null = null;
  let nets: WifiNetwork[] = [];
  let selected: WifiNetwork | null = null;
  let busy = false;
  let scanning = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const setMsg = (text: string, kind: "" | "err" | "ok" = "") => { msg.textContent = text; msg.hidden = !text; msg.className = "wf-msg " + kind; };
  const setBusy = (b: boolean) => { busy = b; dlg.classList.toggle("busy", b); for (const x of [go, refresh, radioBtn, eye, disc]) x.disabled = b; passInput.disabled = b; };

  const renderState = () => {
    if (!state) return;
    if (!state.hasWifi) stateLine.textContent = state.ethernetUp ? "Este computador usa cabo de rede e não tem Wi-Fi." : "Nenhum adaptador de Wi-Fi encontrado.";
    else if (!state.radioOn) stateLine.textContent = "O Wi-Fi está desligado.";
    else if (state.ssid) stateLine.textContent = `Conectado a ${state.ssid}`;
    else if (state.ethernetUp) stateLine.textContent = "Conectado por cabo de rede. Você também pode usar Wi-Fi.";
    else stateLine.textContent = "Sem conexão. Escolha uma rede.";
    stateLine.classList.toggle("ok", !!state.online);
    radioBtn.hidden = !(state.hasWifi && !state.radioOn);
    disc.hidden = !(state.hasWifi && state.radioOn && state.ssid && bridge.wifiDisconnect);
  };

  const renderList = () => {
    list.replaceChildren();
    if (!state?.hasWifi || !state.radioOn) return;
    if (!nets.length) { list.append(el("li", "wf-empty", scanning ? "Procurando redes…" : "Nenhuma rede encontrada. Toque em Atualizar.")); return; }
    for (const n of nets) {
      const li = el("li"); const b = el("button", "wf-net" + (n.inUse ? " use" : "") + (selected?.ssid === n.ssid ? " sel" : ""));
      b.type = "button"; b.setAttribute("role", "option");
      const sig = el("span", "wf-sig"); sig.innerHTML = bars(signalBars(n.signal));
      const name = el("span", "wf-name", n.ssid);
      const tag = el("span", "wf-tag"); if (n.inUse) tag.textContent = "Conectada"; else if (n.secured) tag.innerHTML = LOCK_ICON;
      if (n.secured && !n.inUse) tag.title = "Rede protegida por senha";
      b.append(sig, name, tag);
      b.addEventListener("click", () => pick(n));
      li.append(b); list.append(li);
    }
  };

  const loadState = async () => {
    const s = await bridge.wifiStatus().catch(() => null);
    if (s?.available) state = parseState(s.devices ?? "", s.radio ?? "");
    renderState();
    return state;
  };
  const scan = async (rescan = true) => {
    if (scanning || busy) return;
    scanning = true; renderList();
    try {
      await loadState();
      if (state?.hasWifi && state.radioOn) {
        const r = await bridge.wifiScan({ rescan });
        if (r.ok) nets = parseNetworks(r.out);
      } else nets = [];
    } finally { scanning = false; renderList(); }
  };

  const connect = async (n: WifiNetwork, password: string) => {
    setBusy(true); setMsg(`Conectando a ${n.ssid}…`);
    const r = await bridge.wifiConnect({ ssid: n.ssid, password: password || undefined }).catch((e: unknown) => ({ ok: false, err: String(e) }));
    setBusy(false);
    if (r.ok) {
      setMsg(`Conectado a ${n.ssid}.`, "ok"); passBox.hidden = true; passInput.value = ""; selected = null;
      await loadState(); await scan(false);
      window.dispatchEvent(new CustomEvent("skyos-online"));
      setTimeout(() => { if (dlg.open && state?.online) dlg.close(); }, 1400);
    } else {
      setMsg(friendlyWifiError(r.err), "err");
      if (n.secured) { passBox.hidden = false; passInput.focus(); passInput.select(); }
    }
  };
  function pick(n: WifiNetwork) {
    if (busy || n.inUse) return;
    selected = n; setMsg(""); renderList();
    if (n.secured) { passLabel.textContent = `Senha da rede ${n.ssid}`; passInput.value = ""; passBox.hidden = false; passInput.focus(); }
    else { passBox.hidden = true; void connect(n, ""); }
  }
  const submit = () => { if (selected && !busy) void connect(selected, passInput.value); };

  disc.addEventListener("click", async () => {
    if (busy || !bridge.wifiDisconnect) return;
    setBusy(true); setMsg("Desconectando…");
    const r = await bridge.wifiDisconnect().catch((e: unknown) => ({ ok: false, err: String(e) }));
    setBusy(false);
    if (r.ok) { setMsg("Desconectado.", "ok"); await loadState(); await scan(false); } else setMsg("Não foi possível desconectar.", "err");
  });
  go.addEventListener("click", submit);
  passInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
  eye.addEventListener("click", () => { const show = passInput.type === "password"; passInput.type = show ? "text" : "password"; eye.textContent = show ? "Ocultar" : "Mostrar"; });
  refresh.addEventListener("click", () => { setMsg(""); void scan(true); });
  radioBtn.addEventListener("click", async () => { setBusy(true); setMsg("Ligando o Wi-Fi…"); await bridge.wifiRadio({ on: true }); await new Promise((r) => setTimeout(r, 2500)); setBusy(false); setMsg(""); await scan(true); });
  for (const c of [close, closeX]) c.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => { clearInterval(timer); timer = undefined; passInput.value = ""; passBox.hidden = true; setMsg(""); selected = null; });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  const open = () => {
    if (dlg.open) return;
    nets = []; selected = null; setMsg(""); passBox.hidden = true;
    dlg.showModal(); void scan(true);
    timer = setInterval(() => { if (!passInput.value && !busy) void scan(true); }, 15000);
  };

  // ---- pontos de entrada: login, barra lateral e ícone de rede na barra de baixo ----
  const loginBtn = document.getElementById("btn-login");
  if (loginBtn) {
    const b = el("button", "wf-open"); b.type = "button"; b.innerHTML = `${WIFI_ICON}<span>Conectar ao Wi-Fi</span>`;
    b.addEventListener("click", open); loginBtn.after(b);
  }
  const settingsBtn = document.getElementById("btn-settings");
  if (settingsBtn) {
    const b = el("button", "nav"); b.id = "btn-wifi"; b.type = "button"; b.title = "Wi-Fi"; b.setAttribute("aria-label", "Wi-Fi");
    b.innerHTML = `${WIFI_ICON}<span>Wi-Fi</span>`; b.addEventListener("click", open); settingsBtn.before(b);
  }
  const stIcon = document.getElementById("st-wifi");
  if (stIcon) { stIcon.style.cursor = "pointer"; stIcon.addEventListener("click", open); }

  // ---- sem internet ao ligar: abre sozinho (dá um tempinho para o NetworkManager conectar numa rede já salva) ----
  setTimeout(async () => {
    const s = await loadState();
    if (s && !s.online && !dlg.open) open();
  }, 6000);
}
void init();
