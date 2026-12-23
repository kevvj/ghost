import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export type CropRect = { x: number; y: number; w: number; h: number };

export type NativeLayer = { kind: string; cx: number; cy: number; rot: number; path: string; fill: boolean; color: string; sw: number; text: string; size: number; bg: string; w: number; anim: string; uri?: string; h?: number; fromMs?: number; toMs?: number };

/** Pieza de la línea de tiempo. uri vacío = el video del proyecto; endMs -1 = hasta el final del archivo. */
export type NativeClip = { kind: 'main' | 'video' | 'image' | 'gap'; uri: string; startMs: number; endMs: number; durationMs: number; muted: boolean };
/** Audio añadido: atMs y lenMs en tiempo del resultado. */
export type NativeAudio = { uri: string; atMs: number; lenMs: number; startMs: number; endMs: number; speed: number; volume: number; loop: boolean };

export type ExportOptions = {
  uri: string;
  output: string;
  startMs?: number;
  endMs?: number;
  /** Línea de tiempo: se une en un solo archivo. Si hay, reemplaza a startMs/endMs. */
  clips?: NativeClip[];
  audios?: NativeAudio[];
  crop?: CropRect | null;
  aspect?: number;
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  speed?: number;
  volume?: number;
  mute?: boolean;
  audioOnly?: boolean;
  maxShortSide?: number;
  musicUri?: string | null;
  musicVolume?: number;
  place?: CropRect | null;
  bg?: string;
  layers?: NativeLayer[];
  /** Si es > 0, uri es una foto y se hace un video de esta duración. */
  imageDurationMs?: number;
};

export type MediaInfo = { width: number; height: number; durationMs: number; hasAudio: boolean; hasVideo: boolean };

type Native = {
  apkVersion(): number;
  otaBundleVersion(): number | null;
  installBundle(path: string, bundleVersion: number, forApk?: number | null): Promise<void>;
  clearBundle(): void;
  canInstall(): boolean;
  setPreviewGain(player: object, gain: number): Promise<void>;
  clearUpdateNotice(): void;
  needsReopen?(): boolean;
  skipReopen?(): void;
  openReopenPermission?(): void;
  openInstallPermission(): void;
  installApk(path: string): Promise<void>;
  installError(): string | null;
  getInfo(uri: string): Promise<MediaInfo>;
  frameTimes?(uri: string, fromMs: number, toMs: number): Promise<number[]>;
  thumbnail(uri: string, timeMs: number, output: string): Promise<string>;
  exportMedia(o: ExportOptions): Promise<string>;
  composeImage(o: { uri: string; output: string; width: number; height: number; place?: CropRect | null; bg: string; layers: NativeLayer[]; png: boolean }): Promise<string>;
  makeGif(o: { uri: string; output: string; layers: NativeLayer[]; maxSide: number; durationMs: number; fps: number }): Promise<string>;
  cancel(): Promise<void>;
  addListener(event: 'onProgress', cb: (e: { progress: number }) => void): EventSubscription;
};

// Opcional: en Expo Go / web no existe y la app sigue funcionando sin exportar.
export const Ghost = requireOptionalNativeModule<Native>('GhostNative');
