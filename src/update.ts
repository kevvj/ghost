import { reloadAppAsync } from 'expo';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { Ghost } from '../modules/ghost-native/src';
import buildInfo from './build-info.json';

export type Manifest = {
  version?: string;
  runtime: string;
  apkVersion: number;
  apkUrl: string;
  bundleVersion: number;
  bundleUrl: string;
  notes?: string;
};

export type Plan = { kind: 'none' } | { kind: 'bundle'; m: Manifest } | { kind: 'apk'; m: Manifest };

const repo: string = Constants.expoConfig?.extra?.updateRepo ?? '';

const info = buildInfo as { bundleVersion: number; version?: string };
export const currentBundleVersion = info.bundleVersion;
export const appVersion = info.version ?? 'dev';

// La API de GitHub da siempre la última release (el link "latest" de github.com queda en caché unos minutos).
// Con ETag, las consultas repetidas responden 304 y no gastan el límite de la API.
let etag = '';
let lastManifest: Manifest | null = null;

async function fetchManifest(timeoutMs = 8000): Promise<Manifest | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/vnd.github+json', ...(etag ? { 'If-None-Match': etag } : {}) },
    });
    if (r.status === 304 && lastManifest) return lastManifest;
    if (r.ok) {
      const rel = await r.json();
      const asset = rel.assets?.find((a: any) => a.name === 'update.json');
      if (asset) {
        const m = await fetch(asset.browser_download_url, { signal: ctrl.signal });
        if (m.ok) {
          lastManifest = (await m.json()) as Manifest;
          etag = r.headers.get('etag') ?? '';
          return lastManifest;
        }
      }
    }
    // Plan B (límite de la API agotado, etc.).
    const r2 = await fetch(`https://github.com/${repo}/releases/latest/download/update.json?t=${Date.now()}`, {
      signal: ctrl.signal,
      headers: { 'Cache-Control': 'no-cache' },
    });
    return r2.ok ? ((await r2.json()) as Manifest) : null;
  } finally {
    clearTimeout(t);
  }
}

export async function checkForUpdate(): Promise<Plan> {
  if (__DEV__ || !repo || !Ghost) return { kind: 'none' };
  const m = await fetchManifest();
  if (!m) return { kind: 'none' };
  const apk = Ghost.apkVersion();
  if (m.apkVersion > apk) return { kind: 'apk', m };
  if (m.apkVersion === apk && m.bundleVersion > currentBundleVersion) return { kind: 'bundle', m };
  return { kind: 'none' };
}

const progressOf = (cb: (p: number) => void) => ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) =>
  cb(totalBytes > 0 ? bytesWritten / totalBytes : 0);

/** Descarga el JS nuevo, lo deja activo y recarga la app sin cerrarla. */
export async function applyBundle(m: Manifest, onProgress: (p: number) => void) {
  const dest = new File(Paths.cache, 'ota.bundle');
  const f = await File.downloadFileAsync(m.bundleUrl, dest, { idempotent: true, onProgress: progressOf(onProgress) });
  await Ghost!.installBundle(f.uri, m.bundleVersion);
  await reloadAppAsync('Actualización');
}

/** Si la release trae una interfaz más nueva que la del APK, se deja lista para el APK nuevo: una sola actualización. */
export async function prepareBundleForApk(m: Manifest) {
  if (m.bundleVersion <= m.apkVersion || !Ghost) return;
  try {
    const f = await File.downloadFileAsync(m.bundleUrl, new File(Paths.cache, 'ota-next.bundle'), { idempotent: true });
    await Ghost.installBundle(f.uri, m.bundleVersion, m.apkVersion);
  } catch {}
}

/** Descarga el APK (si no está ya). */
export async function downloadApk(m: Manifest, onProgress: (p: number) => void): Promise<string> {
  const dest = new File(Paths.cache, `ghost-${m.apkVersion}.apk`);
  if (!dest.exists) {
    const part = new File(Paths.cache, `ghost-${m.apkVersion}.part`);
    await File.downloadFileAsync(m.apkUrl, part, { idempotent: true, onProgress: progressOf(onProgress) });
    part.moveSync(dest);
  }
  onProgress(1);
  return dest.uri;
}

/** Instala encima sin pedir confirmar (Android 12+). Android cierra la app y la vuelve a abrir. */
export const canInstall = () => Ghost?.canInstall() ?? false;
export const askInstallPermission = () => Ghost?.openInstallPermission();
/** El permiso de instalar se pide al abrir, para que la primera actualización no se detenga (salvo "Ahora no"). */
const noInstalar = () => new File(Paths.document, 'sin-instalar');
export const needsInstallPermission = () => {
  try { return !__DEV__ && !!Ghost && !canInstall() && !noInstalar().exists; } catch { return false; }
};
export const skipInstallPermission = () => { try { noInstalar().writeSync('1'); } catch {} };
/** Falta "Mostrar sobre otras apps" (sin eso Android no deja que Ghost se reabra sola) y no ha dicho "Ahora no". */
export const needsReopenPermission = () => {
  try { return Ghost?.needsReopen?.() ?? false; } catch { return false; }
};
export const askReopenPermission = () => Ghost?.openReopenPermission?.();
export const skipReopenPermission = () => Ghost?.skipReopen?.();
export const installApk = (uri: string) => Ghost!.installApk(uri);
export const installError = () => Ghost?.installError() ?? null;
