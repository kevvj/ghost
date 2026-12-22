import { useState } from 'react';
import { Alert, Modal, StyleSheet, Text, View } from 'react-native';
import { ExportOptions, Ghost } from '../modules/ghost-native/src';
import { Icon } from './components/Icon';
import { Btn, ProgressModal } from './components/ui';
import { saveToGallery, share } from './media';
import { C } from './theme';

/** Exporta con el módulo nativo, guarda en la galería y muestra el resultado. */
export function useExporter() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const [count, setCount] = useState(1);

  const finish = async (uri: string) => {
    try {
      await saveToGallery(uri);
    } catch (e: any) {
      Alert.alert('No se guardó en la galería', String(e?.message ?? e));
    }
    setCount(1);
    setDone(uri);
  };

  const run = (o: ExportOptions) => runNative(() => Ghost!.exportMedia(o));

  /** Varios archivos, uno tras otro (las partes por separado). */
  const runMany = async (list: ExportOptions[]) => {
    if (!Ghost) return Alert.alert('No disponible', 'Exportar solo funciona en el APK.');
    setProgress(0);
    setBusy(true);
    let i = 0;
    const sub = Ghost.addListener('onProgress', (e) => setProgress(Math.min(1, (i + e.progress) / list.length)));
    try {
      let uri = '';
      for (; i < list.length; i++) {
        uri = await Ghost.exportMedia(list[i]);
        await saveToGallery(uri);
      }
      setCount(list.length);
      setDone(uri);
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      const saved = i ? `\nSe guardaron ${i} de ${list.length} partes.` : '';
      if (!/Cancelado/.test(msg)) Alert.alert('Error al exportar', msg + saved);
      else if (i) Alert.alert('Cancelado', saved.trim());
    } finally {
      setBusy(false);
      sub.remove();
    }
  };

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
            <Text style={st.title}>{count > 1 ? `${count} partes guardadas en la galería` : 'Guardado en la galería'}</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {count === 1 && <Btn label="Compartir" icon="share" onPress={() => done && share(done)} />}
              <Btn primary label="Listo" onPress={() => setDone(null)} />
            </View>
          </View>
        </View>
      </Modal>
    </>
  );

  return { run, runMany, runNative, runTask, ui };
}

const st = StyleSheet.create({
  bg: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
  box: { width: '80%', backgroundColor: C.panel, borderRadius: 20, padding: 24, alignItems: 'center', gap: 16 },
  ok: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.ok, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
});
