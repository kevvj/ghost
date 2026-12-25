import { useState } from 'react';
import { Alert, Modal, StyleSheet, Text, View } from 'react-native';
import { ExportOptions, Ghost } from '../modules/ghost-native/src';
import { Icon } from './components/Icon';
import { Btn, ProgressModal } from './components/ui';
import { saveToGallery, share } from './media';
import { C } from './theme';

/** Abre un resultado como proyecto nuevo, sin nada de lo que ya se le aplicó. */
export type OpenResult = (kind: 'video' | 'audio', uri: string) => void;

/** Exporta con el módulo nativo, guarda en la galería y muestra el resultado. */
export function useExporter(onOpenResult?: OpenResult) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState<string | null>(null);

  const finish = async (uri: string) => {
    try {
      await saveToGallery(uri);
    } catch (e: any) {
      Alert.alert('No se guardó en la galería', String(e?.message ?? e));
    }
    setDone(uri);
  };

  const run = (o: ExportOptions) => runNative(() => Ghost!.exportMedia(o));

  /** Trabajo nativo con barra de progreso (video, GIF). */
  const runNative = async (task: () => Promise<string>) => {
    if (!Ghost) return Alert.alert('No disponible', 'Exportar solo funciona en el APK.');
    setProgress(0);
    setBusy(true);
    const sub = Ghost.addListener('onProgress', (e) => setProgress(e.progress));
    try {
      const uri = await task();
      setBusy(false);
      await finish(uri);
    } catch (e: any) {
      setBusy(false);
      const msg = String(e?.message ?? e);
      if (!/Cancelado/.test(msg)) Alert.alert('Error al exportar', msg);
    } finally {
      sub.remove();
    }
  };

  /** Para resultados que no pasan por el módulo nativo (fotos). */
  const runTask = async (task: () => Promise<string>) => {
    setProgress(0.5);
    setBusy(true);
    try {
      const uri = await task();
      setBusy(false);
      await finish(uri);
    } catch (e: any) {
      setBusy(false);
      Alert.alert('Error', String(e?.message ?? e));
    }
  };

  const ui = (
    <>
      <ProgressModal visible={busy} progress={progress} label="Exportando…" onCancel={() => Ghost?.cancel()} />
      <Modal visible={!!done} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setDone(null)}>
        <View style={st.bg}>
          <View style={st.box}>
            <View style={st.ok}>
              <Icon name="check" size={30} color={C.onAccent} />
            </View>
            <Text style={st.title}>Guardado en la galería</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn label="Compartir" icon="share" onPress={() => done && share(done)} />
              <Btn primary label="Listo" onPress={() => setDone(null)} />
            </View>
            {onOpenResult && (
              <Btn
                label="Seguir editando el resultado"
                onPress={() => {
                  if (!done) return;
                  setDone(null);
                  onOpenResult(/\.m4a$/i.test(done) ? 'audio' : 'video', done);
                }}
              />
            )}
          </View>
        </View>
      </Modal>
    </>
  );

  return { run, runNative, runTask, ui };
}

const st = StyleSheet.create({
  bg: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
  box: { width: '80%', backgroundColor: C.panel, borderRadius: 20, padding: 24, alignItems: 'center', gap: 16 },
  ok: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.ok, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
});
