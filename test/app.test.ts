import test from "node:test";
import assert from "node:assert/strict";
import { virtualKey, modifierMask, mouseButton, wheelUnits } from "../src/renderer/keymap.js";
import { radialDeadzone, toGamepadState, padBitmap, connectedStandardPads, sameState, type PadLike } from "../src/renderer/gamepad.js";
import { progressText, cleanError } from "../src/renderer/progress.js";
import { Catalog, mapPublicGame } from "../src/core/catalog.js";
import { SettingsStore, loadDeviceId, sanitizeSettings, type KV } from "../src/core/settings.js";
import { SecureTokenStore } from "../src/mobile/secureStore.js";
import { AppController, isAllowedExternal } from "../src/core/controller.js";
import { DEFAULT_SETTINGS, type AuthTokens, type SessionInfo } from "../src/engine/types.js";
import { GfnEngine, MemoryTokenStore } from "../src/engine/engine.js";

const memKV = (): KV & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; };

test("keymap: posições físicas viram VKs do Windows", () => {
  assert.equal(virtualKey("KeyA"), 0x41);
  assert.equal(virtualKey("Digit0"), 0x30);
  assert.equal(virtualKey("F12"), 0x7b);
  assert.equal(virtualKey("Numpad5"), 0x65);
  assert.equal(virtualKey("ShiftRight"), 0xa1);
  assert.equal(virtualKey("AltRight"), 0xa5);
  assert.equal(virtualKey("IntlBackslash"), 0xe2);
  assert.equal(virtualKey("Nope"), undefined);
});

test("keymap: máscara de modificadores exclui a própria tecla; AltGr = Ctrl+Alt", () => {
  const m = { shiftKey: true, ctrlKey: true, altKey: true, metaKey: false };
  assert.equal(modifierMask("KeyA", m), 0x07);
  assert.equal(modifierMask("ShiftLeft", m), 0x06);
  assert.equal(modifierMask("KeyQ", { shiftKey: false, ctrlKey: true, altKey: true, metaKey: false }), 0x06);
  assert.equal(modifierMask("KeyA", { shiftKey: false, ctrlKey: false, altKey: false, metaKey: true }), 0x08);
});

test("mouse e roda", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(mouseButton), [1, 2, 3, 4, 5, undefined]);
  assert.equal(wheelUnits(100, 0), -120);   // rolar para baixo = negativo
  assert.equal(wheelUnits(-100, 0), 120);
  assert.equal(wheelUnits(-1e9, 0), 32767);
});

const pad = (over: Partial<PadLike> & { b?: Record<number, number>; a?: number[] } = {}): PadLike => ({
  index: 0, connected: true, mapping: "standard",
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (over.b?.[i] ?? 0) > 0.5, value: over.b?.[i] ?? 0 })),
  axes: over.a ?? [0, 0, 0, 0],
});

test("gamepad: botões XInput, gatilhos, Y invertido e deadzone", () => {
  const s = toGamepadState(pad({ b: { 0: 1, 5: 1, 12: 1, 7: 1 }, a: [1, -1, 0.05, 0.05] }), 1, padBitmap(2));
  assert.equal(s.buttons, 0x1000 | 0x0200 | 0x0001);
  assert.equal(s.rightTrigger, 255);
  assert.equal(s.leftTrigger, 0);
  assert.equal(s.leftStickX, 32767);
  assert.equal(s.leftStickY, 32767);       // cima no Gamepad API (-1) → positivo
  assert.equal(s.rightStickX, 0);          // dentro da deadzone
  assert.equal(s.controllerId, 1);
  assert.equal(s.bitmap, 0x0303);
  assert.deepEqual(radialDeadzone(0.05, 0.05, 0.1), [0, 0]);
  const [x] = radialDeadzone(1, 0, 0.1);
  assert.equal(x, 1);
});

test("gamepad: só 'standard' conectados, máximo 4, e comparação de estados", () => {
  const pads = [pad(), { ...pad(), mapping: "" }, null, { ...pad(), connected: false }, pad(), pad(), pad(), pad(), pad()];
  assert.equal(connectedStandardPads(pads as any).length, 4);
  assert.equal(padBitmap(0), 0);
  assert.equal(padBitmap(1), 0x0101);
  const a = toGamepadState(pad(), 0, 0x101);
  assert.ok(sameState(a, { ...a }));
  assert.ok(!sameState(a, { ...a, buttons: 1 }));
  assert.ok(!sameState(undefined, a));
});

test("texto de progresso e erro de IPC", () => {
  assert.equal(progressText({ phase: "requesting", seatSetupStep: 1, queuePosition: 4 }).detail, "Posição 4");
  assert.match(progressText({ phase: "preparing", seatSetupStep: 5, queuePosition: 4 }).title, /Limpando/);
  assert.match(progressText({ phase: "preparing", seatSetupStep: 3 }).title, /Configurando/);
  assert.match(progressText({ phase: "ready" }).title, /stream/);
  assert.match(progressText({ phase: "requesting", seatSetupStep: 99 }).title, /Preparando/);
  assert.equal(cleanError(new Error("Error invoking remote method 'a:b': Error: falhou")), "falhou");
});

