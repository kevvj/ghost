import { useEffect, useMemo, useRef, useState } from 'react';
import { GestureResponderEvent, Image, PanResponder, PanResponderGestureState, Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { drawingAt, drawPasses } from '../draw';
import { animAt, isFilled, Layer, shapePath, SW } from '../layers';
import { Icon } from './Icon';

const BIG = 4000; // caja grande y centrada: así el giro es alrededor del centro y el texto no se corta
const MIN_TOUCH = 34;

type Props = {
  layers: Layer[];
  width: number; // tamaño del lienzo en pantalla
  height: number;
  interactive: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (l: Layer) => void;
  onDelete: (id: string) => void;
  /** Solo video: segundo actual para animar las capas con movimiento. */
  clock?: () => number;
  /** Solo video: momento de la línea de tiempo (ms), para las capas que aparecen y se van. */
  time?: () => number;
};

/** Capas sobre el lienzo. Con el dedo: mover; esquina: tamaño y giro; lados: estirar; ✕: borrar. */
export default function LayerCanvas(p: Props) {
  const root = useRef<any>(null);
  const k = p.width / 1000;
  // Reloj de las animaciones (~30 fps), solo si hay alguna capa con movimiento.
  const clockRef = useRef(p.clock);
  clockRef.current = p.clock;
  const animated = !!p.clock && p.layers.some((l) => l.anim);
  const timeRef = useRef(p.time);
  timeRef.current = p.time;
  const timed = !!p.time && p.layers.some((l) => l.at !== undefined);
  const [ms, setMs] = useState(0);
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!animated && !timed) return;
    let id = 0;
    let last = 0;
    const loop = (now: number) => {
      if (now - last > 33) {
        last = now;
        if (animated) setT(clockRef.current?.() ?? 0);
        if (timed) setMs(timeRef.current?.() ?? 0);
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [animated, timed]);
  const visible = (l: Layer) => !timed || l.at === undefined || l.len === undefined || l.id === p.selected || (ms >= l.at && ms < l.at + l.len);
  // Un dibujo no tapa lo que tiene debajo: solo se elige tocando un trazo.
  const touched = useRef<string | null>(null);
  const overDrawing = (e: GestureResponderEvent) => {
    const box = root.current?.getBoundingClientRect?.();
    if (!p.interactive || !box) return false;
    const pt = { x: (e.nativeEvent.pageX - box.left) / k, y: (e.nativeEvent.pageY - box.top) / k };
    const sel = p.layers.find((l) => l.id === p.selected);
    if (sel) {
      // Sobre lo elegido (y sus agarraderas) manda lo elegido.
      const text = sel.text?.split('\n') ?? [];
      const w = sel.kind === 'text' ? Math.max(...text.map((x) => x.length)) * (sel.size ?? 80) * 0.7 : sel.w;
      const h = sel.kind === 'text' ? text.length * (sel.size ?? 80) * 1.5 : sel.h;
      if (Math.hypot(pt.x - sel.cx, pt.y - sel.cy) < Math.hypot(w, h) / 2 + 44 / k) return false;
    }
    touched.current = drawingAt(p.layers.filter(visible), pt, 14 / k)?.id ?? null;
    return !!touched.current;
  };
  return (
    <View
      ref={root}
      onStartShouldSetResponderCapture={overDrawing}
      onResponderRelease={() => p.onSelect(touched.current)}
      pointerEvents={p.interactive ? 'box-none' : 'none'}
      style={{ position: 'absolute', left: 0, top: 0, width: p.width, height: p.height }}
    >
      {p.interactive && <Pressable style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }} onPress={() => p.onSelect(null)} />}
      {p.layers.filter(visible).map((l) => (
        <LayerItem
          key={l.id}
          layer={l}
          k={k}
          root={root}
          selected={p.interactive && p.selected === l.id}
          onSelect={p.onSelect}
          onChange={p.onChange}
          onDelete={p.onDelete}
          t={animated ? t : null}
        />
      ))}
    </View>
  );
}

type ItemProps = {
  layer: Layer;
  k: number;
  root: React.RefObject<any>;
  selected: boolean;
  onSelect: (id: string) => void;
  onChange: (l: Layer) => void;
  onDelete: (id: string) => void;
  t: number | null;
};

