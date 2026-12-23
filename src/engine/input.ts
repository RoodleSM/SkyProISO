// Formato de fio do input NVST (core/lib.rs::captured_input_packet + transport/webrtc/input.rs).
// O "tipo" é u32 little-endian; os campos seguintes são big-endian, exceto o gamepad (tudo LE).

const buf = (n: number) => { const b = Buffer.alloc(n); return b; };
const ts64 = (b: Buffer, off: number, us: number, le = false) => {
  const v = BigInt(Math.max(0, Math.trunc(us)));
  le ? b.writeBigUInt64LE(v, off) : b.writeBigUInt64BE(v, off);
};
const clamp16 = (n: number) => Math.max(-32768, Math.min(32767, Math.trunc(n)));

export const KIND = { heartbeat: 2, keyDown: 3, keyUp: 4, mouseAbs: 5, mouseRel: 7, mouseDown: 8, mouseUp: 9, wheel: 10, gamepad: 12 } as const;

export function keyPacket(virtualKey: number, pressed: boolean, modifiers: number, tsUs: number): Buffer {
  const b = buf(18);
  b.writeUInt32LE(pressed ? KIND.keyDown : KIND.keyUp, 0);
  b.writeUInt16BE(virtualKey & 0xffff, 4);
  b.writeUInt16BE(modifiers & 0xffff, 6);
  b.writeUInt16BE(0, 8);
  ts64(b, 10, tsUs);
  return b;
}

export function mouseMovePacket(dx: number, dy: number, tsUs: number): Buffer {
  const b = buf(22);
  b.writeUInt32LE(KIND.mouseRel, 0);
  b.writeInt16BE(clamp16(dx), 4);
  b.writeInt16BE(clamp16(dy), 6);
  ts64(b, 14, tsUs);
  return b;
}

export function mouseAbsolutePacket(x: number, y: number, width: number, height: number, tsUs: number): Buffer {
  const b = buf(26);
  b.writeUInt32LE(KIND.mouseAbs, 0);
  b.writeUInt16BE(x & 0xffff, 4);
  b.writeUInt16BE(y & 0xffff, 6);
  b.writeUInt16BE(0, 8);
  b.writeUInt16BE(width & 0xffff, 10);
  b.writeUInt16BE(height & 0xffff, 12);
  b.writeUInt32BE(0, 14);
  ts64(b, 18, tsUs);
  return b;
}

/** button: 1=esquerdo, 2=meio, 3=direito, 4/5=laterais (convenção do cliente oficial). */
export function mouseButtonPacket(button: number, pressed: boolean, tsUs: number): Buffer {
  const b = buf(18);
  b.writeUInt32LE(pressed ? KIND.mouseDown : KIND.mouseUp, 0);
  b.writeUInt8(button & 0xff, 4);
  ts64(b, 10, tsUs);
  return b;
}

export function wheelPacket(dx: number, dy: number, tsUs: number): Buffer {
  const b = buf(22);
  b.writeUInt32LE(KIND.wheel, 0);
  b.writeInt16BE(clamp16(dx), 4);
  b.writeInt16BE(clamp16(dy), 6);
  ts64(b, 14, tsUs);
  return b;
}

export interface GamepadState {
  /** 0..3 */
  controllerId: number;
  /** bitmap de controles conectados (ex.: 1 << id) */
  bitmap: number;
  /** máscara XInput de botões (u16) */
  buttons: number;
  leftTrigger: number; rightTrigger: number; // 0..255
  leftStickX: number; leftStickY: number; rightStickX: number; rightStickY: number; // i16
}

export function gamepadPacket(g: GamepadState, tsUs: number): Buffer {
  const b = buf(38);
  let o = 0;
  b.writeUInt32LE(KIND.gamepad, o); o += 4;
  b.writeUInt16LE(26, o); o += 2;
  b.writeUInt16LE(g.controllerId & 3, o); o += 2;
  b.writeUInt16LE(g.bitmap & 0xffff, o); o += 2;
  b.writeUInt16LE(20, o); o += 2;
  b.writeUInt16LE(g.buttons & 0xffff, o); o += 2;
  b.writeUInt16LE(((g.leftTrigger & 0xff) | ((g.rightTrigger & 0xff) << 8)) & 0xffff, o); o += 2;
  for (const v of [g.leftStickX, g.leftStickY, g.rightStickX, g.rightStickY]) { b.writeInt16LE(clamp16(v), o); o += 2; }
  b.writeUInt16LE(0, o); o += 2;
  b.writeUInt16LE(85, o); o += 2;
  b.writeUInt16LE(0, o); o += 2;
  ts64(b, o, tsUs, true);
  return b;
}