test("catálogo: só AVAILABLE, id da Steam, busca e ordenação", async () => {
  assert.equal(mapPublicGame({ title: "X", status: "MAINTENANCE" }), undefined);
  assert.equal(mapPublicGame({ title: " ", status: "AVAILABLE" }), undefined);
  const g = mapPublicGame({ id: "ign", title: "Portal 2", status: "AVAILABLE", steamUrl: "https://store.steampowered.com/app/620/Portal_2/", store: "Steam" })!;
  assert.equal(g.id, "620");          // id não numérico → usa o da Steam
  const g2 = mapPublicGame({ id: 100013, title: "Portal 2", status: "AVAILABLE", steamUrl: "https://store.steampowered.com/app/620/Portal_2/" })!;
  assert.equal(g2.id, "100013");      // id numérico do catálogo GFN é o de lançamento
  assert.equal(g2.altId, "620");
  assert.ok(g2.imageUrl!.includes("/620/"));
  assert.ok(g.imageUrl!.includes("/620/library_600x900_2x.jpg"));
  const raw = [
    { id: 5, title: "Zeta", status: "AVAILABLE", store: "Epic" },
    { id: "9", title: "alpha", status: "AVAILABLE", publisher: "NCSoft Corp" },
    { id: "1", title: "Gone", status: "MAINTENANCE" },
  ];
  let calls = 0;
  const c = new Catalog((async () => { calls++; return { ok: true, status: 200, json: async () => raw, text: async () => "" }; }) as any);
  assert.deepEqual((await c.list("")).map((x) => x.title), ["alpha", "Zeta"]);
  assert.deepEqual((await c.list("ncsoft")).map((x) => x.store), ["NCSoft"]);
  assert.equal(calls, 1);                       // cache
  assert.equal((await c.list("nada")).length, 0);
  const bad = new Catalog((async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" })) as any);
  await assert.rejects(bad.list(""));
});

test("tokens: vão só para o cofre nativo; falhas do cofre não derrubam o app", async () => {
  const vault = new Map<string, string>();
  const native = {
    secureGet: async ({ key }: any) => ({ value: vault.get(key) ?? null }),
    secureSet: async ({ key, value }: any) => void vault.set(key, value),
    secureRemove: async ({ key }: any) => void vault.delete(key),
  };
  const t: AuthTokens = { accessToken: "A", refreshToken: "R", expiresAt: Date.now() + 1000 };
  const s = new SecureTokenStore(native);
  await s.save(t);
  assert.deepEqual(await new SecureTokenStore(native).load(), t);
  await s.clear();
  assert.equal(await new SecureTokenStore(native).load(), undefined);
  vault.set("tokens", "lixo");
  assert.equal(await new SecureTokenStore(native).load(), undefined);
  const broken = new SecureTokenStore({ secureGet: async () => { throw new Error("x"); }, secureSet: async () => { throw new Error("x"); }, secureRemove: async () => { throw new Error("x"); } });
  await broken.save(t);                                  // fica em memória
  assert.deepEqual(await broken.load(), t);
  await broken.clear();
  assert.equal(await broken.load(), undefined);
});

test("deviceId estável e configurações validadas", () => {
  const kv = memKV();
  const a = loadDeviceId(kv);
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(loadDeviceId(kv), a);
  const s = sanitizeSettings({ resolution: "1x1", fps: 999, maxBitrateKbps: 1e9, codec: "VP9" as any, keyboardLayout: "../x" } as any, DEFAULT_SETTINGS);
  assert.equal(s.resolution, DEFAULT_SETTINGS.resolution);
  assert.equal(s.fps, DEFAULT_SETTINGS.fps);
  assert.equal(s.maxBitrateKbps, 150_000);
  assert.equal(s.codec, "H264");
  assert.equal(s.keyboardLayout, "en-US");
  new SettingsStore(kv).set({ fps: 120, resolution: "2560x1440", keyboardLayout: "pt-BR" });
  const again = new SettingsStore(kv).get();
  assert.deepEqual([again.fps, again.resolution, again.keyboardLayout], [120, "2560x1440", "pt-BR"]);
});

test("só abre links https da NVIDIA", () => {
  assert.ok(isAllowedExternal("https://login.nvidia.com/device?user_code=A"));
  assert.ok(!isAllowedExternal("http://login.nvidia.com/"));
  assert.ok(!isAllowedExternal("https://evil.com/nvidia.com"));
  assert.ok(!isAllowedExternal("https://nvidia.com.evil.com/"));
  assert.ok(!isAllowedExternal("file:///etc/passwd"));
  assert.ok(!isAllowedExternal("https://u:p@login.nvidia.com/"));
});

// ---- controller ----
function makeController(opts: { pending?: any; prepare?: (appId: string, o: any) => Promise<SessionInfo>; stops?: string[] } = {}) {
  const store = new MemoryTokenStore();
  const engine = new GfnEngine({ tokenStore: store });
  const info: SessionInfo = { sessionId: "sess-1", status: 2, phase: "ready", appId: "620", controlBase: "https://np.nvidiagrid.net/", signalingUrl: "wss://h/nvst/", iceServers: [{ urls: ["stun:x"] }], raw: { secret: 1 } };
  (engine as any).prepare = opts.prepare ?? (async () => info);
  (engine.cloudmatch as any).stop = async (i: any) => { opts.stops?.push(i.sessionId); };
  const events: any[] = [];
  const sig: any[] = [];
  const closed: string[] = [];
  const c = new AppController({
    pending: opts.pending,
    engine, catalog: new Catalog((async () => ({ ok: true, status: 200, json: async () => [], text: async () => "" })) as any),
    settings: new SettingsStore(memKV()),
    socketFactory: () => { throw new Error("não usado"); },
    emit: { challenge: (x) => events.push(["challenge", x]), progress: (x) => events.push(["progress", x]), signaling: (m) => events.push(["sig", m]), signalingError: (m) => events.push(["sigerr", m]) },
    signalingFactory: (i, ev) => ({
      async connect() { sig.push(["connect", i.sessionId, i.signalingUrl]); ev.onMessage({ type: "offer", sdp: "v=0" }); },
      sendPeerInfo: (w, h) => sig.push(["info", w, h]), sendPeer: (p) => sig.push(["peer", p]), close: () => closed.push("closed"),
    }),
    sleep: async () => {},
  });
  return { c, events, sig, closed, engine, store };
}

test("controller: valida o ID, cria a sessão sem expor tokens/raw, e só uma por vez", async () => {
  const stops: string[] = [];
  const { c, events, sig } = makeController({ stops });
  await assert.rejects(c.prepare("abc"), { code: "invalid_app_id" });
  await assert.rejects(c.prepare("1; DROP"), { code: "invalid_app_id" });
  const p = await c.prepare("620", "Portal 2");
  assert.deepEqual(Object.keys(p).sort(), ["appId", "iceServers", "sessionId"]);
  assert.equal(c.working, true);
  await assert.rejects(c.prepare("620"), { code: "session_busy" });
  // signaling usa URL/ID do estado do main, não do renderer
  await c.openSignaling();
  assert.deepEqual(sig[0], ["connect", "sess-1", "wss://h/nvst/"]);
  assert.deepEqual(events.find((e) => e[0] === "sig")![1], { type: "offer", sdp: "v=0" });
  c.sendInfo(1920, 1080); c.sendInfo("x", 1); c.sendInfo(-1, 5); c.sendPeer({ a: 1 }); c.sendPeer("str" as any);
  assert.deepEqual(sig.slice(1), [["info", 1920, 1080], ["peer", { a: 1 }]]);
  await c.stop();
  await c.stop();                                   // idempotente
  assert.deepEqual(stops, ["sess-1"]);
  assert.equal(c.working, false);
  await assert.rejects(c.openSignaling(), { code: "no_session" });
});

test("controller: falha ao preparar libera o estado; cancelar aborta a espera", async () => {
  let n = 0;
  const { c } = makeController({ prepare: async (_id, o) => { n++; if (n === 1) throw new Error("fila falhou"); await new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(new Error("cancelled")))); throw new Error("x"); } });
  await assert.rejects(c.prepare("1"), /fila falhou/);
  assert.equal(c.working, false);
  const pending = c.prepare("1");
  setTimeout(() => c.cancelPrepare(), 5);
  await assert.rejects(pending, /cancelled/);
  assert.equal(c.working, false);
});

