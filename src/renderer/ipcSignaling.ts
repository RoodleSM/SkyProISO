import type { SignalingLike } from "../engine/stream.js";
import type { Incoming } from "../engine/signaling.js";
import type { GfnApi } from "../core/api.js";

/** Signaling que passa pelo processo principal (o navegador não pode definir Origin/subprotocolo). */
export class IpcSignaling implements SignalingLike {
  private off: (() => void)[] = [];
  constructor(private api: GfnApi, private ev: { onMessage(m: Incoming): void; onError(e: Error): void }) {}
  async connect() {
    this.off.push(this.api.signaling.onMessage((m) => this.ev.onMessage(m as Incoming)));
    this.off.push(this.api.signaling.onError((m) => this.ev.onError(new Error(m))));
    await this.api.signaling.open();
  }
  sendPeerInfo(w: number, h: number) { this.api.signaling.sendInfo(w, h); }
  sendPeer(payload: unknown) { this.api.signaling.sendPeer(payload); }
  close() { for (const o of this.off.splice(0)) o(); this.api.signaling.close(); }
}
