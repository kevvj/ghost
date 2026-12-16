export const C = {
  bg: '#0E0E10',
  panel: '#18181C',
  panel2: '#232329',
  line: '#2E2E36',
  text: '#F4F4F6',
  dim: '#9A9AA6',
  accent: '#FF5A36',
  accentDim: '#FF5A3633',
  ok: '#3DD68C',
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

export const fmtTime = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
};
