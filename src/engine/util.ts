export function parseResolution(value: string): [number, number] {
  const m = /^(\d+)x(\d+)$/.exec(value);
  return m && +m[1] > 0 && +m[2] > 0 ? [+m[1], +m[2]] : [1920, 1080];
}
