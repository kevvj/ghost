import { ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import { Paths } from 'expo-file-system';
import { Ghost } from '../../modules/ghost-native/src';
import type { Layer } from '../layers';
import type { Playback } from '../playback';
import { AudioClip, audioLen, audioRate, Clip, Drop, dropAt, isStill, len, limit, MIN_PART, startOf, total } from '../timeline';
import { C, fmtTime } from '../theme';
import { Icon } from './Icon';

export type Sel = { type: 'clip' | 'audio' | 'layer'; id: string } | null;

type Props = {
  engine: Playback;
  clips: Clip[];
  audios: AudioClip[];
  layers: Layer[];
  speed: number;
  mainUri: string;
  mainDur: number;
  sel: Sel;
  onSel: (s: Sel) => void;
  onMoveClip: (id: string, d: Drop) => void;
  /** Canastita de un espacio vacío. */
  onCloseGap: (id: string) => void;
  /** Al soltar un borde de una pieza. */
  onTrimClip: (id: string, side: 'start' | 'end', src: number) => void;
  /** Mover o acortar un audio o una capa: inicio y largo nuevos (y cuánto se le quitó por delante). */
  onItem: (s: NonNullable<Sel>, at: number, length: number, cut: number) => void;
};

const H = 52; // alto de la pista de video
const ROW = 26;
const HANDLE = 22;
const HOLD_MS = 260;

type Item = { type: 'audio' | 'layer'; id: string; at: number; len: number; label: string; icon: string; min: number; max: number; noEnd?: boolean };
type Lift = { type: 'clip' | 'audio' | 'layer'; id: string; at0: number; scroll0: number; x0: number; x: number; at: number; drop: Drop | null };
type Trim = { id: string; side: 'start' | 'end'; d: number };

const LAYER_NAMES: Record<string, string> = { image: 'Imagen', text: 'Texto' };

/** Reparte los elementos en filas para que no se encimen. */
function rows(items: Item[]) {
  const ends: number[] = [];
  const placed = [...items].sort((a, b) => a.at - b.at).map((it) => {
    let row = ends.findIndex((e) => e <= it.at + 1);
    if (row < 0) row = ends.length;
    ends[row] = it.at + it.len;
    return { it, row };
  });
  return { placed, count: ends.length };
}

export default function Timeline(p: Props) {
  const { engine, clips } = p;
  const all = total(clips);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [lift, setLift] = useState<Lift | null>(null);
  const [trim, setTrim] = useState<Trim | null>(null);
  // La escala base se fija al abrir (todo a la vista): si cambiara con cada corte, la barra saltaría.
  const base = useRef(0);
  if (!base.current && width && all) base.current = Math.max(0.006, Math.min(0.12, (width * 0.9) / all));
  const ppm = (base.current || 0.05) * zoom;

  const items: Item[] = [
    ...p.layers.map((l): Item => ({
      type: 'layer', id: l.id, at: l.at ?? 0, len: l.len ?? all, min: -Infinity, max: Infinity,
      label: l.text ?? LAYER_NAMES[l.kind] ?? 'Figura', icon: l.kind === 'image' ? 'image' : l.kind === 'text' ? 'text' : 'layers',
    })),
    ...p.audios.map((a): Item => {
      const rate = audioRate(a, p.speed);
      return {
        type: 'audio', id: a.id, at: a.at, len: audioLen(a, p.speed, all), label: a.name, icon: a.own ? 'volume' : 'music',
        min: a.at - a.s / rate, max: a.loop ? Infinity : a.at + (a.dur - a.s) / rate, noEnd: a.loop,
      };
    }),
  ];
  const layerRows = rows(items.filter((x) => x.type === 'layer'));
  const audioRows = rows(items.filter((x) => x.type === 'audio'));
  const lanes = [...layerRows.placed, ...audioRows.placed.map((x) => ({ ...x, row: x.row + layerRows.count }))];
  const laneCount = layerRows.count + audioRows.count;

  const live = useRef({ p, all, ppm, width, items });
  live.current = { p, all, ppm, width, items };

  // --- Desplazamiento: la línea blanca queda fija en el centro y la pista se mueve ---
  const scroll = useRef<ScrollViewInstance>(null);
  const x = useRef(0);
  const byHand = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false); // arrastrando algo
  const follow = () => {
    if (byHand.current || busy.current) return;
    x.current = engine.t * live.current.ppm;
    scroll.current?.scrollTo({ x: x.current, animated: false });
  };
  useEffect(() => engine.subscribe(follow), [engine]);
  useLayoutEffect(follow, [ppm, width, all]);
  const letGo = () => {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => (byHand.current = false), 120);
  };

  // --- Mantener presionado para mover ---
  const liftRef = useRef<Lift | null>(null);
  const edge = useRef<ReturnType<typeof setInterval>>(undefined);
  const setL = (l: Lift | null) => {
    liftRef.current = l;
    setLift(l);
  };
  const place = (l: Lift, fingerX: number): Lift => {
    const { p, ppm, width, all, items } = live.current;
    if (l.type === 'clip') return { ...l, x: fingerX, drop: dropAt(p.clips, Math.max(0, (fingerX + x.current - width / 2) / ppm), l.id) };
    let at = l.at0 + (fingerX - l.x0 + x.current - l.scroll0) / ppm;
    // Se pega a los cortes y a la línea.
    const long = items.find((i) => i.id === l.id)?.len ?? 0;
    const marks = [0, engine.t, ...p.clips.map((_, i) => startOf(p.clips, i + 1))];
    for (const m of marks) {
      if (Math.abs(at - m) * ppm < 8) { at = m; break; }
      if (Math.abs(at + long - m) * ppm < 8) { at = m - long; break; }
    }
    return { ...l, x: fingerX, at: Math.max(0, Math.min(at, all - MIN_PART)) };
  };
  const startLift = (type: Lift['type'], id: string, fingerX: number) => {
    const { p, items } = live.current;
    if (type === 'clip' && p.clips.length < 2) return false;
    engine.pause();
    busy.current = true;
    const at0 = items.find((i) => i.id === id)?.at ?? 0;
    setL(place({ type, id, at0, at: at0, scroll0: x.current, x0: fingerX, x: fingerX, drop: null }, fingerX));
    if (type !== 'clip') p.onSel({ type, id });
    // Cerca de los lados, la pista corre sola.
    clearInterval(edge.current);
    edge.current = setInterval(() => {
      const l = liftRef.current;
      const { width, ppm, all } = live.current;
      if (!l) return;
      const v = l.x < 56 ? -8 : l.x > width - 56 ? 8 : 0;
      const to = Math.max(0, Math.min(all * ppm, x.current + v));
      if (!v || to === x.current) return;
      x.current = to;
      scroll.current?.scrollTo({ x: to, animated: false });
      setL(place(l, l.x));
    }, 16);
    return true;
  };
  const endLift = (ok: boolean) => {
    clearInterval(edge.current);
    const l = liftRef.current;
    busy.current = false;
    setL(null);
    if (!l) return;
    if (!ok) return follow();
    if (l.type === 'clip') {
      if (l.drop) p_().onMoveClip(l.id, l.drop);
    } else {
      const it = live.current.items.find((i) => i.id === l.id);
      if (it) p_().onItem({ type: l.type, id: l.id }, l.at, it.len, 0);
    }
    follow();
  };
  const p_ = () => live.current.p;
  useEffect(() => () => { clearInterval(edge.current); clearTimeout(settle.current); }, []);

  // --- Bordes de lo elegido ---
  const trimRef = useRef<Trim | null>(null);
  const setT = (t: Trim | null) => {
    trimRef.current = t;
    setTrim(t);
  };
  const selClip = p.sel?.type === 'clip' ? clips.find((c) => c.id === p.sel!.id) : undefined;
  const handles = useMemo(() => {
    const make = (side: 'start' | 'end') =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          engine.pause();
          busy.current = true;
          setT({ id: p_().sel!.id, side, d: 0 });
        },
        onPanResponderMove: (_, g) => {
          const { p, ppm, items } = live.current;
          const sel = p.sel;
          if (!sel || !trimRef.current) return;
          let d = g.dx / ppm;
          if (sel.type === 'clip') {
            const c = p.clips.find((x) => x.id === sel.id)!;
            const room = len(c) - MIN_PART;
            if (side === 'start') d = Math.max(isStill(c) ? -Infinity : -c.s, Math.min(d, room));
            else d = Math.min(limit(c, p.mainDur) - c.e, Math.max(d, -room));
            engine.peek(c, side === 'start' ? c.s + d : c.e + d);
          } else {
            const it = items.find((i) => i.id === sel.id)!;
            const room = it.len - MIN_PART;
            if (side === 'start') d = Math.max(Math.max(0, it.min) - it.at, Math.min(d, room));
            else d = Math.min(it.max - it.at - it.len, Math.max(d, -room));
          }
          setT({ ...trimRef.current, d });
        },
        onPanResponderRelease: () => end(),
        onPanResponderTerminate: () => end(),
      });
    const end = () => {
      const t = trimRef.current;
      const sel = p_().sel;
      busy.current = false;
      setT(null);
      if (!t || !sel) return;
      if (sel.type === 'clip') {
        const c = p_().clips.find((x) => x.id === sel.id);
        if (c && t.d) p_().onTrimClip(c.id, t.side, t.side === 'start' ? c.s + t.d : c.e + t.d);
        else engine.seek(engine.t);
      } else {
        const it = live.current.items.find((i) => i.id === sel.id);
        if (it && t.d) p_().onItem(sel, t.side === 'start' ? it.at + t.d : it.at, it.len + (t.side === 'start' ? -t.d : t.d), t.side === 'start' ? t.d : 0);
      }
    };
    return { start: make('start'), end: make('end') };
  }, [engine]);

  // Caja (en px) de cada cosa, con lo que se está arrastrando.
  const box = (id: string, at: number, length: number) => {
    let a = at;
    let b = at + length;
    if (trim?.id === id) trim.side === 'start' ? (a += trim.d) : (b += trim.d);
    if (lift && lift.type !== 'clip' && lift.id === id) { b += lift.at - a; a = lift.at; }
    return { left: width / 2 + a * ppm, width: Math.max(2, (b - a) * ppm) };
  };

  const selIndex = selClip ? clips.indexOf(selClip) : -1;
  const selItem = p.sel && p.sel.type !== 'clip' ? lanes.find((l) => l.it.id === p.sel!.id) : undefined;
  const laneTop = (row: number) => row * (ROW + 3);
  const lanesH = Math.min(laneTop(3) - 3, Math.max(0, laneTop(laneCount) - 3));

  const mark = (() => {
    if (!lift?.drop || lift.type !== 'clip') return null;
    if ('gap' in lift.drop) {
      const g = lift.drop.gap;
      const i = clips.findIndex((c) => c.id === g);
      return <View pointerEvents="none" style={[st.into, { left: width / 2 + startOf(clips, i) * ppm, width: len(clips[i]) * ppm }]} />;
    }
    return <View pointerEvents="none" style={[st.between, { left: width / 2 + startOf(clips, lift.drop.index) * ppm - 2 }]} />;
  })();
  const lifted = lift?.type === 'clip' ? clips.find((c) => c.id === lift.id) : undefined;

  const shown = selClip ? len(selClip) + (trim?.id === selClip.id ? (trim.side === 'start' ? -trim.d : trim.d) : 0) : 0;
  const title = lift?.type === 'clip' ? 'Suéltala donde la quieras'
    : selClip ? `${selClip.kind === 'gap' ? 'Espacio vacío' : selClip.kind === 'image' ? 'Imagen' : clips.length > 1 ? `Parte ${selIndex + 1} de ${clips.length}` : 'Duración'} · ${fmtTime(shown, 2)}`
    : selItem ? `${selItem.it.label.slice(0, 22)} · desde ${fmtTime(lift?.id === selItem.it.id ? lift.at : selItem.it.at, 2)}`
    : clips.length > 1 ? 'Mantén presionada una parte para moverla' : 'Toca el video para acortarlo';

  const zoomTo = (f: number) => setZoom((z) => Math.max(0.25, Math.min(12, z * f)));

  return (
    <View>
      <View style={st.head}>
        <Text style={st.title} numberOfLines={1}>{title}</Text>
        <Pressable hitSlop={8} accessibilityLabel="Alejar" onPress={() => zoomTo(1 / 1.6)}><Icon name="zoomOut" size={20} color={C.dim} /></Pressable>
        <Pressable hitSlop={8} accessibilityLabel="Acercar" onPress={() => zoomTo(1.6)}><Icon name="zoomIn" size={20} color={C.dim} /></Pressable>
      </View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <ScrollView
          ref={scroll}
          horizontal
          scrollEnabled={!lift && !trim}
          showsHorizontalScrollIndicator={false}
          overScrollMode="never"
          scrollEventThrottle={32}
          onScrollBeginDrag={() => { clearTimeout(settle.current); byHand.current = true; engine.pause(); }}
          onMomentumScrollBegin={() => clearTimeout(settle.current)}
          onScrollEndDrag={letGo}
          onMomentumScrollEnd={letGo}
          onScroll={(e) => {
            if (busy.current || !byHand.current) return;
            x.current = e.nativeEvent.contentOffset.x;
            engine.seek(x.current / ppm);
          }}
        >
          <Pressable style={{ width: width + all * ppm }} onPress={() => p.onSel(null)}>
            <View style={{ height: H }}>
              {clips.map((c, i) => (
                <Grab key={c.id} onTap={() => p.onSel({ type: 'clip', id: c.id })} onLift={(fx) => startLift('clip', c.id, fx)} onDrag={(fx) => liftRef.current && setL(place(liftRef.current, fx))} onEnd={endLift}
                  style={[st.clip, box(c.id, startOf(clips, i), len(c)), c.kind === 'gap' && st.gap, selClip && trim && c.id !== selClip.id && { opacity: 0.5 }, lift?.id === c.id && { opacity: 0.3 }]}>
                  {c.kind !== 'gap' && <Thumb c={c} mainUri={p.mainUri} />}
                  {c.muted && !isStill(c) && <View style={st.muted}><Icon name="mute" size={12} /></View>}
                </Grab>
              ))}
              {selClip && !lift && <Frame box={box(selClip.id, startOf(clips, selIndex), len(selClip))} height={H} handles={handles} />}
              {/* Quitar el espacio. Va aparte para que quepa aunque el espacio sea muy corto. */}
              {!lift && !trim && clips.length > 1 && clips.map((c, i) => {
                if (c.kind !== 'gap') return null;
                const b = box(c.id, startOf(clips, i), len(c));
                const w = Math.max(30, Math.min(48, b.width));
                return (
                  <Pressable key={`x${c.id}`} accessibilityLabel="Quitar espacio" onPress={() => p.onCloseGap(c.id)} style={[st.bin, { width: w, left: b.left + (b.width - w) / 2 }]}>
                    <Icon name="trash" size={20} />
                  </Pressable>
                );
              })}
              {mark}
            </View>
            {laneCount > 0 && (
              <ScrollView style={{ height: lanesH, marginTop: 6 }} nestedScrollEnabled scrollEnabled={!lift && !trim && laneCount > 3} showsVerticalScrollIndicator={false}>
                <Pressable style={{ height: laneTop(laneCount) }} onPress={() => p.onSel(null)}>
                  {lanes.map(({ it, row }) => (
                    <Grab key={it.id} onTap={() => p.onSel({ type: it.type, id: it.id })} onLift={(fx) => startLift(it.type, it.id, fx)} onDrag={(fx) => liftRef.current && setL(place(liftRef.current, fx))} onEnd={endLift}
                      style={[st.item, it.type === 'layer' && st.layer, { top: laneTop(row) }, box(it.id, it.at, it.len), lift?.id === it.id && { opacity: 0.8, zIndex: 3 }]}>
                      <Icon name={it.icon} size={13} color={C.text} />
                      <Text style={st.itemText} numberOfLines={1}>{it.label}</Text>
                    </Grab>
                  ))}
                  {selItem && !lift && <Frame box={box(selItem.it.id, selItem.it.at, selItem.it.len)} height={ROW} top={laneTop(selItem.row)} handles={handles} noEnd={selItem.it.noEnd} />}
                </Pressable>
              </ScrollView>
            )}
          </Pressable>
        </ScrollView>
        <View pointerEvents="none" style={[st.line, { left: width / 2 - 1 }]} />
        {lifted && lift && (
          <View pointerEvents="none" style={[st.clip, st.float, { left: lift.x - 40 }]}>
            {lifted.kind === 'gap' ? <Text style={st.gapText}>Vacío</Text> : <Thumb c={lifted} mainUri={p.mainUri} />}
          </View>
        )}
      </View>
    </View>
  );
}

