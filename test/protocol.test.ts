import test from "node:test";
import assert from "node:assert/strict";
import { gamepadPacket, heartbeatPacket, InputChannelState, keyPacket, mouseAbsolutePacket, mouseButtonPacket, mouseMovePacket, validatePacket, wheelPacket, HeldInput, KIND } from "../src/engine/input.js";
import { nvstAnswer, partialReliability } from "../src/engine/sdp.js";
import { SignalingProtocol, signInUrl } from "../src/engine/signaling.js";

const answer = "v=0\r\na=ice-ufrag:local\r\na=ice-pwd:local-password\r\na=fingerprint:sha-256 AA:BB\r\n";
const base = { resolution: "1920x1080", fps: 60, maxBitrateKbps: 50000, colorQuality: "8bit_420" as const };

test("pacotes têm os tamanhos e campos do formato NVST", () => {
  const k = keyPacket(65, true, 1, 1234);
  assert.equal(k.length, 18);
  assert.equal(k.readUInt32LE(0), 3);
  assert.equal(k.readUInt16BE(4), 65);
  assert.equal(k.readUInt16BE(6), 1);
  assert.equal(k.readBigUInt64BE(10), 1234n);
  assert.equal(keyPacket(65, false, 0, 0).readUInt32LE(0), 4);
  assert.equal(mouseMovePacket(-5, 7, 9).length, 22);
  assert.equal(mouseMovePacket(-5, 7, 9).readInt16BE(4), -5);
  assert.equal(mouseAbsolutePacket(1, 2, 1920, 1080, 0).length, 26);
  assert.equal(mouseButtonPacket(1, true, 0).readUInt32LE(0), 8);
  assert.equal(mouseButtonPacket(1, false, 0).readUInt32LE(0), 9);
  assert.equal(wheelPacket(0, 120, 0).length, 22);
  const g = gamepadPacket({ controllerId: 2, bitmap: 0x0404, buttons: 0xffff, leftTrigger: 255, rightTrigger: 1, leftStickX: 40000, leftStickY: -1, rightStickX: 0, rightStickY: 0 }, 77);
  assert.equal(g.length, 38);
  assert.equal(g.readUInt32LE(0), 12);
  assert.equal(g.readUInt16LE(6), 2);
  assert.equal(g.readUInt16LE(14), 255 | (1 << 8));
  assert.equal(g.readInt16LE(16), 32767); // saturado
  assert.equal(g.readBigUInt64LE(30), 77n);
  for (const p of [k, g, heartbeatPacket()]) validatePacket(p);
  assert.throws(() => validatePacket(Buffer.alloc(5)));
});

test("handshake aceita os layouts do OpenNOW e exige os dois canais", () => {
  for (const [bytes, version] of [[[0x0e, 2], 2], [[0x0e, 2, 3, 0], 3], [[0x0e, 3], 0x030e]] as const) {
    const s = new InputChannelState();
    assert.equal(s.opened("reliable"), undefined);
    assert.equal(s.opened("partial"), undefined);
    assert.equal(s.data(Uint8Array.from(bytes)), version);
    assert.ok(s.ready);
  }
  const s = new InputChannelState();
  s.data(Uint8Array.from([0x0e, 2, 3, 0]));
  assert.equal(s.opened("reliable"), undefined);
  assert.equal(s.opened("partial"), 3);
  s.closed();
  assert.ok(!s.ready);
});

test("enquadramento por versão: v<=2 cru, v3+ com 0x23/0x21/0x22", () => {
  const mk = (v: number) => { const s = new InputChannelState(); s.opened("reliable"); s.opened("partial"); s.data(Uint8Array.from([0x0e, 2, v, 0]), 1000); return s; };
  const key = keyPacket(1, true, 0, 0);
  assert.deepEqual(mk(2).encode(key, 1000), key);
  const f = mk(3).encode(key, 1001); // 1 ms depois = 1000 µs
  assert.equal(f[0], 0x23);
  assert.equal(f.readBigUInt64BE(1), 1000n);
  assert.equal(f[9], 0x22);
  assert.deepEqual(f.subarray(10), key);
  const mv = mk(3).encode(mouseMovePacket(1, 1, 0), 1000);
  assert.equal(mv[9], 0x21);
  assert.equal(mv.readUInt16BE(10), 22);
  assert.deepEqual(mk(4).encode(heartbeatPacket()), heartbeatPacket());
});

test("pausa libera teclas, botões e gamepad uma vez", () => {
  const h = new HeldInput();
  h.note(KIND.keyDown, keyPacket(65, true, 0, 0));
  h.note(KIND.mouseDown, mouseButtonPacket(1, true, 0));
  h.note(KIND.gamepad, gamepadPacket({ controllerId: 2, bitmap: 0x0404, buttons: 1, leftTrigger: 9, rightTrigger: 9, leftStickX: 1, leftStickY: 1, rightStickX: 1, rightStickY: 1 }, 0));
  const out = h.releaseAll(5);
  assert.deepEqual(out.map((p) => p.readUInt32LE(0)), [4, 9, 12]);
  assert.equal(out[2].readUInt16LE(12), 0);
  assert.equal(h.releaseAll(5).length, 0);
});

