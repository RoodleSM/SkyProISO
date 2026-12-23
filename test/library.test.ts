import test from "node:test";
import assert from "node:assert/strict";
import { GfnLibrary, mapLibraryGame, normalizeStore } from "../src/engine/library.js";
import { AppController } from "../src/core/controller.js";
import { GfnEngine, MemoryTokenStore } from "../src/engine/engine.js";
import { Catalog } from "../src/core/catalog.js";
import { SettingsStore } from "../src/core/settings.js";

type Call = { url: string; method: string; headers: Record<string, string>; body?: any };

function rig(handlers: { gql?: (q: string, v: any, n: number) => any; als?: (m: string, path: string, n: number) => { status: number; body?: any } } = {}) {
  const calls: Call[] = [];
  let g = 0, a = 0;
  const f = async (url: string, init: any = {}) => {
    const call: Call = { url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    let status = 200, body: any = {};
    if (url.endsWith("/v2/serverInfo")) body = { requestStatus: { statusCode: 1, serverId: "NP-AMS-08" } };
    else if (url === "https://games.geforce.com/graphql") body = handlers.gql ? handlers.gql(call.body.query, call.body.variables, g++) : { data: {} };
    else if (url.startsWith("https://als.geforcenow.com/v1")) { const r = handlers.als?.(call.method, url.slice("https://als.geforcenow.com/v1".length), a++) ?? { status: 200, body: {} }; status = r.status; body = r.body ?? {}; }
    return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const clock = { t: 1_000_000 };
  const lib = new GfnLibrary({ token: async () => "TOK", fetch: f as any, now: () => clock.t, sleep: async (ms) => { clock.t += ms; } });
  return { lib, calls, clock };
}

const owned = (id: string, store: string, o: any = {}) => ({ id, appStore: store, gfn: { status: "AVAILABLE", library: { status: "MANUAL", selected: false, ...o } } });
const defs = [
  { store: "STEAM", label: "Steam", sortOrder: 108, features: [{ __typename: "AccountGamesSyncing", supported: true }] },
  { store: "EPIC", label: "Epic Games", sortOrder: 104, features: [{ __typename: "AccountLinkingSso", supported: true }] },
  { store: "UBISOFT", label: "Ubisoft", sortOrder: 100, features: [{ __typename: "AccountLinkingSso", supported: true }, { __typename: "AccountGamesSyncing", supported: true }] },
  { store: "OUTRA", label: "Outra", sortOrder: 1, features: [{ __typename: "AccountLinkingSso", supported: true }] },
];

test("normalizeStore: apelidos conhecidos", () => {
  assert.deepEqual(["Ubisoft Connect", "battle-net", "Epic Games", "steam"].map(normalizeStore), ["UPLAY", "BATTLENET", "EPIC", "STEAM"]);
});

test("mapLibraryGame: escolhe a variante selecionada, ignora não possuídas e ids inválidos", () => {
  const g = mapLibraryGame({ title: " Portal 2 ", images: { GAME_BOX_ART: "https://img/x.jpg" }, variants: [owned("100", "STEAM"), owned("200", "EPIC", { selected: true, lastPlayedDate: "2026-01-01" }), { id: "300", appStore: "GOG", gfn: { library: { status: "NOT_OWNED" } } }] })!;
  assert.deepEqual([g.id, g.title, g.store, g.stores, g.imageUrl, g.lastPlayed], ["200", "Portal 2", "EPIC", ["STEAM", "EPIC"], "https://img/x.jpg", "2026-01-01"]);
  assert.equal(mapLibraryGame({ title: "x", variants: [{ id: "300", appStore: "GOG", gfn: { library: { status: "NOT_OWNED" } } }] }), undefined);
  assert.equal(mapLibraryGame({ title: "x", variants: [owned("abc", "STEAM")] }), undefined);
  assert.equal(mapLibraryGame({ title: "", variants: [owned("1", "STEAM")] }), undefined);
  assert.equal(mapLibraryGame({ title: "x", images: { KEY_ART: "http://insecure" }, variants: [owned("1", "STEAM")] })!.imageUrl, undefined);
});

test("biblioteca: serverInfo → vpcId, filtro NOT_OWNED, paginação e cabeçalhos", async () => {
  const { lib, calls } = rig({
    gql: (q, v, n) => ({ data: { apps: n === 0
      ? { items: [{ title: "A", variants: [owned("1", "STEAM")] }], pageInfo: { hasNextPage: true, endCursor: "C1" } }
      : { items: [{ title: "B", variants: [owned("2", "EPIC")] }, { title: "sem dono", variants: [] }], pageInfo: { hasNextPage: false } } } }),
  });
  const games = await lib.library();
  assert.deepEqual(games.map((g) => [g.id, g.title]), [["1", "A"], ["2", "B"]]);
  const info = calls[0];
  assert.match(info.url, /\/v2\/serverInfo$/);
  assert.equal(info.headers.Authorization, "GFNJWT TOK");
  const q1 = calls[1].body, q2 = calls[2].body;
  assert.equal(q1.variables.vpcId, "NP-AMS-08");
  assert.deepEqual(q1.variables.filters, { variants: { gfn: { library: { status: { notEquals: "NOT_OWNED" } } } } });
  assert.equal(q1.variables.cursor, ""); assert.equal(q2.variables.cursor, "C1");
  assert.equal(calls[1].headers.Origin, "https://play.geforcenow.com");
  assert.equal(calls.filter((c) => /serverInfo/.test(c.url)).length, 1);        // vpc em cache
});

test("biblioteca: erros claros (401, GraphQL, sem VPC)", async () => {
  await assert.rejects(rig({ gql: () => ({ errors: [{ message: "boom TOK" }] }) }).lib.library(), (e: any) => e.code === "graphql_error" && !/TOK/.test(e.message));
  const bad = new GfnLibrary({ token: async () => "T", fetch: (async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => "{}" })) as any });
  await assert.rejects(bad.library(), { code: "auth_required" });
  const noVpc = new GfnLibrary({ token: async () => "T", fetch: (async () => ({ ok: true, status: 200, json: async () => ({ requestStatus: { statusCode: 1 } }), text: async () => "{}" })) as any });
  await assert.rejects(noVpc.library(), /VPC/);
});