/** Marco de lo elegido, con sus dos agarraderas por fuera. */
function Frame({ box, height, top = 0, handles, noEnd }: { box: { left: number; width: number }; height: number; top?: number; handles: any; noEnd?: boolean }) {
  return (
    <>
      <View pointerEvents="none" style={[st.frame, box, { top, height }]} />
      <View {...handles.start.panHandlers} hitSlop={{ left: 14, top: 6, bottom: 6 }} style={[st.handle, { top, height, left: box.left - HANDLE, borderTopLeftRadius: 7, borderBottomLeftRadius: 7 }]}>
        <View style={[st.grip, { height: height * 0.36 }]} />
      </View>
      {!noEnd && (
        <View {...handles.end.panHandlers} hitSlop={{ right: 14, top: 6, bottom: 6 }} style={[st.handle, { top, height, left: box.left + box.width, borderTopRightRadius: 7, borderBottomRightRadius: 7 }]}>
          <View style={[st.grip, { height: height * 0.36 }]} />
        </View>
      )}
    </>
  );
}

/** Tocar = elegir; mantener presionado = levantar y arrastrar; deslizar = mover la pista. */
function Grab(p: { style: any; children: ReactNode; onTap: () => void; onLift: (x: number) => boolean; onDrag: (x: number) => void; onEnd: (ok: boolean) => void }) {
  const live = useRef(p);
  live.current = p;
  const pan = useMemo(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let state: 'none' | 'wait' | 'up' = 'none';
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (state === 'up') live.current.onEnd(ok);
      else if (state === 'wait' && ok) live.current.onTap();
      state = 'none';
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => state !== 'up',
      onShouldBlockNativeResponder: () => false,
      onPanResponderGrant: (e) => {
        const x = e.nativeEvent.pageX;
        state = 'wait';
        clearTimeout(timer);
        timer = setTimeout(() => { if (state === 'wait' && live.current.onLift(x)) state = 'up'; }, HOLD_MS);
      },
      onPanResponderMove: (_, g) => {
        if (state === 'up') live.current.onDrag(g.moveX);
        else if (Math.hypot(g.dx, g.dy) > 8) { clearTimeout(timer); state = 'none'; }
      },
      onPanResponderRelease: () => done(true),
      onPanResponderTerminate: () => done(false),
    });
  }, []);
  return <View {...pan.panHandlers} style={p.style}>{p.children}</View>;
}

