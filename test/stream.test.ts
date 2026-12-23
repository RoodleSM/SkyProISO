import test from "node:test";
import assert from "node:assert/strict";
import { StreamSession, RtcDataChannelLike, RtcPeerConnectionLike, SignalingLike } from "../src/engine/stream.js";
import type { Incoming } from "../src/engine/signaling.js";

const session = { sessionId: "s", iceServers: [{ urls: ["stun:x"] }] };
const localAnswer = "v=0\r\na=ice-ufrag:L\r\na=ice-pwd:P\r\na=fingerprint:sha-256 AA:BB\r\n";

class FakeChannel implements RtcDataChannelLike {
  readyState = "connecting"; binaryType = "blob"; sent: Buffer[] = [];
  onopen: any = null; onclose: any = null; onmessage: any = null;
  constructor(public label: string, public init?: any) {}
  send(d: any) { this.sent.push(Buffer.from(d)); }
  close() { this.readyState = "closed"; }
  open() { this.readyState = "open"; this.onopen?.(); }
}
function fakePc() {
  const channels: FakeChannel[] = [];
  const added: any[] = [];
  const pc: RtcPeerConnectionLike & { channels: FakeChannel[]; added: any[]; closed: boolean } = {
    channels, added, closed: false, localDescription: null, connectionState: "new",
    onicecandidate: null, ontrack: null, onconnectionstatechange: null,
    async setRemoteDescription() {}, async createAnswer() { return { type: "answer", sdp: localAnswer }; },
    async setLocalDescription(d: any) { this.localDescription = { type: "answer", sdp: d.sdp }; },
    async addIceCandidate(c: any) { added.push(c); },
    createDataChannel(label: string, init?: any) { const c = new FakeChannel(label, init); channels.push(c); return c; },
    close() { this.closed = true; },
  };
  return pc;
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test("negocia: oferta → resposta + nvstSdp, canais corretos, handshake, input, heartbeat e liberação ao fechar", async () => {
  const pc = fakePc();
  const sent: any[] = [];
  let push!: (m: Incoming) => void;
  const signaling: SignalingLike = { async connect() {}, sendPeerInfo: (w, h) => sent.push({ info: `${w}x${h}` }), sendPeer: (p) => sent.push(p), close() { sent.push("closed"); } };
  const st = new StreamSession({ session, createPeerConnection: () => pc, signalingFactory: (ev) => { push = ev.onMessage; return signaling; } });
  const states: string[] = [];
  st.on("state", (s) => states.push(s));
  const ready = new Promise<number>((r) => st.once("input-ready", r));
  await st.start();
  assert.deepEqual(sent[0], { info: "1920x1080" });

  // candidato que chega antes da oferta fica na fila
  push({ type: "candidate", candidate: { candidate: "candidate:1", sdpMLineIndex: 0 } });
  push({ type: "offer", sdp: "v=0\na=ri.partialReliableThresholdMs:44\n" });
  await tick();

  assert.deepEqual(pc.channels.map((c) => c.label), ["stats_channel", "input_channel_v1", "input_channel_partially_reliable"]);
  assert.equal(pc.channels[2].init.maxPacketLifeTime, 44);
  const answer = sent.find((m) => m.type === "answer");
  assert.equal(answer.sdp, localAnswer);
  assert.ok(answer.nvstSdp.includes("a=general.iceUserNameFragment:L"));
  assert.equal(pc.added.length, 1);
  assert.equal(st.sendKey(65, true), false); // ainda sem handshake

  pc.channels[1].open(); pc.channels[2].open();
  pc.channels[1].onmessage({ data: Uint8Array.from([0x0e, 2, 3, 0]).buffer });
  assert.equal(await ready, 3);
  assert.ok(st.inputReady);

  assert.ok(st.sendKey(65, true));
  assert.ok(st.sendMouseMove(3, -3));
  const keyFrame = pc.channels[1].sent[0];
  assert.equal(keyFrame[0], 0x23);          // enquadrado (v3)
  assert.equal(keyFrame[9], 0x22);
  assert.equal(keyFrame.readUInt32LE(10), 3); // key down

  st.setPaused(true);                       // solta a tecla 65
  assert.equal(pc.channels[1].sent.at(-1)!.readUInt32LE(10), 4);
  const before = pc.channels[1].sent.length;
  assert.equal(st.sendKey(66, true), false); // pausado não encaminha
  assert.equal(pc.channels[1].sent.length, before);

  st.close("test");
  assert.ok(pc.closed);
  assert.ok(sent.includes("closed"));
  assert.equal(states.at(-1), "closed");
});

test("falhas: segunda oferta, BYE e candidatos em excesso fecham a sessão com erro/razão", async () => {
  const pc = fakePc();
  let push!: (m: Incoming) => void;
  const signaling: SignalingLike = { async connect() {}, sendPeerInfo() {}, sendPeer() {}, close() {} };
  const st = new StreamSession({ session, createPeerConnection: () => pc, signalingFactory: (ev) => { push = ev.onMessage; return signaling; } });
  const errors: Error[] = []; const reasons: string[] = [];
  st.on("error", (e) => errors.push(e)); st.on("closed", (r) => reasons.push(r));
  await st.start();
  push({ type: "offer", sdp: "v=0" }); await tick();
  push({ type: "offer", sdp: "v=0" }); await tick();
  assert.match(errors[0].message, /renegotiation/);
  assert.deepEqual(reasons, ["error"]);

  const st2 = new StreamSession({ session, createPeerConnection: () => fakePc(), signalingFactory: (ev) => { push = ev.onMessage; return signaling; } });
  const r2: string[] = []; st2.on("closed", (r) => r2.push(r));
  await st2.start();
  push({ type: "closed", reason: "bye" }); await tick();
  assert.deepEqual(r2, ["bye"]);

  const st3 = new StreamSession({ session, createPeerConnection: () => fakePc(), signalingFactory: (ev) => { push = ev.onMessage; return signaling; } });
  const e3: Error[] = []; st3.on("error", (e) => e3.push(e));
  await st3.start();
  for (let i = 0; i < 65; i++) push({ type: "candidate", candidate: { candidate: `c${i}`, sdpMLineIndex: 0 } });
  await tick();
  assert.match(e3[0].message, /Too many queued/);
});
