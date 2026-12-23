/** Interpreta a saída do `pactl` (PipeWire/PulseAudio). Só texto → dados; quem roda o comando é o processo principal. */
export interface AudioSink { name: string; label: string; current: boolean }

export const parseVolume = (text: string): number | null => {
  const m = /(\d{1,3})%/.exec(text);
  return m ? Math.min(100, Number(m[1])) : null;
};
export const parseMuted = (text: string): boolean => /:\s*(yes|sim)\b/i.test(text);

export function parseSinks(json: string, short: string, def: string): AudioSink[] {
  const cur = def.trim();
  const out: AudioSink[] = [];
  try {
    const arr = JSON.parse(json);
    if (Array.isArray(arr)) {
      for (const s of arr) if (s && typeof s.name === "string") out.push({ name: s.name, label: String(s.description || s.name), current: s.name === cur });
      if (out.length) return out;
    }
  } catch { /* usa o formato curto */ }
  for (const line of short.split("\n")) {
    const name = line.split("\t")[1]?.trim();
    if (name) out.push({ name, label: name, current: name === cur });
  }
  return out;
}
