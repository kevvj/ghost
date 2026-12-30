import { useEventListener } from 'expo';
import { useVideoPlayer, VideoPlayer, VideoView } from 'expo-video';
import { ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, AppState, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CropRect, Ghost } from '../../modules/ghost-native/src';
import CropBox, { CROP_MARGIN, fitRect } from '../components/CropBox';
import { Placer } from '../components/Frame';
import DrawPad from '../components/DrawPad';
import DrawPanel from '../components/DrawPanel';
import { Icon } from '../components/Icon';
import LayerCanvas from '../components/LayerCanvas';
import LayerPanel from '../components/LayerPanel';
import { Brush, DEFAULT_BRUSH } from '../draw';
import { fitPlace, FULL_PLACE, imageLayer, Layer, layersForExport, Place } from '../layers';
import Timeline, { Sel } from '../components/Timeline';
import { Btn, Chip, Chips, Header, s as ui, Tabs } from '../components/ui';
import { normalizeImage, outPath, pickAudio, pickImage, pickMedia } from '../media';
import { Playback } from '../playback';
import { addAsset, Project, refreshThumb, saveEdits } from '../projects';
import { ASPECTS, C, fmtTime } from '../theme';
import { useHistorial } from '../historial';
import {
  AudioClip, audioLen, audiosForExport, carry, Clip, clipAt, clipsForExport, closeGaps, cutNear, cutsOf, dropAt, IMAGE_MS, insertClip, isStill, len, limit,
  MIN_PART, moveClip, newId, removeClip, splitAudio, splitClips, startOf, total,
} from '../timeline';
import { OpenResult, useExporter } from '../useExporter';

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const isFull = (c: CropRect) => c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 5, 10, 20];
const VOLUMES = [0, 0.5, 1, 1.5, 2, 3];
const ZOOMS = [1, 0.85, 0.7, 0.5];
const BGS = [
  { label: 'Negro', v: '#000000' },
  { label: 'Blanco', v: '#FFFFFF' },
];
const QUALITIES = [
  { label: '720p', v: 720 },
  { label: '1080p', v: 1080 },
  { label: 'Original', v: 0 },
];

const TABS = [
  { key: 'trim', label: 'Cortar', icon: 'trim' },
  { key: 'crop', label: 'Encuadre', icon: 'crop' },
  { key: 'add', label: 'Añadir', icon: 'text' },
  { key: 'draw', label: 'Dibujar', icon: 'brush' },
  { key: 'rotate', label: 'Girar', icon: 'rotate' },
  { key: 'speed', label: 'Velocidad', icon: 'speed' },
  { key: 'audio', label: 'Audio', icon: 'volume' },
];

type Media = { w: number; h: number; dur: number; hasAudio: boolean };

const useTime = (engine: Playback) => useSyncExternalStore(engine.subscribe, engine.getT);

type Undo = { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };

function PlayBar({ engine, clips, speed, history, onOutside }: { engine: Playback; clips: Clip[]; speed: number; history: Undo; onOutside: () => void }) {
  const pos = useTime(engine);
  const playing = useSyncExternalStore(engine.subscribe, engine.getPlaying);
  const toggle = () => (playing ? engine.pause() : engine.play());
  return (
    <Pressable style={st.playBar} onPress={onOutside}>
      <Pressable onPress={toggle} hitSlop={14} style={st.playBtn}>
        <Icon name={playing ? 'pause' : 'play'} size={20} color={C.onAccent} />
      </Pressable>
      <Text style={st.clock}>
        {fmtTime(pos)} / {fmtTime(total(clips))}
        {/* La línea va sin velocidad: aquí se ve cuánto dura ya acelerado (o más lento). */}
        {speed !== 1 && <Text style={{ color: C.text }}> → {fmtTime(total(clips) / speed)}</Text>}
      </Text>
      <View style={st.undo}>
        <Tool icon="undo" label="Deshacer" onPress={history.undo} disabled={!history.canUndo} />
        <Tool icon="redo" label="Rehacer" onPress={history.redo} disabled={!history.canRedo} />
      </View>
    </Pressable>
  );
}

type Target = 'start' | 'line' | 'end';

/** Botón de solo icono de la barra de corte. */
function Tool({ icon, label, onPress, onHold, onHoldEnd, disabled }: { icon: any; label: string; onPress: () => void; onHold?: () => void; onHoldEnd?: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      onLongPress={onHold}
      onPressOut={onHoldEnd}
      style={({ pressed }) => [st.tool, (pressed || disabled) && { opacity: disabled ? 0.25 : 0.6 }]}
    >
      <Icon name={icon} size={22} color={C.text} />
    </Pressable>
  );
}

type ToolsProps = {
  engine: Playback;
  clips: Clip[];
  audios: AudioClip[];
  layers: Layer[];
  sel: Sel;
  speed: number;
  /** Mueve lo elegido n fotogramas. */
  nudge: (what: Target, n: number) => Promise<unknown>;
  onDivide: () => void;
  onRemove: () => void;
  onAdd: () => void;
  onVolume: () => void;
};

