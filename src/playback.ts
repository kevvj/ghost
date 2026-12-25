import { AudioPlayer, createAudioPlayer } from 'expo-audio';
import { createVideoPlayer, VideoPlayer } from 'expo-video';
import { Ghost } from '../modules/ghost-native/src';
import { AudioClip, audioLen, audioRate, Clip, clipAt, follows, isStill, len, startOf, total } from './timeline';

type State = { clips: Clip[]; audios: AudioClip[]; speed: number; volume: number; mainUri: string; mainDur: number };

/** Los archivos a veces duran menos de lo que dicen: al final se salta un poco antes. */
const TAIL = 40;
/** Con sonido, Android no pasa de 8x: más rápido, la vista previa va muda (al exportar sí suena). */
const MAX_SOUND = 8;

/**
 * Reproduce la línea de tiempo: salta entre las piezas del video, otros videos e imágenes,
 * y mantiene los audios en su momento. El tiempo lo marca el video que suena; en imágenes, el reloj.
 */
export class Playback {
  t = 0;
  playing = false;
  /** Índice de la pieza que se ve. */
  private cur = 0;
  private st: State = { clips: [], audios: [], speed: 1, volume: 1, mainUri: '', mainDur: 0 };
  /**
   * Reproductores de cada archivo ('' = el del proyecto). Si hay que saltar dentro de un mismo archivo son dos:
   * mientras uno suena, el otro espera ya puesto en la pieza que sigue, y en el corte solo se cambian.
   */
  private pools = new Map<string, VideoPlayer[]>();
  /** El que se ve ahora. */
  private act: VideoPlayer | null = null;
  private primed: { id: string; p: VideoPlayer } | null = null;
  private primer: ReturnType<typeof setTimeout> | undefined;
  private views: { uri: string; p: VideoPlayer }[] = [];
  private retried = false;
  /** Sin pista de sonido por ir muy rápido. */
  private silent = new Set<VideoPlayer>();
  private gains = new Map<VideoPlayer, number>();
  private subs = new Map<VideoPlayer, { remove(): void }[]>();
  private sounds = new Map<string, { p: AudioPlayer; uri: string; on: boolean; checked: number; want: number; /** Lo que tarda en arrancar tras un salto. */ lead: number; /** Ya espera en este punto. */ waits: number }>();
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
  getPlayer = () => this.act;
  /** Todos los reproductores: cada uno necesita su vista montada. */
  getViews = () => this.views;
  private tell() {
    this.told = performance.now();
    this.listeners.forEach((l) => l());
  }

  private pool(c: Clip) {
    return this.pools.get(c.kind === 'main' ? '' : c.uri!) ?? [];
  }

  private add(uri: string, p: VideoPlayer) {
    this.pools.set(uri, [...(this.pools.get(uri) ?? []), p]);
    this.views = [...this.views, { uri, p }];
    p.timeUpdateEventInterval = 0.1;
    this.pace(p);
    p.audioMixingMode = this.mixing();
    this.subs.set(p, [
      p.addListener('sourceLoad', () => this.pace(p)),
      p.addListener('timeUpdate', ({ currentTime }) => {
        if (this.act !== p || !this.playing || this.peeking) return;
        const c = this.st.clips[this.cur];
        const src = currentTime * 1000;
        // Tras un salto puede llegar un aviso con la posición vieja: no cuenta.
        if (!c || isStill(c) || src < c.s - 200 || src > c.e + 300) return;
        this.mark = { src, at: performance.now(), running: p.playing };
        this.retried = false;
      }),
      p.addListener('playToEnd', () => {
        const c = this.st.clips[this.cur];
        if (this.act === p && this.playing && c && this.mark.src > c.e - 700) this.go(this.cur + 1);
      }),
    ]);
  }

  private pace(p: VideoPlayer) {
    const { speed } = this.st;
    if (speed > MAX_SOUND) {
      p.audioTrack = null; // antes de la velocidad: con la pista puesta la baja a 8x
      this.silent.add(p);
      p.playbackRate = speed;
      return;
    }
    p.playbackRate = speed;
    if (this.silent.delete(p) && p.availableAudioTracks[0]) p.audioTrack = p.availableAudioTracks[0];
  }

  /** Con audios añadidos, el video no compite por el sonido: si no, uno pausa al otro. */
  private mixing = () => (this.st.audios.length ? ('mixWithOthers' as const) : ('auto' as const));

  get ready() {
    return this.pools.has('');
  }

  setMain(p: VideoPlayer) {
    this.add('', p);
  }

