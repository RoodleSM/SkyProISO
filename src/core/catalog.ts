import type { Game } from "./api.js";
import type { FetchLike } from "../engine/auth.js";

export const PUBLIC_CATALOG_URL = "https://static.nvidiagrid.net/supported-public-game-list/locales/gfnpc-en-US.json";

/** Porta de public_game_to_info() (gfn.rs): só jogos AVAILABLE; id da Steam quando existe. */
export function mapPublicGame(item: any): (Game & { searchText: string }) | undefined {
  if (item?.status !== "AVAILABLE") return undefined;
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (!title) return undefined;
  const sourceId = typeof item.id === "string" ? item.id : Number.isInteger(item.id) ? String(item.id) : title;
  const steamTail = typeof item.steamUrl === "string" ? item.steamUrl.split("/app/")[1]?.split("/")[0] : undefined;
  const steamId = steamTail && /^\d+$/.test(steamTail) ? steamTail : undefined;
  // ID de lançamento = ID numérico do catálogo da GFN; o da Steam fica de reserva (e para a imagem).
  const gfnId = /^\d{1,12}$/.test(sourceId) ? sourceId : undefined;
  const id = gfnId ?? steamId ?? sourceId;
  const altId = steamId && steamId !== id ? steamId : undefined;
  const publisher = typeof item.publisher === "string" ? item.publisher : "";
  const store = (typeof item.store === "string" && item.store.trim()) || (/ncsoft/i.test(publisher) ? "NCSoft" : "Unknown");
  const genres = Array.isArray(item.genres) ? item.genres.filter((g: unknown): g is string => typeof g === "string").slice(0, 12) : [];
  const orderRaw = Number(steamId ?? item.id);
  return {
    genres,
    free: item.isFreeToPlay === true || genres.some((g: string) => /free/i.test(g)),
    optimized: item.isFullyOptimized === true ? true : undefined,
    order: Number.isFinite(orderRaw) ? orderRaw : 0,
    id, altId, title, store,
    imageUrl: steamId ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamId}/library_600x900_2x.jpg` : undefined,
    searchText: `${title} ${store} ${publisher} ${genres.join(" ")}`.toLowerCase(),
  };
}

export class Catalog {
  private cache?: (Game & { searchText: string })[];
  constructor(private fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike, private url = PUBLIC_CATALOG_URL) {}

  async list(query: string, limit = 6000): Promise<Game[]> {
    if (!this.cache) {
      const res = await this.fetchFn(this.url, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Catalog fetch failed (HTTP ${res.status})`);
      const raw = await res.json();
      if (!Array.isArray(raw)) throw new Error("Invalid catalog response");
      this.cache = raw.map(mapPublicGame).filter((g): g is NonNullable<typeof g> => !!g)
        .sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
    }
    const q = query.trim().toLowerCase();
    return this.cache.filter((g) => !q || g.searchText.includes(q)).slice(0, limit).map(({ searchText: _s, ...g }) => g);
  }
}

/** Capas alternativas (na ordem) quando a principal não existe: a Steam nem sempre tem a arte vertical. */
export function coverFallbacks(url: string): string[] {
  const m = /^(https:\/\/cdn\.cloudflare\.steamstatic\.com\/steam\/apps\/\d+)\/library_600x900(?:_2x)?\.jpg$/.exec(url);
  return m ? [`${m[1]}/library_600x900.jpg`, `${m[1]}/header.jpg`, `${m[1]}/capsule_616x353.jpg`].filter((u) => u !== url) : [];
}
/** Letras da capa gerada (jogo sem imagem): até 2 iniciais. */
export function coverInitials(title: string): string {
  const words = title.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w && !/^(the|a|an|of|de|da|do|o|os|as)$/i.test(w));
  const w = words.length ? words : [title.trim() || "?"];
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[1][0]).toUpperCase();
}
/** Cor da capa gerada: sempre dentro da família vinho/vermelho do SKYPRO, mas diferente de jogo para jogo. */
export function coverHue(title: string): number {
  let h = 0;
  for (const c of title) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return (340 + (h % 50)) % 360;
}
