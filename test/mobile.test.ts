import test from "node:test";
import assert from "node:assert/strict";
import { Trackpad, MOUSE } from "../src/renderer/touch.js";
import { VirtualPadModel, BTN, stickVector } from "../src/renderer/virtualPad.js";
import { toGamepadState, mergeStates, padBitmap } from "../src/renderer/gamepad.js";
import { VirtualKeyboardModel } from "../src/renderer/virtualKeyboard.js";
import { attachPads } from "../src/renderer/padInput.js";
import { loadPrefs, savePrefs, DEFAULT_PREFS } from "../src/renderer/prefs.js";
import { springStep, scrollKick, gooeyEdges, wave } from "../src/renderer/motion.js";
import { nativeFetch, nativeSocketFactory } from "../src/mobile/nativeNet.js";
import { SignalingClient } from "../src/engine/signaling.js";

function rig(opts = {}) {
  const log: any[] = [];
  const tp = new Trackpad({ move: (x, y) => log.push(["move", x, y]), button: (b, p) => log.push(["btn", b, p]), wheel: (x, y) => log.push(["wheel", x, y]) }, { sensitivity: 1, ...opts });
  return { tp, log };
}

test("trackpad: toque rápido = clique esquerdo; arrastar = mover sem clicar", () => {
  const { tp, log } = rig();
  tp.down(1, 100, 100, 0); tp.up(1, 100);
  assert.deepEqual(log, [["btn", MOUSE.left, true], ["btn", MOUSE.left, false]]);
  log.length = 0;
  tp.down(1, 100, 100, 1000); tp.move(1, 103, 100);       // dentro da tolerância: nada
  assert.deepEqual(log, []);
  tp.move(1, 120, 110); tp.move(1, 130, 110); tp.up(1, 1100);
  const moves = log.filter((l) => l[0] === "move");
  assert.ok(moves.length >= 1 && log.every((l) => l[0] === "move"));
  assert.equal(moves.reduce((a, l) => a + l[1], 0) + 0 > 0, true);
});

test("trackpad: toque longo sem mover não clica; sensibilidade e resto fracionário", () => {
  const { tp, log } = rig({ sensitivity: 0.5 });
  tp.down(1, 0, 0, 0); tp.up(1, 600);
  assert.deepEqual(log, []);
  tp.down(1, 0, 0, 2000);
  for (let i = 1; i <= 40; i++) tp.move(1, i * 2, 0);      // 2px/evento * 0.5 = 1 por evento
  const total = log.filter((l) => l[0] === "move").reduce((a, l) => a + l[1], 0);
  assert.ok(total >= 30 && total <= 40, String(total));
});

test("trackpad: toque-e-arrastar segura o botão esquerdo; 2 dedos = botão direito e rolagem", () => {
  const { tp, log } = rig();
  tp.down(1, 0, 0, 0); tp.up(1, 50); log.length = 0;
  tp.down(1, 0, 0, 200);                                   // logo após o toque → arrastar
  assert.deepEqual(log, [["btn", MOUSE.left, true]]);
  tp.move(1, 30, 0); tp.up(1, 500);
  assert.deepEqual(log.at(-1), ["btn", MOUSE.left, false]);
  log.length = 0;
  tp.down(1, 0, 0, 5000); tp.down(2, 50, 0, 5010); tp.up(1, 5100); tp.up(2, 5110);
  assert.deepEqual(log, [["btn", MOUSE.right, true], ["btn", MOUSE.right, false]]);
  log.length = 0;
  tp.down(1, 0, 0, 9000); tp.down(2, 50, 0, 9000);
  for (let y = 5; y <= 100; y += 5) { tp.move(1, 0, y); tp.move(2, 50, y); }
  tp.up(1, 9900); tp.up(2, 9900);
  const wheels = log.filter((l) => l[0] === "wheel");
  assert.ok(wheels.length > 0 && wheels.every((w) => (w[2] as number) > 0));   // dedo desce → positivo (cima)
  assert.ok(!log.some((l) => l[0] === "btn"));
});

test("trackpad: cancelar solta o botão preso", () => {
  const { tp, log } = rig();
  tp.down(1, 0, 0, 0); tp.up(1, 50); tp.down(1, 0, 0, 100); log.length = 0;
  tp.cancel();
  assert.deepEqual(log, [["btn", MOUSE.left, false]]);
});