  /** Crea los reproductores que hagan falta para estas piezas. */
  private prepare(clips: Clip[]) {
    clips.forEach((c, i) => {
      if (isStill(c)) return;
      const uri = c.kind === 'main' ? '' : c.uri!;
      if (!this.pool(c).length) this.add(uri, createVideoPlayer(uri));
      const prev = clips[(i || clips.length) - 1];
      const jump = (clips.length > 1 || c.s > 500) && prev.kind === c.kind && prev.uri === c.uri && !follows(prev, c);
      if (jump && this.pool(c).length < 2) this.add(uri, createVideoPlayer(uri || this.st.mainUri));
    });
  }

  /** El reproductor para una pieza: el que ya la espera, el que se ve, o el primero. */
  private pick(c: Clip): VideoPlayer | null {
    if (isStill(c)) return null;
    if (this.primed?.id === c.id) return this.primed.p;
    const pool = this.pool(c);
    return pool.find((p) => p === this.act) ?? pool[0] ?? null;
  }

  /** Deja otro reproductor quieto en el inicio de la pieza que sigue. */
  private prime() {
    clearTimeout(this.primer);
    this.primed = null;
    if (!this.playing) return;
    this.primer = setTimeout(() => {
      const { clips } = this.st;
      const next = clips[(this.cur + 1) % clips.length];
      if (!next || isStill(next) || follows(clips[this.cur], next)) return;
      const p = this.pool(next).find((x) => x !== this.act);
      if (!p) return;
      p.pause();
      this.loud(p, next);
      p.currentTime = next.s / 1000;
      this.primed = { id: next.id, p };
    }, 150);
  }

  update(next: State) {
    const old = this.st;
    const was = old.clips[this.cur];
    this.st = next;
    this.prepare(next.clips);
    for (const { p } of this.views) {
      if (old.speed !== next.speed) this.pace(p);
      if (p.audioMixingMode !== this.mixing()) p.audioMixingMode = this.mixing();
    }
    const all = total(next.clips);
    if (!all) return;
    const at = clipAt(next.clips, Math.min(this.t, all - 1));
    const c = next.clips[at.i];
    // Si lo que se ve sigue siendo lo mismo no se toca nada (así dividir no corta la reproducción).
    const src = was && !isStill(was) ? was.s + this.t - startOf(old.clips, this.cur) : -1;
    const same = was && !isStill(was) && was.kind === c.kind && was.uri === c.uri && Math.abs(c.s + at.off - src) < 2;
    this.cur = at.i;
    if (!same) this.seek(Math.min(this.t, all));
    if (this.act && !isStill(c)) this.loud(this.act, c);
    if (old.clips !== next.clips) this.prime();
    this.syncAudios(old.audios !== next.audios || old.clips !== next.clips);
    this.tell();
  }

