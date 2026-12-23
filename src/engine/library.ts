import { DEFAULT_STREAMING_BASE, GFN_CLIENT_VERSION, LCARS_CLIENT_ID, ORIGIN } from "./constants.js";
import type { FetchLike } from "./auth.js";
import { EngineError } from "./types.js";

// Porta de native/opennow-core: gfn/catalog.rs (LIBRARY_QUERY, vpc_id) e account_connections.rs (conexões de contas / ALS).
export const GRAPHQL_URL = "https://games.geforce.com/graphql";
export const ALS_URL = "https://als.geforcenow.com/v1";
const GFN_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 NVIDIACEFClient/HEAD/7b92719716 GFN-PC/2.0.87.131";
export const CALLBACK_PORTS = [2259, 6460, 7119, 8870, 9096];

const LIBRARY_QUERY = `query GetLibraryApps(
  $vpcId: String!, $locale: String!, $sortString: String!,
  $fetchCount: Int!, $cursor: String!, $filters: AppFilterFields!
) {
  apps(vpcId: $vpcId, language: $locale, orderBy: $sortString, first: $fetchCount, after: $cursor, filters: $filters) {
    numberReturned numberSupported pageInfo { hasNextPage endCursor totalCount }
    items {
      id title genres
      library { favorited }
      images { KEY_ART KEY_IMAGE GAME_BOX_ART TV_BANNER HERO_IMAGE FEATURE_IMAGE }
      variants {
        id appStore storeUrl
        gfn { status library { status selected lastPlayedDate playStatus installed } }
      }
      gfn { playType playabilityState }
    }
  }
}`;

const USER_ACCOUNT_QUERY = "{ userAccount { subscriptions { id } storesData { store accountLinkingData { userDisplayName expiresIn userIdentifier accountSyncingData { totalNumberOfSyncedGfnGames syncState syncDate } } } } }";
const STORE_DEFS_QUERY = "query GetStoreDefs($locale: String!) { appStoreDefinitions(language:$locale) { store label sortOrder features { __typename ... on AccountLinkingSso { supported } ... on AccountGamesSyncing { supported } } accountLinkingMetadata { isRequired } } }";

/** Lojas que o GFN sabe vincular/sincronizar (as demais são ignoradas). */
export const KNOWN_PROVIDERS = ["UPLAY", "BATTLENET", "EPIC", "GAIJIN", "GOG", "STEAM", "XBOX"];
const FALLBACK: Record<string, { label: string; sort: number }> = {
  UPLAY: { label: "Ubisoft", sort: 100 }, BATTLENET: { label: "Battle.net", sort: 101 }, EPIC: { label: "Epic Games", sort: 104 },
  GAIJIN: { label: "Gaijin.net", sort: 105 }, GOG: { label: "GOG", sort: 106 }, STEAM: { label: "Steam", sort: 108 }, XBOX: { label: "Xbox", sort: 120 },
};

export function normalizeStore(v: string): string {
  const s = String(v ?? "").trim().toUpperCase().replace(/[ -]/g, "_");
  if (s === "UBISOFT" || s === "UBISOFT_CONNECT") return "UPLAY";
  if (s === "BATTLE_NET" || s === "BLIZZARD") return "BATTLENET";
  if (s === "EPIC_GAMES" || s === "EPIC_GAMES_STORE") return "EPIC";
  return s;
}

export interface LibraryGame { id: string; title: string; store: string; imageUrl?: string; stores: string[]; lastPlayed?: string }

export interface AccountConnection {
  provider: string; label: string; sortOrder: number;
  supportsLinking: boolean; supportsSync: boolean;
  isConnected: boolean;
  status: "not_connected" | "connected" | "expired" | "sync_error";
  displayName?: string; syncState?: string; syncDate?: string; syncedGames: number; expiresAt?: number;
}

export type SyncPhase = "waiting_remote" | "complete" | "failed" | "timed_out";

const bad = (message: string, code = "invalid_upstream_response") => new EngineError(code, message);

