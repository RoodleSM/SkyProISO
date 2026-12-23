/** Perfil da conta NVIDIA, lido do id_token (JWT) que o login já devolve. Nada sai do aparelho. */
export interface AuthProfile { name?: string; email?: string; picture?: string; sub?: string }

const str = (v: unknown, max = 120): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

function decodePayload(jwt: string): Record<string, unknown> | undefined {
  const part = jwt.split(".")[1];
  if (!part) return undefined;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const bin = atob(b64);
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const obj = JSON.parse(json);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : undefined;
  } catch { return undefined; }
}

/** Pega nome, e-mail e foto das claims padrão (OpenID). Devolve só o que existir; foto só se for https. */
export function profileFromIdToken(jwt?: string): AuthProfile | null {
  if (!jwt) return null;
  const c = decodePayload(jwt);
  if (!c) return null;
  const given = str(c.given_name, 60), family = str(c.family_name, 60);
  const name = str(c.name) ?? ([given, family].filter(Boolean).join(" ") || undefined) ?? str(c.preferred_username) ?? str(c.nickname);
  const emailRaw = str(c.email);
  const email = emailRaw && /^[^\s@]+@[^\s@]+$/.test(emailRaw) ? emailRaw : undefined;
  const pic = str(c.picture, 500);
  const picture = pic && pic.startsWith("https://") ? pic : undefined;
  const profile: AuthProfile = {};
  if (name) profile.name = name;
  if (email) profile.email = email;
  if (picture) profile.picture = picture;
  const sub = str(c.sub, 80); if (sub) profile.sub = sub;
  return profile;
}

/** Iniciais para o avatar sem foto (1 ou 2 letras). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = Array.from(parts[0])[0] ?? "?";
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] ?? "" : "";
  return (first + last).toLocaleUpperCase("pt-BR");
}
