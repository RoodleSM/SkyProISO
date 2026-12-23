// Processo principal (PC): HTTP/WebSocket com Origin/User-Agent/subprotocolo livres, cofre de tokens, link de contas e tela cheia.
// HTTP/WebSocket com Origin/User-Agent/subprotocolo livres, cofre de tokens, link de contas e tela cheia.
"use strict";
const { app, BrowserWindow, ipcMain, shell, safeStorage, powerSaveBlocker, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const https = require("node:https");
const http = require("node:http");
const net = require("node:net");
const { execFile, spawn } = require("node:child_process");
const WebSocket = require("ws");

const ALLOWED_SUFFIXES = ["nvidia.com", "nvidiagrid.net", "geforcenow.com", "geforce.com"];
const hostAllowed = (raw, scheme) => {
  try {
    const u = new URL(raw);
    if (u.protocol !== scheme + ":" || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    return ALLOWED_SUFFIXES.some((s) => h === s || h.endsWith("." + s));
  } catch { return false; }
};
const wssAllowed = (raw) => {
  try { const u = new URL(raw); return u.protocol === "wss:" && !!u.hostname && !u.username && !u.password && !u.hash; } catch { return false; }
};

// Modo kiosk (SkyOS): janela sempre em tela cheia dentro do compositor (sway).
const KIOSK = process.env.SKYPRO_KIOSK === "1";
let win = null;
const send = (ch, payload) => { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); };
const isMain = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
const handle = (name, fn) => ipcMain.handle(name, (e, arg) => { if (!isMain(e)) throw new Error("blocked sender"); return fn(arg ?? {}); });

// ---------------------------------------------------------------- HTTP
handle("gfn:http", (o) => new Promise((resolve, reject) => {
  if (!o.url || !hostAllowed(o.url, "https")) return reject(new Error("blocked host"));
  const method = String(o.method || "GET").toUpperCase();
  const headers = {};
  for (const [k, v] of Object.entries(o.headers || {})) {
    const lk = k.toLowerCase();
    if (["host", "content-length", "connection", "accept-encoding"].includes(lk)) continue;
    headers[k] = String(v);
  }
  const hasBody = !(method === "GET" || method === "HEAD");
  const body = hasBody ? Buffer.from(o.body ?? "", "utf8") : undefined;
  if (body) headers["Content-Length"] = String(body.length);
  const req = https.request(o.url, { method, headers, timeout: o.timeoutMs || 30000 }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      const h = {};
      for (const [k, v] of Object.entries(res.headers)) h[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
      resolve({ status: res.statusCode || 0, headers: h, body: Buffer.concat(chunks).toString("utf8") });
    });
    res.on("error", (e) => reject(new Error("read error: " + e.message)));
  });
  req.on("timeout", () => req.destroy(new Error("timeout")));
  req.on("error", (e) => reject(new Error("network error: " + e.message)));
  if (body) req.write(body);
  req.end();
}));

// ---------------------------------------------------------------- WebSocket (signaling)
const sockets = new Map();
handle("gfn:wsOpen", (o) => new Promise((resolve, reject) => {
  if (!o.id || !wssAllowed(o.url)) return reject(new Error("blocked url"));
  const headers = {};
  for (const [k, v] of Object.entries(o.headers || {})) headers[k] = String(v);
  const ws = new WebSocket(o.url, o.protocols && o.protocols.length ? o.protocols : undefined, { headers, handshakeTimeout: o.timeoutMs || 15000 });
  let opened = false;
  ws.on("open", () => { opened = true; sockets.set(o.id, ws); resolve(); });
  ws.on("message", (data) => send("gfn:event", { event: "wsMessage", data: { id: o.id, text: data.toString("utf8") } }));
  ws.on("close", (code) => { sockets.delete(o.id); if (opened) send("gfn:event", { event: "wsClose", data: { id: o.id, code } }); });
  ws.on("error", (e) => { if (!opened) reject(new Error("ws error: " + e.message)); });
}));
handle("gfn:wsSend", (o) => { const ws = sockets.get(o.id); if (ws && ws.readyState === WebSocket.OPEN) ws.send(String(o.text)); });
handle("gfn:wsClose", (o) => { const ws = sockets.get(o.id); if (ws) { sockets.delete(o.id); try { ws.close(1000); } catch { /* ignora */ } } });

