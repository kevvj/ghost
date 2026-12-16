import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { saveToGallery } from './media';

const extra = Constants.expoConfig?.extra ?? {};
const SERVER: string = extra.linkServer ?? '';
const KEY: string = extra.linkKey ?? '';

/** El primer link http(s) de un texto (lo que comparten TikTok, Instagram, etc. trae texto alrededor). */
export function findUrl(text = ''): string | null {
  const m = text.match(/https?:\/\/[^\s<>"]+/i);
  return m ? m[0].replace(/[).,!?]+$/, '') : null;
}

export type Stage = { label: string; p?: number };

/** El servidor baja el video/imagen del link; luego se descarga aquí, se guarda en la galería y se abre. */
export async function downloadFromLink(url: string, onStage: (s: Stage) => void): Promise<{ uri: string; kind: 'video' | 'image' }> {
  if (!SERVER || !KEY) throw new Error('Esta versión no tiene descargas por link. Actualiza la app.');
  const headers = { 'x-ghost-key': KEY };

  onStage({ label: 'Buscando el video o la imagen…' });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5 * 60_000);
  let info: { id: string; kind: 'video' | 'image'; ext: string; size: number };
  try {
    const r = await fetch(`${SERVER}/api/preparar?url=${encodeURIComponent(url)}`, { headers, signal: ctrl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `El servidor respondió ${r.status}`);
    info = j;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Tardó demasiado. Prueba otra vez.');
    if (/network|fetch/i.test(String(e?.message))) throw new Error('Sin conexión con el servidor.');
    throw e;
  } finally {
    clearTimeout(t);
  }

  onStage({ label: 'Descargando…', p: 0 });
  const dest = new File(Paths.cache, `ghost-link-${Date.now()}.${info.ext}`);
  await File.downloadFileAsync(`${SERVER}/api/archivo?id=${info.id}`, dest, {
    headers,
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }) => onStage({ label: 'Descargando…', p: bytesWritten / (totalBytes > 0 ? totalBytes : info.size || 1) }),
  });

  onStage({ label: 'Guardando en la galería…', p: 1 });
  await saveToGallery(dest.uri).catch(() => {});
  return { uri: dest.uri, kind: info.kind };
}
