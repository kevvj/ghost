import { AudioPlayer, createAudioPlayer } from 'expo-audio';
import { createVideoPlayer, VideoPlayer } from 'expo-video';
import { Ghost } from '../modules/ghost-native/src';
import { AudioClip, audioLen, audioRate, Clip, clipAt, isStill, len, startOf, total } from './timeline';

type State = { clips: Clip[]; audios: AudioClip[]; speed: number; volume: number; mainUri: string; mainDur: number };

/** Los archivos a veces duran menos de lo que dicen: al final se salta un poco antes. */
const TAIL = 40;

/**
 * Reproduce la línea de tiempo: salta entre las piezas del video, otros videos, imágenes y espacios vacíos,
 * y mantiene los audios en su momento. El tiempo lo marca el video que suena; en imágenes y espacios, el reloj.
 */
export class Playback {
  t = 0;
  playing = false;
  /** Índice de la pieza que se ve. */
  private cur = 0;
  private st: State = { clips: [], audios: [], speed: 1, volume: 1, mainUri: '', mainDur: 0 };
  private main: VideoPlayer | null = null;
  private others = new Map<string, VideoPlayer>();
  private subs = new Map<VideoPlayer, { remove(): void }[]>();
  private sounds = new Map<string, { p: AudioPlayer; uri: string; on: boolean; checked: number; want: number }>();
  /** Última posición conocida: entre avisos del reproductor se calcula con el reloj. */
  private mark = { src: 0, at: 0, running: false };
  private raf = 0;
  private told = 0;
  private listeners = new Set<() => void>();
  private peeking: string | null = null;

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };
  getT = () => this.t;
  getPlaying = () => this.playing;
  /** Pieza que se ve (al ajustar un borde, la de ese borde). */
  getShown = () => this.peeking ?? this.st.clips[this.cur]?.id ?? '';
  private tell() {
    this.told = performance.now();
    this.listeners.forEach((l) => l());
  }

  /** Reproductor de una pieza (null: imagen o espacio). */
  playerOf(c: Clip | undefined): VideoPlayer | null {
    if (!c || isStill(c)) return null;
    if (c.kind === 'main') return this.main;
    let p = this.others.get(c.uri!);
    if (!p) {
      p = createVideoPlayer(c.uri!);
      this.others.set(c.uri!, p);
      this.listen(p);
      p.playbackRate = this.st.speed;
      this.loud(p, c);
    }
    return p;
  }

  private listen(p: VideoPlayer) {
    p.timeUpdateEventInterval = 0.1;
    this.subs.set(p, [
      p.addListener('timeUpdate', ({ currentTime }) => {
        if (this.active() === p && this.playing && !this.peeking) this.mark = { src: currentTime * 1000, at: performance.now(), running: p.playing };
      }),
      p.addListener('playToEnd', () => { if (this.active() === p && this.playing) this.go(this.cur + 1); }),
    ]);
  }

  get ready() {
    return !!this.main;
  }

  private active = () => this.playerOf(this.st.clips[this.cur]);

  setMain(p: VideoPlayer) {
    this.main = p;
    this.listen(p);
  }

  update(next: State) {
    const old = this.st;
    const was = old.clips[this.cur];
    this.st = next;
    if (old.speed !== next.speed) for (const p of [this.main, ...this.others.values()]) if (p) p.playbackRate = next.speed;
    const all = total(next.clips);
    if (!all) return;
    const at = clipAt(next.clips, Math.min(this.t, all - 1));
    const c = next.clips[at.i];
    // Si lo que se ve sigue siendo lo mismo no se toca nada (así dividir no corta la reproducción).
    const src = was && !isStill(was) ? was.s + this.t - startOf(old.clips, this.cur) : -1;
    const same = was && !isStill(was) && was.kind === c.kind && was.uri === c.uri && Math.abs(c.s + at.off - src) < 2;
    this.cur = at.i;
    if (!same) this.seek(Math.min(this.t, all));
    const p = this.active();
    if (p) this.loud(p, c);
    this.syncAudios(true);
    this.tell();
  }

  private loud(p: VideoPlayer, c: Clip) {
    const v = this.st.volume;
    p.muted = !v || !!c.muted;
    p.volume = Math.min(1, v);
    // Más de 100%: lo sube el módulo nativo (el reproductor solo llega a 1.0).
    Ghost?.setPreviewGain?.(p, v).catch(() => {});
  }

  /** Va a un momento de la línea de tiempo. */
  seek = (t: number) => {
    const { clips } = this.st;
    if (!clips.length) return;
    this.peeking = null;
    const all = total(clips);
    this.t = Math.max(0, Math.min(t, all));
    const { i, off } = clipAt(clips, this.t);
    this.show(i, off);
    this.syncAudios(true);
    this.tell();
  };

  /** Muestra un punto del archivo de una pieza sin mover la línea (al ajustar sus bordes). */
  peek(c: Clip, src: number) {
    this.pause();
    this.peeking = c.id;
    const p = this.playerOf(c);
    if (p) p.currentTime = src / 1000;
    this.tell();
  }

  private show(i: number, off: number) {
    const { clips } = this.st;
    const prev = this.active();
    this.cur = i;
    const c = clips[i];
    const p = this.playerOf(c);
    if (prev && prev !== p) prev.pause();
    const src = c.s + off;
    if (p) {
      this.loud(p, c);
      p.currentTime = Math.min(src, (c.kind === 'main' ? this.st.mainDur : c.dur ?? c.e) - 1) / 1000;
      if (this.playing) p.play();
      else p.pause();
    }
    this.mark = { src, at: performance.now(), running: !p };
  }

  /** Pasa a otra pieza (después de la última, a la primera). */
  private go(i: number) {
    const { clips } = this.st;
    const prev = clips[this.cur];
    if (i >= clips.length) {
      this.t = 0;
      this.show(0, 0);
      this.syncAudios(true);
      return this.tell();
    }
    const c = clips[i];
    this.t = startOf(clips, i);
    // Seguido en el mismo archivo: no hace falta saltar.
    if (prev && !isStill(prev) && prev.kind === c.kind && prev.uri === c.uri && Math.abs(prev.e - c.s) < 2) {
      this.cur = i;
      const p = this.active();
      if (p) this.loud(p, c);
    } else this.show(i, 0);
    // El video que sigue se deja listo en su inicio.
    const next = clips[i + 1];
    const np = this.playerOf(next);
    if (np && np !== this.active()) np.currentTime = next.s / 1000;
    this.tell();
  }

  private tick = () => {
    if (!this.playing) return;
    this.raf = requestAnimationFrame(this.tick);
    const { clips, speed, mainDur } = this.st;
    const c = clips[this.cur];
    if (!c) return;
    const now = performance.now();
    const ahead = this.mark.running ? (now - this.mark.at) * speed : 0;
    // Sin aviso en un rato: está cargando, no se adelanta.
    const src = this.mark.src + (isStill(c) ? ahead : Math.min(ahead, 250 * speed));
    const end = isStill(c) ? c.e : Math.min(c.e - 4, (c.kind === 'main' ? mainDur : c.dur ?? c.e) - TAIL);
    if (src >= end) return this.go(this.cur + 1);
    this.t = startOf(clips, this.cur) + Math.max(0, src - c.s);
    this.syncAudios(false);
    if (now - this.told > 33) this.tell();
  };

  play = () => {
    if (this.playing || !this.st.clips.length) return;
    this.playing = true;
    this.seek(this.t >= total(this.st.clips) - 60 ? 0 : this.t);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  };

  pause = () => {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.active()?.pause();
    this.syncAudios(false);
    this.tell();
  };

  private syncAudios(jump: boolean) {
    const { audios, speed, clips, mainUri } = this.st;
    const all = total(clips);
    const now = performance.now();
    for (const [id, x] of this.sounds) {
      const a = audios.find((y) => y.id === id);
      if (a && (a.uri || mainUri) === x.uri) continue;
      x.p.remove();
      this.sounds.delete(id);
    }
    for (const a of audios) {
      const uri = a.uri || mainUri;
      let x = this.sounds.get(a.id);
      if (!x) {
        x = { p: createAudioPlayer(uri), uri, on: false, checked: 0, want: 0 };
        this.sounds.set(a.id, x);
        jump = true;
      }
      const inside = this.playing && this.t >= a.at && this.t < a.at + audioLen(a, speed, all);
      if (!inside) {
        if (x.on) x.p.pause();
        x.on = false;
        continue;
      }
      const run = (this.t - a.at) * audioRate(a, speed);
      const want = a.s + (a.loop ? run % (a.e - a.s) : run);
      const start = !x.on || jump || want < x.want - 20;
      x.want = want;
      if (start) {
        x.p.volume = Math.min(1, a.vol);
        Ghost?.setPreviewGain?.(x.p, a.vol).catch(() => {});
        x.p.setPlaybackRate(a.own ? speed : 1);
      }
      if (start || now - x.checked > 1000) {
        x.checked = now;
        // Se corrige solo si se nota: cada salto se oye.
        if (Math.abs(x.p.currentTime * 1000 - want) > (start ? 60 : 250)) x.p.seekTo(want / 1000);
      }
      if (!x.on) x.p.play();
      x.on = true;
    }
  }

  dispose() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.subs.forEach((l) => l.forEach((s) => s.remove()));
    this.others.forEach((p) => p.release());
    this.sounds.forEach((x) => x.p.remove());
    this.subs.clear();
    this.others.clear();
    this.sounds.clear();
  }
}