/** Botones de lo elegido, ajuste fino de a un fotograma, dividir y añadir. */
function TrimTools(p: ToolsProps) {
  const { engine, clips, sel } = p;
  const pos = useTime(engine);
  const playing = useSyncExternalStore(engine.subscribe, engine.getPlaying);
  const [picked, setTarget] = useState<Target>('line');
  const clip = sel?.type === 'clip' ? clips.find((c) => c.id === sel.id) : undefined;
  const audio = sel?.type === 'audio' ? p.audios.find((a) => a.id === sel.id) : undefined;
  const target = sel ? picked : 'line';
  useEffect(() => setTarget('line'), [sel?.id]);

  // Mantener presionado: avanza de a 3 fotogramas.
  const holding = useRef<ReturnType<typeof setInterval>>(undefined);
  const busy = useRef(false);
  const hold = (dir: number) => {
    clearInterval(holding.current);
    holding.current = setInterval(() => {
      if (busy.current) return;
      busy.current = true;
      p.nudge(target, dir * 3).finally(() => (busy.current = false));
    }, 80);
  };
  const release = () => clearInterval(holding.current);
  useEffect(() => release, []);

  // Dividir solo sale en pausa y con la línea en un punto donde se puede.
  const canDivide = !playing && sel?.type !== 'layer' && (audio ? splitAudio(p.audios, audio.id, pos, p.speed, total(clips)) : splitClips(clips, pos)) !== null;
  // Lo que se está moviendo; en una parte, la línea ya se pone en su borde.
  const item = audio ?? (sel?.type === 'layer' ? p.layers.find((l) => l.id === sel.id) : undefined);
  const all = total(clips);
  const long = audio ? audioLen(audio, p.speed, all) : (item as Layer | undefined)?.len ?? all;
  const shown = !item || target === 'line' ? pos : (item.at ?? 0) + (target === 'end' ? long : 0);
  const name = target === 'line' ? 'Línea' : target === 'end' ? 'Final' : clip ? 'Inicio' : 'Mover';

  return (
    <View style={st.tools}>
      <View style={st.side}>
        {sel && (!clip || clips.length > 1) && <Tool icon="trash" label="Borrar" onPress={p.onRemove} />}
        {audio && (
          <Pressable accessibilityLabel="Volumen" onPress={p.onVolume} style={st.tool}>
            <Icon name={audio.vol ? 'volume' : 'mute'} size={18} />
            <Text style={st.vol}>{Math.round(audio.vol * 100)}%</Text>
          </Pressable>
        )}
      </View>
      {/* Ajuste fino: un fotograma por toque. Tocar el nombre cambia lo que se mueve. */}
      <Tool icon="left" label="Fotograma anterior" onPress={() => p.nudge(target, -1)} onHold={() => hold(-1)} onHoldEnd={release} />
      <Pressable hitSlop={8} style={st.fineAt} disabled={!sel} onPress={() => setTarget(target === 'start' ? 'line' : target === 'line' ? 'end' : 'start')}>
        <Text style={st.fineHint}>{name}</Text>
        <Text style={st.fineText}>{fmtTime(shown, 2)}</Text>
      </Pressable>
      <Tool icon="right" label="Fotograma siguiente" onPress={() => p.nudge(target, 1)} onHold={() => hold(1)} onHoldEnd={release} />
      <View style={[st.side, { justifyContent: 'flex-end' }]}>
        {canDivide && <Tool icon="cut" label="Dividir" onPress={p.onDivide} />}
        <Tool icon="plus" label="Añadir archivo" onPress={p.onAdd} />
      </View>
    </View>
  );
}

/** Sonido de la parte elegida o, si no hay, de la que está bajo la línea. */
function SoundOf(p: { engine: Playback; clips: Clip[]; sel: Sel; hasAudio: boolean; onDetach: (c: Clip) => void; onMute: (c: Clip, muted: boolean) => void }) {
  const pos = useTime(p.engine);
  const c = p.clips.find((x) => x.id === p.sel?.id) ?? p.clips[clipAt(p.clips, pos).i];
  if (!c || isStill(c) || c.hasAudio === false || (c.kind === 'main' && !p.hasAudio)) return null;
  return (
    <>
      <Text style={ui.panelLabel}>{p.clips.length > 1 ? `Sonido de la parte ${p.clips.indexOf(c) + 1}` : 'Sonido del video'}</Text>
      <Chips>
        {c.muted ? (
          <Chip label="Devolver sonido" onPress={() => p.onMute(c, false)} />
        ) : (
          <>
            <Chip label="Separar para moverlo aparte" onPress={() => p.onDetach(c)} />
            <Chip label="Quitar sonido" onPress={() => p.onMute(c, true)} />
          </>
        )}
      </Chips>
    </>
  );
}

type PreviewProps = {
  media: Media;
  g: Geom;
  crop: CropRect;
  cropAspect: number | null;
  flipH: boolean;
  flipV: boolean;
  bg: string;
  canvas: boolean;
  canvasEditing: boolean;
  onPlace: (p: Place) => void;
  onCrop: (r: CropRect) => void;
  onTap: () => void;
  engine: Playback;
  clips: Clip[];
  children?: ReactNode;
};

type Geom = { c: CropRect; cw: number; ch: number; rot: number; fwd: number; fhd: number; k2: number; eff: Place; editingCrop: boolean };