export const heartbeatPacket = (): Buffer => Buffer.from([2, 0, 0, 0]);

const EXPECTED: Record<number, number> = { 2: 4, 3: 18, 4: 18, 8: 18, 9: 18, 5: 26, 7: 22, 10: 22, 12: 38, 13: 6, 19: 5 };

export function validatePacket(p: Uint8Array): number {
  if (p.length < 4) throw new Error("malformed input");
  const kind = Buffer.from(p.buffer, p.byteOffset, p.length).readUInt32LE(0);
  const want = EXPECTED[kind];
  if (want === undefined) throw new Error("unsupported input");
  if (p.length !== want) throw new Error("malformed input");
  return kind;
}

/** Máquina de estados do handshake dos canais de input + enquadramento por versão. */
export class InputChannelState {
  reliableOpen = false;
  partialOpen = false;
  version?: number;
  private start?: number;
  private reported = false;

  opened(which: "reliable" | "partial"): number | undefined {
    if (which === "reliable") this.reliableOpen = true; else this.partialOpen = true;
    return this.readyVersion();
  }

  /** Dados chegando no canal confiável: 0x020e (526) LE [+ versão u16 LE] ou 0x0e + byte. */
  data(bytes: Uint8Array, nowMs = Date.now()): number | undefined {
    if (this.version === undefined && bytes.length >= 2) {
      const first = bytes[0] | (bytes[1] << 8);
      let v: number | undefined;
      if (first === 526) v = bytes.length >= 4 ? bytes[2] | (bytes[3] << 8) : 2;
      else if (bytes[0] === 0x0e) v = first;
      if (v) { this.version = v; this.start = nowMs; }
    }
    return this.readyVersion();
  }

  closed() { this.reliableOpen = this.partialOpen = false; this.version = undefined; this.reported = false; }
  get ready() { return this.reliableOpen && this.partialOpen && this.version !== undefined; }
  private readyVersion() {
    if (this.reported || !this.ready) return undefined;
    this.reported = true;
    return this.version;
  }

  /** timestamp relativo ao handshake, em µs. */
  elapsedUs(nowMs = Date.now()) { return Math.max(0, (nowMs - (this.start ?? nowMs)) * 1000); }

  encode(packet: Uint8Array, nowMs = Date.now()): Buffer {
    if (this.version === undefined) throw new Error("input handshake is incomplete");
    const kind = validatePacket(packet);
    const body = Buffer.from(packet);
    if (this.version <= 2 || kind === KIND.heartbeat) return body;
    const batched = kind === 5 || kind === 7 || kind === 12;
    const head = Buffer.alloc(batched ? 12 : 10);
    head[0] = 0x23;
    head.writeBigUInt64BE(BigInt(Math.trunc(this.elapsedUs(nowMs))), 1);
    head[9] = batched ? 0x21 : 0x22;
    if (batched) head.writeUInt16BE(body.length, 10);
    return Buffer.concat([head, body]);
  }
}

/** Acompanha teclas/botões/pads pressionados para soltar tudo em pausa/fechamento. */
export class HeldInput {
  keys = new Set<number>();
  buttons = new Set<number>();
  pads = new Map<number, number>();
  note(kind: number, p: Buffer) {
    if (kind === KIND.keyDown) { if (this.keys.size >= 256 && !this.keys.has(p.readUInt16BE(4))) throw new Error("Too many concurrently held keys"); this.keys.add(p.readUInt16BE(4)); }
    else if (kind === KIND.keyUp) this.keys.delete(p.readUInt16BE(4));
    else if (kind === KIND.mouseDown) this.buttons.add(p[4]);
    else if (kind === KIND.mouseUp) this.buttons.delete(p[4]);
    else if (kind === KIND.gamepad) this.pads.set(p.readUInt16LE(6) & 3, p.readUInt16LE(8));
  }
  /** pacotes neutros que liberam tudo (e zeram o estado). */
  releaseAll(tsUs: number): Buffer[] {
    const out: Buffer[] = [];
    for (const k of this.keys) out.push(keyPacket(k, false, 0, tsUs));
    for (const b of this.buttons) out.push(mouseButtonPacket(b, false, tsUs));
    for (const [id, bitmap] of this.pads) out.push(gamepadPacket({ controllerId: id, bitmap, buttons: 0, leftTrigger: 0, rightTrigger: 0, leftStickX: 0, leftStickY: 0, rightStickX: 0, rightStickY: 0 }, tsUs));
    this.keys.clear(); this.buttons.clear(); this.pads.clear();
    return out;
  }
}
