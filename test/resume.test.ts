import test from "node:test";
import assert from "node:assert/strict";
import { GfnEngine, MemoryTokenStore } from "../src/engine/engine.js";

type Sess = { sessionId: string; status: number; appId: number };
function rig(initial: Sess[], opts: { limitOnce?: boolean } = {}) {
  const sessions = new Map(initial.map((s) => [s.sessionId, { ...s }]));
  const calls: string[] = [];
  let limit = !!opts.limitOnce;
  const full = (s: Sess) => ({ sessionId: s.sessionId, status: s.status, sessionRequestData: { appId: String(s.appId) }, sessionControlInfo: { ip: "np.nvidiagrid.net", port: 443 },
    connectionInfo: s.status >= 2 ? [{ usage: 14, ip: "5.6.7.8", port: 443, resourcePath: "/nvst/" }] : [] });
  const f = async (url: string, init: any = {}) => {
    const u = new URL(url); const m = init.method ?? "GET";
    calls.push(`${m} ${u.pathname}`);
    const reply = (status: number, body: any) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    const id = u.pathname.split("/")[3];
    if (m === "GET" && u.pathname === "/v2/session") return reply(200, { requestStatus: { statusCode: 1 }, sessions: [...sessions.values()].map(full) });
    if (m === "POST") {
      if (limit) { limit = false; return reply(200, { requestStatus: { statusCode: 11, statusDescription: "SESSION_LIMIT_EXCEEDED" } }); }
      if (sessions.size) return reply(200, { requestStatus: { statusCode: 11 } });
      const body = JSON.parse(init.body); const s = { sessionId: "new-1", status: 2, appId: body.sessionRequestData.appId };
      sessions.set(s.sessionId, s); return reply(200, { requestStatus: { statusCode: 1 }, session: full(s) });
    }
    const s = sessions.get(id);
    if (!s) return reply(404, {});
    if (m === "GET") return reply(200, { requestStatus: { statusCode: 1 }, session: full(s) });
    if (m === "PUT") { calls.push("BODY " + init.body); return reply(200, { requestStatus: { statusCode: 1 } }); }
    if (m === "DELETE") { sessions.delete(id); return reply(200, { requestStatus: { statusCode: 1 } }); }
    return reply(405, {});
  };
  const store = new MemoryTokenStore();
  const engine = new GfnEngine({ deviceId: "d".repeat(32), tokenStore: store, fetch: f as any });
  return { engine, calls, sessions, ready: Promise.resolve(store.save({ accessToken: "a", idToken: "i", expiresAt: Date.now() + 3_600_000 } as any)).then(() => engine.restore()) };
}
const noSleep = async () => undefined;

test("prepare: mesma app aberta → retoma (PUT RESUME) sem criar outra", async () => {
  const r = rig([{ sessionId: "old-1", status: 3, appId: 620 }]); await r.ready;
  const info = await r.engine.prepare("620", { sleep: noSleep });
  assert.equal(info.sessionId, "old-1");
  assert.ok(r.calls.some((c) => c === "PUT /v2/session/old-1"));
  assert.ok(!r.calls.some((c) => c.startsWith("POST")));
  const body = JSON.parse(r.calls.find((c) => c.startsWith("BODY "))!.slice(5));
  assert.equal(body.data, "RESUME"); assert.equal(body.action, 2); assert.equal(body.sessionRequestData.appId, 620);
});

test("prepare: outro jogo aberto → encerra o antigo e cria o novo", async () => {
  const r = rig([{ sessionId: "old-1", status: 3, appId: 620 }]); await r.ready;
  const info = await r.engine.prepare("730", { sleep: noSleep });
  assert.equal(info.sessionId, "new-1");
  assert.ok(r.calls.includes("DELETE /v2/session/old-1"));
  assert.equal(r.sessions.has("old-1"), false);
});

test("prepare: sem sessão aberta cria normalmente; limite inesperado → encerra visíveis e tenta de novo", async () => {
  const a = rig([]); await a.ready;
  assert.equal((await a.engine.prepare("620", { sleep: noSleep })).sessionId, "new-1");
  const b = rig([], { limitOnce: true }); await b.ready;
  assert.equal((await b.engine.prepare("620", { sleep: noSleep })).sessionId, "new-1");
  assert.equal(b.calls.filter((c) => c.startsWith("POST")).length, 2);
});

test("remoteSession/endRemoteSessions", async () => {
  const r = rig([{ sessionId: "old-1", status: 3, appId: 620 }]); await r.ready;
  assert.equal((await r.engine.remoteSession())?.appId, "620");
  await r.engine.endRemoteSessions();
  assert.equal(await r.engine.remoteSession(), undefined);
});

test("resume: usa o signaling atualizado depois do claim, não o de antes do PUT", async () => {
  const r = rig([{ sessionId: "old-1", status: 3, appId: 620 }]); await r.ready;
  const info = await r.engine.cloudmatch.resume((await r.engine.cloudmatch.listActive())[0]);
  assert.equal(info.sessionId, "old-1");
  assert.ok(info.signalingUrl?.startsWith("wss://"));
  const put = r.calls.indexOf("PUT /v2/session/old-1");
  assert.ok(put >= 0 && r.calls.slice(put + 1).includes("GET /v2/session/old-1"), "deve consultar a sessão de novo depois do PUT");
});