function Preview(p: PreviewProps) {
  const { g } = p;
  const shownId = useSyncExternalStore(p.engine.subscribe, p.engine.getShown);
  const shown = p.clips.find((c) => c.id === shownId);
  const views = useSyncExternalStore(p.engine.subscribe, p.engine.getViews);
  const active = useSyncExternalStore(p.engine.subscribe, p.engine.getPlayer);
  const mains = views.filter((v) => !v.uri);
  // Si lo que se ve no es del video del proyecto, da igual cuál quede debajo.
  const front = mains.find((v) => v.p === active) ?? mains[0];
  return (
    <Pressable onPress={g.editingCrop || p.canvasEditing ? undefined : p.onTap} disabled={g.editingCrop || p.canvasEditing}>
      <View style={{ width: g.fwd, height: g.fhd, backgroundColor: p.canvas && p.bg ? p.bg : '#000', overflow: g.editingCrop ? 'visible' : 'hidden' }}>
        <Placer place={g.eff} width={g.fwd} height={g.fhd} enabled={p.canvasEditing} onChange={p.onPlace}>
          <View
            style={{
              width: g.cw * g.k2,
              height: g.ch * g.k2,
              overflow: g.editingCrop ? 'visible' : 'hidden',
              transform: [{ rotate: `${g.rot}deg` }, { scaleX: p.flipH && !g.editingCrop ? -1 : 1 }, { scaleY: p.flipV && !g.editingCrop ? -1 : 1 }],
            }}
          >
            {mains.map((v) => (
              <VideoView
                key={mains.indexOf(v)}
                player={v.p}
                nativeControls={false}
                contentFit="fill"
                surfaceType="textureView"
                style={{
                  position: 'absolute',
                  opacity: v === front ? 1 : 0,
                  left: -g.c.x * p.media.w * g.k2,
                  top: -g.c.y * p.media.h * g.k2,
                  width: p.media.w * g.k2,
                  height: p.media.h * g.k2,
                }}
              />
            ))}
            {g.editingCrop && <CropBox width={p.media.w * g.k2} height={p.media.h * g.k2} rect={p.crop} aspect={p.cropAspect} onChange={p.onCrop} />}
          </View>
        </Placer>
        {/* Otro video o una imagen: tapan todo el lienzo. Los videos siempre están montados
            (si no, arrancan antes de tener dónde pintarse y se ven negros). */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: !g.editingCrop && shown && shown.kind !== 'main' ? 1 : 0 }]}>
          {shown?.kind === 'image' && <Image source={{ uri: shown.uri }} style={{ width: g.fwd, height: g.fhd }} resizeMode="contain" fadeDuration={0} />}
          {views.filter((v) => v.uri).map((v, i) => (
            <VideoView
              key={`${v.uri}${i}`}
              player={v.p}
              nativeControls={false}
              contentFit="contain"
              surfaceType="textureView"
              style={{ position: 'absolute', width: g.fwd, height: g.fhd, opacity: shown?.kind === 'video' && v.p === active ? 1 : 0 }}
            />
          ))}
        </View>
        {!g.editingCrop && p.children}
      </View>
    </Pressable>
  );
}

