export const C = {
  bg: '#000000',
  panel: '#121212',
  panel2: '#1E1E1E',
  line: '#2A2A2A',
  text: '#FFFFFF',
  dim: '#8C8C8C',
  accent: '#FFFFFF',
  onAccent: '#000000',
  accentDim: '#FFFFFF1A',
  ok: '#FFFFFF',
};

export type Aspect = { label: string; value: number | null };

export const ASPECTS: Aspect[] = [
  { label: 'Libre', value: null },
  { label: '9:16', value: 9 / 16 },
  { label: '1:1', value: 1 },
  { label: '4:5', value: 4 / 5 },
  { label: '16:9', value: 16 / 9 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
];

export const fmtTime = (ms: number, dec = 1) => {
  // Se redondea antes de separar los minutos (si no, sale 0:60.0).
  const s = Number((Math.max(0, ms) / 1000).toFixed(dec));
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(dec)}`;
};
