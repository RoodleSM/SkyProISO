/** Interpreta `status|||artista|||música` do playerctl (Spotify via MPRIS). */
export interface NowPlaying { status: "Playing" | "Paused" | "Stopped"; artist: string; title: string }

export function parseNowPlaying(out: string): NowPlaying | null {
  const [status, artist = "", ...rest] = out.trim().split("|||");
  const title = rest.join("|||").trim();
  if (!title && !artist) return null;
  const st = status === "Playing" || status === "Paused" ? status : "Stopped";
  return { status: st, artist: artist.trim(), title };
}
