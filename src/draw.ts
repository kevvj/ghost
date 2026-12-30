// Dibujo a mano (pestaña Dibujar). Un dibujo es UNA capa (kind 'draw') con todos sus trazos:
// se mueve, gira y anima completo, y ocupa una sola fila en la línea de tiempo.
import type { Layer } from './layers';

export type BrushKind = 'pen' | 'marker' | 'neon';
export type Brush = { tool: BrushKind | 'eraser'; color: string; size: number };

/** p = [x0, y0, x1, y1…] desde el centro de la capa, a tamaño base (bw × bh). */
export type Stroke = { b: BrushKind; c: string; sw: number; p: number[] };
export type Pt = { x: number; y: number };

export const BRUSHES: { v: Brush['tool']; label: string; icon: string }[] = [
  { v: 'pen', label: 'Pincel', icon: 'brush' },
  { v: 'marker', label: 'Resaltador', icon: 'marker' },
  { v: 'neon', label: 'Neón', icon: 'neon' },
  { v: 'eraser', label: 'Borrador', icon: 'eraser' },
];
export const SIZES = [5, 10, 18, 32, 56];
export const DRAW_COLORS = [
  '#FFFFFF', '#000000', '#FF3B30', '#FF9500', '#FFCC00', '#A8E05F', '#34C759', '#00C7BE', '#5AC8FA', '#0A84FF', '#5E5CE6', '#AF52DE',
  '#FF2D92', '#FFB3C7', '#A2714A', '#8E8E93',
];
export const DEFAULT_BRUSH: Brush = { tool: 'pen', color: '#FF3B30', size: 10 };

/** Grosor real: el resaltador es más ancho y el borrador también (para que se pueda usar con el dedo). */
export const widthOf = (b: Brush) => b.size * (b.tool === 'marker' ? 2 : b.tool === 'eraser' ? 2.5 : 1);

const STEP = 8; // separación entre puntos guardados
const MIN_BOX = 20;
const n = (v: number) => Math.round(v * 10) / 10;

/** Curva que pasa suave entre los puntos. */
export function strokePath(p: number[], sx = 1, sy = 1, ox = 0, oy = 0): string {
  const x = (i: number) => p[i * 2] * sx + ox;
  const y = (i: number) => p[i * 2 + 1] * sy + oy;
  const c = p.length / 2;
  if (!c) return '';
  let d = `M${n(x(0))} ${n(y(0))}`;
  if (c === 1) return `${d}L${n(x(0) + 0.1)} ${n(y(0))}`; // un toque: un punto
  for (let i = 1; i < c - 1; i++) d += `Q${n(x(i))} ${n(y(i))} ${n((x(i) + x(i + 1)) / 2)} ${n((y(i) + y(i + 1)) / 2)}`;
  return `${d}L${n(x(c - 1))} ${n(y(c - 1))}`;
}

/** Puntos seguidos y parejos sobre la curva: así el borrador puede quitar solo un pedazo. */
export function resample(p: number[]): number[] {
  const c = p.length / 2;
  if (c < 2) return p.map(n);
  const out = [p[0], p[1]];
  let px = p[0];
  let py = p[1];
  const quad = (cx: number, cy: number, x: number, y: number) => {
    const k = Math.max(1, Math.ceil((Math.hypot(cx - px, cy - py) + Math.hypot(x - cx, y - cy)) / STEP));
    for (let i = 1; i <= k; i++) {
      const t = i / k;
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      out.push(a * px + b * cx + t * t * x, a * py + b * cy + t * t * y);
    }
    px = x;
    py = y;
  };
  for (let i = 1; i < c - 1; i++) quad(p[i * 2], p[i * 2 + 1], (p[i * 2] + p[i * 2 + 2]) / 2, (p[i * 2 + 1] + p[i * 2 + 3]) / 2);
  const ex = p[c * 2 - 2];
  const ey = p[c * 2 - 1];
  quad((px + ex) / 2, (py + ey) / 2, ex, ey);
  return out.map(n);
}

export type Pass = { d: string; color: string; alpha: number; sw: number };

/** Pasadas de pintura de un trazo: el neón es un halo, el color y un centro blanco. */
export function passes(b: BrushKind, color: string, sw: number, d: string): Pass[] {
  if (b === 'marker') return [{ d, color, alpha: 0.45, sw }];
  if (b === 'neon') {
    return [
      { d, color, alpha: 0.2, sw: sw * 2.8 },
      { d, color, alpha: 0.4, sw: sw * 1.8 },
      { d, color, alpha: 1, sw },
      { d, color: '#FFFFFF', alpha: 0.9, sw: sw * 0.45 },
    ];
  }
  return [{ d, color, alpha: 1, sw }];
}