// Miniaturas del inicio de cada pieza, hechas una vez.
const thumbs = new Map<string, Promise<string | null>>();
function Thumb({ c, mainUri }: { c: Clip; mainUri: string }) {
  const uri = c.uri || mainUri;
  const ms = Math.round(c.s / 100) * 100;
  const key = `${uri}@${ms}`;
  const [img, setImg] = useState<string | null>(c.kind === 'image' ? uri : null);
  useEffect(() => {
    if (c.kind === 'image' || !Ghost) return;
    let on = true;
    if (!thumbs.has(key)) thumbs.set(key, Ghost.thumbnail(uri, ms, `${Paths.cache.uri.replace(/\/?$/, '/')}tl-${thumbs.size}-${Date.now()}.jpg`).catch(() => null));
    thumbs.get(key)!.then((u) => on && u && setImg(u));
    return () => { on = false; };
  }, [key]);
  return img ? <Image source={{ uri: img }} style={{ width: H * 1.2, height: H }} resizeMode="cover" fadeDuration={0} /> : null;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, marginBottom: 8 },
  title: { flex: 1, color: C.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
  clip: { position: 'absolute', top: 0, height: H, borderRadius: 7, backgroundColor: '#2E2E2E', overflow: 'hidden', borderRightWidth: 2, borderColor: C.bg },
  gap: { backgroundColor: '#0A0A0A', borderWidth: 1, borderRightWidth: 1, borderColor: '#4A4A4A', borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  gapText: { color: C.dim, fontSize: 11 },
  bin: { position: 'absolute', top: 0, height: H, alignItems: 'center', justifyContent: 'center', zIndex: 3 },
  muted: { position: 'absolute', right: 4, bottom: 4 },
  item: { position: 'absolute', height: ROW, borderRadius: 6, backgroundColor: '#3A3A3A', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, overflow: 'hidden' },
  layer: { backgroundColor: '#242424', borderWidth: 1, borderColor: '#4A4A4A' },
  itemText: { flexShrink: 1, color: C.text, fontSize: 11 },
  frame: { position: 'absolute', borderTopWidth: 3, borderBottomWidth: 3, borderColor: C.accent },
  handle: { position: 'absolute', width: HANDLE, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', zIndex: 4 },
  grip: { width: 3, borderRadius: 2, backgroundColor: C.onAccent },
  line: { position: 'absolute', top: -4, bottom: -4, width: 2, borderRadius: 1, backgroundColor: '#fff', shadowColor: '#000', elevation: 2 },
  between: { position: 'absolute', top: -2, bottom: -2, width: 4, borderRadius: 2, backgroundColor: '#fff' },
  into: { position: 'absolute', top: 0, bottom: 0, borderRadius: 7, borderWidth: 2, borderColor: '#fff', backgroundColor: '#ffffff30' },
  float: { width: 80, top: -10, borderWidth: 2, borderRightWidth: 2, borderColor: '#fff', elevation: 6, zIndex: 9, alignItems: 'center', justifyContent: 'center' },
});
