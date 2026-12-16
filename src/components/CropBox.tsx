import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { CropRect } from '../../modules/ghost-native/src';
import { C } from '../theme';

type Props = {
  width: number; // tamaño en pantalla del medio
  height: number;
  rect: CropRect; // normalizado 0..1
  aspect: number | null; // ancho/alto en píxeles reales, o null = libre
  onChange: (r: CropRect) => void;
};

const MIN = 40;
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

export default function CropBox({ width: W, height: H, rect, aspect, onChange }: Props) {
  const live = useRef({ rect, aspect, W, H, onChange });
  live.current = { rect, aspect, W, H, onChange };

  const make = (mode: 'move' | [number, number]) => {
    let start = { x: 0, y: 0, w: 0, h: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const { rect: r, W, H } = live.current;
        start = { x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H };
      },
      onPanResponderMove: (_, g) => {
        const { W, H, aspect, onChange } = live.current;
        // La relación en pantalla es la misma que en píxeles reales (el medio se muestra sin deformar).
        let { x, y, w, h } = start;
        if (mode === 'move') {
          x = clamp(start.x + g.dx, 0, W - w);
          y = clamp(start.y + g.dy, 0, H - h);
        } else {
          const [sx, sy] = mode;
          const ax = sx > 0 ? start.x : start.x + start.w;
          const ay = sy > 0 ? start.y : start.y + start.h;
          const maxW = sx > 0 ? W - start.x : start.x + start.w;
          const maxH = sy > 0 ? H - start.y : start.y + start.h;
          w = clamp(start.w + sx * g.dx, MIN, maxW);
          h = aspect ? w / aspect : clamp(start.h + sy * g.dy, MIN, maxH);
          if (aspect && h > maxH) {
            h = maxH;
            w = h * aspect;
          }
          x = sx > 0 ? ax : ax - w;
          y = sy > 0 ? ay : ay - h;
        }
        onChange({ x: x / W, y: y / H, w: w / W, h: h / H });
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
    }),
    []
  );

  const x = rect.x * W;
  const y = rect.y * H;
  const w = rect.w * W;
  const h = rect.h * H;

  return (
    <View style={[StyleSheet.absoluteFill]} pointerEvents="box-none">
      {/* Sombra fuera del recorte */}
      <View style={[st.shade, { left: 0, top: 0, width: W, height: y }]} />
      <View style={[st.shade, { left: 0, top: y + h, width: W, height: H - y - h }]} />
      <View style={[st.shade, { left: 0, top: y, width: x, height: h }]} />
      <View style={[st.shade, { left: x + w, top: y, width: W - x - w, height: h }]} />

      <View style={[st.box, { left: x, top: y, width: w, height: h }]} {...pans.move.panHandlers}>
        <View style={[st.grid, { left: '33.3%', top: 0, bottom: 0, width: 1 }]} />
        <View style={[st.grid, { left: '66.6%', top: 0, bottom: 0, width: 1 }]} />
        <View style={[st.grid, { top: '33.3%', left: 0, right: 0, height: 1 }]} />
        <View style={[st.grid, { top: '66.6%', left: 0, right: 0, height: 1 }]} />
      </View>

      {(
        [
          ['tl', x, y],
          ['tr', x + w, y],
          ['bl', x, y + h],
          ['br', x + w, y + h],
        ] as const
      ).map(([k, cx, cy]) => (
        <View key={k} style={[st.handle, { left: cx - 18, top: cy - 18 }]} {...pans[k].panHandlers}>
          <View style={st.dot} />
        </View>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  shade: { position: 'absolute', backgroundColor: '#000a' },
  box: { position: 'absolute', borderWidth: 2, borderColor: '#fff' },
  grid: { position: 'absolute', backgroundColor: '#ffffff55' },
  handle: { position: 'absolute', width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8, backgroundColor: C.accent, borderWidth: 2, borderColor: '#fff' },
});