const scaleOf = (l: Layer) => ({ sx: l.w / (l.bw || l.w || 1), sy: l.h / (l.bh || l.h || 1) });

export function drawPasses(l: Layer): Pass[] {
  const { sx, sy } = scaleOf(l);
  return (l.strokes ?? []).flatMap((s) => passes(s.b, s.c, s.sw * Math.sqrt(sx * sy), strokePath(s.p, sx, sy)));
}

/** Los trazos en coordenadas del lienzo, con el tamaño y el giro que tenga la capa. */
function toCanvas(l: Layer): Stroke[] {
  const { sx, sy } = scaleOf(l);
  const a = (l.rot * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return (l.strokes ?? []).map((s) => {
    const p: number[] = [];
    for (let i = 0; i < s.p.length; i += 2) {
      const x = s.p[i] * sx;
      const y = s.p[i + 1] * sy;
      p.push(l.cx + x * cos - y * sin, l.cy + x * sin + y * cos);
    }
    return { ...s, sw: s.sw * Math.sqrt(sx * sy), p };
  });
}

/** La capa con esos trazos (en coordenadas del lienzo) y la caja ajustada a ellos. */
function withStrokes(l: Layer, strokes: Stroke[]): Layer {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    for (let i = 0; i < s.p.length; i += 2) {
      x0 = Math.min(x0, s.p[i]);
      x1 = Math.max(x1, s.p[i]);
      y0 = Math.min(y0, s.p[i + 1]);
      y1 = Math.max(y1, s.p[i + 1]);
    }
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const w = Math.max(MIN_BOX, x1 - x0);
  const h = Math.max(MIN_BOX, y1 - y0);
  return { ...l, cx, cy, w, h, bw: w, bh: h, rot: 0, strokes: strokes.map((s) => ({ ...s, p: s.p.map((v, i) => n(v - (i % 2 ? cy : cx))) })) };
}

/** Añade un trazo: sigue en el dibujo de encima o empieza uno nuevo (si hay otra cosa encima, o ya tiene movimiento o tiempo). */
export function addStroke(layers: Layer[], s: Stroke): Layer[] {
  const top = layers[layers.length - 1];
  if (top?.kind === 'draw' && !top.anim && top.at === undefined) return [...layers.slice(0, -1), withStrokes(top, [...toCanvas(top), s])];
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  return [...layers, withStrokes({ id, kind: 'draw', cx: 0, cy: 0, w: 0, h: 0, rot: 0, color: s.c, fill: false }, [s])];
}

function segDist(px: number, py: number, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const q = dx * dx + dy * dy;
  const t = q ? Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / q)) : 0;
  return Math.hypot(px - a.x - dx * t, py - a.y - dy * t);
}

/** Pasa el borrador de a hasta b. Si no toca nada devuelve la misma lista. */
export function erase(layers: Layer[], a: Pt, b: Pt, r: number, visible: (l: Layer) => boolean): Layer[] {
  let changed = false;
  const out = layers.flatMap((l) => {
    if (l.kind !== 'draw' || !visible(l)) return [l];
    let hit = false;
    const strokes = toCanvas(l).flatMap((s) => {
      const reach = r + s.sw / 2;
      const runs: number[][] = [[]];
      let cut = false;
      for (let i = 0; i < s.p.length; i += 2) {
        if (segDist(s.p[i], s.p[i + 1], a, b) > reach) runs[runs.length - 1].push(s.p[i], s.p[i + 1]);
        else {
          cut = true;
          if (runs[runs.length - 1].length) runs.push([]);
        }
      }
      if (!cut) return [s];
      hit = true;
      return runs.filter((p) => p.length >= 4).map((p) => ({ ...s, p }));
    });
    if (!hit) return [l];
    changed = true;
    return strokes.length ? [withStrokes(l, strokes)] : [];
  });
  return changed ? out : layers;
}

/** El dibujo que tiene un trazo bajo ese punto (el de más arriba). */
export function drawingAt(layers: Layer[], pt: Pt, slack: number): Layer | undefined {
  return [...layers].reverse().find(
    (l) => l.kind === 'draw' && toCanvas(l).some((s) => {
      for (let i = 0; i < s.p.length; i += 2) if (Math.hypot(s.p[i] - pt.x, s.p[i + 1] - pt.y) < s.sw / 2 + slack) return true;
      return false;
    })
  );
}
