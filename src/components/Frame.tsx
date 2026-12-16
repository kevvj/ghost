import { ReactNode, useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';
import type { Place } from '../layers';

/** Cuadritos para mostrar lo transparente. */
export function Checker({ width, height }: { width: number; height: number }) {
  return (
    <Svg width={width} height={height} style={{ position: 'absolute' }}>
      <Defs>
        <Pattern id="chk" width={20} height={20} patternUnits="userSpaceOnUse">
          <Rect width={20} height={20} fill="#3A3A3A" />
          <Rect width={10} height={10} fill="#5A5A5A" />
          <Rect x={10} y={10} width={10} height={10} fill="#5A5A5A" />
        </Pattern>
      </Defs>
      <Rect width={width} height={height} fill="url(#chk)" />
    </Svg>
  );
}

/** Pone el contenido en su lugar dentro del lienzo. Si está activo, se arrastra con el dedo. */
export function Placer(props: { place: Place; width: number; height: number; enabled: boolean; onChange: (p: Place) => void; children: ReactNode }) {
  const [draft, setDraft] = useState<Place | null>(null);
  const live = useRef(props);
  live.current = props;
  const start = useRef(props.place);
  const cur = useRef<Place | null>(null);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => live.current.enabled,
      onMoveShouldSetPanResponder: () => live.current.enabled,
      onPanResponderGrant: () => {
        start.current = live.current.place;
      },
      onPanResponderMove: (_, g) => {
        const s = start.current;
        cur.current = { ...s, x: s.x + g.dx / live.current.width, y: s.y + g.dy / live.current.height };
        setDraft(cur.current);
      },
      onPanResponderRelease: () => {
        if (cur.current) live.current.onChange(cur.current);
        cur.current = null;
        setDraft(null);
      },
      onPanResponderTerminate: () => {
        if (cur.current) live.current.onChange(cur.current);
        cur.current = null;
        setDraft(null);
      },
    })
  ).current;

  const p = draft ?? props.place;
  return (
    <View
      {...(props.enabled ? pan.panHandlers : {})}
      style={{
        position: 'absolute',
        left: p.x * props.width,
        top: p.y * props.height,
        width: p.w * props.width,
        height: p.h * props.height,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {props.children}
    </View>
  );
}
