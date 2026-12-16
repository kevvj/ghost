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

async function fetchManifest(timeoutMs = 8000): Promise<Manifest | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://github.com/${repo}/releases/latest/download/update.json?t=${Date.now()}`, {
      signal: ctrl.signal,
      headers: { 'Cache-Control': 'no-cache' },
    });
    return r.ok ? ((await r.json()) as Manifest) : null;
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

/** Descarga el APK (si no está ya) y abre el instalador de Android. */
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
export const installApk = (uri: string) => Ghost!.installApk(uri);
export const installError = () => Ghost?.installError() ?? null;