test("gamepad virtual: botões e analógicos viram estado XInput", () => {
  const m = new VirtualPadModel();
  m.setButton(BTN.A, true); m.setButton(BTN.UP, true); m.setButton(BTN.RT, true);
  m.setStick("left", 1, -1); m.setStick("right", 0, 1);
  const s = toGamepadState(m.snapshot(), 0, padBitmap(1), 0);
  assert.equal(s.buttons, 0x1000 | 0x0001);
  assert.equal(s.rightTrigger, 255); assert.equal(s.leftTrigger, 0);
  assert.ok(s.leftStickX > 0 && s.leftStickY > 0);          // cima = positivo
  assert.ok(s.rightStickY < 0);
  m.releaseAll();
  assert.equal(m.active, false);
  assert.equal(toGamepadState(m.snapshot(), 0, 0x101).buttons, 0);
  const [x, y] = stickVector(300, 0, 50);
  assert.deepEqual([x, y], [1, 0]);
  assert.deepEqual(stickVector(0, 0, 50), [0, 0]);
});

test("mergeStates: OR nos botões, maior gatilho, analógico mais inclinado", () => {
  const base = { controllerId: 0, bitmap: 0x101, leftTrigger: 0, rightTrigger: 0, leftStickX: 0, leftStickY: 0, rightStickX: 0, rightStickY: 0 };
  const m = mergeStates({ ...base, buttons: 1, leftTrigger: 10, leftStickX: 100 }, { ...base, buttons: 4, leftTrigger: 200, leftStickX: 5000 });
  assert.deepEqual([m.buttons, m.leftTrigger, m.leftStickX], [5, 200, 5000]);
});

test("padInput: virtual vira slot 0; com físico soma; ao sumir envia neutro", () => {
  const sent: any[] = [];
  let paused = false, accept = true;
  const stream: any = { get isPaused() { return paused; }, sendGamepad: (g: any) => (accept ? (sent.push(g), true) : false) };
  const vp = new VirtualPadModel();
  let virtualOn = true;
  let phys: any[] = [];
  const intervals: (() => void)[] = [];
  const realSet = globalThis.setInterval;
  (globalThis as any).setInterval = (f: () => void) => { intervals.push(f); return 1; };
  const off = attachPads(stream, { virtual: () => (virtualOn ? vp.snapshot() : undefined), getPads: () => phys });
  (globalThis as any).setInterval = realSet;
  const tick = intervals[0];
  tick(); assert.equal(sent.length, 1); assert.equal(sent[0].bitmap, 0x101);
  tick(); assert.equal(sent.length, 1);                      // sem mudança: nada
  vp.setButton(BTN.B, true); tick();
  assert.equal(sent.at(-1).buttons, 0x2000);
  phys = [{ index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })) }];
  tick();
  assert.equal(sent.at(-1).buttons, 0x2000 | 0x1000);        // físico A + virtual B
  virtualOn = false; phys = []; tick();
  assert.equal(sent.at(-1).buttons, 0);
  // envio recusado (pausado/canal fechado) não pode ser dado como enviado: reenvia depois
  virtualOn = true; vp.setButton(BTN.X, true); accept = false; tick();
  const n = sent.length; accept = true; tick();
  assert.equal(sent.length, n + 1); assert.equal(sent.at(-1).buttons, 0x2000 | 0x4000);
  paused = true; tick(); paused = false; tick();                 // ao retomar, reenvia o estado atual
  assert.equal(sent.length, n + 2);
  void off;
});

test("padInput: analógico/botão ativo é reenviado a cada 100 ms; parado não; L3/R3 viram 0x40/0x80", () => {
  const sent: any[] = [];
  const stream: any = { isPaused: false, sendGamepad: (g: any) => (sent.push(g), true) };
  const vp = new VirtualPadModel();
  let t = 1000;
  const intervals: (() => void)[] = [];
  const realSet = globalThis.setInterval;
  (globalThis as any).setInterval = (f: () => void) => { intervals.push(f); return 1; };
  attachPads(stream, { virtual: () => vp.snapshot(), getPads: () => [], now: () => t });
  (globalThis as any).setInterval = realSet;
  const tick = intervals[0];
  tick(); assert.equal(sent.length, 1);                  // neutro: uma vez
  t += 500; tick(); assert.equal(sent.length, 1);        // neutro não repete
  vp.setStick("left", 1, 0); tick(); assert.equal(sent.length, 2);
  t += 50; tick(); assert.equal(sent.length, 2);         // <100 ms
  t += 60; tick(); assert.equal(sent.length, 3);         // repete com o analógico segurado
  assert.ok(sent.at(-1).leftStickX > 30000);
  vp.releaseAll(); tick(); assert.equal(sent.at(-1).leftStickX, 0);
  vp.setButton(BTN.L3, true); vp.setButton(BTN.R3, true); tick();
  assert.equal(sent.at(-1).buttons, 0x40 | 0x80);
});

