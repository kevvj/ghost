import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { CropRect } from '../../modules/ghost-native/src';

type Props = {
  width: number; // tamaño en pantalla del medio
  height: number;
  rect: CropRect; // normalizado 0..1
  aspect: number | null; // ancho/alto real, o null = libre
  onChange: (r: CropRect) => void;
};

/** Margen que necesita alrededor para que las agarraderas no queden cortadas. */
export const CROP_MARGIN = 28;

const MIN = 48;
const HIT = 52; // zona táctil de cada agarradera
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Rectángulo más grande centrado con esa relación. */
export function fitRect(aspect: number | null, mediaW: number, mediaH: number): CropRect {
  if (!aspect) return { x: 0, y: 0, w: 1, h: 1 };
  let w = mediaW;
  let h = mediaW / aspect;
  if (h > mediaH) {
    h = mediaH;
    w = mediaH * aspect;
  }
  return { x: (1 - w / mediaW) / 2, y: (1 - h / mediaH) / 2, w: w / mediaW, h: h / mediaH };
}

type Px = { x: number; y: number; w: number; h: number };
type Mode = 'move' | [number, number]; // [sx, sy]: -1 izquierda/arriba, 1 derecha/abajo, 0 sin cambio

function resize(s: Px, mode: Mode, dx: number, dy: number, W: number, H: number, a: number | null): Px {
  if (mode === 'move') return { ...s, x: clamp(s.x + dx, 0, W - s.w), y: clamp(s.y + dy, 0, H - s.h) };
  const [sx, sy] = mode;
  const maxW = sx > 0 ? W - s.x : sx < 0 ? s.x + s.w : W;
  const maxH = sy > 0 ? H - s.y : sy < 0 ? s.y + s.h : H;
  let { x, y, w, h } = s;

  if (!a) {
    if (sx) { w = clamp(s.w + sx * dx, MIN, maxW); x = sx > 0 ? s.x : s.x + s.w - w; }
    if (sy) { h = clamp(s.h + sy * dy, MIN, maxH); y = sy > 0 ? s.y : s.y + s.h - h; }
    return { x, y, w, h };
  }

  // Con proporción fija.
  if (sx && sy) {
    w = clamp(s.w + sx * dx, MIN, maxW);
    h = w / a;
    if (h > maxH) { h = maxH; w = h * a; }
    x = sx > 0 ? s.x : s.x + s.w - w;
    y = sy > 0 ? s.y : s.y + s.h - h;
  } else if (sx) {
    // Lado izquierdo/derecho: crece en ancho y el alto se ajusta desde el centro.
    const cy = s.y + s.h / 2;
    w = clamp(s.w + sx * dx, MIN, maxW);
    h = w / a;
    const lim = 2 * Math.min(cy, H - cy);
    if (h > lim) { h = lim; w = h * a; }
    x = sx > 0 ? s.x : s.x + s.w - w;
    y = cy - h / 2;
  } else {
    const cx = s.x + s.w / 2;
    h = clamp(s.h + sy * dy, MIN, maxH);
    w = h * a;
    const lim = 2 * Math.min(cx, W - cx);
    if (w > lim) { w = lim; h = w / a; }
    y = sy > 0 ? s.y : s.y + s.h - h;
    x = cx - w / 2;
  }
  return { x, y, w, h };
}

