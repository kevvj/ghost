import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export type CropRect = { x: number; y: number; w: number; h: number };

export type ExportOptions = {
  uri: string;
  output: string;
  startMs?: number;
  endMs?: number;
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
  openInstallPermission(): void;
  installApk(path: string): Promise<void>;
  installError(): string | null;
  getInfo(uri: string): Promise<MediaInfo>;
  thumbnail(uri: string, timeMs: number, output: string): Promise<string>;
  exportMedia(o: ExportOptions): Promise<string>;
  cancel(): Promise<void>;
  addListener(event: 'onProgress', cb: (e: { progress: number }) => void): EventSubscription;
};

// Opcional: en Expo Go / web no existe y la app sigue funcionando sin exportar.
export const Ghost = requireOptionalNativeModule<Native>('GhostNative');
