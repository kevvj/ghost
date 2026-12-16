import Svg, { Circle, Path, Polygon, Rect } from 'react-native-svg';

// Iconos dibujados a mano: sin fuentes ni imágenes, para que todo viaje en el bundle JS.
const paths: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6',
  audio: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM20 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z',
  trim: 'M6 3v18M18 3v18M6 12h12',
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
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Rect width={1024} height={1024} rx={230} fill="#FF5A36" />
      <Circle cx={372} cy={724} r={92} stroke="#fff" strokeWidth={58} fill="none" />
      <Circle cx={652} cy={724} r={92} stroke="#fff" strokeWidth={58} fill="none" />
      <Polygon points="398,640 454,652 626,196 600,182" fill="#fff" />
      <Polygon points="626,640 570,652 398,196 424,182" fill="#fff" />
      <Circle cx={512} cy={430} r={22} fill="#FF5A36" />
    </Svg>
  );
}
