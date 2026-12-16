import { useEvent, useEventListener } from 'expo';
import { useAudioPlayer } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CropRect, Ghost } from '../../modules/ghost-native/src';
import CropBox, { fitRect } from '../components/CropBox';
import { Icon } from '../components/Icon';
import TrimBar from '../components/TrimBar';
import { Btn, Chip, Chips, Header, s as ui, Tabs } from '../components/ui';
import { outPath, Picked, pickAudio } from '../media';
import { ASPECTS, C } from '../theme';
import { useExporter } from '../useExporter';

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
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

export default function VideoEditor({ file, onBack }: { file: Picked; onBack: () => void }) {
  const player = useVideoPlayer(file.uri, (p) => {
    p.timeUpdateEventInterval = 0.1;
    p.play();
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  const [media, setMedia] = useState({ w: file.width || 1080, h: file.height || 1920, dur: 0, hasAudio: true });
  const [tab, setTab] = useState('trim');
  const [pos, setPos] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [borders, setBorders] = useState(false);
  const [crop, setCrop] = useState<CropRect>(FULL);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [music, setMusic] = useState<Picked | null>(null);
  const [musicVol, setMusicVol] = useState(0.8);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [sheet, setSheet] = useState(false);
  const [quality, setQuality] = useState(1080);
  const exporter = useExporter();
  const musicPlayer = useAudioPlayer(music?.uri ?? null);

  // Datos reales del archivo (tamaño ya girado según los metadatos).
  useEffect(() => {
    Ghost?.getInfo(file.uri)
      .then((i) => {
        setMedia({ w: i.width || 1080, h: i.height || 1920, dur: i.durationMs, hasAudio: i.hasAudio });
        setEnd(i.durationMs);
      })
      .catch(() => {});
  }, [file.uri]);

  useEventListener(player, 'sourceLoad', ({ duration }) => {
    if (!media.dur && duration) {
      setMedia((m) => ({ ...m, dur: duration * 1000 }));
      setEnd(duration * 1000);
    }
  });

  // Reproducir en bucle solo la parte elegida.
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const ms = currentTime * 1000;
    setPos(ms);
    if (end > 0 && ms >= end - 40 && player.playing) player.currentTime = start / 1000;
  });

  useEffect(() => {
    player.playbackRate = speed;
    player.volume = Math.min(1, volume);
    player.muted = volume === 0;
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

  const togglePlay = () => (isPlaying ? player.pause() : player.play());
  const seek = (ms: number) => {
    player.currentTime = ms / 1000;
    setPos(ms);
  };

  // ---------- Vista previa ----------
  const preview = useMemo(() => {
    if (!box.w || !box.h) return null;
    const editingCrop = tab === 'crop' && !borders;
    const c = editingCrop ? FULL : crop;
    const cw = media.w * c.w;
    const ch = media.h * c.h;
    const rot = editingCrop ? 0 : rotation;
    const turned = rot % 180 !== 0;
    const ow = turned ? ch : cw;
    const oh = turned ? cw : ch;
    let fw = ow;
    let fh = oh;
    if (borders && aspect) {
      if (ow / oh > aspect) fh = ow / aspect;
      else fw = oh * aspect;
    }
    const k = Math.min(box.w / fw, box.h / fh);
    return { k, c, cw, ch, fw, fh, rot, editingCrop };
  }, [box, tab, borders, crop, media, rotation, aspect]);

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

  return (
    <View style={{ flex: 1 }}>
      <Header title="Video" onBack={onBack} right={<Btn primary label="Exportar" onPress={() => setSheet(true)} />} />

      <View style={st.stage} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 24 })}>
        {preview && (
          <Pressable onPress={preview.editingCrop ? undefined : togglePlay}>
            <View style={{ width: preview.fw * preview.k, height: preview.fh * preview.k, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
              <View
                style={{
                  width: preview.cw * preview.k,
                  height: preview.ch * preview.k,
                  overflow: 'hidden',
                  transform: [{ rotate: `${preview.rot}deg` }, { scaleX: flipH && !preview.editingCrop ? -1 : 1 }, { scaleY: flipV && !preview.editingCrop ? -1 : 1 }],
                }}
              >
                <VideoView
                  player={player}
                  nativeControls={false}
                  contentFit="fill"
                  surfaceType="textureView"
                  style={{
                    position: 'absolute',
                    left: -preview.c.x * media.w * preview.k,
                    top: -preview.c.y * media.h * preview.k,
                    width: media.w * preview.k,
                    height: media.h * preview.k,
                  }}
                />
                {preview.editingCrop && (
                  <CropBox
                    width={media.w * preview.k}
                    height={media.h * preview.k}
                    rect={crop}
                    aspect={aspect ? (r90 ? 1 / aspect : aspect) : null}
                    onChange={setCrop}
                  />
                )}
              </View>
            </View>
          </Pressable>
        )}
        {!isPlaying && tab !== 'crop' && (
          <View style={st.playBadge} pointerEvents="none">
            <Icon name="play" size={28} />
          </View>
        )}
      </View>

      <View style={st.panel}>
        {tab === 'trim' && <TrimBar durationMs={media.dur} start={start} end={end} position={pos} onChange={(a, b) => { setStart(a); setEnd(b); }} onSeek={seek} />}

        {tab === 'crop' && (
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
          </View>
        )}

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

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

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
  playBadge: { position: 'absolute', width: 64, height: 64, borderRadius: 32, backgroundColor: '#0008', alignItems: 'center', justifyContent: 'center' },
  panel: { minHeight: 150, justifyContent: 'center', paddingVertical: 14, backgroundColor: C.bg },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10, flexWrap: 'wrap', paddingHorizontal: 16 },
  sheetBg: { flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.panel, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingVertical: 20, paddingBottom: 40, gap: 10 },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700', paddingHorizontal: 16, marginBottom: 6 },
});
