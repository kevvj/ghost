import { Directory, File, Paths } from 'expo-file-system';
import { Ghost } from '../modules/ghost-native/src';
import type { Picked } from './media';

// Proyectos recientes: el archivo original (copia propia), todo lo que se le hizo y una miniatura.
// Se guardan en files/proyectos/ y se ven en el inicio para seguir editando.

export type Kind = 'video' | 'image' | 'audio';

export type Project = {
  id: string;
  kind: Kind;
  file: Picked;
  edits: Record<string, any>;
  thumb?: string;
  updatedAt: number;
};

const MAX = 12;
const dir = new Directory(Paths.document, 'proyectos');
const index = new File(Paths.document, 'proyectos.json');

let cache: Project[] | null = null;
const listeners = new Set<(p: Project[]) => void>();

function ensureDir() {
  if (!dir.exists) dir.create({ intermediates: true });
}

export async function loadProjects(): Promise<Project[]> {
  if (cache) return cache;
  try {
    cache = index.exists ? (JSON.parse(await index.text()) as Project[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

let writing: Promise<void> = Promise.resolve();
function persist() {
  const data = JSON.stringify(cache ?? []);
  writing = writing.then(() => index.write(data)).catch(() => {});
  listeners.forEach((l) => l(cache ?? []));
}

export function onProjects(cb: (p: Project[]) => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Guarda un archivo añadido al proyecto (imagen, video o audio) junto a los suyos. */
export async function addAsset(id: string, uri: string): Promise<string> {
  ensureDir();
  const ext = (uri.split('?')[0].split('.').pop() || 'bin').toLowerCase().slice(0, 5);
  const to = new File(dir, `${id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.${ext}`);
  await new File(uri).copy(to);
  return to.uri;
}

function removeFiles(p: Project) {
  // Lo añadido lleva el id del proyecto delante.
  try {
    if (dir.exists) for (const f of dir.list()) if (f instanceof File && f.name.startsWith(`${p.id}-`)) f.delete();
  } catch {}
  for (const uri of [p.file.uri, p.thumb]) {
    if (uri && uri.includes('/proyectos/')) {
      try { new File(uri.split('?')[0]).delete(); } catch {}
    }
  }
}

/** Crea el proyecto al abrir un archivo. La copia del archivo y la miniatura se hacen por detrás. */
export async function createProject(kind: Kind, file: Picked): Promise<Project> {
  const list = await loadProjects();
  const p: Project = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, file, edits: {}, updatedAt: Date.now() };
  list.unshift(p);
  // Solo los últimos MAX.
  for (const old of list.splice(MAX)) removeFiles(old);
  persist();

  (async () => {
    ensureDir();
    const ext = (file.uri.split('?')[0].split('.').pop() || (kind === 'image' ? 'jpg' : kind === 'audio' ? 'm4a' : 'mp4')).toLowerCase().slice(0, 5);
    const copy = new File(dir, `${p.id}.${ext}`);
    try {
      await new File(file.uri).copy(copy);
      p.file = { ...p.file, uri: copy.uri };
    } catch {}
    if (kind === 'video' && Ghost) {
      p.thumb = await Ghost.thumbnail(p.file.uri, 0, new File(dir, `${p.id}.jpg`).uri).catch(() => undefined);
    } else if (kind === 'image') {
      p.thumb = p.file.uri;
    }
    persist();
  })();

  return p;
}

/** Guarda lo que se hizo (se llama con cada cambio). */
export function saveEdits(id: string, edits: Record<string, any>) {
  const p = cache?.find((x) => x.id === id);
  if (!p) return;
  p.edits = edits;
  p.updatedAt = Date.now();
  // El editado más reciente va primero.
  cache = [p, ...cache!.filter((x) => x.id !== id)];
  persist();
}

/** Nueva miniatura (por ejemplo, desde el inicio del corte). */
export async function refreshThumb(id: string, timeMs: number) {
  const p = cache?.find((x) => x.id === id);
  if (!p || p.kind !== 'video' || !Ghost) return;
  ensureDir();
  const t = await Ghost.thumbnail(p.file.uri, timeMs, new File(dir, `${p.id}.jpg`).uri).catch(() => undefined);
  if (t) {
    p.thumb = `${t}?t=${Date.now()}`;
    persist();
  }
}

export async function deleteProject(id: string) {
  const list = await loadProjects();
  const p = list.find((x) => x.id === id);
  if (p) removeFiles(p);
  cache = list.filter((x) => x.id !== id);
  persist();
}