export default function CropBox({ width: W, height: H, rect, aspect, onChange }: Props) {
  // Mientras se arrastra solo se redibuja el recuadro; al soltar se avisa al editor.
  const [drag, setDrag] = useState<CropRect | null>(null);
  const shown = drag ?? rect;
  const live = useRef({ rect, aspect, W, H, onChange, last: rect });
  live.current = { ...live.current, rect, aspect, W, H, onChange };

  const make = (mode: Mode) => {
    let start: Px = { x: 0, y: 0, w: 0, h: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const { rect: r, W, H } = live.current;
        start = { x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H };
        live.current.last = r;
      },
      onPanResponderMove: (_, g) => {
        const { W, H, aspect } = live.current;
        const p = resize(start, mode, g.dx, g.dy, W, H, aspect);
        const r = { x: p.x / W, y: p.y / H, w: p.w / W, h: p.h / H };
        live.current.last = r;
        setDrag(r);
      },
      onPanResponderRelease: () => {
        live.current.onChange(live.current.last);
        setDrag(null);
      },
      onPanResponderTerminate: () => {
        live.current.onChange(live.current.last);
        setDrag(null);
      },
    });
  };

  const pans = useMemo(
    () => ({
      move: make('move'),
      tl: make([-1, -1]),
      tr: make([1, -1]),
      bl: make([-1, 1]),
      br: make([1, 1]),
      l: make([-1, 0]),
      r: make([1, 0]),
      t: make([0, -1]),
      b: make([0, 1]),
    }),
    []
  );

  const x = shown.x * W;
  const y = shown.y * H;
  const w = shown.w * W;
  const h = shown.h * H;

  const corners = [
    ['tl', x, y],
    ['tr', x + w, y],
    ['bl', x, y + h],
    ['br', x + w, y + h],
  ] as const;
  const sides = [
    ['l', x, y + h / 2, true],
    ['r', x + w, y + h / 2, true],
    ['t', x + w / 2, y, false],
    ['b', x + w / 2, y + h, false],
  ] as const;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* Sombra fuera del recorte */}
      <View pointerEvents="none" style={[st.shade, { left: 0, top: 0, width: W, height: y }]} />
      <View pointerEvents="none" style={[st.shade, { left: 0, top: y + h, width: W, height: H - y - h }]} />
      <View pointerEvents="none" style={[st.shade, { left: 0, top: y, width: x, height: h }]} />
      <View pointerEvents="none" style={[st.shade, { left: x + w, top: y, width: W - x - w, height: h }]} />

      <View style={[st.box, { left: x, top: y, width: w, height: h }]} {...pans.move.panHandlers}>
        <View style={[st.grid, { left: '33.3%', top: 0, bottom: 0, width: 1 }]} />
        <View style={[st.grid, { left: '66.6%', top: 0, bottom: 0, width: 1 }]} />
        <View style={[st.grid, { top: '33.3%', left: 0, right: 0, height: 1 }]} />
        <View style={[st.grid, { top: '66.6%', left: 0, right: 0, height: 1 }]} />
      </View>

      {sides.map(([k, cx, cy, vertical]) => (
        <View key={k} style={[st.hit, { left: cx - HIT / 2, top: cy - HIT / 2 }]} {...pans[k].panHandlers}>
          <View style={vertical ? st.barV : st.barH} />
        </View>
      ))}

      {corners.map(([k, cx, cy]) => (
        <View key={k} style={[st.hit, { left: cx - HIT / 2, top: cy - HIT / 2 }]} {...pans[k].panHandlers}>
          <View
            style={[
              st.corner,
              k[0] === 't' ? { top: HIT / 2 - 3 } : { bottom: HIT / 2 - 3 },
              k[1] === 'l' ? { left: HIT / 2 - 3, borderLeftWidth: 4 } : { right: HIT / 2 - 3, borderRightWidth: 4 },
              k[0] === 't' ? { borderTopWidth: 4 } : { borderBottomWidth: 4 },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  shade: { position: 'absolute', backgroundColor: '#000a' },
  box: { position: 'absolute', borderWidth: 1.5, borderColor: '#fff' },
  grid: { position: 'absolute', backgroundColor: '#ffffff44' },
  hit: { position: 'absolute', width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: 22, height: 22, borderColor: '#fff' },
  barV: { width: 5, height: 26, borderRadius: 3, backgroundColor: '#fff' },
  barH: { width: 26, height: 5, borderRadius: 3, backgroundColor: '#fff' },
});
