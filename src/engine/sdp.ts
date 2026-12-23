import { VIDEO_ATTRIBUTES } from "./videoAttributes.js";
import { EngineError, StreamSettings } from "./types.js";
import { parseResolution } from "./util.js";

const attribute = (sdp: string, name: string): string | undefined => {
  const prefix = `a=${name}:`;
  for (const line of sdp.split(/\r?\n/)) if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  return undefined;
};

export function partialReliability(offer: string): number {
  const v = Number(attribute(offer, "ri.partialReliableThresholdMs") ?? "30");
  if (!Number.isInteger(v) || v <= 0 || v > 65535) throw new EngineError("webrtc-signaling-failed", "Invalid input partial reliability threshold");
  return v;
}

function inputMask(offer: string, name: string, fallback: number): number {
  const v = attribute(offer, name);
  if (v === undefined) return fallback;
  let n: number;
  if (v.startsWith("0x")) n = Number.parseInt(v.slice(2), 16);
  else if (v === "-1") n = 0xffffffff;
  else n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff || Number.isNaN(n)) throw new EngineError("webrtc-signaling-failed", "Invalid input capability mask");
  return n;
}

/** Porta de nvst_answer() (sdp.rs): o "nvstSdp" enviado junto com a resposta SDP. */
export function nvstAnswer(offer: string, localAnswer: string, s: Pick<StreamSettings, "resolution" | "fps" | "maxBitrateKbps" | "colorQuality">): string {
  const ufrag = attribute(localAnswer, "ice-ufrag");
  const pwd = attribute(localAnswer, "ice-pwd");
  const fpLine = localAnswer.split(/\r?\n/).find((l) => l.startsWith("a=fingerprint:sha-256 "));
  const fingerprint = fpLine?.slice("a=fingerprint:sha-256 ".length).trim();
  if (!ufrag || !pwd || !fingerprint) throw new EngineError("webrtc-signaling-failed", "Local WebRTC answer lacks ICE credentials or SHA-256 fingerprint");
  const threshold = partialReliability(offer);
  const hid = inputMask(offer, "ri.hidDeviceMask", 0xffffffff);
  const partialHid = inputMask(offer, "ri.enablePartiallyReliableTransferHid", hid);
  const partialPad = inputMask(offer, "ri.enablePartiallyReliableTransferGamepad", 15);
  const [width, height] = parseResolution(s.resolution);
  const fps = s.fps;
  const maximum = Math.min(Math.max(Math.trunc(s.maxBitrateKbps), 1000), 200_000);
  const minimum = Math.min(maximum, 5000);
  const initial = Math.max(minimum, Math.trunc(maximum / 4));
  const frameTime = Math.max(Math.trunc(950_000 / Math.max(fps, 1)), 1000);
  const bitDepth = s.colorQuality === "10bit_420" ? 10 : 8;
  const lines = [
    "v=0", "o=SdpTest test_id_13 14 IN IPv4 127.0.0.1", "s=-", "t=0 0",
    `a=general.icePassword:${pwd}`,
    `a=general.iceUserNameFragment:${ufrag}`,
    `a=general.dtlsFingerprint:${fingerprint}`,
    ...VIDEO_ATTRIBUTES,
    `a=video.framePacing.pid.minTargetFrameTimeUs:${frameTime}`,
  ];
  if (fps > 60) {
    lines.push("a=vqos.resControl.dfc.useClientFpsPerf:0", "a=bwe.iirFilterFactor:8", "a=video.encoderFeatureSetting:47",
      "a=video.encoderPreset:6", `a=vqos.maxStreamFpsEstimate:${fps}`);
    const t = fps === 90 ? [9, 11] : fps === 120 ? [6, 9] : fps >= 240 ? [18, 9] : undefined;
    if (t) lines.push(`a=video.fbcDynamicFpsGrabTimeoutMs:${t[0]}`, `a=vqos.resControl.cpmRtc.decodeTimeThresholdMs:${t[1]}`);
  }
  if (fps >= 240) {
    lines.push("a=video.enableNextCaptureMode:1", "a=video.videoSplitEncodeStripsPerFrame:3",
      "a=video.updateSplitEncodeStateDynamically:1", "a=vqos.rtcPreemptiveIdrSettings.minBurstNackSize:65535",
      "a=vqos.rtcPreemptiveIdrSettings.minNackPacketCaptureAgeMs:65535");
  }
  lines.push(
    `a=packetPacing.numGroups:${fps === 120 ? 3 : 5}`,
    `a=video.clientViewportWd:${width}`,
    `a=video.clientViewportHt:${height}`,
    `a=video.maxFPS:${fps}`,
    `a=video.bitDepth:${bitDepth}`,
    `a=video.initialBitrateKbps:${initial}`,
    `a=video.initialPeakBitrateKbps:${initial}`,
    `a=vqos.bw.maximumBitrateKbps:${maximum}`,
    `a=vqos.bw.minimumBitrateKbps:${minimum}`,
    `a=vqos.bw.peakBitrateKbps:${maximum}`,
    `a=vqos.bw.serverPeakBitrateKbps:${maximum}`,
    `a=vqos.grc.maximumBitrateKbps:${maximum}`,
    "m=audio 0 RTP/AVP", "a=msid:audio",
    "m=application 0 RTP/AVP", "a=msid:input_1",
    `a=ri.partialReliableThresholdMs:${threshold}`,
    `a=ri.hidDeviceMask:${hid}`,
    `a=ri.enablePartiallyReliableTransferGamepad:${partialPad}`,
    `a=ri.enablePartiallyReliableTransferHid:${partialHid}`,
    "",
  );
  return lines.join("\n");
}
