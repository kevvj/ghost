import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ghost } from '../../modules/ghost-native/src';
import { Icon } from '../components/Icon';
import TrimBar from '../components/TrimBar';
import { Btn, Chip, Chips, Header, s as ui } from '../components/ui';
import { outPath } from '../media';
import { Project, saveEdits } from '../projects';
import { C } from '../theme';
import { OpenResult, useExporter } from '../useExporter';

const VOLUMES = [0.5, 1, 1.5, 2, 3];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function AudioEditor({ project, onBack, onOpenResult }: { project: Project; onBack: () => void; onOpenResult: OpenResult }) {
  const file = project.file;
  const e = project.edits;
  const player = useAudioPlayer(file.uri, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const [dur, setDur] = useState(0);
  const [start, setStart] = useState<number>(e.start ?? 0);
  const [end, setEnd] = useState<number>(e.end ?? 0);
  const [volume, setVolume] = useState<number>(e.volume ?? 1);
  const [speed, setSpeed] = useState<number>(e.speed ?? 1);

  useEffect(() => {
    const t = setTimeout(() => saveEdits(project.id, { start, end, volume, speed }), 400);
    return () => clearTimeout(t);
  }, [start, end, volume, speed]);
  const exporter = useExporter(onOpenResult);

  useEffect(() => {
    Ghost?.getInfo(file.uri).then((i) => { setDur(i.durationMs); setEnd((x) => x || i.durationMs); }).catch(() => {});
  }, [file.uri]);

  useEffect(() => {
    if (!dur && status.duration) { setDur(status.duration * 1000); setEnd((x) => x || status.duration * 1000); }
    const ms = status.currentTime * 1000;
    if (status.playing && end > 0 && ms >= end - 40) player.seekTo(start / 1000);
  }, [status.currentTime, status.duration]);

  useEffect(() => {
    player.volume = Math.min(1, volume);
    Ghost?.setPreviewGain?.(player, volume).catch(() => {});
    player.setPlaybackRate(speed);
  }, [volume, speed]);

  const save = () => {
    player.pause();
    exporter.run({
      uri: file.uri,
      output: outPath('m4a'),
      startMs: start,
      endMs: end >= dur - 1 ? -1 : end,
      volume,
      speed,
      audioOnly: true,
    });
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Audio" onBack={onBack} right={<Btn primary label="Guardar" onPress={save} />} />
      <View style={st.stage}>
        <Text style={st.name} numberOfLines={2}>{file.name}</Text>
        <Pressable style={st.play} onPress={() => (status.playing ? player.pause() : player.play())}>
          <Icon name={status.playing ? 'pause' : 'play'} size={34} color={C.onAccent} />
        </Pressable>
      </View>
      <View style={{ gap: 14, paddingBottom: 30 }}>
        <TrimBar
          durationMs={dur}
          start={start}
          end={end}
          position={status.currentTime * 1000}
          onChange={(a, b) => { setStart(a); setEnd(b); }}
          onSeek={(ms) => player.seekTo(ms / 1000)}
        />
        <Text style={ui.panelLabel}>Volumen</Text>
        <Chips>
          {VOLUMES.map((v) => <Chip key={v} label={`${v * 100}%`} active={v === volume} onPress={() => setVolume(v)} />)}
        </Chips>
        <Text style={ui.panelLabel}>Velocidad</Text>
        <Chips>
          {SPEEDS.map((v) => <Chip key={v} label={`${v}x`} active={v === speed} onPress={() => setSpeed(v)} />)}
        </Chips>
      </View>
      {exporter.ui}
    </View>
  );
}

const st = StyleSheet.create({
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28, padding: 24 },
  name: { color: C.text, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  play: { width: 84, height: 84, borderRadius: 42, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
});