test("prefs: valores inválidos voltam ao padrão e são limitados", () => {
  const m = new Map<string, string>();
  const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.deepEqual(loadPrefs(kv), DEFAULT_PREFS);
  savePrefs(kv, { pad: false, trackpad: true, sensitivity: 99, padOpacity: 0, stretch: true, hints: true, anim: true, jelly: true });
  assert.deepEqual(loadPrefs(kv), { pad: false, trackpad: true, sensitivity: 4, padOpacity: 0.2, stretch: true, hints: true, anim: true, jelly: true });
  // animações/gelatina: padrão ligado, valores salvos são respeitados e lixo volta ao padrão
  savePrefs(kv, { ...DEFAULT_PREFS, anim: false, jelly: false });
  assert.deepEqual([loadPrefs(kv).anim, loadPrefs(kv).jelly], [false, false]);
  m.set("gfn.ui", JSON.stringify({ anim: "não", jelly: 1 }));
  assert.deepEqual([loadPrefs(kv).anim, loadPrefs(kv).jelly], [true, true]);
  m.set("gfn.ui", "{");
  assert.deepEqual(loadPrefs(kv), DEFAULT_PREFS);
});

test("nativeFetch: repassa método/cabeçalhos/corpo e expõe ok/json/text", async () => {
  let seen: any;
  const f = nativeFetch({ http: async (r) => { seen = r; return { status: 200, headers: {}, body: '{"a":1}' }; } });
  const r = await f("https://x/y", { method: "POST", headers: { "User-Agent": "UA" }, body: new URLSearchParams({ a: "1" }) });
  assert.deepEqual([seen.url, seen.method, seen.headers["User-Agent"], seen.body], ["https://x/y", "POST", "UA", "a=1"]);
  assert.equal(r.ok, true); assert.deepEqual(await r.json(), { a: 1 });
  const bad = await nativeFetch({ http: async () => ({ status: 403, headers: {}, body: "no" }) })("https://x");
  assert.equal(bad.ok, false); assert.equal(await bad.text(), "no");
});

test("WebSocket nativo + SignalingClient: Origin/subprotocolo, filtro por id, ack e fechamento", async () => {
  const listeners: Record<string, ((e: any) => void)[]> = {};
  const calls: any[] = [];
  const native: any = {
    addListener: async (ev: string, cb: any) => { (listeners[ev] ??= []).push(cb); return { remove: async () => { listeners[ev] = listeners[ev].filter((x) => x !== cb); } }; },
    wsOpen: async (o: any) => void calls.push(["open", o]),
    wsSend: async (o: any) => void calls.push(["send", o]),
    wsClose: async (o: any) => void calls.push(["close", o]),
  };
  const got: any[] = [];
  const client = new SignalingClient("SESS", "wss://h.nvidiagrid.net/nvst/", { onMessage: (m) => got.push(m), onError: (e) => got.push(["err", e.message]) }, nativeSocketFactory(native, () => "id1")(), { peerName: "peer-1" });
  await client.connect();
  const open = calls[0][1];
  assert.equal(open.headers.Origin, "https://play.geforcenow.com");
  assert.deepEqual(open.protocols, ["x-nv-sessionid.SESS"]);
  assert.ok(open.url.startsWith("wss://h.nvidiagrid.net/nvst/sign_in?peer_id=peer-1&version=3.0&peer_role=1&pairing_id=SESS"));
  listeners.wsMessage[0]({ id: "outro", text: '{"hb":1}' });                // outro socket: ignorado
  listeners.wsMessage[0]({ id: "id1", text: JSON.stringify({ ackid: 7, peer_msg: { from: 1, to: 0, msg: JSON.stringify({ type: "offer", sdp: "v=0" }) } }) });
  assert.deepEqual(got, [{ type: "offer", sdp: "v=0" }]);
  assert.deepEqual(calls.filter((c) => c[0] === "send").map((c) => JSON.parse(c[1].text)), [{ ack: 7 }]);
  client.sendPeerInfo(1280, 720);
  assert.equal(JSON.parse(calls.at(-1)[1].text).peer_info.resolution, "1280x720");
  listeners.wsClose[0]({ id: "id1", code: 1006 });
  assert.deepEqual(got.at(-1), { type: "closed", reason: "close_code=1006" });
  client.close();
  assert.ok(!calls.some((c) => c[0] === "close"));                           // já fechado: não fecha de novo
  await assert.rejects(new SignalingClient("S", "wss://h/", { onMessage() {}, onError() {} }, nativeSocketFactory({ ...native, wsOpen: async () => { throw new Error("recusado"); } })()).connect(), { code: "webrtc-signaling-failed" });
});