test("nvstSdp usa credenciais locais e repete as máscaras de input da oferta", () => {
  const offer = "a=ice-ufrag:remote\na=ri.partialReliableThresholdMs:44\na=ri.hidDeviceMask:0xffffffff\na=ri.enablePartiallyReliableTransferHid:128\na=ri.enablePartiallyReliableTransferGamepad:3\n";
  const sdp = nvstAnswer(offer, answer, base);
  const lines = sdp.split("\n");
  for (const want of [
    "a=general.iceUserNameFragment:local", "a=general.icePassword:local-password", "a=general.dtlsFingerprint:AA:BB",
    "a=ri.partialReliableThresholdMs:44", "a=ri.hidDeviceMask:4294967295", "a=ri.enablePartiallyReliableTransferHid:128",
    "a=ri.enablePartiallyReliableTransferGamepad:3", "a=video.bitDepth:8", "a=video.dynamicRangeMode:0",
    "a=video.clientViewportWd:1920", "a=video.maxFPS:60", "a=video.framePacing.pid.minTargetFrameTimeUs:15833",
  ]) assert.ok(lines.includes(want), `faltou ${want}`);
  assert.ok(!sdp.includes("remote"));
  assert.equal(lines.filter((l) => l.startsWith("a=video.bitDepth:")).length, 1);
});

test("nvstSdp: 10 bits, fps alto e entradas inválidas", () => {
  const hi = nvstAnswer("", answer, { ...base, fps: 120, colorQuality: "10bit_420" }).split("\n");
  assert.ok(hi.includes("a=video.bitDepth:10"));
  assert.ok(hi.includes("a=video.fbcDynamicFpsGrabTimeoutMs:6"));
  assert.ok(hi.includes("a=packetPacing.numGroups:3"));
  assert.throws(() => nvstAnswer("", "v=0", base));
  assert.throws(() => partialReliability("a=ri.partialReliableThresholdMs:65536"));
  assert.throws(() => partialReliability("a=ri.partialReliableThresholdMs:0"));
  assert.equal(partialReliability(""), 30);
});

test("signaling: ack, heartbeat, oferta, candidato e BYE", () => {
  const p = new SignalingProtocol("peer-x");
  const info = p.peerInfo(1920, 1080) as any;
  assert.equal(info.ackid, 1);
  assert.equal(info.peer_info.resolution, "1920x1080");
  // servidor confirma identidade
  p.receive(JSON.stringify({ peer_info: { name: "peer-x", id: 7 } }));
  assert.equal(p.peerId, 7);
  const offer = p.receive(JSON.stringify({ ackid: 5, peer_msg: { from: 2, to: 7, msg: JSON.stringify({ type: "offer", sdp: "v=0" }) } }));
  assert.deepEqual(offer.replies, [{ ack: 5 }]);
  assert.deepEqual(offer.incoming, { type: "offer", sdp: "v=0" });
  assert.equal(p.remoteId, 2);
  const m = p.peerMessage({ hi: 1 }) as any;
  assert.equal(m.peer_msg.to, 2);
  assert.equal(m.peer_msg.from, 7);
  assert.equal(p.receive(JSON.stringify({ hb: 1 })).replies[0].hasOwnProperty("hb"), true);
  const c = p.receive(JSON.stringify({ peer_msg: { from: 2, msg: JSON.stringify({ candidate: "candidate:1 1 udp 1 1.1.1.1 1 typ host" }) } }));
  assert.equal((c.incoming as any).candidate.sdpMLineIndex, 0);
  assert.deepEqual(p.receive(JSON.stringify({ peer_msg: { from: 2, msg: "BYE" } })).incoming, { type: "closed", reason: "bye" });
  assert.deepEqual(p.receive(JSON.stringify({ error: "peerRemoved" })).incoming, { type: "closed", reason: "peer-removed" });
  assert.throws(() => p.receive(JSON.stringify({ error: "nope" })));
  assert.throws(() => p.receive("{"));
});

test("URL de sign_in", () => {
  assert.equal(signInUrl("wss://h.example:443/nvst/", "peer-1", "sess 1"), "wss://h.example/nvst/sign_in?peer_id=peer-1&version=3.0&peer_role=1&pairing_id=sess%201");
  assert.ok(signInUrl("wss://h.example/sign_in", "p", "s", true).endsWith("&reconnect=1"));
  assert.throws(() => signInUrl("ws://h.example/", "p", "s"));
  assert.throws(() => signInUrl("wss://u:p@h.example/", "p", "s"));
});
