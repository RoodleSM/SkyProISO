/** Bluetooth no SkyOS: interpreta a saída do `bluetoothctl` (BlueZ). Sem dependências do navegador. */

export type BtKind = "gamepad" | "keyboard" | "mouse" | "audio" | "phone" | "other";
export interface BtDevice { mac: string; name: string; kind: BtKind; paired: boolean; trusted: boolean; connected: boolean; rssi?: number }
export interface BtController { present: boolean; powered: boolean }

export const MAC_RE = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
export const KIND_LABEL: Record<BtKind, string> = { gamepad: "Controle", keyboard: "Teclado", mouse: "Mouse", audio: "Áudio", phone: "Celular", other: "Dispositivo" };

/** `bluetoothctl show`: há adaptador? está ligado? */
export function parseController(out: string): BtController {
  const present = /^Controller\s+([0-9A-F]{2}:){5}[0-9A-F]{2}/im.test(out) && !/No default controller/i.test(out);
  return { present, powered: /^\s*Powered:\s*yes/im.test(out) };
}

/** `bluetoothctl devices`: linhas "Device AA:BB:CC:DD:EE:FF Nome do aparelho". */
export function parseDevices(out: string): { mac: string; name: string }[] {
  const res: { mac: string; name: string }[] = [];
  for (const line of out.split("\n")) {
    const m = /^\s*Device\s+(([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2})\s*(.*)$/.exec(line.replace(/\r/g, ""));
    if (m) res.push({ mac: m[1].toUpperCase(), name: m[3].trim() });
  }
  return res;
}

const yes = (out: string, key: string) => new RegExp(`^\\s*${key}:\\s*yes`, "im").test(out);
const field = (out: string, key: string) => new RegExp(`^\\s*${key}:\\s*(.+)$`, "im").exec(out)?.[1].trim();

/** `bluetoothctl info <mac>`. */
export function parseInfo(out: string): { name?: string; icon?: string; paired: boolean; trusted: boolean; connected: boolean; rssi?: number } {
  const rssiRaw = field(out, "RSSI");
  const rssiNum = rssiRaw ? /\((-?\d+)\)/.exec(rssiRaw)?.[1] ?? /^-?\d+$/.exec(rssiRaw)?.[0] : undefined;
  return {
    name: field(out, "Alias") ?? field(out, "Name"), icon: field(out, "Icon"),
    paired: yes(out, "Paired"), trusted: yes(out, "Trusted"), connected: yes(out, "Connected"),
    rssi: rssiNum !== undefined ? Number(rssiNum) : undefined,
  };
}

export function kindOf(icon: string | undefined, name: string): BtKind {
  const i = (icon ?? "").toLowerCase();
  if (i === "input-gaming") return "gamepad";
  if (i === "input-keyboard") return "keyboard";
  if (i === "input-mouse" || i === "input-tablet") return "mouse";
  if (i.startsWith("audio")) return "audio";
  if (i === "phone") return "phone";
  if (/controller|gamepad|dualsense|dualshock|joy-?con|pro controller|xbox|8bitdo|stadia/i.test(name)) return "gamepad";
  if (/keyboard|teclado/i.test(name)) return "keyboard";
  if (/mouse/i.test(name)) return "mouse";
  if (/headset|headphone|airpods|buds|earbuds|speaker|fone/i.test(name)) return "audio";
  return "other";
}

const UNNAMED = /^([0-9A-F]{2}[-:]){5}[0-9A-F]{2}$/i; // BLE sem nome (só o endereço)

/** Junta a lista com o `info` de cada aparelho: some os sem nome (a menos que pareados), conectados e pareados primeiro. */
export function buildDevices(list: { mac: string; name: string }[], infos: Record<string, string>): BtDevice[] {
  const out: BtDevice[] = [];
  for (const d of list) {
    const info = parseInfo(infos[d.mac] ?? "");
    const name = (info.name || d.name || "").trim();
    if ((!name || UNNAMED.test(name)) && !info.paired) continue;
    out.push({ mac: d.mac, name: name || d.mac, kind: kindOf(info.icon, name), paired: info.paired, trusted: info.trusted, connected: info.connected, rssi: info.rssi });
  }
  const rank = (d: BtDevice) => (d.connected ? 0 : d.paired ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || (b.rssi ?? -200) - (a.rssi ?? -200) || a.name.localeCompare(b.name));
}

/** Traduz erros do BlueZ para algo que um usuário leigo entende. */
export function friendlyBtError(msg: string): string {
  const m = msg.toLowerCase();
  if (/authenticationfailed|authentication failed|auth.*(failed|rejected|canceled)/.test(m)) return "O pareamento foi recusado. Coloque o aparelho em modo de pareamento e tente de novo.";
  if (/not available|does not exist|not ready|no default controller|device .* not found/.test(m)) return "Aparelho não encontrado. Deixe-o em modo de pareamento, perto do computador, e atualize a lista.";
  if (/timeout|timed out/.test(m)) return "Demorou demais. Confira se o aparelho está em modo de pareamento e tente de novo.";
  if (/page timeout|connectionattemptfailed|connection attempt failed|le-connection-abort|abort/.test(m)) return "Não foi possível conectar. Aproxime o aparelho e tente de novo.";
  if (/rfkill|blocked|soft blocked/.test(m)) return "O Bluetooth está bloqueado. Ligue o Bluetooth e tente de novo.";
  if (/not authorized|permission|access denied/.test(m)) return "Sem permissão para usar o Bluetooth neste sistema.";
  return "Não foi possível concluir. Tente de novo.";
}
