import { useMemo, useRef, useState } from 'react';
import { GestureResponderEvent, PanResponder, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { addStroke, Brush, BrushKind, erase, passes, Pt, resample, strokePath, widthOf } from '../draw';
import type { Layer } from '../layers';

type Props = {
  width: number; // tamaño del lienzo en pantalla
  height: number;
  brush: Brush;
  layers: Layer[];
  onLayers: (l: Layer[]) => void;
  /** Solo video: momento de la línea de tiempo (ms), para no borrar dibujos que ahora no se ven. */
  time?: () => number;
};

const MIN_MOVE = 3; // unidades: menos que esto es temblor del dedo

/** Se dibuja con el dedo encima del lienzo. El trazo en curso vive aquí; al soltar pasa a las capas. */
export default function DrawPad(p: Props) {
  const live = useRef(p);
  live.current = p;
  const pts = useRef<number[]>([]);
  const from = useRef({ id: '', px: 0, py: 0, x: 0, y: 0 });
  const last = useRef<Pt>({ x: 0, y: 0 });
  const work = useRef<Layer[]>([]); // capas mientras se borra (van por delante del render)
  const [, redraw] = useState(0);

  const pan = useMemo(() => {
    const visible = (l: Layer) => {
      const t = live.current.time?.();
      return t === undefined || l.at === undefined || l.len === undefined || (t >= l.at && t < l.at + l.len);
    };
    const wipe = (to: Pt) => {
      const next = erase(work.current, last.current, to, widthOf(live.current.brush) / 2, visible);
      if (next !== work.current) live.current.onLayers((work.current = next));
    };
    const down = (e: GestureResponderEvent) => {
      const k = live.current.width / 1000;
      const t = e.nativeEvent;
      from.current = { id: String(t.identifier), px: t.pageX, py: t.pageY, x: t.locationX / k, y: t.locationY / k };
      last.current = { x: from.current.x, y: from.current.y };
      pts.current = [last.current.x, last.current.y];
      if (live.current.brush.tool === 'eraser') {
        work.current = live.current.layers;
        wipe(last.current);
      }
      redraw((v) => v + 1);
    };
    const move = (e: GestureResponderEvent) => {
      // Solo cuenta el dedo que empezó.
      const f = from.current;
      const t = e.nativeEvent.touches.find((x) => String(x.identifier) === f.id);
      if (!t || !pts.current.length) return;
      const k = live.current.width / 1000;
      const to = { x: f.x + (t.pageX - f.px) / k, y: f.y + (t.pageY - f.py) / k };
      if (Math.hypot(to.x - last.current.x, to.y - last.current.y) < MIN_MOVE) return;
      if (live.current.brush.tool === 'eraser') wipe(to);
      else pts.current.push(to.x, to.y);
      last.current = to;
      redraw((v) => v + 1);
    };
    const up = () => {
      const { brush, layers, onLayers } = live.current;
      if (brush.tool !== 'eraser' && pts.current.length) {
        onLayers(addStroke(layers, { b: brush.tool as BrushKind, c: brush.color, sw: widthOf(brush), p: resample(pts.current) }));
      }
      pts.current = [];
      redraw((v) => v + 1);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: down,
      onPanResponderMove: move,
      onPanResponderRelease: up,
      onPanResponderTerminate: up,
    });
  }, []);

  const { brush } = p;
  const on = pts.current.length > 0;
  return (
    <View {...pan.panHandlers} pointerEvents="box-only" collapsable={false} style={{ position: 'absolute', left: 0, top: 0, width: p.width, height: p.height }}>
      {on && (
        <Svg width={p.width} height={p.height} viewBox={`0 0 1000 ${(1000 * p.height) / p.width}`}>
          {brush.tool === 'eraser' ? (
            <Circle cx={last.current.x} cy={last.current.y} r={widthOf(brush) / 2} fill="#FFFFFF55" stroke="#FFFFFF" strokeWidth={3} />
          ) : (
            passes(brush.tool, brush.color, widthOf(brush), strokePath(pts.current)).map((x, i) => (
              <Path key={i} d={x.d} fill="none" stroke={x.color} strokeOpacity={x.alpha} strokeWidth={x.sw} strokeLinecap="round" strokeLinejoin="round" />
            ))
          )}
        </Svg>
      )}
    </View>
  );
}
