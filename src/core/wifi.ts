/** Wi-Fi no SkyOS: interpreta a saída do `nmcli -t` (NetworkManager). Sem dependências do navegador. */

export interface WifiNetwork { ssid: string; signal: number; secured: boolean; security: string; inUse: boolean }
export interface WifiState { radioOn: boolean; hasWifi: boolean; ssid: string | null; ethernetUp: boolean; online: boolean }

/** Divide uma linha do modo terse do nmcli: campos separados por ":" (e "\:" / "\\" para os literais). */
export function splitNmcli(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) { cur += line[++i]; continue; }
    if (c === ":") { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** `nmcli -t -f IN-USE,SSID,SIGNAL,SECURITY dev wifi list` → redes únicas, a conectada primeiro e depois as mais fortes. */
export function parseNetworks(out: string): WifiNetwork[] {
  const best = new Map<string, WifiNetwork>();
  for (const raw of out.split("\n")) {
    if (!raw.trim()) continue;
    const [inUse = "", ssid = "", signal = "0", ...rest] = splitNmcli(raw);
    if (!ssid.trim()) continue; // rede oculta (sem nome)
    const security = rest.join(":").trim();
    const net: WifiNetwork = {
      ssid, inUse: inUse.trim() === "*", signal: Math.max(0, Math.min(100, Number.parseInt(signal, 10) || 0)),
      security: security === "--" ? "" : security, secured: !!security && security !== "--",
    };
    const prev = best.get(ssid);
    if (!prev || net.inUse || (!prev.inUse && net.signal > prev.signal)) best.set(ssid, net);
  }
  return [...best.values()].sort((a, b) => Number(b.inUse) - Number(a.inUse) || b.signal - a.signal || a.ssid.localeCompare(b.ssid));
}

/** `nmcli -t -f DEVICE,TYPE,STATE,CONNECTION dev` + `nmcli radio wifi`. */
export function parseState(devices: string, radio: string): WifiState {
  let hasWifi = false, ssid: string | null = null, ethernetUp = false;
  for (const raw of devices.split("\n")) {
    if (!raw.trim()) continue;
    const [, type = "", state = "", conn = ""] = splitNmcli(raw);
    const up = state.startsWith("connected") && !state.startsWith("connected (externally)") || state === "connected (externally)";
    if (type === "wifi") { hasWifi = true; if (up && conn && conn !== "--") ssid = conn; }
    else if (type === "ethernet" && up) ethernetUp = true;
  }
  return { hasWifi, radioOn: radio.trim().toLowerCase() === "enabled", ssid, ethernetUp, online: ssid !== null || ethernetUp };
}

/** 0 a 4 barras. */
export function signalBars(signal: number): 0 | 1 | 2 | 3 | 4 {
  return signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 30 ? 2 : signal > 0 ? 1 : 0;
}

/** Traduz os erros do nmcli (rodado com LC_ALL=C) para algo que um usuário leigo entende. */
export function friendlyWifiError(msg: string): string {
  const m = msg.toLowerCase();
  if (/secrets were required|no secrets|invalid passphrase|wrong password|4-way|psk/.test(m)) return "Senha incorreta. Confira e tente de novo.";
  if (/no network with ssid|not found|not available/.test(m)) return "Rede não encontrada. Chegue mais perto do roteador e atualize a lista.";
  if (/timeout|timed out|time out/.test(m)) return "A conexão demorou demais. Tente de novo.";
  if (/not authorized|permission|polkit|insufficient privileges/.test(m)) return "Sem permissão para mudar a rede neste sistema.";
  if (/dhcp|ip configuration/.test(m)) return "Conectou, mas a rede não entregou um endereço (DHCP). Tente outra rede.";
  return "Não foi possível conectar. Tente de novo.";
}
