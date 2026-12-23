import { EventEmitter } from "node:events";
import type { Incoming, IceCandidateInit } from "./signaling.js";
import { nvstAnswer, partialReliability } from "./sdp.js";
import { HeldInput, InputChannelState, KIND, GamepadState, gamepadPacket, heartbeatPacket, keyPacket, mouseAbsolutePacket, mouseButtonPacket, mouseMovePacket, wheelPacket, validatePacket } from "./input.js";
import { DEFAULT_SETTINGS, EngineError, SessionInfo, StreamSettings } from "./types.js";
import { parseResolution } from "./util.js";

// Interfaces mínimas de WebRTC: casam com o RTCPeerConnection do navegador/Electron
// e com polyfills de Node (node-datachannel/polyfill, werift, @roamhq/wrtc).
export interface RtcDataChannelLike {
  readyState: string; label: string;
  send(data: any): void;
  close(): void;
  binaryType?: string;
  onopen: ((ev?: any) => void) | null;
  onclose: ((ev?: any) => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
}
export interface RtcPeerConnectionLike {
  localDescription: { type: string; sdp: string } | null;
  setRemoteDescription(d: { type: "offer"; sdp: string }): Promise<void>;
  createAnswer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(d: any): Promise<void>;
  addIceCandidate(c: IceCandidateInit): Promise<void>;
  createDataChannel(label: string, init?: any): RtcDataChannelLike;
  close(): void;
  onicecandidate: ((ev: { candidate: (IceCandidateInit & { toJSON?: () => IceCandidateInit }) | null }) => void) | null;
  ontrack: ((ev: any) => void) | null;
  onconnectionstatechange: (() => void) | null;
  connectionState: string;
  getStats?(): Promise<Iterable<any> | { forEach(cb: (v: any) => void): void }>;
}
export type PeerConnectionFactory = (config: { iceServers: { urls: string[]; username?: string; credential?: string }[] }) => RtcPeerConnectionLike;

export interface StreamEvents {
  /** Recebe cada MediaStreamTrack (vídeo/áudio) — ligue ao <video>/pipeline de decode do app. */
  track: [ev: any];
  state: [state: "signaling" | "negotiating" | "connected" | "input-ready" | "closed"];
  "input-ready": [protocolVersion: number];
  error: [e: Error];
  closed: [reason: string];
}

export interface StreamOptions {
  /** Só o que o stream precisa; o URL de signaling fica com a fábrica de signaling. */
  session: Pick<SessionInfo, "sessionId" | "iceServers">;
  createPeerConnection: PeerConnectionFactory;
  settings?: Partial<StreamSettings>;
  /** Cria o transporte de signaling (ws no Node; ponte IPC no Electron). */
  signalingFactory: (ev: { onMessage(m: Incoming): void; onError(e: Error): void }) => SignalingLike;
  startTimeoutMs?: number;
}

export interface SignalingLike {
  connect(): Promise<void>;
  sendPeerInfo(w: number, h: number): void;
  sendPeer(payload: unknown): void;
  close(): void;
}

/**
 * Sessão de stream WebRTC: signaling → oferta do servidor → resposta + nvstSdp → canais de input.
 * Segue webrtc/mod.rs do OpenNOW. Vídeo/áudio chegam em `track`; input pelos métodos send*.
 */
export class StreamSession extends EventEmitter<StreamEvents> {
  private pc?: RtcPeerConnectionLike;
  private signaling?: SignalingLike;
  private reliable?: RtcDataChannelLike;
  private partial?: RtcDataChannelLike;
  private input = new InputChannelState();
  private held = new HeldInput();
  private pending: IceCandidateInit[] = [];
  private gotOffer = false;
  private closed = false;
  private paused = false;
  private hb?: ReturnType<typeof setInterval>;
  private timer?: ReturnType<typeof setTimeout>;
  private settings: StreamSettings;

  constructor(private opts: StreamOptions) {
    super();
    this.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
  }

  get inputReady() { return this.input.ready && !this.closed; }

  /** Estatísticas de vídeo recebido (fps, bitrate, resolução, perdas, jitter). */
  async videoStats(): Promise<{ fps?: number; width?: number; height?: number; bytes: number; packetsLost: number; jitterMs?: number; codec?: string } | undefined> {
    const rep = await this.pc?.getStats?.();
    if (!rep) return undefined;
    let out: any;
    (rep as any).forEach((r: any) => {
      if (r.type === "inbound-rtp" && (r.kind === "video" || r.mediaType === "video")) {
        out = { fps: r.framesPerSecond, width: r.frameWidth, height: r.frameHeight, bytes: r.bytesReceived ?? 0, packetsLost: r.packetsLost ?? 0, jitterMs: r.jitter !== undefined ? r.jitter * 1000 : undefined };
      }
    });
    return out;
  }

  async start(): Promise<void> {
    const handlers = { onMessage: (m: Incoming) => void this.onSignal(m), onError: (e: Error) => this.fail(e) };
    this.signaling = this.opts.signalingFactory(handlers);
    this.emit("state", "signaling");
    await this.signaling.connect();
    const [w, h] = parseResolution(this.settings.resolution);
    this.signaling.sendPeerInfo(w, h);
    this.timer = setTimeout(() => {
      if (!this.gotOffer) this.fail(new EngineError("webrtc-signaling-failed", "Timed out waiting for the WebRTC offer"));
    }, this.opts.startTimeoutMs ?? 20_000);
  }