const accountData = (stores: any[]) => ({ data: { userAccount: { subscriptions: [], storesData: stores } } });
const gqlAccounts = (stores: any[]) => (q: string) => (q.includes("appStoreDefinitions") ? { data: { appStoreDefinitions: defs } } : accountData(stores));

test("contas: lê definições do servidor, estado de conexão, expiração e erro de sync", async () => {
  const { lib } = rig({ gql: gqlAccounts([
    { store: "STEAM", accountLinkingData: { userDisplayName: "viena", expiresIn: "-1", accountSyncingData: { totalNumberOfSyncedGfnGames: 12, syncState: "SYNC_SUCCESS", syncDate: "2026-12-01" } } },
    { store: "Epic Games", accountLinkingData: { expiresIn: "-5" } },
    { store: "UBISOFT", accountLinkingData: { expiresIn: "0", accountSyncingData: { totalNumberOfSyncedGfnGames: 0, syncState: "SYNC_FAILED" } } },
  ]) });
  const acc = await lib.accounts();
  assert.deepEqual(acc.map((a) => a.provider), ["UPLAY", "EPIC", "STEAM"]);           // ordena e descarta loja desconhecida
  const [ubi, epic, steam] = acc;
  assert.deepEqual([steam.status, steam.displayName, steam.syncedGames, steam.supportsLinking, steam.supportsSync], ["connected", "viena", 12, false, true]);
  assert.equal(epic.status, "expired");
  assert.equal(ubi.status, "sync_error");
});

test("vincular: valida redirect, pede login_url ao ALS (Bearer) e espera a conta aparecer", async () => {
  let polls = 0;
  const { lib, calls } = rig({
    gql: (q) => (q.includes("appStoreDefinitions") ? { data: { appStoreDefinitions: defs } } : accountData(++polls >= 3 ? [{ store: "EPIC", accountLinkingData: { userDisplayName: "me", expiresIn: "-1" } }] : [])),
    als: () => ({ status: 200, body: { login_url: "https://epic.example/login?x=1" } }),
  });
  await assert.rejects(lib.linkUrl("EPIC", "http://evil.com/"), { code: "invalid" });
  await assert.rejects(lib.linkUrl("STEAM", "http://localhost:2259/"), /não suporta/);     // Steam não vincula
  await assert.rejects(lib.linkUrl("NADA", "http://localhost:2259/"), { code: "invalid" });
  const url = await lib.linkUrl("EPIC", "http://localhost:2259/");
  assert.equal(url, "https://epic.example/login?x=1");
  const als = calls.find((c) => c.url.includes("/login_url"))!;
  assert.match(als.url, /platform=EPIC&redirect_uri=http%3A%2F%2Flocalhost%3A2259%2F&client_id=gfn-pc/);
  assert.equal(als.headers.Authorization, "Bearer TOK");
  const acc = await lib.waitConnected("EPIC", { everyMs: 10 });
  assert.equal(acc.isConnected, true);
  assert.ok(polls >= 3);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(lib.waitConnected("EPIC", { signal: ac.signal }), { code: "cancelled" });
});

