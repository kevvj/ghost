// Partes del video tras dividirlo: en orden, sin encimarse. Lo que queda entre ellas se quitó.
export type Part = { s: number; e: number };

export const MIN_PART = 300;

export const total = (ps: Part[]) => ps.reduce((n, p) => n + p.e - p.s, 0);

/** Tiempo del video original -> tiempo del resultado (sin lo quitado). */
export const toOutput = (ps: Part[], ms: number) => ps.reduce((n, p) => n + Math.max(0, Math.min(ms, p.e) - p.s), 0);

/** Parte en la que cae un momento; -1 si cae en algo quitado. */
export const partAt = (ps: Part[], ms: number) => ps.findIndex((p) => ms >= p.s && ms < p.e);

/** Divide en `ms`. Null si ahí no se puede (muy cerca de un borde o en algo quitado). */
export function split(ps: Part[], ms: number): Part[] | null {
  const i = partAt(ps, ms);
  if (i < 0 || ms - ps[i].s < MIN_PART || ps[i].e - ms < MIN_PART) return null;
  return [...ps.slice(0, i), { s: ps[i].s, e: ms }, { s: ms, e: ps[i].e }, ...ps.slice(i + 1)];
}

/**
 * Al reproducir: a dónde saltar desde `ms` (null = seguir) y cuánto falta para el próximo salto.
 * Al final del archivo se salta un poco antes: si el reproductor llega al final, se detiene.
 */
export function playback(ps: Part[], ms: number, dur: number): { to: number | null; left: number } {
  const stop = (p: Part) => Math.min(p.e - 4, dur - 40);
  const i = ps.findIndex((p) => ms < stop(p) || (ms < p.e && partAt(ps, p.e) >= 0));
  if (i < 0) return { to: ps[0].s, left: 0 };
  if (ms < ps[i].s - 20) return { to: ps[i].s, left: 0 };
  let j = i;
  while (ps[j + 1]?.s === ps[j].e) j++;
  return { to: null, left: stop(ps[j]) - ms };
}

/** El corte va medio milisegundo antes del fotograma: así ese fotograma siempre queda del lado derecho. */
const BEFORE = 0.5;

/** Cortes posibles: antes de cada fotograma, y el final del video. */
export const cutsOf = (frames: number[], dur: number) => [...frames.map((f) => Math.max(0, f - BEFORE)).filter((c) => c < dur - 1), dur];

/** El corte a `n` fotogramas del más cercano a `ms`. */
export function cutNear(cuts: number[], ms: number, n = 0): number {
  let k = 0;
  cuts.forEach((c, i) => { if (Math.abs(c - ms) < Math.abs(cuts[k] - ms)) k = i; });
  return cuts[Math.max(0, Math.min(cuts.length - 1, k + n))];
}