function LayerItem(props: ItemProps) {
  const [draft, setDraft] = useState<Layer | null>(null);
  const [tbox, setTbox] = useState({ w: 0, h: 0 });
  const live = useRef(props);
  live.current = props;
  const g0 = useRef({ start: props.layer, cx: 0, cy: 0, v0x: 1, v0y: 0, ready: false });
  const cur = useRef<Layer | null>(null);

  const set = (l: Layer) => {
    cur.current = l;
    setDraft(l);
  };
  const commit = () => {
    if (cur.current) live.current.onChange(cur.current);
    cur.current = null;
    setDraft(null);
  };

  const responders = useMemo(() => {
    const make = (onMove: (g: PanResponderGestureState) => void, onGrant?: (e: GestureResponderEvent) => void) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          g0.current.start = live.current.layer;
          live.current.onSelect(live.current.layer.id);
          onGrant?.(e);
        },
        onPanResponderMove: (_, g) => onMove(g),
        onPanResponderRelease: commit,
        onPanResponderTerminate: commit,
      });

    const move = make((g) => {
      const s = g0.current.start;
      const k = live.current.k;
      set({ ...s, cx: s.cx + g.dx / k, cy: s.cy + g.dy / k });
    });

    // Esquina: distancia al centro = tamaño, ángulo = giro.
    const scale = make(
      (g) => {
        const r = g0.current;
        if (!r.ready) return;
        const vx = g.moveX - r.cx;
        const vy = g.moveY - r.cy;
        const f = Math.max(0.1, Math.hypot(vx, vy) / Math.max(1, Math.hypot(r.v0x, r.v0y)));
        let rot = r.start.rot + ((Math.atan2(vy, vx) - Math.atan2(r.v0y, r.v0x)) * 180) / Math.PI;
        rot = ((rot % 360) + 360) % 360;
        for (const snap of [0, 90, 180, 270, 360]) if (Math.abs(rot - snap) < 4) rot = snap % 360;
        const s = r.start;
        if (s.kind === 'text') set({ ...s, rot, size: Math.min(600, Math.max(16, (s.size ?? 80) * f)) });
        else set({ ...s, rot, w: Math.max(20, s.w * f), h: Math.max(20, s.h * f) });
      },
      (e) => {
        const px = e.nativeEvent.pageX;
        const py = e.nativeEvent.pageY;
        g0.current.ready = false;
        live.current.root.current?.measure((_x: number, _y: number, _w: number, _h: number, ox: number, oy: number) => {
          const s = g0.current.start;
          const k = live.current.k;
          g0.current.cx = ox + s.cx * k;
          g0.current.cy = oy + s.cy * k;
          g0.current.v0x = px - g0.current.cx;
          g0.current.v0y = py - g0.current.cy;
          g0.current.ready = true;
        });
      }
    );

    // Lados: estirar solo a lo ancho o a lo alto (el lado opuesto queda fijo).
    const stretch = (axis: 'w' | 'h') =>
      make((g) => {
        const s = g0.current.start;
        const k = live.current.k;
        const a = (s.rot * Math.PI) / 180;
        const ux = axis === 'w' ? Math.cos(a) : -Math.sin(a);
        const uy = axis === 'w' ? Math.sin(a) : Math.cos(a);
        let d = (g.dx * ux + g.dy * uy) / k;
        d = Math.max(20 - s[axis], d);
        set({ ...s, [axis]: s[axis] + d, cx: s.cx + (ux * d) / 2, cy: s.cy + (uy * d) / 2 });
      });

    return { move, scale, w: stretch('w'), h: stretch('h') };
  }, []);

  const l = draft ?? props.layer;
  const k = props.k;
  const isText = l.kind === 'text';
  const bw = isText ? tbox.w : Math.max(l.w * k, MIN_TOUCH);
  const bh = isText ? tbox.h : Math.max(l.h * k, MIN_TOUCH);
  const size = (l.size ?? 80) * k;
  // Mientras se edita (seleccionada) se ve quieta.
  const a = props.t != null && l.anim && !props.selected ? animAt(l.anim, props.t, isText ? 0 : l.w) : null;

  return (
    <View
      pointerEvents={l.kind === 'draw' && !props.selected ? 'none' : 'box-none'}
      style={{
        position: 'absolute',
        left: l.cx * k - BIG / 2,
        top: l.cy * k - BIG / 2,
        width: BIG,
        height: BIG,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ rotate: `${l.rot + (a?.rot ?? 0)}deg` }],
      }}
    >
      <View
        {...responders.move.panHandlers}
        onLayout={isText ? (e) => setTbox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }) : undefined}
        style={[
          isText
            ? { backgroundColor: l.bg || 'transparent', borderRadius: size * 0.25, paddingHorizontal: size * 0.3, paddingVertical: size * 0.15 }
            : { width: bw, height: bh },
          a && { transform: [{ translateX: a.dx * k }, { scale: Math.max(0.001, a.s) }], opacity: a.show ? 1 : 0 },
        ]}
      >
        {isText ? (
          <Text style={{ color: l.color, fontSize: size, lineHeight: size * 1.25, fontWeight: '700', textAlign: 'center', includeFontPadding: false }}>{l.text}</Text>
        ) : l.kind === 'image' ? (
          <Image source={{ uri: l.uri }} style={{ width: bw, height: bh }} resizeMode="stretch" fadeDuration={0} />
        ) : (
          <ShapeSvg layer={l} k={k} bw={bw} bh={bh} />
        )}
        {props.selected && (
          <>
            <View pointerEvents="none" style={{ position: 'absolute', left: -4, top: -4, right: -4, bottom: -4, borderWidth: 1.5, borderColor: '#fff', borderStyle: 'dashed', borderRadius: 4 }} />
            <Handle at={{ left: -4, top: -4 }} onPress={() => props.onDelete(l.id)}>
              <Icon name="close" size={14} color="#000" />
            </Handle>
            <Handle at={{ right: -4, bottom: -4 }} handlers={responders.scale.panHandlers}>
              <Icon name="rotate" size={14} color="#000" />
            </Handle>
            {!isText && <Handle at={{ right: -4, top: bh / 2 }} small handlers={responders.w.panHandlers} />}
            {!isText && l.kind !== 'line' && <Handle at={{ left: bw / 2, bottom: -4 }} small handlers={responders.h.panHandlers} />}
          </>
        )}
      </View>
    </View>
  );
}