test("vincular: tempo esgotado e login_url inválido", async () => {
  const slow = rig({ gql: gqlAccounts([]) });
  await assert.rejects(slow.lib.waitConnected("EPIC", { timeoutMs: 100, everyMs: 50 }), { code: "timeout" });
  const bad = rig({ gql: gqlAccounts([]), als: () => ({ status: 200, body: { login_url: "javascript:alert(1)" } }) });
  await assert.rejects(bad.lib.linkUrl("EPIC", "http://localhost:2259/"), /incompleta/);
});

test("sincronizar: exige conta conectada, 202 do ALS e espera a data mudar", async () => {
  let n = 0;
  const store = (date: string, state = "SYNC_SUCCESS") => [{ store: "STEAM", accountLinkingData: { expiresIn: "-1", accountSyncingData: { totalNumberOfSyncedGfnGames: 1, syncState: state, syncDate: date } } }];
  const ok = rig({ gql: (q) => (q.includes("appStoreDefinitions") ? { data: { appStoreDefinitions: defs } } : accountData(++n > 2 ? store("2026-12-17") : store("2026-12-01"))), als: () => ({ status: 202 }) });
  const r = await ok.lib.sync("steam", { everyMs: 10 });
  assert.equal(r.phase, "complete");
  const post = ok.calls.find((c) => c.method === "POST" && c.url.endsWith("/sync/STEAM"))!;
  assert.equal(post.headers.Authorization, "Bearer TOK");
  await assert.rejects(rig({ gql: gqlAccounts([]) }).lib.sync("STEAM"), /Conecte a conta/);
  await assert.rejects(rig({ gql: gqlAccounts(store("x")), als: () => ({ status: 500 }) }).lib.sync("STEAM"), { code: "http_error" });
  const failed = rig({ gql: (q) => (q.includes("appStoreDefinitions") ? { data: { appStoreDefinitions: defs } } : accountData(++n % 2 ? store("a") : store("a", "SYNC_FAILED"))), als: () => ({ status: 202 }) });
  assert.equal((await failed.lib.sync("STEAM", { everyMs: 1 })).phase, "failed");
  const never = rig({ gql: gqlAccounts(store("same")), als: () => ({ status: 202 }) });
  assert.equal((await never.lib.sync("STEAM", { everyMs: 1000, timeoutMs: 3000 })).phase, "timed_out");
  await assert.rejects(rig({ gql: gqlAccounts(store("x")) }).lib.sync("EPIC"), /não suporta/);
});

test("desvincular: DELETE no ALS (404 é aceito)", async () => {
  const r = rig({ gql: gqlAccounts([]), als: () => ({ status: 404 }) });
  await r.lib.unlink("EPIC");
  assert.equal(r.calls.find((c) => c.method === "DELETE")!.url, "https://als.geforcenow.com/v1/linking/EPIC");
  await assert.rejects(rig({ gql: gqlAccounts([]), als: () => ({ status: 500 }) }).lib.unlink("EPIC"), { code: "http_error" });
});

// ---- controller
function ctl(lib: GfnLibrary, link: any) {
  return new AppController({
    engine: new GfnEngine({ deviceId: "d".repeat(32), tokenStore: new MemoryTokenStore() }),
    catalog: new Catalog(async () => ({ ok: true, status: 200, json: async () => [], text: async () => "[]" })),
    settings: new SettingsStore({ getItem: () => null, setItem() {}, removeItem() {} }),
    emit: { challenge() {}, progress() {}, signaling() {}, signalingError() {} },
    socketFactory: () => { throw new Error("n/a"); },
    library: lib, link,
  } as any);
}

test("controller.linkAccount: abre o login, confirma pelo ALS e sempre encerra o listener", async () => {
  let polls = 0, stopped = 0, opened = "";
  const { lib } = rig({ gql: (q) => (q.includes("appStoreDefinitions") ? { data: { appStoreDefinitions: defs } } : accountData(++polls >= 2 ? [{ store: "EPIC", accountLinkingData: { expiresIn: "-1" } }] : [])), als: () => ({ status: 200, body: { login_url: "https://epic.example/l" } }) });
  const host = { listen: async () => ({ port: 6460, onCallback: () => () => {}, stop: async () => { stopped++; } }), openLoginPage: async (u: string) => { opened = u; } };
  const c = ctl(lib, host);
  const acc = await c.linkAccount("EPIC");
  assert.equal(acc.isConnected, true); assert.equal(opened, "https://epic.example/l"); assert.equal(stopped, 1);
  await assert.rejects(c.linkAccount("../x"), { code: "invalid" });
});

