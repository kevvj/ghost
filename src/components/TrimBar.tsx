import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { C, fmtTime } from '../theme';

type Props = {
  durationMs: number;
  start: number;
  end: number;
  position: number;
  onChange: (start: number, end: number) => void;
  onSeek: (ms: number) => void;
};

const MIN_MS = 300;
const HANDLE = 28;

export default function TrimBar({ durationMs, start, end, position, onChange, onSeek }: Props) {
  const [width, setWidth] = useState(1);
  const live = useRef({ start, end, width, durationMs, onChange, onSeek });
  live.current = { start, end, width, durationMs, onChange, onSeek };

  const toMs = (px: number) => (px / live.current.width) * live.current.durationMs;

  const handle = (side: 'start' | 'end') => {
    let origin = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        origin = side === 'start' ? live.current.start : live.current.end;
      },
      onPanResponderMove: (_, g) => {
        const { start, end, durationMs, onChange, onSeek } = live.current;
        const v = origin + toMs(g.dx);
        if (side === 'start') {
          const s = Math.max(0, Math.min(v, end - MIN_MS));
          onChange(s, end);
          onSeek(s);
        } else {
          const e = Math.min(durationMs, Math.max(v, start + MIN_MS));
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
        onPanResponderGrant: (e) => live.current.onSeek(toMs(e.nativeEvent.locationX)),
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
        <Text style={st.time}>{fmtTime(start)}</Text>
        <Text style={[st.time, { color: C.text }]}>Duración {fmtTime(end - start)}</Text>
        <Text style={st.time}>{fmtTime(end)}</Text>
      </View>
      <View>
        <View style={st.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} {...seekPan.panHandlers}>
          {Array.from({ length: 40 }).map((_, i) => (
            <View key={i} style={[st.tick, { height: 10 + ((i * 37) % 26) }]} />
          ))}
          <View style={[st.out, { left: 0, width: a }]} pointerEvents="none" />
          <View style={[st.out, { left: b, right: 0 }]} pointerEvents="none" />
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
  playhead: { position: 'absolute', top: -2, bottom: -2, width: 2, backgroundColor: C.dim },
  handle: { position: 'absolute', top: 0, width: HANDLE, height: 52, borderRadius: 6, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 3, height: 18, borderRadius: 2, backgroundColor: C.onAccent },
});