test("teclado virtual: tecla comum segura/solta; Shift 'once' vale para 1 tecla; 'lock' fica até o 3º toque", () => {
  const ev: [number, boolean, number][] = [];
  const kb = new VirtualKeyboardModel((vk, p, m) => ev.push([vk, p, m]));
  kb.down("KeyW"); kb.down("KeyW"); kb.up("KeyW");                     // repetição do mesmo dedo é ignorada
  assert.deepEqual(ev, [[0x57, true, 0], [0x57, false, 0]]);
  ev.length = 0;
  kb.tapModifier("ShiftLeft"); kb.down("KeyA"); kb.up("KeyA");        // once
  assert.deepEqual(ev, [[0xa0, true, 0], [0x41, true, 1], [0x41, false, 1], [0xa0, false, 0]]);
  assert.equal(kb.state("ShiftLeft"), "off");
  ev.length = 0;
  kb.tapModifier("ShiftLeft"); kb.tapModifier("ShiftLeft");           // lock
  kb.down("KeyW"); kb.up("KeyW"); kb.down("KeyW"); kb.up("KeyW");
  assert.equal(kb.state("ShiftLeft"), "lock");
  assert.deepEqual(ev.filter((e) => e[0] === 0xa0), [[0xa0, true, 0]]);  // só o 1º envio, nunca solta sozinho
  assert.ok(ev.filter((e) => e[0] === 0x57).every((e) => e[2] === 1));
  kb.tapModifier("ShiftLeft");                                         // 3º toque solta
  assert.deepEqual(ev.at(-1), [0xa0, false, 0]);
  ev.length = 0;
  kb.tapModifier("ControlLeft"); kb.tapModifier("AltLeft"); kb.down("Delete");
  assert.deepEqual(ev.at(-1), [0x2e, true, 6]);                        // Ctrl+Alt+Del = máscara 2|4
  kb.down("Space");                                                    // várias teclas ao mesmo tempo
  assert.equal(kb.active, true);
  kb.releaseAll();
  assert.equal(kb.active, false);
  const rel = ev.slice(-4).map((e) => [e[0], e[1]]);
  assert.deepEqual(rel.sort(), [[0x20, false], [0x2e, false], [0xa2, false], [0xa4, false]].sort());
  assert.equal(kb.state("ControlLeft"), "off");
});

test("prefs: esticar vídeo vem ligado e é persistido", () => {
  const m = new Map<string, string>();
  const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.equal(loadPrefs(kv).stretch, true);
  savePrefs(kv, { ...DEFAULT_PREFS, stretch: false });
  assert.equal(loadPrefs(kv).stretch, false);
});

test("gelatina: a mola amortecida oscila e assenta em 0; o empurrão da rolagem é limitado e vai contra o movimento", () => {
  const st = { x: 10, v: 0 };
  let crossed = false, maxAbs = 0;
  for (let i = 0; i < 200; i++) { springStep(st); if (st.x < 0) crossed = true; maxAbs = Math.max(maxAbs, Math.abs(st.x)); }
  assert.ok(crossed, "passa do ponto (balança)");
  assert.ok(maxAbs <= 10.01, "não cresce");
  assert.ok(Math.abs(st.x) < 0.05 && Math.abs(st.v) < 0.05, "assenta");
  assert.equal(scrollKick(0, 100), 16);                      // limite
  assert.equal(scrollKick(0, -100), -16);
  assert.equal(scrollKick(0, 10), 6);                        // rolar para baixo (+) deixa os itens para baixo (+): ficam para trás
  assert.ok(wave(0, 5) < wave(4, 5) && wave(0, 1) === 0.45);  // os de baixo acompanham mais
});

test("gelatina: a borda da frente anda primeiro (e a de trás estica)", () => {
  assert.deepEqual(gooeyEdges("x", true), { lead: "right", trail: "left" });
  assert.deepEqual(gooeyEdges("x", false), { lead: "left", trail: "right" });
  assert.deepEqual(gooeyEdges("y", true), { lead: "bottom", trail: "top" });
  assert.deepEqual(gooeyEdges("y", false), { lead: "top", trail: "bottom" });
});
