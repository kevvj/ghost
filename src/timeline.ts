import type { NativeAudio, NativeClip } from '../modules/ghost-native/src';

// Línea de tiempo del video. Todo en ms y sin contar la velocidad (el resultado dura total / velocidad).
// La pista principal son piezas pegadas una tras otra; un espacio vacío es una pieza "gap".

export type Clip = {
  id: string;
  kind: 'main' | 'video' | 'image' | 'gap';
  /** Trozo del archivo que se usa. En imágenes y espacios, s = 0. */
  s: number;
  e: number;
  /** Vacío en main: es el video del proyecto. */
  uri?: string;
  /** Duración del archivo (solo video). */
  dur?: number;
  hasAudio?: boolean;
  /** Se le quitó o se le separó el sonido. */
  muted?: boolean;
};

export type AudioClip = {
  id: string;
  /** Vacío: el sonido del video del proyecto. */
  uri: string;
  name: string;
  /** Dónde empieza en la línea de tiempo. */
  at: number;
  s: number;
  e: number;
  dur: number;
  vol: number;
  /** Salió de un video: sigue la velocidad del video. */
  own?: boolean;
  /** Se repite hasta el final. */
  loop?: boolean;
};

export const MIN_PART = 300;
export const IMAGE_MS = 3000;
const MAX_STILL = 600000;

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const isStill = (c: Clip) => c.kind === 'image' || c.kind === 'gap';
export const len = (c: Clip) => c.e - c.s;
export const total = (cs: Clip[]) => cs.reduce((n, c) => n + len(c), 0);
export const startOf = (cs: Clip[], i: number) => total(cs.slice(0, i));
/** Hasta dónde se puede alargar una pieza. */
export const limit = (c: Clip, mainDur: number) => (c.kind === 'main' ? mainDur : c.kind === 'video' ? c.dur ?? c.e : MAX_STILL);

/** Pieza que se ve en el momento t (al final, la última). */
export function clipAt(cs: Clip[], t: number): { i: number; off: number } {
  let at = 0;
  for (let i = 0; i < cs.length; i++) {
    const n = len(cs[i]);
    if (t < at + n || i === cs.length - 1) return { i, off: Math.max(0, Math.min(n, t - at)) };
    at += n;
  }
  return { i: 0, off: 0 };
}

/** Junta espacios vacíos seguidos. */
const tidy = (cs: Clip[]) =>
  cs.reduce<Clip[]>((out, c) => {
    const last = out[out.length - 1];
    if (c.kind === 'gap' && last?.kind === 'gap') out[out.length - 1] = { ...last, e: last.e + c.e };
    else out.push(c);
    return out;
  }, []);

/** Divide en t. Null si ahí no se puede (muy cerca de un borde). */
export function splitClips(cs: Clip[], t: number): { clips: Clip[]; id: string } | null {
  const { i, off } = clipAt(cs, t);
  const c = cs[i];
  if (!c || off < MIN_PART || len(c) - off < MIN_PART) return null;
  const still = isStill(c);
  const id = newId();
  const b = { ...c, id, s: still ? 0 : c.s + off, e: still ? c.e - off : c.e };
  return { clips: [...cs.slice(0, i), { ...c, e: c.s + off }, b, ...cs.slice(i + 1)], id };
}

/** Quita una pieza dejando el espacio; si ya era un espacio, lo cierra. */
export function removeClip(cs: Clip[], id: string): Clip[] {
  const c = cs.find((x) => x.id === id);
  if (!c) return cs;
  if (c.kind !== 'gap') return tidy(cs.map((x) => (x.id === id ? { id: x.id, kind: 'gap', s: 0, e: len(x) } : x)));
  return cs.length > 1 ? cs.filter((x) => x.id !== id) : cs;
}

export type Drop = { gap: string } | { index: number };

/** Dónde caería una pieza soltada en t: dentro de un espacio vacío o entre dos piezas. */
export function dropAt(cs: Clip[], t: number, movingId?: string): Drop {
  let at = 0;
  for (let i = 0; i < cs.length; i++) {
    const n = len(cs[i]);
    if (t < at + n) {
      if (cs[i].kind === 'gap' && cs[i].id !== movingId) return { gap: cs[i].id };
      return { index: t < at + n / 2 ? i : i + 1 };
    }
    at += n;
  }
  return { index: cs.length };
}

/** Pone una pieza. En un espacio ocupa lo que mide, y lo que sobre sigue vacío. */
export function insertClip(cs: Clip[], c: Clip, d: Drop): Clip[] {
  if ('index' in d) return tidy([...cs.slice(0, d.index), c, ...cs.slice(d.index)]);
  return cs.flatMap((x) => {
    if (x.id !== d.gap) return [x];
    const rest = len(x) - len(c);
    return rest >= MIN_PART ? [c, { ...x, e: rest }] : [c];
  });
}

