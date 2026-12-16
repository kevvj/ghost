// Capas encima de la foto o el video: texto y figuras.
// Coordenadas en "unidades de lienzo": el ancho del lienzo mide 1000 (el alto, lo que corresponda).
// Así lo mismo se dibuja igual en la vista previa (SVG) y al exportar (Canvas nativo).

export type LayerKind = 'text' | 'rect' | 'circle' | 'arrow' | 'line' | 'tri' | 'star';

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
};

/** Dónde va la imagen/video dentro del lienzo (0..1 del lienzo). */
export type Place = { x: number; y: number; w: number; h: number };
export const FULL_PLACE: Place = { x: 0, y: 0, w: 1, h: 1 };

export const COLORS = ['#FFFFFF', '#000000', '#FF3B30', '#FFCC00', '#34C759', '#0A84FF', '#FF2D92', '#AF52DE'];
export const SW = 10; // grosor del trazo

export const SHAPES: { kind: LayerKind; label: string }[] = [
  { kind: 'rect', label: 'Cuadro' },
  { kind: 'circle', label: 'Círculo' },
  { kind: 'arrow', label: 'Flecha' },
  { kind: 'line', label: 'Línea' },
  { kind: 'tri', label: 'Triángulo' },
  { kind: 'star', label: 'Estrella' },
];

const n = (v: number) => Math.round(v * 10) / 10;

/** Contorno de la figura, centrado en (0,0). */
export function shapePath(l: Pick<Layer, 'kind' | 'w' | 'h'>): string {
  const a = l.w / 2;
  const b = l.h / 2;
  switch (l.kind) {
    case 'rect':
      return `M${n(-a)} ${n(-b)}H${n(a)}V${n(b)}H${n(-a)}Z`;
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
export const isFilled = (l: Layer) => l.fill && l.kind !== 'line';

export function newLayer(kind: LayerKind, frameH: number): Layer {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const base = { id, kind, cx: 500, cy: frameH / 2, rot: 0, color: '#FFFFFF', fill: false };
  switch (kind) {
    case 'text':
      return { ...base, w: 0, h: 0, text: 'Texto', size: 80, bg: '', fill: true };
    case 'rect':
      return { ...base, w: 380, h: 260 };
    case 'line':
      return { ...base, w: 420, h: 60 };
    case 'arrow':
      return { ...base, w: 420, h: 150, fill: true };
    default:
      return { ...base, w: 300, h: 300 };
  }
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
export function layersForExport(layers: Layer[]) {
  return layers.map((l) => ({
    kind: l.kind,
    cx: l.cx,
    cy: l.cy,
    rot: l.rot,
    path: l.kind === 'text' ? '' : shapePath(l),
    fill: isFilled(l),
    color: l.color,
    sw: SW,
    text: l.text ?? '',
    size: l.size ?? 80,
    bg: l.bg ?? '',
  }));
}
