import { ORIGIN, SIGNALING_UA } from "./constants.js";
import { EngineError } from "./types.js";

export const SIGNALING_VERSION = "3.0";
export const MAX_SIGNALING_BYTES = 512 * 1024;
export const MAX_SDP_BYTES = 256 * 1024;
export const HEARTBEAT_MS = 5000;

export interface IceCandidateInit { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }
export type Incoming =
  | { type: "offer"; sdp: string }
  | { type: "candidate"; candidate: IceCandidateInit }
  | { type: "closed"; reason: string };

const fail = (m: string) => new EngineError("webrtc-signaling-failed", m);

/** Estado puro do protocolo de signaling (porta de signaling.rs::Protocol). */
export class SignalingProtocol {
  peerId = 0;
  remoteId = 1;
  private ack = 0;
  constructor(readonly peerName: string) {}

  peerInfo(width: number, height: number) {
    this.ack += 1;
    return {
      ackid: this.ack,
      peer_info: {
        browser: "Chrome", browserVersion: "131.0.0.0", connected: true, id: this.peerId, name: this.peerName,
        peer_role: 1, resolution: `${width}x${height}`, version: 3, signalingVersion: SIGNALING_VERSION,
      },
    };
  }

  peerMessage(payload: unknown) {
    this.ack += 1;
    return { ackid: this.ack, peer_msg: { from: this.peerId, to: this.remoteId, msg: JSON.stringify(payload) } };
  }

  receive(text: string): { replies: object[]; incoming?: Incoming } {
    if (text.length > MAX_SIGNALING_BYTES) throw fail("Signaling message exceeds size limit");
    let p: any;
    try { p = JSON.parse(text); } catch { throw fail("Invalid signaling JSON"); }
    if (p?.peer_info?.name === this.peerName && Number.isInteger(p.peer_info.id)) this.peerId = p.peer_info.id;
    const replies: object[] = [];
    if (Number.isInteger(p.ackid) && p.peer_info?.id !== this.peerId) replies.push({ ack: p.ackid });
    if (Number.isInteger(p.hb) && p.hb !== 0) { replies.push({ hb: 1 }); return { replies }; }
    if (p.error === "peerRemoved") return { replies, incoming: { type: "closed", reason: "peer-removed" } };
    if (p.error !== undefined && p.error !== null) throw fail("Server rejected signaling request");
    const msg = p?.peer_msg?.msg;
    if (typeof msg !== "string") return { replies };
    if (Number.isInteger(p.peer_msg.from)) this.remoteId = p.peer_msg.from;
    if (msg.trim() === "BYE") return { replies, incoming: { type: "closed", reason: "bye" } };
    let payload: any;
    try { payload = JSON.parse(msg); } catch { throw fail("Invalid nested peer message"); }
    if (payload.type === "offer") {
      if (typeof payload.sdp !== "string" || !payload.sdp || payload.sdp.length > MAX_SDP_BYTES) throw fail("Offer SDP is missing or exceeds size limit");
      return { replies, incoming: { type: "offer", sdp: payload.sdp } };
    }
    if (typeof payload.candidate === "string") {
      if (payload.candidate.length > 4096) throw fail("Remote ICE candidate exceeds size limit");
      const c: IceCandidateInit = { candidate: payload.candidate, sdpMid: payload.sdpMid ?? null, sdpMLineIndex: payload.sdpMLineIndex ?? null };
      if (c.sdpMid == null && c.sdpMLineIndex == null) c.sdpMLineIndex = 0;
      return { replies, incoming: { type: "candidate", candidate: c } };
    }
    return { replies };
  }
}

/** wss://host/path/sign_in?peer_id=…&version=3.0&peer_role=1&pairing_id=<sessionId> */
export function signInUrl(signalingUrl: string, peer: string, sessionId: string, reconnect = false): string {
  let u: URL;
  try { u = new URL(signalingUrl); } catch { throw fail("Invalid signalingUrl"); }
  if (u.protocol !== "wss:" || u.username || u.password || u.hash) throw fail("Signaling requires a credential-free WSS endpoint");
  const path = u.pathname.replace(/\/+$/, "");
  const full = path.endsWith("/sign_in") ? path : `${path}/sign_in`;
  const q = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `wss://${u.host}${full}?peer_id=${q(peer)}&version=${SIGNALING_VERSION}&peer_role=1&pairing_id=${q(sessionId)}${reconnect ? "&reconnect=1" : ""}`;
}

export interface SignalingEvents {
  onMessage(m: Incoming): void;
  onError(e: Error): void;
}

/** Transporte WebSocket injetável (no PC: processo principal do Electron, que consegue definir Origin e subprotocolo). */
export interface SocketLike {
  open(url: string, protocols: string[], headers: Record<string, string>, timeoutMs: number): Promise<void>;
  send(text: string): void;
  close(): void;
  onMessage(cb: (text: string) => void): void;
  onClose(cb: (code: number) => void): void;
}

export class SignalingClient {
  readonly protocol: SignalingProtocol;
  private hb?: ReturnType<typeof setInterval>;
  private opened = false;
  constructor(private sessionId: string, private signalingUrl: string, private ev: SignalingEvents, private socket: SocketLike, private opts: { reconnect?: boolean; peerName?: string } = {}) {
    const rnd = Array.from({ length: 12 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join("");
    this.protocol = new SignalingProtocol(opts.peerName ?? `peer-${rnd}`);
  }

  async connect(timeoutMs = 5000): Promise<void> {
    const url = signInUrl(this.signalingUrl, this.protocol.peerName, this.sessionId, this.opts.reconnect);
    this.socket.onMessage((text) => {
      if (text.length > MAX_SIGNALING_BYTES) { this.ev.onError(fail("Signaling message exceeds size limit")); return; }
      try {
        const { replies, incoming } = this.protocol.receive(text);
        for (const r of replies) this.send(r);
        if (incoming) this.ev.onMessage(incoming);
      } catch (e) { this.ev.onError(e as Error); }
    });
    this.socket.onClose((code) => { this.clear(); this.opened = false; this.ev.onMessage({ type: "closed", reason: `close_code=${code}` }); });
    try {
      await this.socket.open(url, [`x-nv-sessionid.${this.sessionId}`], { Origin: ORIGIN, "User-Agent": SIGNALING_UA }, timeoutMs);
    } catch (e) { throw fail(`Signaling connection failed (${(e as Error).message})`); }
    this.opened = true;
    this.hb = setInterval(() => this.send({ hb: 1 }), HEARTBEAT_MS);
  }

  private clear() { if (this.hb) clearInterval(this.hb); this.hb = undefined; }

  send(payload: object) {
    const text = JSON.stringify(payload);
    if (text.length > MAX_SIGNALING_BYTES) throw fail("Outgoing signaling message exceeds size limit");
    if (this.opened) this.socket.send(text);
  }
  sendPeerInfo(width: number, height: number) { this.send(this.protocol.peerInfo(width, height)); }
  sendPeer(payload: unknown) { this.send(this.protocol.peerMessage(payload)); }
  close() { this.clear(); this.opened = false; this.socket.close(); }
}
