import { useEvent, useEventListener } from 'expo';
import { useAudioPlayer } from 'expo-audio';
import { useVideoPlayer, VideoPlayer, VideoView } from 'expo-video';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CropRect, Ghost } from '../../modules/ghost-native/src';
import CropBox, { CROP_MARGIN, fitRect } from '../components/CropBox';
import { Placer } from '../components/Frame';
import { Icon } from '../components/Icon';
import LayerCanvas from '../components/LayerCanvas';
import LayerPanel from '../components/LayerPanel';
import { fitPlace, FULL_PLACE, Layer, layersForExport, Place } from '../layers';
import TrimBar from '../components/TrimBar';
import { Btn, Chip, Chips, Header, s as ui, Tabs } from '../components/ui';
import { outPath, Picked, pickAudio } from '../media';
import { cutNear, cutsOf, MIN_PART, Part, partAt, playback, split, toOutput, total } from '../parts';
import { Project, refreshThumb, saveEdits } from '../projects';
import { ASPECTS, C, fmtTime } from '../theme';
import { useExporter } from '../useExporter';

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const isFull = (c: CropRect) => c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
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
  { key: 'rotate', label: 'Girar', icon: 'rotate' },
  { key: 'speed', label: 'Velocidad', icon: 'speed' },
  { key: 'audio', label: 'Audio', icon: 'volume' },
];

type Media = { w: number; h: number; dur: number; hasAudio: boolean };

