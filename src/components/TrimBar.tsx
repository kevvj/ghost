import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { MIN_PART, Part } from '../parts';
import { C, fmtTime } from '../theme';

type Props = {
  durationMs: number;
  start: number;
  end: number;
  position: number;
  onChange: (start: number, end: number) => void;
  onSeek: (ms: number) => void;
  /** Video dividido: todas las partes y cuál está elegida (start/end son los de esa). */
  parts?: Part[];
  selected?: number;
  /** Se agarró / se soltó una agarradera. */
  onGrab?: (side: 'start' | 'end') => void;
  onRelease?: (side: 'start' | 'end') => void;
  /** Se tocó la barra en ese momento. */
  onTap?: (ms: number) => void;
};

const HANDLE = 28;

export default function TrimBar({ durationMs, start, end, position, onChange, onSeek, parts = [{ s: start, e: end }], selected = 0, onTap, onGrab, onRelease }: Props) {
  const [width, setWidth] = useState(1);
  // Las agarraderas no pueden pasar por encima de las partes vecinas.
  const min = parts[selected - 1]?.e ?? 0;
  const max = parts[selected + 1]?.s ?? durationMs;
  const now = { start, end, min, max, width, durationMs, onChange, onSeek, onTap, onGrab, onRelease };
  const live = useRef(now);
  live.current = now;

  const toMs = (px: number) => (px / live.current.width) * live.current.durationMs;

  const handle = (side: 'start' | 'end') => {
    let origin = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        origin = side === 'start' ? live.current.start : live.current.end;
        live.current.onGrab?.(side);
      },
      onPanResponderRelease: () => live.current.onRelease?.(side),
      onPanResponderTerminate: () => live.current.onRelease?.(side),
      onPanResponderMove: (_, g) => {
        const { start, end, min, max, onChange, onSeek } = live.current;
        const v = origin + toMs(g.dx);
        if (side === 'start') {
          const s = Math.max(min, Math.min(v, end - MIN_PART));
          onChange(s, end);
          onSeek(s);
        } else {
          const e = Math.min(max, Math.max(v, start + MIN_PART));
          onChange(start, e);
          onSeek(e);
        }
      },
    });
  };

  const pans = useMemo(() => ({ start: handle('start'), end: handle('end') }), []);
  const seekPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          const ms = toMs(e.nativeEvent.locationX);
          live.current.onSeek(ms);
          live.current.onTap?.(ms);
        },
        onPanResponderMove: (e) => live.current.onSeek(toMs(e.nativeEvent.locationX)),
      }),
    []
  );

  const px = (ms: number) => (durationMs > 0 ? (ms / durationMs) * width : 0);
  const a = px(start);
  const b = px(end);

  return (
    <View style={{ paddingHorizontal: 16 + HANDLE }}>
      <View style={st.times}>
        <Text style={st.time}>{fmtTime(start, 2)}</Text>
        <Text style={[st.time, { color: C.text }]}>{parts.length > 1 ? `Parte ${selected + 1} de ${parts.length} ·` : 'Duración'} {fmtTime(end - start, 2)}</Text>
        <Text style={st.time}>{fmtTime(end, 2)}</Text>
      </View>
      <View>
        <View style={st.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} {...seekPan.panHandlers}>
          {Array.from({ length: 40 }).map((_, i) => (
            <View key={i} pointerEvents="none" style={[st.tick, { height: 10 + ((i * 37) % 26) }]} />
          ))}
          {/* Lo quitado, en oscuro: antes de cada parte y después de la última. */}
          {parts.map((p, i) => {
            const from = px(parts[i - 1]?.e ?? 0);
            return <View key={`o${i}`} style={[st.out, { left: from, width: Math.max(0, px(p.s) - from) }]} pointerEvents="none" />;
          })}
          <View style={[st.out, { left: px(parts[parts.length - 1].e), right: 0 }]} pointerEvents="none" />
          {parts.map((p, i) => i !== selected && <View key={`p${i}`} style={[st.part, { left: px(p.s), width: px(p.e) - px(p.s) }]} pointerEvents="none" />)}
          <View style={[st.sel, { left: a, width: b - a }]} pointerEvents="none" />
          <View style={[st.playhead, { left: px(position) - 1 }]} pointerEvents="none" />
        </View>
        <View style={[st.handle, { left: a - HANDLE }]} {...pans.start.panHandlers}>
          <View style={st.grip} />
        </View>
        <View style={[st.handle, { left: b }]} {...pans.end.panHandlers}>
          <View style={st.grip} />
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  times: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  time: { color: C.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
  track: { height: 52, borderRadius: 10, backgroundColor: C.panel2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, overflow: 'hidden' },
  tick: { width: 3, borderRadius: 2, backgroundColor: '#ffffff40' },
  out: { position: 'absolute', top: 0, bottom: 0, backgroundColor: '#000b' },
  sel: { position: 'absolute', top: 0, bottom: 0, borderTopWidth: 3, borderBottomWidth: 3, borderColor: C.accent },
  part: { position: 'absolute', top: 0, bottom: 0, borderWidth: 2, borderRadius: 4, borderColor: C.dim },
  playhead: { position: 'absolute', top: -2, bottom: -2, width: 2, backgroundColor: C.dim },
  handle: { position: 'absolute', top: 0, width: HANDLE, height: 52, borderRadius: 6, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 3, height: 18, borderRadius: 2, backgroundColor: C.onAccent },
});