test("controller: login por device flow salva os tokens e emite o desafio", async () => {
  const { c, events, engine, store } = makeController();
  const tokens = { accessToken: "A", refreshToken: "R", expiresAt: Date.now() + 3_600_000 };
  let polls = 0;
  (engine.auth as any).startLogin = async () => ({ deviceCode: "d", userCode: "ABCD", verificationUri: "https://v", verificationUriComplete: "https://v?c=1", intervalSeconds: 1, expiresAt: Date.now() + 60_000 });
  (engine.auth as any).pollLogin = async () => (++polls < 3 ? { status: "pending", retryAfterMs: 1 } : { status: "authorized", tokens });
  await c.login();
  assert.equal(polls, 3);
  assert.equal(events[0][1].userCode, "ABCD");
  assert.deepEqual(store.load(), tokens);
  assert.deepEqual(await c.authStatus(), { signedIn: true });
  await c.logout();
  assert.deepEqual(await c.authStatus(), { signedIn: false });
});

test("controller: login recusado e cancelado", async () => {
  const { c, engine } = makeController();
  (engine.auth as any).startLogin = async () => ({ deviceCode: "d", userCode: "A", verificationUri: "u", verificationUriComplete: "u", intervalSeconds: 1, expiresAt: Date.now() + 60_000 });
  (engine.auth as any).pollLogin = async () => ({ status: "access_denied", error: "Login declined" });
  await assert.rejects(c.login(), { code: "login_access_denied" });
  (engine.auth as any).pollLogin = async () => { c.cancelLogin(); return { status: "pending", retryAfterMs: 1 }; };
  await assert.rejects(c.login(), { code: "cancelled" });
});

