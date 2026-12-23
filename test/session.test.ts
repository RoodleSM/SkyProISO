import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { DeviceAuth } from "../src/engine/auth.js";
import { buildCreateBody, CloudMatchClient, parseSession, selectSignaling, signalingEndpoint } from "../src/engine/cloudmatch.js";
import { DEFAULT_SETTINGS } from "../src/engine/types.js";

const tokens = () => ({ accessToken: "acc", idToken: "idt", expiresAt: Date.now() + 3_600_000 });

function server(handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void) {
  const reqs: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const s = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { reqs.push({ method: req.method!, url: req.url!, headers: req.headers, body }); handler(req, body, res); });
  });
  return new Promise<{ url: string; reqs: typeof reqs; close(): void }>((r) => s.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, reqs, close: () => s.close() })));
}
const json = (res: http.ServerResponse, code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const ok = (session: object) => ({ requestStatus: { statusCode: 1 }, session });

test("corpo de criação segue o modo WebRTC do OpenNOW", () => {
  const b = buildCreateBody("100", { ...DEFAULT_SETTINGS, fps: 120, resolution: "2560x1440" }, "dev", { timezoneOffsetMs: -10_800_000 });
  const d = b.sessionRequestData;
  assert.equal(d.appId, 100);
  assert.equal(d.secureRTSPSupported, false);
  assert.equal(d.streamerVersion, 1);
  assert.equal(d.enhancedStreamMode, 1);
  assert.equal(d.clientRequestMonitorSettings[0].widthInPixels, 2560);
  assert.equal(d.clientRequestMonitorSettings[0].framesPerSecond, 120);
  assert.equal(d.requestedStreamingFeatures.reflex, true);
  assert.ok(d.metaData.some((m) => m.key === "GSStreamerType" && m.value === "WebRTC"));
  assert.ok(!("requestedAudioFormat" in d) && !("transport" in d));
  assert.equal(d.clientTimezoneOffset, -10_800_000);
});

test("seleção do endpoint de signaling", () => {
  assert.equal(signalingEndpoint({ usage: 14, ip: "1.2.3.4", port: 443, resourcePath: "/nvst/" }), "wss://1.2.3.4/nvst/");
  assert.equal(signalingEndpoint({ usage: 14, ip: "1.2.3.4", port: 8443, resourcePath: "/nvst/" }), "wss://1.2.3.4:8443/nvst/");
  assert.equal(signalingEndpoint({ usage: 14, resourcePath: "rtsps://h.example:322/x?y=1" }), "wss://h.example/nvst/");
  assert.equal(signalingEndpoint({ usage: 2, ip: "1.2.3.4", resourcePath: "/nvst/" }), undefined);
  assert.equal(signalingEndpoint({ usage: 14, ip: "0.0.0.0", resourcePath: "/nvst/" }), undefined);
  assert.equal(selectSignaling([{ usage: 2, ip: "9.9.9.9", port: 1 }, { usage: 14, ip: "5.6.7.8", resourcePath: "/nvst/" }]), "wss://5.6.7.8/nvst/");
});

test("parseSession: fase, fila, mídia, ICE padrão e host de controle confiável", () => {
  const s = parseSession(ok({
    sessionId: "s1", status: 2, seatSetupInfo: { queuePosition: 3, seatSetupStep: 1 },
    sessionControlInfo: { ip: "np-ams-01.cloudmatchbeta.nvidiagrid.net" },
    connectionInfo: [{ usage: 14, ip: "5.6.7.8", resourcePath: "/nvst/" }, { usage: 2, ip: "5.6.7.8", port: 49100 }],
    sessionRequestData: { appId: 7 },
  }), "https://base.nvidiagrid.net/", "0");
  assert.equal(s.phase, "ready");
  assert.equal(s.queuePosition, 3);
  assert.equal(s.seatSetupStep, 1);
  assert.equal(s.controlBase, "https://np-ams-01.cloudmatchbeta.nvidiagrid.net/");
  assert.deepEqual(s.media, { ip: "5.6.7.8", port: 49100 });
  assert.equal(s.iceServers.length, 3);
  const evil = parseSession(ok({ sessionId: "s2", status: 1, sessionControlInfo: { ip: "attacker.example" } }), "https://base.nvidiagrid.net/", "0");
  assert.equal(evil.controlBase, "https://base.nvidiagrid.net/");
  assert.throws(() => parseSession({ session: {} }, "https://b/", "0"));
});

test("create → poll (fila só diminui) → ready → stop", async () => {
  let polls = 0;
  const srv = await server((req, _b, res) => {
    if (req.method === "POST") return json(res, 200, ok({ sessionId: "abc", status: 1, seatSetupInfo: { queuePosition: 5, seatSetupStep: 1 } }));
    if (req.method === "DELETE") return json(res, 200, { requestStatus: { statusCode: 1 } });
    polls++;
    if (polls === 1) return json(res, 200, ok({ sessionId: "abc", status: 1, seatSetupInfo: { queuePosition: 2 } }));
    if (polls === 2) return json(res, 200, ok({ sessionId: "abc", status: 1, seatSetupInfo: { queuePosition: 4 } }));
    json(res, 200, ok({ sessionId: "abc", status: 2, connectionInfo: [{ usage: 14, ip: "5.6.7.8", resourcePath: "/nvst/" }], iceServerConfiguration: { iceServers: [{ urls: "turn:t.example", username: "u", credential: "c" }] } }));
  });
  try {
    const cm = new CloudMatchClient({ tokens, deviceId: "dev1", baseUrl: srv.url });
    const info = await cm.create("1234", { title: "Jogo" });
    const create = srv.reqs[0];
    assert.equal(create.method, "POST");
    assert.ok(create.url.startsWith("/v2/session?keyboardLayout=en-US&languageCode=en_US"));
    assert.equal(create.headers.authorization, "GFNJWT idt");
    assert.equal(create.headers["nv-client-streamer"], "WEBRTC");
    assert.equal(create.headers["x-device-id"], "dev1");
    assert.equal(JSON.parse(create.body).sessionRequestData.appId, 1234);
    const seen: (number | undefined)[] = [];
    const ready = await cm.waitUntilReady(info, { sleep: async () => {}, onProgress: (s) => seen.push(s.queuePosition) });
    assert.deepEqual(seen, [5, 2, 2, undefined]); // pronto: sem fila
    assert.equal(ready.phase, "ready");
    assert.equal(ready.signalingUrl, "wss://5.6.7.8/nvst/");
    assert.deepEqual(ready.iceServers, [{ urls: ["turn:t.example"], username: "u", credential: "c" }]);
    await cm.stop(ready);
    assert.equal(srv.reqs.at(-1)!.method, "DELETE");
    assert.equal(srv.reqs.at(-1)!.url, "/v2/session/abc");
  } finally { srv.close(); }
});

test("erros do CloudMatch: conflito, 401, status rejeitado, falha na fila", async () => {
  const mode = { v: "conflict" };
  const srv = await server((req, _b, res) => {
    if (mode.v === "conflict") return json(res, 200, { requestStatus: { statusCode: 11, statusDescription: "SESSION_LIMIT_EXCEEDED" } });
    if (mode.v === "401") return json(res, 401, {});
    if (mode.v === "reject") return json(res, 200, { requestStatus: { statusCode: 3, statusDescription: "NOPE" } });
    return json(res, 200, ok({ sessionId: "x", status: 9 }));
  });
  try {
    const cm = new CloudMatchClient({ tokens, deviceId: "d", baseUrl: srv.url });
    await assert.rejects(cm.create("1"), (e: any) => e.code === "session_error" || e.code === "session_conflict");
    mode.v = "401"; await assert.rejects(cm.create("1"), { code: "auth_required" });
    mode.v = "reject"; await assert.rejects(cm.create("1"), { code: "session_error", message: "NOPE" });
    mode.v = "failed";
    const info = parseSession(ok({ sessionId: "x", status: 9 }), srv.url, "1");
    await assert.rejects(cm.waitUntilReady(info, { sleep: async () => {} }), { code: "session_failed" });
  } finally { srv.close(); }
});

test("login por device flow: pending → slow_down → autorizado, e refresh preserva refresh token", async () => {
  const calls: { url: string; body: string }[] = [];
  const queue: any[] = [
    { ok: false, status: 400, body: { error: "authorization_pending" } },
    { ok: false, status: 400, body: { error: "slow_down" } },
    { ok: true, status: 200, body: { access_token: "A", refresh_token: "R", id_token: "I", expires_in: 3600 } },
  ];
  const fetch = async (url: string, init: any) => {
    calls.push({ url, body: String(init.body) });
    if (url.endsWith("/device/authorize")) return { ok: true, status: 200, json: async () => ({ device_code: "dc", user_code: "ABCD", verification_uri: "https://v", verification_uri_complete: "https://v?c=ABCD", expires_in: 600, interval: 1 }), text: async () => "" };
    if (init.body.includes("grant_type=refresh_token")) return { ok: true, status: 200, json: async () => ({ access_token: "A2", expires_in: 3600 }), text: async () => "" };
    const n = queue.shift();
    return { ok: n.ok, status: n.status, json: async () => n.body, text: async () => "" };
  };
  const auth = new DeviceAuth({ fetch, deviceId: "dev" });
  const ch = await auth.startLogin();
  assert.equal(ch.userCode, "ABCD");
  assert.ok(calls[0].body.includes("idp_id=") && calls[0].body.includes("device_id=dev"));
  const waits: number[] = [];
  const t = await auth.waitForLogin(ch, async (ms) => { waits.push(ms); });
  assert.deepEqual(waits, [1000, 6000]); // slow_down soma 5 s
  assert.equal(t.accessToken, "A");
  const r = await auth.refresh(t);
  assert.equal(r.accessToken, "A2");
  assert.equal(r.refreshToken, "R");
  assert.equal(r.idToken, "I");
  assert.equal((await auth.ensureFresh(t)).accessToken, "A"); // ainda válido
});