  private loud(p: VideoPlayer, c: Clip) {
    const v = this.st.volume;
    const muted = !v || !!c.muted;
    if (p.muted !== muted) p.muted = muted;
    if (p.volume !== Math.min(1, v)) p.volume = Math.min(1, v);
    // Más de 100%: lo sube el módulo nativo (el reproductor solo llega a 1.0).
    if ((this.gains.get(p) ?? 1) !== v) {
      this.gains.set(p, v);
      Ghost?.setPreviewGain?.(p, v).catch(() => {});
    }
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

  /** Suelta los reproductores de más: exportar necesita los decodificadores del celular. */
  suspend() {
    this.pause();
    const extra = this.views.slice(1);
    if (!extra.length) return;
    this.views = this.views.slice(0, 1);
    this.pools = new Map([['', [this.views[0].p]]]);
    this.primed = null;
    if (this.act !== this.views[0].p) this.act = null;
    for (const { p } of extra) {
      this.subs.get(p)?.forEach((s) => s.remove());
      this.subs.delete(p);
      this.gains.delete(p);
      this.silent.delete(p);
    }
    this.tell();
    setTimeout(() => extra.forEach(({ p }) => p.release()), 100); // cuando ya no hay vista usándolos
  }

  /** Muestra un punto del archivo de una pieza sin mover la línea (al ajustar sus bordes). */
  peek(c: Clip, src: number) {
    this.pause();
    this.peeking = c.id;
    const p = this.pick(c);
    if (this.act !== p) this.act?.pause();
    this.act = p;
    if (p) p.currentTime = src / 1000;
    this.tell();
  }

  /** Cuánto dura su archivo. Recién abierto aún no se sabe: vale el final de la pieza. */
  private fileEnd = (c: Clip) => (c.kind === 'main' ? this.st.mainDur || c.e + TAIL : c.dur ?? c.e);

  private show(i: number, off: number) {
    const { clips } = this.st;
    this.prepare(clips);
    this.cur = i;
    const c = clips[i];
    const p = this.pick(c);
    const waiting = !!p && off === 0 && this.primed?.p === p;
    if (this.act !== p) this.act?.pause();
    this.act = p;
    this.retried = false;
    const src = c.s + off;
    if (p) {
      this.loud(p, c);
      if (!waiting) p.currentTime = Math.min(src, this.fileEnd(c) - 1) / 1000;
      if (this.playing) p.play();
      else p.pause();
    }
    this.mark = { src, at: performance.now(), running: !p };
    this.prime();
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
    if (follows(prev, c)) {
      this.cur = i;
      if (this.act) this.loud(this.act, c);
      this.prime();
    } else this.show(i, 0);
    this.tell();
  }

  private tick = () => {
    if (!this.playing) return;
    this.raf = requestAnimationFrame(this.tick);
    const { clips, speed } = this.st;
    const c = clips[this.cur];
    if (!c) return;
    const now = performance.now();
    const ahead = this.mark.running ? (now - this.mark.at) * speed : 0;
    // Sin aviso en un rato: está cargando, no se adelanta.
    const src = this.mark.src + (isStill(c) ? ahead : Math.min(ahead, 250 * speed));
    const end = isStill(c) ? c.e : Math.min(c.e - 4, this.fileEnd(c) - TAIL);
    // Atascado: se reintenta una vez, y si no arranca se pausa (por ejemplo, otra app tomó el sonido).
    if (this.stalled(1500) && this.act) {
      if (this.retried) return this.pause();
      this.retried = true;
      this.act.currentTime = this.mark.src / 1000;
      this.act.play();
      this.mark = { ...this.mark, at: now, running: false };
    }
    if (src >= end) return this.go(this.cur + 1);
    this.t = startOf(clips, this.cur) + Math.max(0, src - c.s);
    this.syncAudios(false);
    if (now - this.told > 33) this.tell();
  };

  /** El video lleva `ms` sin avanzar. */
  private stalled(ms: number) {
    const c = this.st.clips[this.cur];
    return !!c && !isStill(c) && performance.now() - this.mark.at > ms;
  }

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
    clearTimeout(this.primer);
    this.act?.pause();
    this.syncAudios(false);
    this.tell();
  };

  private tune(p: AudioPlayer, a: AudioClip) {
    p.volume = Math.min(1, a.vol);
    Ghost?.setPreviewGain?.(p, a.vol).catch(() => {});
    p.setPlaybackRate(a.own ? this.st.speed : 1);
  }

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
        x = { p: createAudioPlayer(uri), uri, on: false, checked: 0, want: 0, lead: 0, waits: -1 };
        this.sounds.set(a.id, x);
        jump = true;
      }
      // Si el video se detiene a cargar, el audio lo espera.
      const inside = this.playing && !(a.own && speed > MAX_SOUND) && !this.stalled(900) && this.t >= a.at && this.t < a.at + audioLen(a, speed, all);
      if (!inside) {
        if (x.on) x.p.pause();
        x.on = false;
        // Se deja puesto en su inicio un poco antes: así entra a tiempo.
        const left = a.at - this.t;
        if (this.playing && left > 0 && left < 2000 && x.waits !== a.s) {
          x.waits = a.s;
          this.tune(x.p, a);
          x.p.seekTo(a.s / 1000);
        }
        continue;
      }
      x.waits = -1;
      const run = (this.t - a.at) * audioRate(a, speed);
      const want = a.s + (a.loop ? run % (a.e - a.s) : run);
      const start = !x.on || jump || want < x.want - 20;
      x.want = want;
      if (start) {
        this.tune(x.p, a);
        x.checked = now;
        if (Math.abs(x.p.currentTime * 1000 - want) > 60) x.p.seekTo(want / 1000);
      } else if (now - x.checked > 2500) {
        // Se corrige solo si se nota y sin prisa: cada salto se oye y tarda en volver a sonar.
        x.checked = now;
        const late = want - x.p.currentTime * 1000;
        if (Math.abs(late) > 250) {
          x.lead = Math.max(0, Math.min(1500, x.lead + late));
          x.p.seekTo(Math.min(want + x.lead, a.e - 1) / 1000);
        }
      }
      if (!x.on) x.p.play();
      x.on = true;
    }
  }

  dispose() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.subs.forEach((l) => l.forEach((s) => s.remove()));
    clearTimeout(this.primer);
    // El primero es de useVideoPlayer, que lo libera solo.
    this.views.slice(1).forEach(({ p }) => p.release());
    this.sounds.forEach((x) => x.p.remove());
    this.subs.clear();
    this.pools.clear();
    this.views = [];
    this.act = null;
    this.sounds.clear();
  }
}
