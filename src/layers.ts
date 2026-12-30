// Capas encima de la foto o el video: texto y figuras.
// Coordenadas en "unidades de lienzo": el ancho del lienzo mide 1000 (el alto, lo que corresponda).
// Así lo mismo se dibuja igual en la vista previa (SVG) y al exportar (Canvas nativo).

import { drawPasses, Stroke } from './draw';

export type LayerKind = 'text' | 'rect' | 'round' | 'circle' | 'arrow' | 'arrowThin' | 'arrowBoth' | 'line' | 'tri' | 'star' | 'heart' | 'image' | 'draw';

export type Layer = {
  id: string;
  kind: LayerKind;
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
  color: string;
  fill: boolean;
  text?: string;
  size?: number;
  bg?: string;
  /** Grosor del trazo (unidades de lienzo). */
  sw?: number;
  /** Movimiento (en fotos sale como video o GIF). */
  anim?: Anim;
  /** Solo image: el archivo. */
  uri?: string;
  /** Solo draw: los trazos, y el tamaño (ancho y alto) con que se hicieron. */
  strokes?: Stroke[];
  bw?: number;
  bh?: number;
  /** Solo video: cuándo aparece y cuánto dura, en ms de la línea de tiempo. Sin esto se ve siempre. */
  at?: number;
  len?: number;
};

export type Anim = '' | 'pulse' | 'spin' | 'nudge' | 'blink' | 'shake' | 'pop';

export const ANIMS: { v: Anim; label: string }[] = [
  { v: '', label: 'Quieto' },
  { v: 'pulse', label: 'Latido' },
  { v: 'nudge', label: 'Señalar' },
  { v: 'spin', label: 'Girar' },
  { v: 'shake', label: 'Sacudir' },
  { v: 'blink', label: 'Parpadeo' },
  { v: 'pop', label: 'Aparecer' },
];

/** Estado de la animación en el segundo t. Igual que Layers.kt (animAt). */
export function animAt(anim: Anim | undefined, t: number, w: number) {
  const r = { s: 1, rot: 0, dx: 0, show: true };
  const wave = (period: number) => (1 - Math.cos((2 * Math.PI * t) / period)) / 2;
  switch (anim) {
    case 'pulse':
      r.s = 1 + 0.15 * wave(1);
      break;
    case 'spin':
      r.rot = (360 * t) / 2;
      break;
    case 'nudge':
      r.dx = 0.15 * Math.max(w, 200) * wave(0.8);
      break;
    case 'shake':
      r.rot = 8 * Math.sin((2 * Math.PI * t) / 0.5);
      break;
    case 'blink':
      r.show = t % 1 < 0.6;
      break;
    case 'pop': {
      const x = Math.min(1, Math.max(0, t / 0.35)) - 1;
      r.s = 1 + 2.70158 * x * x * x + 1.70158 * x * x;
      break;
    }
  }
  return r;
}

/** Las animaciones se repiten cada 4 s (múltiplo de todos los periodos): así el GIF y el video de una foto hacen bucle sin salto. */
export const ANIM_LOOP_S = 4;

/** Dónde va la imagen/video dentro del lienzo (0..1 del lienzo). */
export type Place = { x: number; y: number; w: number; h: number };
export const FULL_PLACE: Place = { x: 0, y: 0, w: 1, h: 1 };

export const COLORS = ['#FFFFFF', '#000000', '#FF3B30', '#FFCC00', '#34C759', '#0A84FF', '#FF2D92', '#AF52DE'];
export const SW = 10; // grosor del trazo

export const WEIGHTS = [
  { label: 'Fino', v: 6 },
  { label: 'Medio', v: 12 },
  { label: 'Grueso', v: 22 },
];

const SOLIDS: LayerKind[] = ['rect', 'round', 'circle', 'tri', 'star', 'heart', 'arrow'];