/** Reproduce en bucle solo lo que queda, saltando lo quitado. No guarda estado: no redibuja nada. */
function LoopGuard({ player, parts, dur }: { player: VideoPlayer; parts: Part[]; dur: number }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useRef({ parts, dur });
  live.current = { parts, dur };
  const check = () => {
    clearTimeout(timer.current);
    if (!player.playing || !live.current.dur) return;
    const { to, left } = playback(live.current.parts, player.currentTime * 1000, live.current.dur);
    if (to !== null) player.currentTime = to / 1000;
    // El aviso llega cada 100 ms: si el corte cae antes del próximo, se espera justo hasta ahí.
    else if (left / player.playbackRate < 150) timer.current = setTimeout(check, Math.max(3, left / player.playbackRate));
  };
  useEventListener(player, 'timeUpdate', check);
  // Hay archivos que duran menos de lo que dicen: si se acaba antes, vuelve al inicio igual.
  useEventListener(player, 'playToEnd', () => {
    player.currentTime = live.current.parts[0].s / 1000;
    player.play();
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return null;
}

/** Posición actual: solo la usan los componentes que la muestran. */
function usePosition(player: VideoPlayer) {
  const [pos, setPos] = useState(0);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => setPos(currentTime * 1000));
  return pos;
}

function PlayBar({ player, playing, parts }: { player: VideoPlayer; playing: boolean; parts: Part[] }) {
  const pos = usePosition(player);
  const start = parts[0].s;
  const end = parts[parts.length - 1].e;
  const toggle = () => {
    if (playing) return player.pause();
    if (pos >= end - 100 || pos < start) player.currentTime = start / 1000;
    player.play();
  };
  return (
    <View style={st.playBar}>
      <Pressable onPress={toggle} hitSlop={14} style={st.playBtn}>
        <Icon name={playing ? 'pause' : 'play'} size={20} color={C.onAccent} />
      </Pressable>
      <Text style={st.clock}>
        {fmtTime(toOutput(parts, pos))} / {fmtTime(total(parts))}
      </Text>
    </View>
  );
}

type Target = 'start' | 'line' | 'end';
const TARGETS: Record<Target, string> = { start: 'Inicio', line: 'Línea', end: 'Final' };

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

function TrimPanel(props: { uri: string; player: VideoPlayer; playing: boolean; dur: number; parts: Part[]; sel: number; onParts: (ps: Part[], sel: number) => void }) {
  const { player, parts, sel, dur, onParts } = props;
  const pos = usePosition(player);
  const [target, setTarget] = useState<Target>('line');
  const edited = parts.length > 1 || parts[0].s > 0 || parts[0].e < dur - 1;
  // Para deshacer: cómo estaba antes de cada cambio. Los toques seguidos al mismo lado cuentan como uno.
  const history = useRef<{ parts: Part[]; sel: number }[]>([]);
  const lastEdit = useRef('');
  const remember = (what: string) => {
    if (what.startsWith('nudge') && what === lastEdit.current) return;
    lastEdit.current = what;
    history.current.push(live.current);
  };
  const live = useRef({ parts, sel });
  live.current = { parts, sel };
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const apply = (ps: Part[], i: number) => {
    live.current = { parts: ps, sel: i };
    onParts(ps, i);
  };
  const seek = (ms: number) => (player.currentTime = ms / 1000);
  // Uno a la vez: así varios toques seguidos se suman bien.
  const enqueue = (job: () => Promise<void>) => (queue.current = queue.current.then(job).catch(() => {}));

  /** Cortes posibles cerca de `ms`, según los fotogramas reales del video. */
  const cutsNear = async (ms: number, span: number) => {
    const frames = (await Ghost?.frameTimes?.(props.uri, ms - span, ms + span).catch(() => [])) ?? [];
    return frames.length ? cutsOf(frames, dur) : null;
  };

  /** Mueve lo elegido `n` fotogramas (0 = pegarlo al más cercano) y muestra el resultado. */
  const nudge = (what: Target, n: number) =>
    enqueue(async () => {
      if (n) player.pause();
      const p = live.current.parts[live.current.sel];
      const from = what === 'start' ? p.s : what === 'end' ? p.e : player.currentTime * 1000;
      const cuts = await cutsNear(from, 300 + Math.abs(n) * 70);
      if (!cuts) return;
      const to = cutNear(cuts, from, n);
      if (what === 'line') return void seek(Math.min(to, cutNear(cuts, dur, -1)));
      const { parts: ps, sel: i } = live.current;
      const min = ps[i - 1]?.e ?? 0;
      const max = ps[i + 1]?.s ?? dur;
      const next = what === 'start' ? { s: to, e: ps[i].e } : { s: ps[i].s, e: to };
      if (next.s < min || next.e > max || next.e - next.s < MIN_PART) return;
      if (n) remember(`nudge-${what}-${i}`);
      apply(ps.map((x, k) => (k === i ? next : x)), i);
      // En el final se ve el último fotograma que queda, no el primero que se quita.
      seek(what === 'start' ? to : cutNear(cuts, to, -1));
    });

  const divide = () =>
    enqueue(async () => {
      const now = player.currentTime * 1000;
      const cuts = await cutsNear(now, 300);
      const ms = cuts ? cutNear(cuts, now) : now;
      const next = split(live.current.parts, ms);
      if (!next) return;
      remember('divide');
      apply(next, partAt(next, ms));
      seek(ms);
      setTarget('line');
    });

  const remove = () => {
    const next = parts.filter((_, i) => i !== sel);
    const n = Math.min(sel, next.length - 1);
    remember('remove');
    apply(next, n);
    seek(next[n].s);
  };

  const undo = () => {
    const same = (a: Part[]) => JSON.stringify(a) === JSON.stringify(live.current.parts);
    lastEdit.current = '';
    let prev = history.current.pop();
    while (prev && same(prev.parts)) prev = history.current.pop();
    // Un proyecto reabierto no trae historial: vuelve al video completo.
    if (!prev) prev = { parts: [{ s: 0, e: dur }], sel: 0 };
    player.pause();
    apply(prev.parts, prev.sel);
  };

  // Mantener presionado: avanza de a 3 fotogramas.
  const holding = useRef<ReturnType<typeof setInterval>>(undefined);
  const busy = useRef(false);
  const hold = (dir: number) => {
    clearInterval(holding.current);
    holding.current = setInterval(() => {
      if (busy.current) return;
      busy.current = true;
      nudge(target, dir * 3).finally(() => (busy.current = false));
    }, 80);
  };
  const release = () => clearInterval(holding.current);
  useEffect(() => release, []);

  // Dividir solo sale en pausa y con la línea en un punto donde se puede.
  const canDivide = !props.playing && split(parts, pos) !== null;

  const at = target === 'start' ? parts[sel].s : target === 'end' ? parts[sel].e : pos;

  return (
    <View style={{ gap: 12 }}>
      <TrimBar
        durationMs={dur}
        start={parts[sel].s}
        end={parts[sel].e}
        parts={parts}
        selected={sel}
        position={pos}
        onChange={(s, e) => apply(parts.map((p, i) => (i === sel ? { s, e } : p)), sel)}
        onSeek={seek}
        onGrab={(side) => {
          player.pause();
          remember('drag');
          setTarget(side);
        }}
        onRelease={(side) => nudge(side, 0)}
        onTap={(ms) => {
          setTarget('line');
          const i = partAt(parts, ms);
          if (i >= 0 && i !== sel) apply(parts, i);
        }}
      />
      <View style={st.tools}>
        <View style={st.side}>
          <Tool icon="undo" label="Deshacer" onPress={undo} disabled={!edited && !history.current.length} />
          {parts.length > 1 && <Tool icon="trash" label="Quitar parte" onPress={remove} />}
        </View>
        {/* Ajuste fino: un fotograma por toque. Tocar el nombre cambia entre inicio, línea y final. */}
        <Tool icon="left" label="Fotograma anterior" onPress={() => nudge(target, -1)} onHold={() => hold(-1)} onHoldEnd={release} />
        <Pressable hitSlop={8} style={st.fineAt} onPress={() => setTarget(target === 'start' ? 'line' : target === 'line' ? 'end' : 'start')}>
          <Text style={st.fineHint}>{TARGETS[target]}</Text>
          <Text style={st.fineText}>{fmtTime(at, 2)}</Text>
        </Pressable>
        <Tool icon="right" label="Fotograma siguiente" onPress={() => nudge(target, 1)} onHold={() => hold(1)} onHoldEnd={release} />
        <View style={[st.side, { justifyContent: 'flex-end' }]}>{canDivide && <Tool icon="cut" label="Dividir" onPress={divide} />}</View>
      </View>
    </View>
  );
}

type PreviewProps = {
  player: VideoPlayer;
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
  children?: ReactNode;
};

type Geom = { c: CropRect; cw: number; ch: number; rot: number; fwd: number; fhd: number; k2: number; eff: Place; editingCrop: boolean };

function Preview(p: PreviewProps) {
  const { g } = p;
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
            <VideoView
              player={p.player}
              nativeControls={false}
              contentFit="fill"
              surfaceType="textureView"
              style={{
                position: 'absolute',
                left: -g.c.x * p.media.w * g.k2,
                top: -g.c.y * p.media.h * g.k2,
                width: p.media.w * g.k2,
                height: p.media.h * g.k2,
              }}
            />
            {g.editingCrop && <CropBox width={p.media.w * g.k2} height={p.media.h * g.k2} rect={p.crop} aspect={p.cropAspect} onChange={p.onCrop} />}
          </View>
        </Placer>
        {!g.editingCrop && p.children}
      </View>
    </Pressable>
  );
}