// ---------------------------------------------------------------- Cofre (safeStorage: DPAPI / Keychain / libsecret)
const vaultFile = () => path.join(app.getPath("userData"), "vault.json");
const readVault = () => { try { return JSON.parse(fs.readFileSync(vaultFile(), "utf8")); } catch { return {}; } };
const writeVault = (v) => { fs.mkdirSync(path.dirname(vaultFile()), { recursive: true }); fs.writeFileSync(vaultFile(), JSON.stringify(v), { mode: 0o600 }); };
handle("gfn:secureGet", (o) => {
  const raw = readVault()[o.key];
  if (!raw || !safeStorage.isEncryptionAvailable()) return { value: null };
  try { return { value: safeStorage.decryptString(Buffer.from(raw, "base64")) }; } catch { return { value: null }; }
});
handle("gfn:secureSet", (o) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("secure storage unavailable");
  const v = readVault(); v[o.key] = safeStorage.encryptString(String(o.value)).toString("base64"); writeVault(v);
});
handle("gfn:secureRemove", (o) => { const v = readVault(); delete v[o.key]; writeVault(v); });

// ---------------------------------------------------------------- Navegador e vínculo de contas
const NVIDIA_OPEN = (raw) => { try { const u = new URL(raw); return u.protocol === "https:" && !u.username && !u.password && (u.hostname === "nvidia.com" || u.hostname.endsWith(".nvidia.com") || u.hostname === "geforcenow.com" || u.hostname.endsWith(".geforcenow.com")); } catch { return false; } };
handle("gfn:openExternal", async (o) => { if (!NVIDIA_OPEN(o.url)) throw new Error("blocked url"); await shell.openExternal(o.url); });
handle("gfn:openLoginPage", async (o) => {
  let u; try { u = new URL(o.url); } catch { throw new Error("blocked url"); }
  if (u.protocol !== "https:" || !u.hostname || u.username || u.password) throw new Error("blocked url");
  await shell.openExternal(u.toString());
});

let linkServer = null;
let linkTimer = null;
const stopLink = () => { if (linkTimer) clearTimeout(linkTimer); linkTimer = null; if (linkServer) { try { linkServer.close(); } catch { /* ignora */ } linkServer = null; } };
handle("gfn:linkListen", async (o) => {
  stopLink();
  for (const port of o.ports || []) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;
    const ok = await new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url || "/", "http://localhost");
        const platform = u.searchParams.get("platform");
        const error = u.searchParams.get("error");
        if (platform === null && error === null && u.searchParams.get("display_name") === null && u.searchParams.get("expires_in") === null) { res.writeHead(204, { Connection: "close" }); res.end(); return; }
        const safe = platform && /^[A-Za-z0-9_]{1,32}$/.test(platform) ? platform : "";
        res.writeHead(302, { Location: `https://static-als.nvidia.com/result?platform=${safe}&ui_locales=en_US${error !== null ? "&error=accountlink_fail" : ""}`, Connection: "close", "Content-Length": "0" });
        res.end();
        const ev = {}; if (safe) ev.platform = safe; if (error !== null) ev.error = error.slice(0, 64);
        send("gfn:event", { event: "linkCallback", data: ev });
      });
      srv.once("error", () => resolve(false));
      srv.listen(port, "127.0.0.1", () => { linkServer = srv; resolve(true); });
    });
    if (ok) { linkTimer = setTimeout(stopLink, 5 * 60_000); return { port }; }
  }
  throw new Error("no free callback port");
});
handle("gfn:linkStop", () => stopLink());