/** Figuras agrupadas: el selector muestra un dibujito de cada una. */
export const SHAPE_GROUPS: { label: string; items: { kind: LayerKind; fill: boolean }[] }[] = [
  { label: 'Rellenas', items: SOLIDS.map((kind) => ({ kind, fill: true })) },
  { label: 'Contorno', items: SOLIDS.map((kind) => ({ kind, fill: false })) },
  { label: 'Líneas', items: (['line', 'arrowThin', 'arrowBoth'] as LayerKind[]).map((kind) => ({ kind, fill: false })) },
];

/** Figuras que ya vienen con movimiento. */
export const ANIMATED_GROUP: { label: string; items: { kind: LayerKind; fill: boolean; anim: Anim }[] } = {
  label: 'Con movimiento',
  items: [
    { kind: 'arrow', fill: true, anim: 'nudge' },
    { kind: 'arrowThin', fill: false, anim: 'nudge' },
    { kind: 'circle', fill: false, anim: 'pulse' },
    { kind: 'star', fill: true, anim: 'spin' },
    { kind: 'heart', fill: true, anim: 'pulse' },
    { kind: 'round', fill: false, anim: 'blink' },
    { kind: 'tri', fill: true, anim: 'shake' },
    { kind: 'rect', fill: false, anim: 'pop' },
  ],
};

/** Figuras que son solo trazo (no se pueden rellenar). */
export const STROKE_ONLY: LayerKind[] = ['line', 'arrowThin', 'arrowBoth'];

const n = (v: number) => Math.round(v * 10) / 10;

/** Contorno de la figura, centrado en (0,0). */
export function shapePath(l: Pick<Layer, 'kind' | 'w' | 'h'>): string {
  const a = l.w / 2;
  const b = l.h / 2;
  switch (l.kind) {
    case 'rect':
      return `M${n(-a)} ${n(-b)}H${n(a)}V${n(b)}H${n(-a)}Z`;
    case 'round': {
      const r = n(Math.min(a, b) * 0.3);
      return `M${n(-a + r)} ${n(-b)}H${n(a - r)}A${r} ${r} 0 0 1 ${n(a)} ${n(-b + r)}V${n(b - r)}A${r} ${r} 0 0 1 ${n(a - r)} ${n(b)}H${n(-a + r)}A${r} ${r} 0 0 1 ${n(-a)} ${n(b - r)}V${n(-b + r)}A${r} ${r} 0 0 1 ${n(-a + r)} ${n(-b)}Z`;
    }
    case 'heart':
      return `M0 ${n(b * 0.85)}C${n(-a * 1.1)} ${n(b * 0.1)} ${n(-a * 0.95)} ${n(-b * 1.05)} 0 ${n(-b * 0.4)}C${n(a * 0.95)} ${n(-b * 1.05)} ${n(a * 1.1)} ${n(b * 0.1)} 0 ${n(b * 0.85)}Z`;
    case 'arrowThin': {
      const hl = Math.min(l.w * 0.4, l.h);
      return `M${n(-a)} 0L${n(a)} 0M${n(a - hl)} ${n(-b)}L${n(a)} 0L${n(a - hl)} ${n(b)}`;
    }
    case 'arrowBoth': {
      const hl = Math.min(l.w * 0.3, l.h);
      return `M${n(-a)} 0L${n(a)} 0M${n(a - hl)} ${n(-b)}L${n(a)} 0L${n(a - hl)} ${n(b)}M${n(-a + hl)} ${n(-b)}L${n(-a)} 0L${n(-a + hl)} ${n(b)}`;
    }
    case 'circle':
      return `M${n(-a)} 0A${n(a)} ${n(b)} 0 1 0 ${n(a)} 0A${n(a)} ${n(b)} 0 1 0 ${n(-a)} 0Z`;
    case 'tri':
      return `M0 ${n(-b)}L${n(a)} ${n(b)}L${n(-a)} ${n(b)}Z`;
    case 'line':
      return `M${n(-a)} 0L${n(a)} 0`;
    case 'arrow': {
      const t = Math.max(SW, l.h * 0.3) / 2;
      const hl = Math.min(l.w * 0.45, l.h);
      const x = a - hl;
      return `M${n(-a)} ${n(-t)}L${n(x)} ${n(-t)}L${n(x)} ${n(-b)}L${n(a)} 0L${n(x)} ${n(b)}L${n(x)} ${n(t)}L${n(-a)} ${n(t)}Z`;
    }
    case 'star': {
      let d = '';
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.45 : 1;
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        d += `${i ? 'L' : 'M'}${n(Math.cos(ang) * a * r)} ${n(Math.sin(ang) * b * r)}`;
      }
      return d + 'Z';
    }
    default:
      return '';
  }
}