function ShapeSvg({ layer: l, k, bw, bh }: { layer: Layer; k: number; bw: number; bh: number }) {
  const strokes = useMemo(() => (l.kind === 'draw' ? drawPasses(l) : null), [l]);
  // Margen para que el trazo no se corte.
  const sw = l.sw ?? SW;
  const pu = strokes ? strokes.reduce((m, x) => Math.max(m, x.sw), 0) : sw;
  const vw = bw / k + 2 * pu;
  const vh = bh / k + 2 * pu;
  const filled = isFilled(l);
  return (
    <Svg width={bw + 2 * pu * k} height={bh + 2 * pu * k} viewBox={`${-vw / 2} ${-vh / 2} ${vw} ${vh}`} style={{ position: 'absolute', left: -pu * k, top: -pu * k }}>
      {strokes ? (
        strokes.map((x, i) => <Path key={i} d={x.d} fill="none" stroke={x.color} strokeOpacity={x.alpha} strokeWidth={x.sw} strokeLinecap="round" strokeLinejoin="round" />)
      ) : (
        <Path
          d={shapePath(l)}
          fill={filled ? l.color : 'none'}
          stroke={filled ? 'none' : l.color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </Svg>
  );
}

/** Agarradera: el punto se ve chico pero el área de toque es grande. */
function Handle(p: { at: any; small?: boolean; handlers?: any; onPress?: () => void; children?: React.ReactNode }) {
  const d = p.small ? 16 : 26;
  const hit = 44;
  const pos: any = {};
  // El centro de la agarradera queda sobre el borde/esquina.
  if ('left' in p.at) pos.left = p.at.left - hit / 2;
  if ('right' in p.at) pos.right = p.at.right - hit / 2;
  if ('top' in p.at) pos.top = p.at.top - hit / 2;
  if ('bottom' in p.at) pos.bottom = p.at.bottom - hit / 2;
  const dot = (
    <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: '#fff', borderWidth: 1, borderColor: '#0006', alignItems: 'center', justifyContent: 'center' }}>{p.children}</View>
  );
  if (p.onPress) {
    return (
      <Pressable onPress={p.onPress} style={{ position: 'absolute', ...pos, width: hit, height: hit, alignItems: 'center', justifyContent: 'center' }}>
        {dot}
      </Pressable>
    );
  }
  return (
    <View {...p.handlers} style={{ position: 'absolute', ...pos, width: hit, height: hit, alignItems: 'center', justifyContent: 'center' }}>
      {dot}
    </View>
  );
}