  private async onSignal(m: Incoming) {
    if (this.closed) return;
    try {
      if (m.type === "closed") return this.close(m.reason);
      if (m.type === "candidate") {
        if (!this.pc || !this.gotOffer) {
          if (this.pending.length >= 64) throw new EngineError("webrtc-signaling-failed", "Too many queued ICE candidates");
          this.pending.push(m.candidate);
        } else await this.pc.addIceCandidate(m.candidate);
        return;
      }
      if (this.gotOffer) throw new EngineError("webrtc-signaling-failed", "WebRTC renegotiation requires a fresh session start");
      this.gotOffer = true;
      await this.negotiate(m.sdp);
    } catch (e) { this.fail(e as Error); }
  }

  private async negotiate(offer: string) {
    this.emit("state", "negotiating");
    const threshold = partialReliability(offer);
    const pc = this.opts.createPeerConnection({ iceServers: this.opts.session.iceServers });
    this.pc = pc;
    pc.ontrack = (ev) => this.emit("track", ev);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") this.emit("state", "connected");
      if (pc.connectionState === "failed") this.fail(new EngineError("webrtc-disconnected", "WebRTC transport failed"));
    };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      const c = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
      this.signaling?.sendPeer({ candidate: c.candidate, sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? 0 });
    };
    await pc.setRemoteDescription({ type: "offer", sdp: offer });
    // Mesmos 3 canais que o cliente nativo cria (transport/webrtc/input.rs).
    pc.createDataChannel("stats_channel", { ordered: false, maxRetransmits: 0 });
    this.reliable = pc.createDataChannel("input_channel_v1");
    this.partial = pc.createDataChannel("input_channel_partially_reliable", { ordered: false, maxPacketLifeTime: threshold });
    for (const ch of [this.reliable, this.partial]) ch.binaryType = "arraybuffer";
    this.reliable.onopen = () => this.channelOpen("reliable");
    this.partial.onopen = () => this.channelOpen("partial");
    this.reliable.onmessage = (ev) => {
      const bytes = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : ArrayBuffer.isView(ev.data) ? new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength) : undefined;
      if (bytes) this.reportReady(this.input.data(bytes));
    };
    const onClose = () => { if (this.input.ready) this.input.closed(); };
    this.reliable.onclose = this.partial.onclose = onClose;

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const localSdp = pc.localDescription?.sdp ?? answer.sdp;
    if (!localSdp) throw new EngineError("webrtc-signaling-failed", "Missing local answer");
    const nvst = nvstAnswer(offer, localSdp, this.settings);
    this.signaling!.sendPeer({ type: "answer", sdp: localSdp, nvstSdp: nvst });
    for (const c of this.pending.splice(0)) await pc.addIceCandidate(c);
    if (this.timer) clearTimeout(this.timer);
  }

  private channelOpen(which: "reliable" | "partial") { this.reportReady(this.input.opened(which)); }

  private reportReady(version: number | undefined) {
    if (version === undefined) return;
    this.hb = setInterval(() => this.sendRaw(heartbeatPacket(), true), 2000);
    this.emit("state", "input-ready");
    this.emit("input-ready", version);
  }

  // ---- input ----
  private sendRaw(packet: Buffer, force = false) {
    if (!this.inputReady || !this.reliable || this.reliable.readyState !== "open") return false;
    if (this.paused && !force) return false;
    const kind = validatePacket(packet);
    if (!force) this.held.note(kind, packet);
    // O OpenNOW envia todo o input pelo canal confiável (partial = não suportado no transporte nativo).
    this.reliable.send(this.input.encode(packet));
    return true;
  }
  private ts() { return this.input.elapsedUs(); }
  sendKey(virtualKey: number, pressed: boolean, modifiers = 0) { return this.sendRaw(keyPacket(virtualKey, pressed, modifiers, this.ts())); }
  sendMouseMove(dx: number, dy: number) { return this.sendRaw(mouseMovePacket(dx, dy, this.ts())); }
  sendMouseAbsolute(x: number, y: number, w: number, h: number) { return this.sendRaw(mouseAbsolutePacket(x, y, w, h, this.ts())); }
  sendMouseButton(button: number, pressed: boolean) { return this.sendRaw(mouseButtonPacket(button, pressed, this.ts())); }
  sendWheel(dx: number, dy: number) { return this.sendRaw(wheelPacket(dx, dy, this.ts())); }
  sendGamepad(g: GamepadState) { return this.sendRaw(gamepadPacket(g, this.ts())); }
  /** F13 down/up, igual ao "anti-AFK" do OpenNOW. */
  antiAfk() { return this.sendKey(0x7c, true) && this.sendKey(0x7c, false); }

  get isPaused() { return this.paused; }
  /** Pausa o encaminhamento e solta teclas/botões/pads presos (sem re-pressionar ao retomar). */
  setPaused(paused: boolean) {
    if (paused && !this.paused) this.releaseAll();
    this.paused = paused;
  }
  private releaseAll() {
    if (!this.inputReady) return;
    for (const p of this.held.releaseAll(this.ts())) this.sendRaw(p, true);
  }

  private fail(e: Error) {
    if (this.closed) return;
    this.emit("error", e);
    this.close("error");
  }

  close(reason = "closed") {
    if (this.closed) return;
    this.closed = true;
    try { this.releaseAllSafe(); } catch { /* ignore */ }
    if (this.hb) clearInterval(this.hb);
    if (this.timer) clearTimeout(this.timer);
    this.signaling?.close();
    this.reliable?.close(); this.partial?.close();
    this.pc?.close();
    this.emit("state", "closed");
    this.emit("closed", reason);
  }
  private releaseAllSafe() {
    if (this.reliable?.readyState === "open" && this.input.ready) {
      for (const p of this.held.releaseAll(this.ts())) { try { this.reliable.send(this.input.encode(p)); } catch { /* ignore */ } }
    }
  }
}
export { KIND };