test("controller.linkAccount: a loja recusou (callback com erro) aborta sem esperar 5 minutos", async () => {
  let cb: any, stopped = 0;
  const { lib } = rig({ gql: gqlAccounts([]), als: () => ({ status: 200, body: { login_url: "https://epic.example/l" } }) });
  const host = { listen: async () => ({ port: 2259, onCallback: (f: any) => { cb = f; return () => {}; }, stop: async () => { stopped++; } }), openLoginPage: async () => { cb({ platform: "EPIC", error: "access_denied" }); } };
  await assert.rejects(ctl(lib, host).linkAccount("EPIC"), { code: "link_failed" });
  assert.equal(stopped, 1);
});

test("controller.library: mostra '+N' quando o jogo existe em várias lojas", async () => {
  const { lib } = rig({ gql: () => ({ data: { apps: { items: [{ title: "Portal 2", variants: [owned("1", "STEAM"), owned("2", "EPIC")] }], pageInfo: { hasNextPage: false } } } }) });
  assert.deepEqual(await ctl(lib, undefined).library(), [{ id: "1", title: "Portal 2", store: "STEAM +1", imageUrl: undefined }]);
});

test("cliente da loja: acha a variante STEAM disponível; erro mostra os filtros aceitos", async () => {
  const ok = rig({ gql: () => ({ data: { apps: { items: [{ title: "Other", variants: [{ id: "5", appStore: "EPIC", gfn: { status: "AVAILABLE" } }] }, { title: "Steam", variants: [{ id: "77", appStore: "STEAM", gfn: { status: "AVAILABLE" } }] }] } } }) });
  assert.deepEqual(await ok.lib.storeClient("STEAM"), { id: "77", title: "Steam" });
  assert.deepEqual(ok.calls[1].body.variables.filters, { type: { equals: "PLATFORM_CLIENT" } });
  const none = rig({ gql: () => ({ data: { apps: { items: [] } } }) });
  await assert.rejects(none.lib.storeClient(), { code: "store_client_missing" });
  const bad = rig({ gql: (q: string) => /__type/.test(q) ? { data: { __type: { inputFields: [{ name: "types" }, { name: "variants" }] } } } : { errors: [{ message: "bad filter" }] } });
  await assert.rejects(bad.lib.storeClient(), (e: any) => e.code === "store_client_failed" && /types,variants/.test(e.message));
});

test("capas: alternativas da Steam, iniciais e cor da capa gerada", async () => {
  const { coverFallbacks, coverInitials, coverHue } = await import("../src/core/catalog.js");
  const u = "https://cdn.cloudflare.steamstatic.com/steam/apps/620/library_600x900_2x.jpg";
  assert.deepEqual(coverFallbacks(u).map((x) => x.split("/").pop()), ["library_600x900.jpg", "header.jpg", "capsule_616x353.jpg"]);
  assert.deepEqual(coverFallbacks("https://img/x.jpg"), []);
  assert.equal(coverInitials("The Witcher 3: Wild Hunt"), "W3");
  assert.equal(coverInitials("Portal"), "PO");
  assert.equal(coverInitials("???"), "??");
  const h = coverHue("Fortnite"); assert.ok(h >= 340 || h < 30); assert.equal(coverHue("Fortnite"), h);
});
test("capas: biblioteca usa imagens extras quando a arte vertical falta", () => {
  const owned = { id: "5", appStore: "STEAM", gfn: { library: { status: "OWNED" } } };
  assert.equal(mapLibraryGame({ title: "X", images: { HERO_IMAGE: "https://img/hero.jpg" }, variants: [owned] })!.imageUrl, "https://img/hero.jpg");
  assert.equal(mapLibraryGame({ title: "X", images: { GAME_BOX_ART: "https://img/box.jpg", HERO_IMAGE: "https://img/hero.jpg" }, variants: [owned] })!.imageUrl, "https://img/box.jpg");
});

test("biblioteca: lê todas as páginas (mais de 500 jogos) sem repetir", async () => {
  let n = 0;
  const { lib, calls } = rig({
    gql: (_q, v) => {
      const page = Number(String(v.cursor || "C0").slice(1));
      const items = Array.from({ length: 100 }, (_, i) => ({ title: `Jogo ${page * 100 + i}`, variants: [owned(String(page * 100 + i + 1), "STEAM")] }));
      if (page === 3) items.push({ title: "Jogo 0", variants: [owned("1", "STEAM")] }); // repetido: não duplica
      n++;
      return { data: { apps: { items, pageInfo: { hasNextPage: page < 7, endCursor: `C${page + 1}` } } } };
    },
  });
  const games = await lib.library();
  assert.equal(games.length, 800);
  assert.equal(new Set(games.map((g) => g.id)).size, 800);
  assert.equal(n, 8);
  assert.ok(calls.length > 8);
});