/** Las líneas solo se dibujan con trazo. */
export const isFilled = (l: Pick<Layer, 'fill' | 'kind'>) => l.fill && !STROKE_ONLY.includes(l.kind);

export function newLayer(kind: LayerKind, frameH: number, fill = false, anim: Anim = ''): Layer {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const base = { id, kind, cx: 500, cy: frameH / 2, rot: 0, color: anim ? '#FF3B30' : '#FFFFFF', fill, sw: 12, anim };
  switch (kind) {
    case 'text':
      return { ...base, w: 0, h: 0, text: 'Texto', size: 80, bg: '', fill: true };
    case 'rect':
    case 'round':
      return { ...base, w: 380, h: 260 };
    case 'line':
      return { ...base, w: 420, h: 60 };
    case 'arrow':
      return { ...base, w: 420, h: 150 };
    case 'arrowThin':
    case 'arrowBoth':
      return { ...base, w: 420, h: 110 };
    default:
      return { ...base, w: 300, h: 300 };
  }
}

/** Imagen encima: a la mitad del ancho y sin pasarse de alto. */
export function imageLayer(uri: string, iw: number, ih: number, frameH: number): Layer {
  const k = Math.min(500 / iw, (frameH * 0.6) / ih);
  return { ...newLayer('rect', frameH), kind: 'image', uri, w: iw * k, h: ih * k };
}

/** Ajuste del contenido dentro del lienzo (como "contain"), con zoom y centro opcional. */
export function fitPlace(contentAspect: number, frameAspect: number, zoom = 1, center = { x: 0.5, y: 0.5 }): Place {
  let w = 1;
  let h = 1;
  if (contentAspect > frameAspect) h = frameAspect / contentAspect;
  else w = contentAspect / frameAspect;
  w *= zoom;
  h *= zoom;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h };
}

/** Lo que recibe el módulo nativo para dibujar las capas. */
export function layersForExport(layers: Layer[], speed = 1) {
  return layers.flatMap((l) => {
    const base = nativeLayer(l, speed);
    if (l.kind !== 'draw') return [base];
    // Un dibujo va como varias figuras de solo trazo con el mismo centro. Android: #AARRGGBB.
    const hex = (a: number) => Math.round(a * 255).toString(16).padStart(2, '0');
    return drawPasses(l).map((x) => ({ ...base, path: x.d, color: `#${hex(x.alpha)}${x.color.slice(1)}`, sw: x.sw }));
  });
}

function nativeLayer(l: Layer, speed: number) {
  return {
    kind: l.kind,
    cx: l.cx,
    cy: l.cy,
    rot: l.rot,
    uri: l.uri ?? '',
    h: l.h,
    fromMs: (l.at ?? 0) / speed,
    toMs: l.at === undefined || l.len === undefined ? -1 : (l.at + l.len) / speed,
    path: l.kind === 'text' ? '' : shapePath(l),
    fill: isFilled(l),
    color: l.color,
    sw: l.sw ?? SW,
    text: l.text ?? '',
    size: l.size ?? 80,
    bg: l.bg ?? '',
    w: l.w,
    anim: l.anim ?? '',
  };
}
