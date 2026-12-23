import * as DocumentPicker from 'expo-document-picker';
import { Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import * as Sharing from 'expo-sharing';

export type Picked = { uri: string; name: string; width?: number; height?: number };

export async function pickVideo(): Promise<Picked | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], quality: 1 });
  if (r.canceled) return null;
  const a = r.assets[0];
  return { uri: a.uri, name: a.fileName ?? 'video', width: a.width, height: a.height };
}

export async function pickImage(): Promise<Picked | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (r.canceled) return null;
  const a = r.assets[0];
  return { uri: a.uri, name: a.fileName ?? 'foto', width: a.width, height: a.height };
}

/** Imagen o video, para añadirlo al que se edita. */
export async function pickMedia(): Promise<(Picked & { video: boolean }) | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 1 });
  if (r.canceled) return null;
  const a = r.assets[0];
  return { uri: a.uri, name: a.fileName ?? 'archivo', width: a.width, height: a.height, video: a.type === 'video' };
}

/** Deja la imagen derecha, de máximo 1920 px y en un formato que todo entiende (PNG si puede tener transparencia). */
export async function normalizeImage(uri: string): Promise<{ uri: string; w: number; h: number }> {
  let ref = await ImageManipulator.manipulate(uri).renderAsync();
  const big = Math.max(ref.width, ref.height);
  if (big > 1920) ref = await ImageManipulator.manipulate(uri).resize(ref.width >= ref.height ? { width: 1920 } : { height: 1920 }).renderAsync();
  const png = /\.(png|webp|gif)$/i.test(uri.split('?')[0]);
  const out = await ref.saveAsync(png ? { format: SaveFormat.PNG } : { format: SaveFormat.JPEG, compress: 0.92 });
  return { uri: out.uri, w: out.width, h: out.height };
}

export async function pickAudio(): Promise<Picked | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true });
  if (r.canceled) return null;
  return { uri: r.assets[0].uri, name: r.assets[0].name };
}

export const outPath = (ext: string) => `${Paths.cache.uri.replace(/\/?$/, '/')}ghost-${Date.now()}.${ext}`;

/** Guarda en la galería, dentro del álbum "Ghost". */
export async function saveToGallery(uri: string) {
  const perm = await requestPermissionsAsync(true);
  if (!perm.granted) throw new Error('Sin permiso para guardar en la galería');
  // El álbum está en Pictures y Android no deja poner audio ahí: va a Música.
  if (/\.m4a$/i.test(uri)) return Asset.create(uri);
  const album = await Album.get('Ghost').catch(() => null);
  if (album) return Asset.create(uri, album);
  const asset = await Asset.create(uri);
  await Album.create('Ghost', [asset]).catch(() => {});
  return asset;
}

export const share = (uri: string) => Sharing.shareAsync(uri);
