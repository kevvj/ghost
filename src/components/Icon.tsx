import Svg, { Path, Polygon } from 'react-native-svg';

// Fantasma con un play recortado: el nombre + lo que hace la app.
const GHOST =
  'M292 830V480A220 220 0 0 1 732 480V830Q695 890 658 830Q621 770 585 830Q548 890 512 830Q475 770 439 830Q402 890 365 830Q328 770 292 830ZM455 420V640L635 530Z';

// Iconos dibujados a mano: sin fuentes ni imágenes, para que todo viaje en el bundle JS.
const paths: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6',
  audio: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z',
  trim: 'M6 3v18M18 3v18M6 12h12',
  // De Fontfine (línea).
  cut: 'M3.25 6a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0zM3.25 18a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0zM8.2 7.7L20 18.5M8.2 16.3L20 5.5',
  undo: 'M9 5L4.5 9.5 9 14M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3',
  redo: 'M15 5l4.5 4.5L15 14M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3',
  trash: 'M4 7h16M10 3.5h4M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5L18 7M10 11v6M14 11v6',
  plus: 'M12 5v14M5 12h14',
  zoomIn: 'M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0zM15.5 15.5l5 5M8 10.5h5M10.5 8v5',
  zoomOut: 'M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0zM15.5 15.5l5 5M8 10.5h5',
  layers: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  crop: 'M6 2v16h16M2 6h16v16',
  rotate: 'M4 12a8 8 0 1 0 3-6.2M4 4v5h5',
  flipH: 'M12 3v18M8 7l-5 5 5 5zM16 7l5 5-5 5z',
  flipV: 'M3 12h18M7 8l5-5 5 5zM7 16l5 5 5-5z',
  speed: 'M12 13l4-4M4 18a9 9 0 1 1 16 0',
  volume: 'M4 9h4l5-4v14l-5-4H4zM17 8a5 5 0 0 1 0 8',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6',
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3z',
  check: 'M5 12l5 5 9-10',
  close: 'M6 6l12 12M18 6L6 18',
  save: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  share: 'M12 15V3M7 8l5-5 5 5M5 13v7h14v-7',
  play: '',
  pause: 'M8 5v14M16 5v14',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  text: 'M5 6V4h14v2M12 4v16M9 20h6M16 13h5M18.5 10.5v5',
  brush: 'M20.5 3.5a1.5 1.5 0 0 1 0 2.1l-7 7-2.1-2.1 7-7a1.5 1.5 0 0 1 2.1 0zM10.4 11.5l2.1 2.1c.4 2.9-1.8 5.6-4.8 6.3-1.7.4-3.5.3-5-.5 1.6-.8 2-2.4 2.4-4 .6-2.6 2.9-4.2 5.3-3.9z',
  marker: 'M15 3.5l5.5 5.5-9.5 9.5L5.5 13zM5.5 13L3 19l2 2 6-2.5zM12.5 6l5.5 5.5',
  eraser: 'M9 19L3.5 13.5 13 4l7 7-8 8zM8 8.5l7 7M12 19h8.5',
  neon: 'M10 3c.5 4 2 5.5 6 6-4 .5-5.5 2-6 6-.5-4-2-5.5-6-6 4-.5 5.5-2 6-6zM18 13.25c.5 2.5 1.25 3.25 3.75 3.75-2.5.5-3.25 1.25-3.75 3.75-.5-2.5-1.25-3.25-3.75-3.75 2.5-.5 3.25-1.25 3.75-3.75z',
  hd: 'M3 6h18v12H3zM7 9v6M11 9v6M7 12h4M14 9v6h2a3 3 0 0 0 0-6z',
};

export function Icon({ name, size = 22, color = '#fff' }: { name: keyof typeof paths | 'logo'; size?: number; color?: string }) {
  if (name === 'play') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Polygon points="7,4 20,12 7,20" fill={color} />
      </Svg>
    );
  }
  if (name === 'logo') return <Logo size={size} />;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d={paths[name]} />
    </Svg>
  );
}

export function Logo({ size = 96 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="182 245 660 660">
      <Path fill="#fff" fillRule="evenodd" d={GHOST} />
    </Svg>
  );
}
