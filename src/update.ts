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
  // Lo que ya se bajó por detrás no se vuelve a bajar: queda para la próxima vez que se abra
  const l = leerLista();
  if (m.apkVersion > apk) return l?.apk && l.apkVersion >= m.apkVersion && new File(l.apk).exists ? { kind: 'none' } : { kind: 'apk', m };
  const yaBajada = l && l.apkVersion === apk ? l.bundleVersion : 0;
  if (m.apkVersion === apk && m.bundleVersion > Math.max(currentBundleVersion, yaBajada)) return { kind: 'bundle', m };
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

// ---------- En segundo plano: se baja mientras se usa la app ----------
// Lo pequeño (la interfaz) se aplica apenas baja, recargando en el menú (App.tsx). Lo grande (APK) se instala al abrir: eso sí cierra y reabre.
type Lista = { apkVersion: number; bundleVersion: number; version: string; apk?: string };
const listaF = () => new File(Paths.document, 'actualizacion-lista.json');
function leerLista(): Lista | null {
  try { const f = listaF(); return f.exists ? (JSON.parse(f.textSync()) as Lista) : null; } catch { return null; }
}
const guardarLista = (l: Lista) => { try { listaF().writeSync(JSON.stringify(l)); } catch {} };

/** La APK ya bajada, si es más nueva que la instalada: se instala al abrir. */
export function apkLista(): { uri: string; version: string } | null {
  try {
    const l = leerLista();
    if (!l?.apk || !Ghost || l.apkVersion <= Ghost.apkVersion() || !new File(l.apk).exists) return null;
    return { uri: l.apk, version: l.version };
  } catch { return null; }
}

// Avance de la descarga, para la barrita de arriba (null: no está bajando nada)
let avance: number | null = null;
const oyentes = new Set<() => void>();
const ponerAvance = (p: number | null) => {
  const v = p === null ? null : Math.floor(p * 100) / 100;
  if (v === avance) return;
  avance = v;
  oyentes.forEach((f) => f());
};
export const avanceFondo = {
  oir: (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; },
  valor: () => avance,
};

// Interfaz nueva ya instalada en esta sesión: falta recargar para verla
let lista = false;
const oyentesLista = new Set<() => void>();
export const interfazLista = {
  oir: (f: () => void) => { oyentesLista.add(f); return () => { oyentesLista.delete(f); }; },
  valor: () => lista,
};
/** Recarga la app sin cerrarla. Solo se intenta una vez: si falla, entra la próxima vez que se abra. */
export function recargar() {
  lista = false;
  reloadAppAsync('Actualización').catch(() => {});
}

let bajando = false;
let ultima = 0;
/** Busca y baja la versión nueva sin interrumpir (como mucho cada 20 s). */
export async function prepararEnFondo() {
  if (bajando || __DEV__ || !repo || !Ghost || Date.now() - ultima < 20_000) return;
  bajando = true;
  ultima = Date.now();
  try {
    const plan = await checkForUpdate();
    if (plan.kind === 'none') return;
    const m = plan.m;
    ponerAvance(0);
    if (plan.kind === 'bundle') {
      const f = await File.downloadFileAsync(m.bundleUrl, new File(Paths.cache, 'ota.bundle'), { idempotent: true, onProgress: progressOf(ponerAvance) });
      await Ghost.installBundle(f.uri, m.bundleVersion);
      guardarLista({ apkVersion: Ghost.apkVersion(), bundleVersion: m.bundleVersion, version: m.version ?? '' });
      lista = true;
      oyentesLista.forEach((f) => f());
    } else {
      const uri = await downloadApk(m, ponerAvance);
      await prepareBundleForApk(m);
      guardarLista({ apkVersion: m.apkVersion, bundleVersion: m.bundleVersion, version: m.version ?? '', apk: uri });
    }
  } catch {
    // sin internet o GitHub caído: se intenta en la próxima
  } finally {
    bajando = false;
    ponerAvance(null);
  }
}