export default function VideoEditor({ project, onBack, onOpenResult }: { project: Project; onBack: () => void; onOpenResult: OpenResult }) {
  // La copia propia del archivo llega un poco después: aquí se sigue con el que se abrió.
  const [file] = useState(project.file);
  const [e] = useState(() => closeGaps(project.edits));
  const player = useVideoPlayer(file.uri);
  const [engine] = useState(() => new Playback());
  if (!engine.ready) engine.setMain(player);
  useEffect(() => {
    // Fuera de la app no sigue sonando nada.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'background') engine.pause(); });
    return () => {
      sub.remove();
      engine.dispose();
    };
  }, []);

  const [media, setMedia] = useState<Media>({ w: file.width || 1080, h: file.height || 1920, dur: 0, hasAudio: true });
  const [tab, setTab] = useState('trim');
  // Todo arranca como se dejó la última vez.
  const [clips, setClips] = useState<Clip[]>(
    e.clips ?? ((e.parts ?? [{ s: e.start ?? 0, e: e.end ?? 0 }]) as { s: number; e: number }[]).map((x) => ({ id: newId(), kind: 'main' as const, s: x.s, e: x.e }))
  );
  const [audios, setAudios] = useState<AudioClip[]>(e.audios ?? []);
  // Proyectos de antes: la música de fondo pasa a ser un audio que se repite.
  const [oldMusic, setOldMusic] = useState(e.music ?? null);
  const [sel, setSel] = useState<Sel>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const all = total(clips);
  // Hasta saber cuánto dura el video, el final es 0.
  const initEnd = (dur: number) => setClips((cs) => (total(cs) > 0 ? cs : [{ ...cs[0], e: dur }]));
  const [aspectIdx, setAspectIdx] = useState<number>(e.aspectIdx ?? 0);
  const [borders, setBorders] = useState<boolean>(e.borders ?? false);
  const [crop, setCrop] = useState<CropRect>(e.crop ?? FULL);
  const [cropEditing, setCropEditing] = useState(isFull(e.crop ?? FULL) && !e.borders);
  const [applied, setApplied] = useState(false);
  const [rotation, setRotation] = useState<number>(e.rotation ?? 0);
  const [flipH, setFlipH] = useState<boolean>(e.flipH ?? false);
  const [flipV, setFlipV] = useState<boolean>(e.flipV ?? false);
  const [speed, setSpeed] = useState<number>(e.speed ?? 1);
  const [volume, setVolume] = useState<number>(e.volume ?? 1);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [sheet, setSheet] = useState(false);
  const [quality, setQuality] = useState<number>(e.quality ?? 1080);
  const [place, setPlace] = useState<Place | null>(e.place ?? null);
  const [bg, setBg] = useState<string>(e.bg ?? '#000000');
  const [layers, setLayers] = useState<Layer[]>(e.layers ?? []);
  const [brush, setBrush] = useState<Brush>(DEFAULT_BRUSH);
  const selected = sel?.type === 'layer' ? sel.id : null;
  const setSelected = (id: string | null) => setSel(id ? { type: 'layer', id } : null);

  // Guardado automático de todo lo que se hace.
  useEffect(() => {
    const t = setTimeout(
      () => saveEdits(project.id, { clips, audios, music: oldMusic, musicVol: e.musicVol, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, quality, place, bg, layers }),
      400
    );
    return () => clearTimeout(t);
  }, [clips, audios, oldMusic, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, quality, place, bg, layers]);

  // Deshacer / rehacer: todo lo que se edita (menos la calidad al exportar).
  const history = useHistorial(
    project.id,
    { clips, audios, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, place, bg, layers },
    (v) => {
      setClips(v.clips);
      setAudios(v.audios);
      setAspectIdx(v.aspectIdx);
      setBorders(v.borders);
      setCrop(v.crop);
      setRotation(v.rotation);
      setFlipH(v.flipH);
      setFlipV(v.flipV);
      setSpeed(v.speed);
      setVolume(v.volume);
      setPlace(v.place);
      setBg(v.bg);
      setLayers(v.layers);
      setSel((x) => (x && [...v.clips, ...v.audios, ...v.layers].some((y) => y.id === x.id) ? x : null));
    },
    all > 0 && !oldMusic
  );

  // Al salir, la miniatura muestra el inicio del corte.
  const startRef = useRef(0);
  startRef.current = clips.find((x) => x.kind === 'main')?.s ?? 0;
  useEffect(() => () => void refreshThumb(project.id, startRef.current), []);
  const exporter = useExporter(onOpenResult);

  // Datos reales del archivo (tamaño ya girado según los metadatos).
  useEffect(() => {
    Ghost?.getInfo(file.uri)
      .then((i) => {
        setMedia({ w: i.width || 1080, h: i.height || 1920, dur: i.durationMs, hasAudio: i.hasAudio });
        initEnd(i.durationMs);
      })
      .catch(() => {
        const dur = player.duration * 1000;
        if (dur > 0) {
          setMedia((m) => ({ ...m, dur }));
          initEnd(dur);
        }
      });
  }, [file.uri]);

  useEventListener(player, 'sourceLoad', ({ duration }) => {
    // Con el módulo nativo la duración la da getInfo (más exacta).
    if (duration && !Ghost) {
      setMedia((m) => (m.dur ? m : { ...m, dur: duration * 1000 }));
      initEnd(duration * 1000);
    }
  });

  const ready = box.w > 0; // ya hay dónde pintar
  useEffect(() => {
    if (!ready) return;
    engine.update({ clips, audios, speed, volume, mainUri: file.uri, mainDur: media.dur });
  }, [clips, audios, speed, volume, media.dur, ready]);
  useEffect(() => { if (all > 0 && ready) engine.play(); }, [all > 0 && ready]);

  useEffect(() => {
    if (!oldMusic || !all) return;
    const done = (dur: number) => {
      if (dur) setAudios((as) => [...as, { id: newId(), uri: oldMusic.uri, name: oldMusic.name, at: 0, s: 0, e: dur, dur, vol: e.musicVol ?? 0.8, loop: true }]);
      setOldMusic(null);
    };
    if (Ghost) Ghost.getInfo(oldMusic.uri).then((i) => done(i.durationMs), () => done(0));
    else done(0);
  }, [oldMusic, all > 0]);

  const aspect = ASPECTS[aspectIdx].value;
  const r90 = rotation % 180 !== 0;

  const chooseAspect = (i: number, withBorders = borders) => {
    setAspectIdx(i);
    setCropEditing(true);
    setPlace(null);
    const a = ASPECTS[i].value;
    // En modo recorte, el rectángulo se ajusta a la proporción final (teniendo en cuenta el giro).
    if (withBorders) setCrop(FULL);
    else setCrop(fitRect(a ? (r90 ? 1 / a : a) : null, media.w, media.h));
  };

  const rotate = () => {
    const next = (rotation + 90) % 360;
    setRotation(next);
    setPlace(null);
    const a = ASPECTS[aspectIdx].value;
    if (a && !borders) setCrop(fitRect(next % 180 ? 1 / a : a, media.w, media.h));
  };

  const changeTab = (k: string) => {
    // Al entrar a Encuadre: si ya hay un recorte se muestra el resultado; si no, se edita.
    if (k === 'crop') setCropEditing(isFull(crop) && !borders);
    if (k !== 'add' && k !== 'trim' && k !== 'audio') setSel(null);
    setTab(k);
  };

  const confirmCrop = () => {
    setCropEditing(false);
    setApplied(true);
    setTimeout(() => setApplied(false), 1600);
  };

  // Tiempo de las animaciones: el del video exportado (con la velocidad).
  // En pausa siguen moviéndose con el reloj para poder verlas.
  const animClock = () => (engine.playing ? engine.t / 1000 / speed : performance.now() / 1000);

  /** Tocar fuera: suelta lo elegido. Dice si había algo que soltar. */
  const deselect = () => {
    setSel(null);
    return !!sel;
  };

  const togglePlay = () => (engine.playing ? engine.pause() : engine.play());

  // --- Línea de tiempo ---
  const live = useRef({ clips, audios, layers, sel });
  live.current = { clips, audios, layers, sel };
  const apply = (next: { clips?: Clip[]; audios?: AudioClip[]; layers?: Layer[]; sel?: Sel }, t?: number) => {
    const was = live.current;
    if (next.clips) {
      // El sonido separado y lo que va encima siguen a la parte en la que están; la música se queda.
      const to = (t: number) => carry(was.clips, next.clips!, t);
      next.audios ??= was.audios.map((a) => (a.own ? { ...a, at: to(a.at) } : a));
      next.layers ??= was.layers.map((l) => (l.at === undefined ? l : { ...l, at: to(l.at) }));
    }
    live.current = { ...was, ...next };
    if (next.clips) setClips(next.clips);
    if (next.audios) setAudios(next.audios);
    if (next.layers) setLayers(next.layers);
    if (next.sel !== undefined) setSel(next.sel);
    engine.update({ clips: live.current.clips, audios: live.current.audios, speed, volume, mainUri: file.uri, mainDur: media.dur });
    if (t !== undefined) engine.seek(t);
  };
  // Uno a la vez: así varios toques seguidos se suman bien.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = (job: () => Promise<void>) => (queue.current = queue.current.then(job).catch(() => {}));

  const FRAME = 1000 / 30;
  /** El punto de corte a `n` fotogramas de `src` (según los fotogramas reales del archivo). */
  const cutFrom = async (c: Clip, src: number, n: number) => {
    if (isStill(c)) return src + n * FRAME;
    const span = 300 + Math.abs(n) * 70;
    const frames = (await Ghost?.frameTimes?.(c.uri || file.uri, src - span, src + span).catch(() => [])) ?? [];
    return frames.length ? cutNear(cutsOf(frames, limit(c, media.dur)), src, n) : src + n * FRAME;
  };

  const trimClip = (id: string, side: 'start' | 'end', src: number, n: number) =>
    enqueue(async () => {
      const cs = live.current.clips;
      const i = cs.findIndex((x) => x.id === id);
      const c = cs[i];
      if (!c) return;
      let next: Clip;
      if (isStill(c)) {
        const v = src + n * FRAME;
        next = { ...c, e: Math.max(MIN_PART, side === 'start' ? c.e - v : v) };
      } else {
        const to = await cutFrom(c, src, n);
        next = side === 'start' ? { ...c, s: Math.max(0, to) } : { ...c, e: Math.min(limit(c, media.dur), to) };
      }
      if (len(next) < MIN_PART) return engine.seek(engine.t);
      history.mark();
      const at = startOf(cs, i);
      // En el final se ve el último fotograma que queda, no el primero que se quita.
      apply({ clips: cs.map((x) => (x.id === id ? next : x)) }, side === 'start' ? at : at + len(next) - FRAME);
    });

  const setItem = (s: NonNullable<Sel>, at: number, length: number, skip: number) => {
    const { audios, layers } = live.current;
    if (s.type === 'audio') {
      apply({
        audios: audios.map((a) => {
          if (a.id !== s.id) return a;
          const rate = a.own ? 1 : 1 / speed;
          const s0 = Math.max(0, a.s + skip * rate);
          return { ...a, at: Math.max(0, at), s: a.loop ? a.s : s0, e: a.loop ? a.e : Math.min(a.dur, s0 + length * rate) };
        }),
      });
    } else apply({ layers: layers.map((l) => (l.id === s.id ? { ...l, at: Math.max(0, at), len: length } : l)) });
  };

  const nudge = (what: Target, n: number): Promise<unknown> => {
    engine.pause();
    const { sel, clips: cs, audios, layers } = live.current;
    if (what === 'line' || !sel) {
      return enqueue(async () => {
        const cs = live.current.clips;
        const { i, off } = clipAt(cs, engine.t);
        const to = await cutFrom(cs[i], cs[i].s + off, n);
        engine.seek(Math.min(startOf(cs, i) + to - cs[i].s, total(cs) - 1));
      });
    }
    if (sel.type === 'clip') {
      const c = cs.find((x) => x.id === sel.id);
      return c ? trimClip(c.id, what, what === 'start' ? c.s : c.e, n) : Promise.resolve();
    }
    history.mark();
    const a = audios.find((x) => x.id === sel.id);
    const l = layers.find((x) => x.id === sel.id);
    const at = a?.at ?? l?.at ?? 0;
    const length = a ? audioLen(a, speed, all) : l?.len ?? all;
    if (what === 'start') setItem(sel, at + n * FRAME, length, 0);
    else setItem(sel, at, Math.max(MIN_PART, length + n * FRAME), 0);
    return Promise.resolve();
  };

  const divide = () =>
    enqueue(async () => {
      const { clips: cs, audios, sel } = live.current;
      if (sel?.type === 'audio') {
        const r = splitAudio(audios, sel.id, engine.t, speed, total(cs));
        if (r) { history.mark(); apply({ audios: r.audios, sel: { type: 'audio', id: r.id } }); }
        return;
      }
      const { i, off } = clipAt(cs, engine.t);
      const t = startOf(cs, i) + (await cutFrom(cs[i], cs[i].s + off, 0)) - cs[i].s;
      const r = splitClips(cs, t);
      if (!r) return;
      history.mark();
      apply({ clips: r.clips, sel: { type: 'clip', id: r.id } }, t);
    });

  const remove = () => {
    if (!sel) return;
    if (sel.type === 'audio') return apply({ audios: audios.filter((a) => a.id !== sel.id), sel: null });
    if (sel.type === 'layer') return apply({ layers: layers.filter((l) => l.id !== sel.id), sel: null });
    const i = clips.findIndex((x) => x.id === sel.id);
    const next = removeClip(clips, sel.id);
    // La línea queda en la unión (si era la última parte, en el final de lo que queda).
    apply({ clips: next, sel: null }, Math.min(startOf(next, i), total(next) - FRAME));
  };

  /** El sonido de la pieza pasa a ser un audio aparte, que se puede mover. */
  const detach = (x: Clip) => {
    const i = clips.indexOf(x);
    const id = newId();
    apply({
      clips: clips.map((y) => (y === x ? { ...x, muted: true } : y)),
      audios: [...audios, { id, uri: x.uri ?? '', name: 'Sonido del video', at: startOf(clips, i), s: x.s, e: x.e, dur: limit(x, media.dur), vol: volume || 1, own: true }],
      sel: { type: 'audio', id },
    });
    setTab('trim'); // ahí se ve y se mueve
  };

  const patchAudio = (id: string, v: Partial<AudioClip>) => apply({ audios: audios.map((a) => (a.id === id ? { ...a, ...v } : a)) });
  const nextVolume = (v: number) => VOLUMES[(VOLUMES.findIndex((x) => x >= v - 0.01) + 1) % VOLUMES.length];

  // --- Añadir archivos ---
  const importing_ = async (job: () => Promise<void>) => {
    setAdding(false);
    engine.pause();
    try {
      await job();
    } catch (err: any) {
      Alert.alert('No se pudo añadir', String(err?.message ?? err));
    } finally {
      setImporting(false);
    }
  };

  const addMedia = () =>
    importing_(async () => {
      const f = await pickMedia();
      if (!f) return;
      setImporting(true);
      let clip: Clip;
      if (f.video) {
        const uri = await addAsset(project.id, f.uri);
        const info = await Ghost!.getInfo(uri);
        if (!info.hasVideo || !info.durationMs) throw new Error('Ese video no se puede leer');
        clip = { id: newId(), kind: 'video', uri, s: 0, e: info.durationMs, dur: info.durationMs, hasAudio: info.hasAudio };
      } else {
        const im = await normalizeImage(f.uri);
        clip = { id: newId(), kind: 'image', uri: await addAsset(project.id, im.uri), s: 0, e: IMAGE_MS };
      }
      const { clips: cs } = live.current;
      // Entra en el corte más cercano a la línea.
      const next = insertClip(cs, clip, dropAt(cs, engine.t));
      history.mark();
      apply({ clips: next, sel: { type: 'clip', id: clip.id } }, startOf(next, next.findIndex((x) => x.id === clip.id)));
    });

  const addOverlay = (whole: boolean) =>
    importing_(async () => {
      const f = await pickImage();
      if (!f) return;
      setImporting(true);
      const im = await normalizeImage(f.uri);
      const l = imageLayer(await addAsset(project.id, im.uri), im.w, im.h, (1000 * fh) / fw);
      // Desde la línea de tiempo entra donde está la línea; desde Añadir, en todo el video.
      const at = Math.min(engine.t, Math.max(0, total(live.current.clips) - 1000));
      if (!whole) Object.assign(l, { at, len: Math.min(IMAGE_MS, total(live.current.clips) - at) });
      history.mark();
      apply({ layers: [...live.current.layers, l], sel: { type: 'layer', id: l.id } });
    });

  const addAudio = () =>
    importing_(async () => {
      const f = await pickAudio();
      if (!f) return;
      setImporting(true);
      const uri = await addAsset(project.id, f.uri);
      const info = await Ghost!.getInfo(uri);
      if (!info.hasAudio || !info.durationMs) throw new Error('Ese audio no se puede leer');
      const id = newId();
      const at = engine.t >= total(live.current.clips) - MIN_PART ? 0 : engine.t;
      history.mark();
      apply({ audios: [...live.current.audios, { id, uri, name: f.name, at, s: 0, e: info.durationMs, dur: info.durationMs, vol: 1 }], sel: { type: 'audio', id } });
    });

  const doExport = async (audioOnly: boolean) => {
    setSheet(false);
    engine.suspend();
    await exporter.run({
      uri: file.uri,
      crop: borders ? null : crop,
      aspect: borders && aspect ? aspect : 0,
      rotation,
      flipH,
      flipV,
      speed,
      volume,
      mute: volume === 0,
      audioOnly,
      maxShortSide: quality,
      place: borders ? g.eff : null,
      bg: borders ? bg : '',
      clips: clipsForExport(clips, media.dur),
      audios: audiosForExport(audios, file.uri, speed, all),
      layers: layersForExport(layers, speed),
      output: outPath(audioOnly ? 'm4a' : 'mp4'),
    });
    engine.seek(engine.t);
  };
  const selAudio = audios.find((a) => a.id === sel?.id);

  const editingCrop = tab === 'crop' && !borders && cropEditing;
  const canvasEditing = tab === 'crop' && borders && cropEditing;

  // Geometría: contenido (recortado y girado) -> lienzo -> pantalla.
  const c = editingCrop || borders ? FULL : crop;
  const cw = media.w * c.w;
  const ch = media.h * c.h;
  const rot = editingCrop ? 0 : rotation;
  const ow = rot % 180 ? ch : cw;
  const oh = rot % 180 ? cw : ch;
  let fw = ow;
  let fh = oh;
  if (borders && aspect && !editingCrop) {
    if (ow / oh > aspect) fh = ow / aspect;
    else fw = oh * aspect;
  }
  const fit = fitPlace(ow / oh, fw / fh);
  const eff = borders && !editingCrop ? place ?? fit : FULL_PLACE;
  const zoom = eff.w / fit.w;
  const margin = editingCrop ? CROP_MARGIN * 2 : 0;
  const k = box.w ? Math.min((box.w - margin) / fw, (box.h - margin) / fh) : 0;
  const g: Geom = { c, cw, ch, rot, fwd: fw * k, fhd: fh * k, k2: (eff.w * fw * k) / ow, eff, editingCrop };

  return (
    <View style={{ flex: 1 }} {...history.touch}>
      <Header title="Video" onBack={onBack} right={<Btn primary label="Exportar" onPress={() => setSheet(true)} />} />

      <Pressable style={st.stage} onPress={deselect} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 24 })}>
        {k > 0 && (
          <Preview
            media={media}
            g={g}
            crop={crop}
            cropAspect={aspect ? (r90 ? 1 / aspect : aspect) : null}
            flipH={flipH}
            flipV={flipV}
            bg={bg}
            canvas={borders}
            canvasEditing={canvasEditing}
            onPlace={setPlace}
            onCrop={setCrop}
            engine={engine}
            clips={clips}
            onTap={() => { if (!deselect()) togglePlay(); }}
          >
            <LayerCanvas
              layers={layers}
              width={g.fwd}
              height={g.fhd}
              interactive={tab === 'add' || (tab === 'trim' && !!selected)}
              selected={selected}
              onSelect={setSelected}
              onChange={(l) => setLayers((ls) => ls.map((x) => (x.id === l.id ? l : x)))}
              onDelete={(id) => { setLayers((ls) => ls.filter((x) => x.id !== id)); setSelected(null); }}
              clock={animClock}
              time={engine.getT}
            />
            {tab === 'draw' && <DrawPad width={g.fwd} height={g.fhd} brush={brush} layers={layers} onLayers={setLayers} time={engine.getT} />}
          </Preview>
        )}
        {applied && (
          <View style={st.applied} pointerEvents="none">
            <Icon name="check" size={18} color={C.onAccent} />
            <Text style={st.appliedText}>Recorte aplicado</Text>
          </View>
        )}
      </Pressable>

      <PlayBar engine={engine} clips={clips} speed={speed} history={history} onOutside={deselect} />

      <View style={st.panel}>
        {tab === 'trim' && (
          <View style={{ gap: 10 }}>
            <Timeline
              engine={engine}
              clips={clips}
              audios={audios}
              layers={layers}
              speed={speed}
              mainUri={file.uri}
              mainDur={media.dur}
              sel={sel}
              onSel={setSel}
              onMoveClip={(id, d) => {
                const next = moveClip(clips, id, d);
                history.mark();
                apply({ clips: next, sel: { type: 'clip', id } }, startOf(next, next.findIndex((x) => x.id === id)));
              }}
              onTrimClip={(id, side, src) => void trimClip(id, side, src, 0)}
              onItem={(s, at, length, skip) => { history.mark(); setItem(s, at, length, skip); }}
            />
            <TrimTools
              engine={engine}
              clips={clips}
              audios={audios}
              layers={layers}
              sel={sel}
              speed={speed}
              nudge={nudge}
              onDivide={divide}
              onRemove={remove}
              onAdd={() => setAdding(true)}
              onVolume={() => selAudio && patchAudio(selAudio.id, { vol: nextVolume(selAudio.vol) })}
            />
          </View>
        )}

        {tab === 'crop' &&
          (editingCrop || (borders && cropEditing) ? (
            <View style={{ gap: 12 }}>
              <Chips>
                {ASPECTS.map((a, i) => (
                  <Chip key={a.label} label={a.label} active={i === aspectIdx} onPress={() => chooseAspect(i)} />
                ))}
              </Chips>
              <Chips>
                <Chip label="Recortar" active={!borders} onPress={() => { setBorders(false); chooseAspect(aspectIdx, false); }} />
                <Chip label="Ampliar lienzo" active={borders} onPress={() => { setBorders(true); chooseAspect(aspectIdx, true); }} />
                <Chip label="Restablecer" onPress={() => { setBorders(false); setAspectIdx(0); setCrop(FULL); setPlace(null); }} />
              </Chips>
              {borders && (
                <Chips>
                  {ZOOMS.map((z) => (
                    <Chip key={z} label={`${z * 100}%`} active={Math.abs(zoom - z) < 0.01} onPress={() => setPlace(fitPlace(ow / oh, fw / fh, z, { x: eff.x + eff.w / 2, y: eff.y + eff.h / 2 }))} />
                  ))}
                  <Chip label="Centrar" onPress={() => setPlace(fitPlace(ow / oh, fw / fh, zoom))} />
                  {BGS.map((b) => (
                    <Chip key={b.label} label={b.label} active={b.v === bg} onPress={() => setBg(b.v)} />
                  ))}
                </Chips>
              )}
              <View style={st.row}>
                {borders && <Text style={{ color: C.dim, alignSelf: 'center' }}>Arrastra el video para moverlo</Text>}
                <Btn primary label="Confirmar" icon="check" onPress={confirmCrop} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12, alignItems: 'center' }}>
              <Text style={{ color: C.dim }}>
                {isFull(crop) && !borders ? 'Sin recorte' : `Encuadre aplicado · ${ASPECTS[aspectIdx].label}${borders ? ' · lienzo' : ''}`}
              </Text>
              <View style={st.row}>
                <Btn primary label="Editar recorte" icon="crop" onPress={() => setCropEditing(true)} />
                {(!isFull(crop) || borders) && (
                  <Btn label="Quitar" icon="close" onPress={() => { setBorders(false); setAspectIdx(0); setCrop(FULL); setPlace(null); setCropEditing(true); }} />
                )}
              </View>
            </View>
          ))}

        {tab === 'add' && <LayerPanel layers={layers} selected={selected} frameH={(1000 * fh) / fw} onLayers={setLayers} onSelect={setSelected} onImage={() => addOverlay(true)} animations />}

        {tab === 'draw' && <DrawPanel brush={brush} onBrush={setBrush} layers={layers} onLayers={setLayers} />}

        {tab === 'rotate' && (
          <View style={st.row}>
            <Btn label="Girar 90°" icon="rotate" onPress={rotate} />
            <Btn label="Espejo" icon="flipH" onPress={() => setFlipH(!flipH)} />
            <Btn label="Voltear" icon="flipV" onPress={() => setFlipV(!flipV)} />
          </View>
        )}

        {tab === 'speed' && (
          <Chips>
            {SPEEDS.map((v) => (
              <Chip key={v} label={`${v}x`} active={v === speed} onPress={() => setSpeed(v)} />
            ))}
          </Chips>
        )}

        {tab === 'audio' && (
          <View style={{ gap: 10 }}>
            <Text style={ui.panelLabel}>Volumen del video</Text>
            <Chips>
              {VOLUMES.map((v) => (
                <Chip key={v} label={v === 0 ? 'Silencio' : `${v * 100}%`} active={v === volume} onPress={() => setVolume(v)} />
              ))}
            </Chips>
            <SoundOf engine={engine} clips={clips} sel={sel} hasAudio={media.hasAudio} onDetach={detach} onMute={(x, muted) => apply({ clips: clips.map((y) => (y === x ? { ...x, muted } : y)) })} />
            <Text style={ui.panelLabel}>Audios añadidos</Text>
            <Chips>
              <Chip label="+ Añadir audio" onPress={addAudio} />
              {audios.map((a) => (
                <Chip key={a.id} label={a.name.slice(0, 18)} active={a.id === sel?.id} onPress={() => setSel(a.id === sel?.id ? null : { type: 'audio', id: a.id })} />
              ))}
            </Chips>
            {selAudio && (
              <Chips>
                {!selAudio.own && <Chip label="Repetir" active={!!selAudio.loop} onPress={() => patchAudio(selAudio.id, { loop: !selAudio.loop })} />}
                {VOLUMES.map((v) => (
                  <Chip key={v} label={v === 0 ? 'Silencio' : `${v * 100}%`} active={v === selAudio.vol} onPress={() => patchAudio(selAudio.id, { vol: v })} />
                ))}
                <Chip label="Quitar" onPress={remove} />
              </Chips>
            )}
          </View>
        )}
      </View>

      <Tabs tabs={TABS} value={tab} onChange={changeTab} />

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)} statusBarTranslucent>
        <Pressable style={st.sheetBg} onPress={() => setSheet(false)}>
          <Pressable style={st.sheet} onPress={() => {}}>
            <Text style={st.sheetTitle}>Exportar</Text>
            <Text style={ui.panelLabel}>Calidad</Text>
            <Chips>
              {QUALITIES.map((q) => (
                <Chip key={q.v} label={q.label} active={q.v === quality} onPress={() => setQuality(q.v)} />
              ))}
            </Chips>
            <View style={{ gap: 10, paddingHorizontal: 16, marginTop: 8 }}>
              <Btn primary label="Guardar video" icon="save" onPress={() => doExport(false)} />
              {(media.hasAudio || audios.length > 0) && <Btn label="Solo el audio (.m4a)" icon="audio" onPress={() => doExport(true)} />}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={adding} transparent animationType="slide" onRequestClose={() => setAdding(false)} statusBarTranslucent>
        <Pressable style={st.sheetBg} onPress={() => setAdding(false)}>
          <Pressable style={st.sheet} onPress={() => {}}>
            <Text style={st.sheetTitle}>Añadir</Text>
            <View style={{ gap: 10, paddingHorizontal: 16 }}>
              <Btn label="Imagen o video en la pista" icon="video" onPress={addMedia} />
              <Btn label="Imagen por encima" icon="layers" onPress={() => addOverlay(false)} />
              <Btn label="Audio o música" icon="music" onPress={addAudio} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      {importing && (
        <View style={st.importing}>
          <ActivityIndicator color={C.accent} size="large" />
        </View>
      )}

      {exporter.ui}
    </View>
  );
}

const st = StyleSheet.create({
  undo: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', gap: 4 },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  side: { width: 88, flexDirection: 'row', gap: 4 },
  tool: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  vol: { color: C.dim, fontSize: 10, fontVariant: ['tabular-nums'] },
  importing: { ...StyleSheet.absoluteFill, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
  fineAt: { width: 76, alignItems: 'center' },
  fineText: { color: C.text, fontWeight: '700', fontVariant: ['tabular-nums'] },
  fineHint: { color: C.dim, fontSize: 11 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
  applied: { position: 'absolute', top: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20 },
  appliedText: { color: C.onAccent, fontWeight: '700' },
  playBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.bg },
  playBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  clock: { color: C.dim, fontVariant: ['tabular-nums'], fontSize: 13 },
  panel: { minHeight: 140, justifyContent: 'center', paddingVertical: 12, backgroundColor: C.bg },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap', paddingHorizontal: 16 },
  sheetBg: { flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.panel, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingVertical: 20, paddingBottom: 40, gap: 10 },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700', paddingHorizontal: 16, marginBottom: 6 },
});