/** Mueve una pieza a otro lugar. */
export function moveClip(cs: Clip[], id: string, d: Drop): Clip[] {
  const from = cs.findIndex((x) => x.id === id);
  if (from < 0) return cs;
  const rest = cs.filter((x) => x.id !== id);
  return insertClip(rest, cs[from], 'index' in d ? { index: d.index > from ? d.index - 1 : d.index } : d);
}

/** Dónde queda un momento cuando cambian las piezas: sigue a la pieza en la que estaba. */
export function carry(before: Clip[], after: Clip[], t: number): number {
  if (t >= total(before)) return Math.max(0, t + total(after) - total(before));
  const { i, off } = clipAt(before, t);
  const c = before[i];
  // Si se dividió, el trozo en el que cayó; si solo cambió de borde, el mismo punto del archivo.
  const k = after.findIndex((x) => (isStill(c) ? x.id === c.id : x.kind === c.kind && x.uri === c.uri && c.s + off >= x.s - 1 && c.s + off < x.e && (x.id === c.id || !before.some((y) => y.id === x.id))));
  if (k >= 0) return startOf(after, k) + (isStill(c) ? Math.min(off, len(after[k])) : c.s + off - after[k].s);
  const same = after.findIndex((x) => x.id === c.id);
  if (same >= 0) return startOf(after, same) + (after[same].kind === 'gap' ? off : 0);
  // La pieza ya no está: queda donde empieza la que la seguía.
  const next = before.slice(i + 1).find((x) => after.some((y) => y.id === x.id));
  return next ? startOf(after, after.findIndex((y) => y.id === next.id)) : Math.min(t, total(after));
}

// --- Audios ---

/** Cuánto ocupa un audio en la línea de tiempo. */
export function audioLen(a: AudioClip, speed: number, all: number) {
  if (a.loop) return Math.max(0, all - a.at);
  return a.own ? a.e - a.s : (a.e - a.s) * speed;
}
/** Ms de archivo por cada ms de línea de tiempo. */
export const audioRate = (a: AudioClip, speed: number) => (a.own ? 1 : 1 / speed);

export function splitAudio(as: AudioClip[], id: string, t: number, speed: number, all: number): { audios: AudioClip[]; id: string } | null {
  const a = as.find((x) => x.id === id);
  if (!a || a.loop) return null;
  const off = t - a.at;
  if (off < MIN_PART || audioLen(a, speed, all) - off < MIN_PART) return null;
  const cut = a.s + off * audioRate(a, speed);
  const b = { ...a, id: newId(), at: t, s: cut };
  return { audios: as.flatMap((x) => (x.id === id ? [{ ...a, e: cut }, b] : [x])), id: b.id };
}

// --- Exportar ---

/** b sigue justo donde termina a, en el mismo archivo. */
export const follows = (a: Clip | undefined, b: Clip) => !!a && !isStill(a) && a.kind === b.kind && a.uri === b.uri && Math.abs(a.e - b.s) < 2;

/** Lo dividido que quedó seguido se exporta entero: así no hay corte que se note. */
const joined = (cs: Clip[]) =>
  cs.reduce<Clip[]>((out, c) => {
    const last = out[out.length - 1];
    if (follows(last, c) && !!last.muted === !!c.muted) out[out.length - 1] = { ...last, e: c.e };
    else out.push(c);
    return out;
  }, []);

export const clipsForExport = (cs: Clip[], mainDur: number): NativeClip[] =>
  joined(cs).map((c) => ({
    kind: c.kind,
    uri: c.uri ?? '',
    startMs: c.s,
    endMs: !isStill(c) && c.e >= limit(c, mainDur) - 1 ? -1 : c.e,
    durationMs: len(c),
    muted: !!c.muted,
  }));

/** Los audios, con tiempos del resultado y sin pasarse del final. */
export function audiosForExport(as: AudioClip[], mainUri: string, speed: number, all: number): NativeAudio[] {
  return as.flatMap((a) => {
    const length = Math.min(all - a.at, audioLen(a, speed, all));
    if (length < 10 || !a.vol) return [];
    return [{
      uri: a.uri || mainUri,
      atMs: a.at / speed,
      lenMs: length / speed,
      startMs: a.s,
      endMs: a.e,
      speed: a.own ? speed : 1,
      volume: a.vol,
      loop: !!a.loop,
    }];
  });
}

// --- Cortes exactos ---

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
