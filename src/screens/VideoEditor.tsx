import { useEvent, useEventListener } from 'expo';
import { useAudioPlayer } from 'expo-audio';
import { useVideoPlayer, VideoPlayer, VideoView } from 'expo-video';
import { memo, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CropRect, Ghost } from '../../modules/ghost-native/src';
import CropBox, { CROP_MARGIN, fitRect } from '../components/CropBox';
import { Icon } from '../components/Icon';
import TrimBar from '../components/TrimBar';
import { Btn, Chip, Chips, Header, s as ui, Tabs } from '../components/ui';
import { outPath, Picked, pickAudio } from '../media';
import { Project, refreshThumb, saveEdits } from '../projects';
import { ASPECTS, C, fmtTime } from '../theme';
import { useExporter } from '../useExporter';

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const isFull = (c: CropRect) => c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const VOLUMES = [0, 0.5, 1, 1.5, 2];
const QUALITIES = [
  { label: '720p', v: 720 },
  { label: '1080p', v: 1080 },
  { label: 'Original', v: 0 },
];

const TABS = [
  { key: 'trim', label: 'Cortar', icon: 'trim' },
  { key: 'crop', label: 'Encuadre', icon: 'crop' },
  { key: 'rotate', label: 'Girar', icon: 'rotate' },
  { key: 'speed', label: 'Velocidad', icon: 'speed' },
  { key: 'audio', label: 'Audio', icon: 'volume' },
];

type Media = { w: number; h: number; dur: number; hasAudio: boolean };

/** Reproduce en bucle solo la parte elegida. No guarda estado: no redibuja nada. */
function LoopGuard({ player, start, end }: { player: VideoPlayer; start: number; end: number }) {
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const ms = currentTime * 1000;
    if (end > 0 && player.playing && (ms >= end - 40 || ms < start - 200)) player.currentTime = start / 1000;
  });
  return null;
}

/** Posición actual: solo la usan los componentes que la muestran. */
function usePosition(player: VideoPlayer) {
  const [pos, setPos] = useState(0);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => setPos(currentTime * 1000));
  return pos;
}

function PlayBar({ player, playing, start, end }: { player: VideoPlayer; playing: boolean; start: number; end: number }) {
  const pos = usePosition(player);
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
        {fmtTime(Math.max(0, pos - start))} / {fmtTime(end - start)}
      </Text>
    </View>
  );
}

function TrimPanel(props: { player: VideoPlayer; dur: number; start: number; end: number; onChange: (a: number, b: number) => void }) {
  const pos = usePosition(props.player);
  return (
    <TrimBar
      durationMs={props.dur}
      start={props.start}
      end={props.end}
      position={pos}
      onChange={props.onChange}
      onSeek={(ms) => (props.player.currentTime = ms / 1000)}
    />
  );
}

type PreviewProps = {
  player: VideoPlayer;
  box: { w: number; h: number };
  media: Media;
  crop: CropRect;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  borders: boolean;
  aspect: number | null;
  editingCrop: boolean;
  onCrop: (r: CropRect) => void;
  onTap: () => void;
};