// ---------------------------------------------------------------- Wi-Fi (NetworkManager / nmcli, só no Linux)
// O renderer interpreta a saída (src/core/wifi.ts); aqui só rodamos o nmcli, sem shell e com argumentos validados.
const nmcli = (args, timeout = 20000) => new Promise((resolve) => {
  execFile("nmcli", args, { timeout, env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => resolve({
    ok: !err, missing: !!(err && err.code === "ENOENT"), out: String(stdout || ""), err: String(stderr || (err && err.message) || "").trim(),
  }));
});
handle("gfn:wifiStatus", async () => {
  if (process.platform !== "linux") return { available: false };
  const [dev, radio] = await Promise.all([
    nmcli(["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"], 8000),
    nmcli(["radio", "wifi"], 8000),
  ]);
  if (dev.missing || !dev.ok) return { available: false };
  return { available: true, devices: dev.out, radio: radio.out };
});
handle("gfn:wifiScan", async (o) => {
  const r = await nmcli(["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", o.rescan === false ? "no" : "yes"], 25000);
  return { ok: r.ok, out: r.out, err: r.err };
});
handle("gfn:wifiConnect", async (o) => {
  const ssid = String(o.ssid ?? "");
  const password = o.password == null ? "" : String(o.password);
  if (!ssid || Buffer.byteLength(ssid) > 32 || ssid.startsWith("-") || /[\0\n\r]/.test(ssid)) return { ok: false, err: "invalid ssid" };
  if (password.length > 128 || /[\0\n\r]/.test(password)) return { ok: false, err: "invalid password" };
  const args = ["--wait", "40", "device", "wifi", "connect", ssid];
  if (password) args.push("password", password);
  const r = await nmcli(args, 60000);
  // Senha errada deixa um perfil quebrado salvo: remove, para a próxima tentativa começar limpa.
  if (!r.ok) await nmcli(["connection", "delete", "id", ssid], 8000);
  return { ok: r.ok, err: r.err || r.out };
});
handle("gfn:wifiRadio", async (o) => { const r = await nmcli(["radio", "wifi", o.on ? "on" : "off"], 8000); return { ok: r.ok, err: r.err }; });

handle("gfn:wifiDisconnect", async () => {
  const d = await nmcli(["-t", "-f", "DEVICE,TYPE", "device"], 8000);
  const dev = d.out.split("\n").map((l) => l.split(":")).find((p) => p[1] === "wifi");
  if (!dev || !/^[A-Za-z0-9_.-]{1,32}$/.test(dev[0])) return { ok: false, err: "no wifi device" };
  const r = await nmcli(["device", "disconnect", dev[0]], 15000); // o NetworkManager não reconecta sozinho depois de um disconnect manual
  return { ok: r.ok, err: r.err || r.out };
});

// ---------------------------------------------------------------- Áudio (PipeWire/PulseAudio via pactl, só no Linux)
// O renderer interpreta a saída (src/core/audio.ts); aqui só rodamos o pactl, sem shell e com argumentos validados.
const pa = (args, timeout = 6000) => new Promise((resolve) => {
  execFile("pactl", args, { timeout, env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => resolve({
    ok: !err, missing: !!(err && err.code === "ENOENT"), out: String(stdout || ""), err: String(stderr || (err && err.message) || "").trim(),
  }));
});
handle("gfn:audioStatus", async () => {
  if (process.platform !== "linux") return { available: false };
  const [vol, mute, sinks, def] = await Promise.all([
    pa(["get-sink-volume", "@DEFAULT_SINK@"]), pa(["get-sink-mute", "@DEFAULT_SINK@"]),
    pa(["--format=json", "list", "sinks"]), pa(["get-default-sink"]),
  ]);
  if (vol.missing || !vol.ok) return { available: false };
  const short = sinks.ok ? "" : (await pa(["list", "short", "sinks"])).out;
  return { available: true, vol: vol.out, mute: mute.out, sinks: sinks.ok ? sinks.out : "", short, def: def.out };
});
handle("gfn:audioVolume", async (o) => {
  const p = Math.round(Number(o && o.percent));
  if (!Number.isFinite(p) || p < 0 || p > 100) return { ok: false, err: "invalid" };
  const r = await pa(["set-sink-volume", "@DEFAULT_SINK@", `${p}%`]);
  return { ok: r.ok, err: r.err };
});
handle("gfn:audioMute", async (o) => {
  const v = o && o.muted === "toggle" ? "toggle" : o && o.muted ? "1" : "0";
  const r = await pa(["set-sink-mute", "@DEFAULT_SINK@", v]);
  return { ok: r.ok, err: r.err };
});
handle("gfn:audioOutput", async (o) => {
  const name = String((o && o.name) || "");
  if (!/^[A-Za-z0-9_.:+@-]{1,200}$/.test(name)) return { ok: false, err: "invalid" };
  const r = await pa(["set-default-sink", name]);
  if (r.ok) { // move o que já está tocando para a nova saída
    const inputs = await pa(["list", "short", "sink-inputs"]);
    for (const line of inputs.out.split("\n")) { const id = line.split("\t")[0]; if (/^\d+$/.test(id)) await pa(["move-sink-input", id, name]); }
  }
  return { ok: r.ok, err: r.err };
});

// ---------------------------------------------------------------- Programas do sistema (SkyOS: Firefox e instalador)
// Lista fechada: o renderer só escolhe um nome; o comando e os argumentos ficam aqui, sem shell.
const SYS_APPS = {
  browser: { bin: "skyos-browser", args: [] },
  installer: { bin: "skyos-installer", args: [] },
  obs: { bin: "obs", args: ["--disable-shutdown-check"] }, // sem o aviso de "OBS fechou de forma inesperada"
};
const sysChildren = new Map();
// Áreas de trabalho do sway: 1 = SKYPRO, 2 = Navegador, 3 = Spotify, 4 = Instalador.
// Minimizar = voltar para a 1; restaurar = ir para a área do app. O processo nunca é fechado.
const APP_WS = { browser: 2, spotify: 3, installer: 4, obs: 5 };
const sway = (args) => new Promise((res) => execFile("swaymsg", args, { timeout: 3000 }, (err) => res(!err)));
const goWs = (n) => (process.platform === "linux" && KIOSK ? sway(["workspace", "number", String(n)]) : Promise.resolve(false));
const alive = (key) => { const c = sysChildren.get(key); return !!c && c.exitCode === null; };
const appState = (key, running) => send("gfn:event", { event: "appState", data: { name: key, running } });

handle("gfn:appsAvailable", async () => {
  if (process.platform !== "linux" || !KIOSK) return { browser: false, installer: false };
  const has = (bin) => new Promise((res) => execFile("sh", ["-c", `command -v ${bin}`], (err) => res(!err)));
  const [browser, installer] = await Promise.all([has(SYS_APPS.browser.bin), has(SYS_APPS.installer.bin)]);
  return { browser, installer };
});
// Tela inicial: só os apps realmente instalados e o espaço real do disco.
handle("gfn:homeInfo", async () => {
  const apps = [];
  if (process.platform === "linux" && KIOSK) {
    if (await hasBin("skyos-browser")) apps.push("browser", "discord");
    if (await spotifyCmd()) apps.push("spotify");
    if (await hasBin("obs")) apps.push("obs");
    if (await hasBin("skyos-installer")) apps.push("installer");
  }
  let disk;
  try {
    const fs = require("fs"), s = fs.statfsSync(app.getPath("home"));
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize, live: fs.existsSync("/run/live") };
  } catch { /* sem informação */ }
  return { apps, disk };
});
// Preços reais da loja Steam (BRL); só IDs numéricos.
handle("gfn:steamPrices", async (o) => {
  const ids = (Array.isArray(o.ids) ? o.ids : []).filter((i) => /^\d{1,10}$/.test(i)).slice(0, 12);
  const out = {};
  if (!ids.length) return out;
  const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${ids.join(",")}&filters=price_overview&cc=br`, { signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  for (const id of ids) { const p = j?.[id]?.data?.price_overview?.final_formatted; if (p) out[id] = p; }
  return out;
});
handle("gfn:appsState", () => ({ browser: alive("browser"), spotify: alive("spotify"), installer: alive("installer"), obs: alive("obs") }));
handle("gfn:appsHome", () => goWs(1).then((ok) => ({ ok })));

const hasBin = (bin) => new Promise((res) => execFile("sh", ["-c", `command -v ${bin}`], (err) => res(!err)));
const flatpakHas = (id) => new Promise((res) => execFile("flatpak", ["info", "--user", id], (e1) => { if (!e1) return res(true); execFile("flatpak", ["info", id], (e2) => res(!e2)); }));
/** Spotify: programa instalado na ISO (spotify-client) ou, se faltar, o Flatpak instalado pelo usuário. */
const spotifyCmd = async () => {
  if (await hasBin("spotify")) return { bin: "spotify", args: [] };
  if (await flatpakHas("com.spotify.Client")) return { bin: "flatpak", args: ["run", "com.spotify.Client"] };
  return null;
};
handle("gfn:launchApp", async (o) => {
  const name = String((o && o.name) || "");
  let def = null, key = name;
  if (name === "spotify") {
    if (process.platform !== "linux") return { ok: false, err: "unavailable" };
    if (!alive("spotify")) { def = await spotifyCmd(); if (!def) return { ok: false, err: "missing" }; }
  } else if (name === "spotify-web") {
    key = "browser"; def = { bin: "skyos-browser", args: ["https://open.spotify.com"] };
    if (process.platform !== "linux" || !KIOSK) return { ok: false, err: "unavailable" };
  } else if (name === "discord") {
    key = "browser"; def = { bin: "skyos-browser", args: ["https://discord.com/app"] };
    if (process.platform !== "linux" || !KIOSK) return { ok: false, err: "unavailable" };
  } else {
    def = Object.prototype.hasOwnProperty.call(SYS_APPS, name) ? SYS_APPS[name] : null;
    if (!def || process.platform !== "linux" || !KIOSK) return { ok: false, err: "unavailable" };
    if (name === "browser" && o.url) { // só abre páginas da NVIDIA / GeForce NOW (criar conta, ativar plano grátis)
      if (!NVIDIA_OPEN(String(o.url))) return { ok: false, err: "blocked url" };
      def = { bin: def.bin, args: [String(o.url)] };
    }
  }
  const ws = APP_WS[key];
  if (alive(key)) {
    if (key === "browser" && def.args.length) { try { spawn(def.bin, def.args, { stdio: "ignore", detached: true, env: { ...process.env } }).unref(); } catch { /* ignora */ } } // o Firefox aberto abre a página nova
    await goWs(ws); return { ok: true, already: true };
  } // já aberto: só volta para ele, sem abrir outro
  try {
    await goWs(ws); // a janela nova abre nesta área, em tela cheia
    const child = spawn(def.bin, def.args, { stdio: "ignore", detached: false, env: { ...process.env } });
    sysChildren.set(key, child);
    appState(key, true);
    child.on("error", () => { sysChildren.delete(key); appState(key, false); void goWs(1); });
    child.on("exit", () => { sysChildren.delete(key); appState(key, false); send("gfn:event", { event: "appClosed", data: { name: key } }); void goWs(1); });
    return { ok: true };
  } catch (e) { return { ok: false, err: String((e && e.message) || e) }; }
});
handle("gfn:spotifyInstall", async () => {
  if (process.platform !== "linux") return { ok: false, err: "unavailable" };
  const run = (args, t) => new Promise((res) => execFile("flatpak", args, { timeout: t, env: { ...process.env, LC_ALL: "C" } }, (err, so, se) => res({ ok: !err, missing: !!(err && err.code === "ENOENT"), err: String(se || (err && err.message) || "").trim() })));
  const add = await run(["--user", "remote-add", "--if-not-exists", "flathub", "https://dl.flathub.org/repo/flathub.flatpakrepo"], 60000);
  if (add.missing) return { ok: false, err: "noflatpak" };
  if (!add.ok) return { ok: false, err: add.err };
  const ins = await run(["--user", "install", "-y", "--noninteractive", "flathub", "com.spotify.Client"], 25 * 60000);
  return { ok: ins.ok, err: ins.err };
});

// ---------------------------------------------------------------- Spotify: música atual e controles (MPRIS via playerctl)
const pctl = (args, timeout = 3000) => new Promise((resolve) => {
  execFile("playerctl", ["-p", "spotify", ...args], { timeout, env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => resolve({
    ok: !err, missing: !!(err && err.code === "ENOENT"), out: String(stdout || "").trim(), err: String(stderr || (err && err.message) || "").trim(),
  }));
});
handle("gfn:mediaStatus", async () => {
  if (process.platform !== "linux") return { available: false };
  const r = await pctl(["metadata", "--format", "{{status}}|||{{artist}}|||{{title}}"]);
  if (r.missing) return { available: false };
  return { available: true, has: r.ok, out: r.out };
});
handle("gfn:mediaControl", async (o) => {
  const a = String((o && o.action) || "");
  if (!["previous", "next", "play-pause"].includes(a)) return { ok: false, err: "invalid" };
  const r = await pctl([a]);
  return { ok: r.ok, err: r.err };
});

// ---------------------------------------------------------------- Atalho global do menu (F1)
// O sway captura o F1 com qualquer app na frente e roda `skyos-ctl menu`, que volta ao SKYPRO e avisa por este socket.
const CTL_SOCK = path.join(process.env.XDG_RUNTIME_DIR || require("node:os").tmpdir(), "skypro.sock");
function startCtlSocket() {
  if (process.platform !== "linux" || !KIOSK) return;
  try { fs.unlinkSync(CTL_SOCK); } catch { /* não existia */ }
  const srv = net.createServer((c) => {
    let buf = ""; c.setEncoding("utf8");
    c.on("data", (d) => {
      buf += d;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const cmd = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (cmd === "menu") { if (win && !win.isDestroyed()) win.focus(); send("gfn:event", { event: "menuKey", data: {} }); }
      }
    });
    c.on("error", () => undefined);
  });
  srv.on("error", () => undefined);
  srv.listen(CTL_SOCK, () => { try { fs.chmodSync(CTL_SOCK, 0o600); } catch { /* ignora */ } });
}

// ---------------------------------------------------------------- Bluetooth (BlueZ / bluetoothctl, só no Linux)
const MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i;
const stripAnsi = (s) => String(s || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
const btctl = (args, timeout = 15000) => new Promise((resolve) => {
  execFile("bluetoothctl", args, { timeout, env: { ...process.env, LC_ALL: "C", NO_COLOR: "1" } }, (err, stdout, stderr) => resolve({
    ok: !err, missing: !!(err && err.code === "ENOENT"), out: stripAnsi(stdout), err: stripAnsi(stderr || (err && err.message)).trim(),
  }));
});
const validMac = (v) => { const m = String(v ?? "").toUpperCase(); return MAC.test(m) ? m : null; };
handle("gfn:btStatus", async () => {
  if (process.platform !== "linux") return { available: false };
  const r = await btctl(["show"], 8000);
  if (r.missing) return { available: false };
  return { available: true, show: r.out || r.err };
});
handle("gfn:btPower", async (o) => {
  await new Promise((res) => execFile("rfkill", ["unblock", "bluetooth"], () => res())); // sem rfkill/permissão: segue
  const r = await btctl(["power", o.on ? "on" : "off"], 10000);
  return { ok: /succeeded/i.test(r.out), err: r.out || r.err };
});
handle("gfn:btScan", async (o) => {
  if (o.discover !== false) await btctl(["--timeout", "8", "scan", "on"], 16000); // procura por 8 s
  const list = await btctl(["devices"], 8000);
  const macs = [...list.out.matchAll(/^\s*Device\s+(([0-9A-F]{2}:){5}[0-9A-F]{2})/gim)].map((m) => m[1].toUpperCase()).slice(0, 30);
  const infos = {};
  await Promise.all(macs.map(async (mac) => { infos[mac] = (await btctl(["info", mac], 6000)).out; }));
  return { ok: list.ok, devices: list.out, infos };
});
handle("gfn:btConnect", async (o) => {
  const mac = validMac(o.mac); if (!mac) return { ok: false, err: "invalid mac" };
  const r = await btctl(["connect", mac], 30000);
  return { ok: /Connection successful/i.test(r.out), err: r.out || r.err };
});
handle("gfn:btDisconnect", async (o) => {
  const mac = validMac(o.mac); if (!mac) return { ok: false, err: "invalid mac" };
  const r = await btctl(["disconnect", mac], 12000);
  return { ok: /Successful disconnected/i.test(r.out), err: r.out || r.err };
});
handle("gfn:btRemove", async (o) => {
  const mac = validMac(o.mac); if (!mac) return { ok: false, err: "invalid mac" };
  const r = await btctl(["remove", mac], 10000);
  return { ok: /removed/i.test(r.out), err: r.out || r.err };
});
// Parear: sessão interativa do bluetoothctl com agente próprio. Responde "yes" às confirmações,
// mostra no app o código que teclados pedem para digitar e, pareado, confia e conecta.
let btPairing = false;
handle("gfn:btPair", (o) => new Promise((resolve) => {
  const mac = validMac(o.mac);
  if (!mac) return resolve({ ok: false, err: "invalid mac" });
  if (btPairing) return resolve({ ok: false, err: "busy" });
  btPairing = true;
  const p = spawn("bluetoothctl", [], { env: { ...process.env, LC_ALL: "C", NO_COLOR: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "", done = false;
  const say = (cmd) => { try { p.stdin.write(cmd + "\n"); } catch { /* processo já encerrou */ } };
  const finish = (ok, err = "") => {
    if (done) return; done = true; clearTimeout(timer); btPairing = false;
    say("scan off"); say("quit"); setTimeout(() => { try { p.kill(); } catch { /* ignora */ } }, 800);
    resolve({ ok, err });
  };
  const timer = setTimeout(() => finish(false, "timeout"), 60000);
  p.stdin.on("error", () => undefined);
  p.on("error", (e) => finish(false, e && e.code === "ENOENT" ? "missing" : String(e)));
  p.on("close", () => finish(false, "bluetoothctl closed"));
  const eat = (m) => { buf = buf.slice(m.index + m[0].length); };
  const feed = (chunk) => {
    buf += stripAnsi(chunk); if (buf.length > 8000) buf = buf.slice(-4000);
    for (;;) {
      let m;
      if ((m = /Confirm passkey (\d+) \(yes\/no\):/.exec(buf))) { say("yes"); eat(m); continue; }
      if ((m = /Passkey: (\d{4,8})/.exec(buf))) { send("gfn:event", { event: "btPairing", data: { mac, passkey: m[1] } }); eat(m); continue; }
      if ((m = /(Authorize service|Accept pairing|Request confirmation)[^\n]*\(yes\/no\):/.exec(buf))) { say("yes"); eat(m); continue; }
      if ((m = /(Enter PIN code|Request PIN code)[^\n]*:/.exec(buf))) { say("0000"); eat(m); continue; }
      if ((m = /Pairing successful/.exec(buf))) { say(`trust ${mac}`); say(`connect ${mac}`); eat(m); continue; }
      if ((m = /Failed to pair: ([^\n]*)/.exec(buf))) {
        if (/AlreadyExists/.test(m[1])) { say(`trust ${mac}`); say(`connect ${mac}`); eat(m); continue; }
        finish(false, m[1]); return;
      }
      if (/Connection successful/.test(buf)) { finish(true); return; }
      if ((m = /Failed to connect: ([^\n]*)/.exec(buf))) { finish(false, m[1]); return; }
      break;
    }
  };
  p.stdout.on("data", feed); p.stderr.on("data", feed);
  for (const c of ["agent KeyboardDisplay", "default-agent", "power on", "scan on", `pair ${mac}`]) say(c);
}));

// ---------------------------------------------------------------- Janela
let blockerId = null;
const setImmersive = (on) => {
  if (!win || win.isDestroyed()) return;
  win.setFullScreen(!!on);
  if (on && blockerId === null) blockerId = powerSaveBlocker.start("prevent-display-sleep");
  if (!on && blockerId !== null) { powerSaveBlocker.stop(blockerId); blockerId = null; }
};
handle("gfn:setImmersive", (o) => setImmersive(!!o.on));
handle("gfn:toggleFullscreen", () => { if (!KIOSK && win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen()); });
handle("gfn:exit", () => app.quit());

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 500, backgroundColor: "#080c13", title: "SKYPRO", autoHideMenuBar: true, fullscreen: KIOSK,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, autoplayPolicy: "no-user-gesture-required" },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "..", "www-desktop", "index.html"));
  // Nada de navegar para fora do app nem abrir janelas novas.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("closed", () => { win = null; });
}

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    startCtlSocket();
    // Sem chaveiro (gnome-keyring/kwallet) no SkyOS: guarda o token no cofre local em vez de falhar.
    if (KIOSK && process.platform === "linux") { try { safeStorage.setUsePlainTextEncryption(true); } catch { /* versão sem a API */ } }
    // Só o necessário: mouse capturado, tela cheia e gamepad. Câmera/microfone/etc. negados.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(["pointerLock", "fullscreen"].includes(permission)));
    createWindow();
    app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on("window-all-closed", () => { stopLink(); if (process.platform !== "darwin") app.quit(); });
}