test("login pendente: sobrevive à recarga do app, é retomado sem pedir código novo e limpo ao terminar", async () => {
  let saved: any;
  const pending = { load: async () => saved, save: async (c: any) => { saved = c; }, clear: async () => { saved = undefined; } };
  const tokens = { accessToken: "A", refreshToken: "R", expiresAt: Date.now() + 3_600_000 };
  const chal = { deviceCode: "d", userCode: "ABCD", verificationUri: "https://v", verificationUriComplete: "https://v?c=1", intervalSeconds: 1, expiresAt: Date.now() + 60_000 };
  // 1ª execução: abre o login e a página "some" (nunca termina o poll)
  const first = makeController({ pending });
  let started = 0;
  (first.engine.auth as any).startLogin = async () => { started++; return chal; };
  (first.engine.auth as any).pollLogin = () => new Promise(() => {});
  void first.c.login();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(saved, chal);                         // ficou salvo
  // 2ª execução (app recarregado): retoma
  const second = makeController({ pending });
  assert.equal(await second.c.hasPendingLogin(), true);
  (second.engine.auth as any).startLogin = async () => { throw new Error("não deveria pedir código novo"); };
  (second.engine.auth as any).pollLogin = async (c: any) => { assert.equal(c.deviceCode, "d"); return { status: "authorized", tokens }; };
  await second.c.login(true);
  assert.equal(second.events[0][1].userCode, "ABCD");
  assert.equal(saved, undefined);                        // limpo após o sucesso
  assert.deepEqual(await second.c.authStatus(), { signedIn: true });
  // expirado: descarta e pede novo
  saved = { ...chal, expiresAt: Date.now() - 1 };
  const third = makeController({ pending });
  assert.equal(await third.c.hasPendingLogin(), false);
  let fresh = 0;
  (third.engine.auth as any).startLogin = async () => { fresh++; return chal; };
  (third.engine.auth as any).pollLogin = async () => ({ status: "authorized", tokens });
  await third.c.login(true);
  assert.equal(fresh, 1);
  // cancelar apaga o pendente
  const fourth = makeController({ pending });
  (fourth.engine.auth as any).startLogin = async () => chal;
  (fourth.engine.auth as any).pollLogin = async () => { fourth.c.cancelLogin(); return { status: "pending", retryAfterMs: 1 }; };
  await assert.rejects(fourth.c.login(), { code: "cancelled" });
  assert.equal(saved, undefined);
});

test("login: erro de rede ao voltar do navegador não derruba o login (tenta de novo) e o token guardado sobrevive sem rede", async () => {
  const { c, engine, store } = makeController();
  const tokens = { accessToken: "A", refreshToken: "R", expiresAt: Date.now() + 3_600_000 };
  let polls = 0;
  (engine.auth as any).startLogin = async () => ({ deviceCode: "d", userCode: "ABCD", verificationUri: "https://v", verificationUriComplete: "https://v?c=1", intervalSeconds: 1, expiresAt: Date.now() + 60_000 });
  (engine.auth as any).pollLogin = async () => {
    if (++polls <= 3) throw new Error('network error: Unable to resolve host "login.nvidia.com"');
    return { status: "authorized", tokens };
  };
  await c.login();
  assert.equal(polls, 4);
  assert.deepEqual(store.load(), tokens);
  // próxima abertura do app, token vencido e sem rede: continua logado (não pede login de novo)
  const old = { accessToken: "A", refreshToken: "R", expiresAt: Date.now() - 1000 };
  store.save(old as any);
  (engine.auth as any).ensureFresh = async () => { throw new Error("network error"); };
  assert.deepEqual(await c.authStatus(), { signedIn: true });
  assert.deepEqual(store.load(), old);
  // token revogado de verdade: desloga
  (engine.auth as any).ensureFresh = async () => { throw Object.assign(new Error("x"), { code: "session_revoked" }); };
  (engine as any).tokens = undefined;
  assert.deepEqual(await c.authStatus(), { signedIn: false });
});