export interface LibraryOptions {
  token: () => Promise<string>;
  fetch?: FetchLike;
  baseUrl?: string;
  graphql?: string;
  als?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class GfnLibrary {
  private f: FetchLike;
  private vpc?: string;
  private defs?: { at: number; value: any[] };
  private now: () => number;
  constructor(private o: LibraryOptions) {
    this.f = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.now = o.now ?? Date.now;
  }
  private get graphqlUrl() { return this.o.graphql ?? GRAPHQL_URL; }
  private get alsUrl() { return this.o.als ?? ALS_URL; }

  // ---- cabeçalhos (gfn.rs: lcars_headers/graphql_headers; account_connections.rs: als_headers)
  private lcars(token: string): Record<string, string> {
    return {
      Accept: "application/json, text/plain, */*", Authorization: `GFNJWT ${token}`,
      "nv-client-id": LCARS_CLIENT_ID, "nv-client-type": "NATIVE", "nv-client-version": GFN_CLIENT_VERSION, "nv-client-streamer": "NVIDIA-CLASSIC",
      "nv-device-os": "WINDOWS", "nv-device-type": "DESKTOP", "nv-device-make": "GENERIC", "nv-device-model": "PC",
      "x-nv-client-identity": "GFN-PC", "User-Agent": GFN_UA,
    };
  }
  private gqlHeaders(token: string) {
    return { ...this.lcars(token), "Content-Type": "application/json", Origin: ORIGIN, Referer: `${ORIGIN}/`, "nv-browser-type": "CHROME" };
  }
  private alsHeaders(token: string, json: boolean): Record<string, string> {
    return {
      Accept: "application/json, text/plain, */*", Authorization: `Bearer ${token}`, Origin: ORIGIN, Referer: `${ORIGIN}/`, "User-Agent": GFN_UA,
      ...(json ? { "Content-Type": "application/json" } : {}),
    };
  }

  private async gql(query: string, variables?: Record<string, unknown>): Promise<any> {
    const token = await this.o.token();
    const res = await this.f(this.graphqlUrl, { method: "POST", headers: this.gqlHeaders(token), body: JSON.stringify({ query, variables }) });
    const text = await res.text();
    let payload: any;
    try { payload = JSON.parse(text); } catch { /* resposta sem JSON */ }
    if (res.status === 401 || res.status === 403) throw bad("Sessão expirada. Entre novamente.", "auth_required");
    if (!res.ok) throw bad(`Falha na consulta (HTTP ${res.status})`, "http_error");
    if (payload?.errors?.length && !payload.data) throw bad(`Erro da NVIDIA: ${String(payload.errors[0]?.message ?? "desconhecido").replace(token, "[redacted]").slice(0, 160)}`, "graphql_error");
    if (!payload?.data) throw bad("Resposta da NVIDIA sem dados");
    return payload.data;
  }

  /** `serverInfo` do CloudMatch devolve o VPC da conta (serverId). */
  async vpcId(): Promise<string> {
    if (this.vpc) return this.vpc;
    const token = await this.o.token();
    const base = this.o.baseUrl ?? DEFAULT_STREAMING_BASE;
    const res = await this.f(new URL("v2/serverInfo", base).toString(), { headers: this.lcars(token) });
    if (res.status === 401 || res.status === 403) throw bad("Sessão expirada. Entre novamente.", "auth_required");
    if (!res.ok) throw bad(`serverInfo falhou (HTTP ${res.status})`, "http_error");
    const payload = await res.json().catch(() => undefined);
    const st = payload?.requestStatus;
    if (st && "statusCode" in st && Number(st.statusCode) !== 1) throw bad("serverInfo reportou falha");
    const id = typeof st?.serverId === "string" ? st.serverId.trim() : "";
    if (!id || id.length > 256) throw bad("serverInfo sem VPC");
    return (this.vpc = id);
  }

  // ---- biblioteca: jogos que a conta possui em alguma loja (status != NOT_OWNED)
  // Sem limite prático (antes cortava em 500 jogos): lê todas as páginas que a NVIDIA devolver.
  async library(maxGames = 20_000): Promise<LibraryGame[]> {
    const vpcId = await this.vpcId();
    const games: LibraryGame[] = [];
    const seen = new Set<string>();
    let cursor = "";
    for (let page = 0; page < 250 && games.length < maxGames; page++) {
      const variables = {
        vpcId, locale: "en_US", fetchCount: 100, cursor,
        sortString: "variants.gfn.library.lastPlayedDate:DESC,computedValues.libraryAddedDate:DESC,sortName:ASC",
        filters: { variants: { gfn: { library: { status: { notEquals: "NOT_OWNED" } } } } },
      };
      let data: any;
      try { data = await this.gql(LIBRARY_QUERY, variables); }
      catch (e) {
        if ((e as EngineError).code === "auth_required") throw e;
        data = await this.gql(LIBRARY_QUERY, variables); // uma falha passageira não pode deixar a lista pela metade
      }
      const apps = data.apps;
      if (!Array.isArray(apps?.items)) throw bad("Biblioteca sem lista de jogos");
      for (const item of apps.items) { const g = mapLibraryGame(item); if (g && !seen.has(g.id)) { seen.add(g.id); games.push(g); } }
      const next = apps.pageInfo?.endCursor ? String(apps.pageInfo.endCursor) : "";
      if (!apps.pageInfo?.hasNextPage || !next || next === cursor) break;
      cursor = next;
    }
    return games.slice(0, maxGames);
  }

  // ---- cliente da loja (Steam na nuvem): é como o OpenNOW inicia jogos que a conta ainda não possui
  async storeClient(store = "STEAM"): Promise<{ id: string; title: string }> {
    const vpcId = await this.vpcId();
    const query = `query GetStoreClients($vpcId: String!, $locale: String!, $filters: AppFilterFields!) {
      apps(vpcId: $vpcId, language: $locale, first: 50, filters: $filters) {
        items { id title variants { id appStore gfn { status } } }
      }
    }`;
    try {
      const data = await this.gql(query, { vpcId, locale: "en_US", filters: { type: { equals: "PLATFORM_CLIENT" } } });
      for (const item of data.apps?.items ?? []) {
        const v = (item?.variants ?? []).find((x: any) => normalizeStore(x?.appStore) === store && typeof x.id === "string" && /^\d{1,12}$/.test(x.id) && (!x.gfn?.status || x.gfn.status === "AVAILABLE"));
        if (v) return { id: v.id, title: String(item.title ?? store) };
      }
      throw bad(`A GFN não devolveu o cliente ${store} para esta conta`, "store_client_missing");
    } catch (e) {
      if ((e as EngineError).code === "auth_required" || (e as EngineError).code === "store_client_missing") throw e;
      // diagnóstico: mostra quais campos o filtro aceita, para ajustar a consulta
      let hint = "";
      try {
        const t = await this.gql(`{ __type(name: "AppFilterFields") { inputFields { name } } }`);
        hint = ` [filtros: ${(t.__type?.inputFields ?? []).map((f: any) => f.name).join(",").slice(0, 140)}]`;
      } catch { /* sem introspecção */ }
      throw bad(`${(e as Error).message}${hint}`.slice(0, 300), "store_client_failed");
    }
  }

  // ---- contas (Steam/Epic/Ubisoft/GOG/Xbox/Battle.net)
  private async definitions(): Promise<any[]> {
    if (this.defs && this.now() - this.defs.at < 10 * 60_000) return this.defs.value;
    let items: any[] = [];
    try { items = (await this.gql(STORE_DEFS_QUERY, { locale: "en_US" })).appStoreDefinitions ?? []; } catch (e) {
      if ((e as EngineError).code === "auth_required") throw e;   // fora isso, usa os padrões
    }
    const value = (Array.isArray(items) ? items : []).map((d: any) => {
      const provider = normalizeStore(d.store);
      const has = (type: string) => (d.features ?? []).some((f: any) => f?.__typename === type && f.supported === true);
      return { provider, label: String(d.label ?? FALLBACK[provider]?.label ?? provider), sortOrder: Number(d.sortOrder ?? FALLBACK[provider]?.sort ?? 999), supportsLinking: has("AccountLinkingSso"), supportsSync: has("AccountGamesSyncing") };
    }).filter((d) => KNOWN_PROVIDERS.includes(d.provider));
    this.defs = { at: this.now(), value };
    return value;
  }

  async accounts(): Promise<AccountConnection[]> {
    const [data, defs] = await Promise.all([this.gql(USER_ACCOUNT_QUERY), this.definitions()]);
    const stores = data.userAccount?.storesData;
    if (!Array.isArray(stores)) throw bad("Resposta de contas inválida");
    const fetchedAt = this.now();
    const list = defs.length ? defs : KNOWN_PROVIDERS.map((p) => ({ provider: p, label: FALLBACK[p].label, sortOrder: FALLBACK[p].sort, supportsLinking: false, supportsSync: false }));
    return list.map((d) => {
      const store = stores.find((s: any) => normalizeStore(s?.store) === d.provider);
      const link = store?.accountLinkingData, sync = link?.accountSyncingData;
      const connected = !!store;
      const expIn = Number.parseInt(link?.expiresIn ?? "", 10);
      const expiresAt = Number.isFinite(expIn) && expIn !== 0 && expIn !== -1 ? fetchedAt + expIn * 1000 : undefined;
      const expired = connected && d.supportsLinking && expiresAt !== undefined && expiresAt <= fetchedAt;
      const syncError = connected && d.supportsSync && typeof sync?.syncState === "string" && sync.syncState !== "SYNC_SUCCESS";
      return {
        provider: d.provider, label: d.label, sortOrder: d.sortOrder, supportsLinking: d.supportsLinking, supportsSync: d.supportsSync,
        isConnected: connected, status: !connected ? "not_connected" : expired ? "expired" : syncError ? "sync_error" : "connected",
        displayName: link?.userDisplayName ?? undefined, syncState: sync?.syncState ?? undefined, syncDate: sync?.syncDate ?? undefined,
        syncedGames: Number(sync?.totalNumberOfSyncedGfnGames ?? 0) || 0, expiresAt,
      } as AccountConnection;
    }).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  private async requireFeature(provider: string, feature: "supportsLinking" | "supportsSync"): Promise<string> {
    const p = normalizeStore(provider);
    if (!KNOWN_PROVIDERS.includes(p)) throw bad("Loja não suportada", "invalid");
    const defs = await this.definitions();
    if (!defs.some((d) => d.provider === p && d[feature])) throw bad(feature === "supportsSync" ? "Esta loja não suporta sincronização." : "Esta loja não suporta vincular conta aqui.", "invalid");
    return p;
  }

  /** Pede a URL de login da loja; ao terminar, a loja redireciona para `redirectUri` (listener local do app). */
  async linkUrl(provider: string, redirectUri: string): Promise<string> {
    const p = await this.requireFeature(provider, "supportsLinking");
    if (!/^http:\/\/localhost:\d{2,5}\/$/.test(redirectUri)) throw bad("redirect_uri inválido", "invalid");
    const token = await this.o.token();
    const url = `${this.alsUrl}/login_url?${new URLSearchParams({ platform: p, redirect_uri: redirectUri, client_id: "gfn-pc" })}`;
    const res = await this.f(url, { headers: this.alsHeaders(token, false) });
    if (!res.ok) throw bad(`URL de vínculo falhou (HTTP ${res.status})`, "http_error");
    const login = (await res.json().catch(() => undefined))?.login_url;
    if (typeof login !== "string" || !/^https:\/\//.test(login)) throw bad("URL de vínculo incompleta");
    return login;
  }

  /** Espera a conta aparecer como conectada (consulta a cada `everyMs`). */
  async waitConnected(provider: string, o: { timeoutMs?: number; everyMs?: number; signal?: AbortSignal } = {}): Promise<AccountConnection> {
    const p = normalizeStore(provider);
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const end = this.now() + (o.timeoutMs ?? 300_000);
    for (;;) {
      if (o.signal?.aborted) throw bad("Vínculo cancelado", "cancelled");
      const acc = (await this.accounts()).find((a) => a.provider === p);
      if (acc?.isConnected && acc.status !== "expired") return acc;
      if (this.now() >= end) throw bad("Tempo esgotado esperando a loja confirmar o vínculo.", "timeout");
      await sleep(o.everyMs ?? 3000);
    }
  }

  async unlink(provider: string): Promise<AccountConnection | undefined> {
    const p = await this.requireFeature(provider, "supportsLinking");
    const token = await this.o.token();
    const res = await this.f(`${this.alsUrl}/linking/${p}`, { method: "DELETE", headers: this.alsHeaders(token, false) });
    if (!res.ok && res.status !== 404) throw bad(`Desvincular falhou (HTTP ${res.status})`, "http_error");
    return (await this.accounts()).find((a) => a.provider === p);
  }

  /** Dispara a sincronização (ALS responde 202) e espera a data/estado mudar. */
  async sync(provider: string, o: { timeoutMs?: number; everyMs?: number; signal?: AbortSignal } = {}): Promise<{ phase: SyncPhase; account?: AccountConnection }> {
    const p = await this.requireFeature(provider, "supportsSync");
    const before = (await this.accounts()).find((a) => a.provider === p);
    if (!before?.isConnected) throw bad("Conecte a conta antes de sincronizar.", "invalid");
    const token = await this.o.token();
    const res = await this.f(`${this.alsUrl}/sync/${p}`, { method: "POST", headers: this.alsHeaders(token, true), body: "{}" });
    if (res.status !== 202) throw bad(`Sincronização recusada (HTTP ${res.status})`, "http_error");
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const end = this.now() + (o.timeoutMs ?? 120_000);
    for (;;) {
      await sleep(o.everyMs ?? 3000);
      if (o.signal?.aborted) throw bad("Observação cancelada", "cancelled");
      const now = (await this.accounts()).find((a) => a.provider === p);
      if (!now?.isConnected) return { phase: "failed", account: now };
      if (now.syncState && now.syncState !== "SYNC_SUCCESS") return { phase: "failed", account: now };
      if (now.syncDate && now.syncDate !== before.syncDate) return { phase: "complete", account: now };
      if (this.now() >= end) return { phase: "timed_out", account: now };
    }
  }
}

/** Escolhe a variante (loja) que será jogada: a marcada como `selected`, senão a primeira possuída. */
export function mapLibraryGame(item: any): LibraryGame | undefined {
  const title = typeof item?.title === "string" ? item.title.trim() : "";
  const variants: any[] = Array.isArray(item?.variants) ? item.variants : [];
  const owned = variants.filter((v) => v?.gfn?.library?.status && v.gfn.library.status !== "NOT_OWNED" && typeof v.id === "string" && /^\d{1,12}$/.test(v.id));
  if (!title || owned.length === 0) return undefined;
  const pick = owned.find((v) => v.gfn.library.selected === true) ?? owned[0];
  const img = item.images ?? {};
  const imageUrl = [img.GAME_BOX_ART, img.KEY_ART, img.KEY_IMAGE, img.TV_BANNER, img.HERO_IMAGE, img.FEATURE_IMAGE].find((u) => typeof u === "string" && u.startsWith("https://"));
  return {
    id: pick.id, title, store: String(pick.appStore ?? "Unknown"), imageUrl,
    stores: [...new Set(owned.map((v) => String(v.appStore ?? "Unknown")))],
    lastPlayed: pick.gfn.library.lastPlayedDate ?? undefined,
  };
}