const Preview = memo(function Preview(p: PreviewProps) {
  // En modo recorte se deja margen para que las agarraderas se puedan tocar bien.
  const margin = p.editingCrop ? CROP_MARGIN * 2 : 0;
  const c = p.editingCrop ? FULL : p.crop;
  const cw = p.media.w * c.w;
  const ch = p.media.h * c.h;
  const rot = p.editingCrop ? 0 : p.rotation;
  const turned = rot % 180 !== 0;
  const ow = turned ? ch : cw;
  const oh = turned ? cw : ch;
  let fw = ow;
  let fh = oh;
  if (p.borders && p.aspect && !p.editingCrop) {
    if (ow / oh > p.aspect) fh = ow / p.aspect;
    else fw = oh * p.aspect;
  }
  const k = Math.min((p.box.w - margin) / fw, (p.box.h - margin) / fh);
  if (!(k > 0)) return null;
  const r90 = p.rotation % 180 !== 0;

  return (
    <Pressable onPress={p.editingCrop ? undefined : p.onTap} disabled={p.editingCrop}>
      <View style={{ width: fw * k, height: fh * k, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: cw * k,
            height: ch * k,
            overflow: p.editingCrop ? 'visible' : 'hidden',
            transform: [{ rotate: `${rot}deg` }, { scaleX: p.flipH && !p.editingCrop ? -1 : 1 }, { scaleY: p.flipV && !p.editingCrop ? -1 : 1 }],
          }}
        >
          <VideoView
            player={p.player}
            nativeControls={false}
            contentFit="fill"
            surfaceType="textureView"
            style={{
              position: 'absolute',
              left: -c.x * p.media.w * k,
              top: -c.y * p.media.h * k,
              width: p.media.w * k,
              height: p.media.h * k,
            }}
          />
          {p.editingCrop && (
            <CropBox
              width={p.media.w * k}
              height={p.media.h * k}
              rect={p.crop}
              aspect={p.aspect ? (r90 ? 1 / p.aspect : p.aspect) : null}
              onChange={p.onCrop}
            />
          )}
        </View>
      </View>
    </Pressable>
  );
});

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
  const [start, setStart] = useState<number>(e.start ?? 0);
  const [end, setEnd] = useState<number>(e.end ?? 0);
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

  // Guardado automático de todo lo que se hace.
  useEffect(() => {
    const t = setTimeout(
      () => saveEdits(project.id, { start, end, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, music, musicVol, quality }),
      400
    );
    return () => clearTimeout(t);
  }, [start, end, aspectIdx, borders, crop, rotation, flipH, flipV, speed, volume, music, musicVol, quality]);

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
        setEnd((x) => x || i.durationMs);
      })
      .catch(() => {});
  }, [file.uri]);

  useEventListener(player, 'sourceLoad', ({ duration }) => {
    if (duration) {
      setMedia((m) => (m.dur ? m : { ...m, dur: duration * 1000 }));
      setEnd((e) => e || duration * 1000);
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
    const a = ASPECTS[i].value;
    // En modo recorte, el rectángulo se ajusta a la proporción final (teniendo en cuenta el giro).
    if (withBorders) setCrop(FULL);
    else setCrop(fitRect(a ? (r90 ? 1 / a : a) : null, media.w, media.h));
  };

  const rotate = () => {
    const next = (rotation + 90) % 360;
    setRotation(next);
    const a = ASPECTS[aspectIdx].value;
    if (a && !borders) setCrop(fitRect(next % 180 ? 1 / a : a, media.w, media.h));
  };

  const changeTab = (k: string) => {
    // Al entrar a Encuadre: si ya hay un recorte se muestra el resultado; si no, se edita.
    if (k === 'crop') setCropEditing(isFull(crop) && !borders);
    setTab(k);
  };

  const confirmCrop = () => {
    setCropEditing(false);
    setApplied(true);
    setTimeout(() => setApplied(false), 1600);
  };

  const togglePlay = () => (player.playing ? player.pause() : player.play());

  const doExport = (audioOnly: boolean) => {
    setSheet(false);
    player.pause();
    exporter.run({
      uri: file.uri,
      output: outPath(audioOnly ? 'm4a' : 'mp4'),
      startMs: start,
      endMs: end >= media.dur - 50 ? -1 : end,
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
    });
  };

  const editingCrop = tab === 'crop' && !borders && cropEditing;

  return (
    <View style={{ flex: 1 }}>
      <LoopGuard player={player} start={start} end={end} />
      <Header title="Video" onBack={onBack} right={<Btn primary label="Exportar" onPress={() => setSheet(true)} />} />

      <View style={st.stage} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 24 })}>
        {box.w > 0 && (
          <Preview
            player={player}
            box={box}
            media={media}
            crop={crop}
            rotation={rotation}
            flipH={flipH}
            flipV={flipV}
            borders={borders}
            aspect={aspect}
            editingCrop={editingCrop}
            onCrop={setCrop}
            onTap={togglePlay}
          />
        )}
        {applied && (
          <View style={st.applied} pointerEvents="none">
            <Icon name="check" size={18} color={C.onAccent} />
            <Text style={st.appliedText}>Recorte aplicado</Text>
          </View>
        )}
      </View>

      <PlayBar player={player} playing={isPlaying} start={start} end={end} />

      <View style={st.panel}>
        {tab === 'trim' && (
          <TrimPanel
            player={player}
            dur={media.dur}
            start={start}
            end={end}
            onChange={(a, b) => {
              setStart(a);
              setEnd(b);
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
                <Chip label="Con bordes" active={borders} onPress={() => { setBorders(true); chooseAspect(aspectIdx, true); }} />
                <Chip label="Restablecer" onPress={() => { setBorders(false); setAspectIdx(0); setCrop(FULL); }} />
              </Chips>
              <View style={st.row}>
                <Btn primary label="Confirmar" icon="check" onPress={confirmCrop} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 12, alignItems: 'center' }}>
              <Text style={{ color: C.dim }}>
                {isFull(crop) && !borders ? 'Sin recorte' : `Encuadre aplicado · ${ASPECTS[aspectIdx].label}${borders ? ' con bordes' : ''}`}
              </Text>
              <View style={st.row}>
                <Btn primary label="Editar recorte" icon="crop" onPress={() => setCropEditing(true)} />
                {(!isFull(crop) || borders) && (
                  <Btn label="Quitar" icon="close" onPress={() => { setBorders(false); setAspectIdx(0); setCrop(FULL); setCropEditing(true); }} />
                )}
              </View>
            </View>
          ))}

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
              <Btn primary label="Guardar video" icon="save" onPress={() => doExport(false)} />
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