export default function VideoEditor({ project, onBack }: { project: Project; onBack: () => void }) {
  const file = project.file;
  const e = project.edits;
  const player = useVideoPlayer(file.uri, (p) => {
    p.timeUpdateEventInterval = 0.1;
    if (e.start) p.currentTime = e.start / 1000;
    p.play();
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  const [media, setMedia] = useState<Media>({ w: file.width || 1080, h: file.height || 1920, dur: 0, hasAudio: true });
  const [tab, setTab] = useState('trim');
  // Todo arranca como se dejó la última vez.
  const [parts, setParts] = useState<Part[]>(e.parts ?? [{ s: e.start ?? 0, e: e.end ?? 0 }]);
  const [sel, setSel] = useState(0);
  const start = parts[0].s;
  const end = parts[parts.length - 1].e;
  // Hasta saber cuánto dura el video, el final es 0.
  const initEnd = (dur: number) => setParts((ps) => (ps[ps.length - 1].e ? ps : [{ s: ps[0].s, e: dur }]));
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
  const [music, setMusic] = useState<Picked | null>(e.music ?? null);
  const [musicVol, setMusicVol] = useState<number>(e.musicVol ?? 0.8);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [sheet, setSheet] = useState(false);
  const [quality, setQuality] = useState<number>(e.quality ?? 1080);
  const [place, setPlace] = useState<Place | null>(e.place ?? null);
  const [bg, setBg] = useState<string>(e.bg ?? '#000000');
  const [layers, setLayers] = useState<Layer[]>(e.layers ?? []);
  const [selected, setSelected] = useState<string | null>(null);

  // Guardado automático de todo lo que se hace.
  useEffect(() => {
    const t = setTimeout(
      () => saveEdits(project.id, { parts, start, end, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, music, musicVol, quality, place, bg, layers }),
      400
    );
    return () => clearTimeout(t);
  }, [parts, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, music, musicVol, quality, place, bg, layers]);

  // Al salir, la miniatura muestra el inicio del corte.
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => () => void refreshThumb(project.id, startRef.current), []);
  const exporter = useExporter();
  const musicPlayer = useAudioPlayer(music?.uri ?? null);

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

  useEffect(() => {
    player.playbackRate = speed;
    player.volume = Math.min(1, volume);
    player.muted = volume === 0;
    // Más de 100%: lo sube el módulo nativo (el reproductor solo llega a 1.0).
    Ghost?.setPreviewGain?.(player, volume).catch(() => {});
  }, [speed, volume]);

  useEffect(() => {
    if (!music) return;
    musicPlayer.volume = Math.min(1, musicVol);
    musicPlayer.loop = true;
    if (isPlaying) musicPlayer.play();
    else musicPlayer.pause();
  }, [isPlaying, music, musicVol]);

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
    if (k !== 'add') setSelected(null);
    setTab(k);
  };

  const confirmCrop = () => {
    setCropEditing(false);
    setApplied(true);
    setTimeout(() => setApplied(false), 1600);
  };

  // Tiempo de las animaciones: el del video exportado (desde el inicio del corte, con la velocidad).
  // En pausa siguen moviéndose con el reloj para poder verlas.
  const animClock = () => (player.playing ? toOutput(parts, player.currentTime * 1000) / 1000 / speed : performance.now() / 1000);

  const togglePlay = () => (player.playing ? player.pause() : player.play());

  const doExport = (audioOnly: boolean, separate = false) => {
    setSheet(false);
    player.pause();
    const segments = parts.map((p) => ({ startMs: p.s, endMs: p.e >= media.dur - 1 ? -1 : p.e }));
    const base = {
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
      musicUri: audioOnly ? null : music?.uri ?? null,
      musicVolume: musicVol,
      place: borders ? g.eff : null,
      bg: borders ? bg : '',
      layers: layersForExport(layers),
    };
    if (separate) exporter.runMany(segments.map((x, i) => ({ ...base, segments: [x], output: outPath('mp4').replace(/\.mp4$/, `-${i + 1}.mp4`) })));
    else exporter.run({ ...base, segments, output: outPath(audioOnly ? 'm4a' : 'mp4') });
  };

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
    <View style={{ flex: 1 }}>
      <LoopGuard player={player} parts={parts} dur={media.dur} />
      <Header title="Video" onBack={onBack} right={<Btn primary label="Exportar" onPress={() => setSheet(true)} />} />

      <View style={st.stage} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 24 })}>
        {k > 0 && (
          <Preview
            player={player}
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
            onTap={togglePlay}
          >
            <LayerCanvas
              layers={layers}
              width={g.fwd}
              height={g.fhd}
              interactive={tab === 'add'}
              selected={selected}
              onSelect={setSelected}
              onChange={(l) => setLayers((ls) => ls.map((x) => (x.id === l.id ? l : x)))}
              onDelete={(id) => { setLayers((ls) => ls.filter((x) => x.id !== id)); setSelected(null); }}
              clock={animClock}
            />
          </Preview>
        )}
        {applied && (
          <View style={st.applied} pointerEvents="none">
            <Icon name="check" size={18} color={C.onAccent} />
            <Text style={st.appliedText}>Recorte aplicado</Text>
          </View>
        )}
      </View>

      <PlayBar player={player} playing={isPlaying} parts={parts} />

      <View style={st.panel}>
        {tab === 'trim' && (
          <TrimPanel
            uri={file.uri}
            playing={isPlaying}
            player={player}
            dur={media.dur}
            parts={parts}
            sel={sel}
            onParts={(ps, i) => {
              setParts(ps);
              setSel(i);
            }}
          />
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

        {tab === 'add' && <LayerPanel layers={layers} selected={selected} frameH={(1000 * fh) / fw} onLayers={setLayers} onSelect={setSelected} animations />}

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
            <Text style={ui.panelLabel}>Música</Text>
            <Chips>
              {music ? (
                <>
                  <Chip label={`✕ ${music.name.slice(0, 18)}`} onPress={() => { musicPlayer.pause(); setMusic(null); }} />
                  {[0.3, 0.6, 1].map((v) => (
                    <Chip key={v} label={`${v * 100}%`} active={v === musicVol} onPress={() => setMusicVol(v)} />
                  ))}
                </>
              ) : (
                <Chip label="+ Añadir música" onPress={async () => { const a = await pickAudio(); if (a) setMusic(a); }} />
              )}
            </Chips>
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
              <Btn primary label={parts.length > 1 ? 'Guardar unido en un video' : 'Guardar video'} icon="save" onPress={() => doExport(false)} />
              {parts.length > 1 && <Btn label={`Guardar las ${parts.length} partes por separado`} icon="cut" onPress={() => doExport(false, true)} />}
              {media.hasAudio && <Btn label="Solo el audio (.m4a)" icon="audio" onPress={() => doExport(true)} />}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {exporter.ui}
    </View>
  );
}

const st = StyleSheet.create({
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  side: { width: 88, flexDirection: 'row', gap: 4 },
  tool: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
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
