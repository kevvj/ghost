import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { Logo } from './components/Icon';
import { Btn, s as ui } from './components/ui';
import { C } from './theme';
import { applyBundle, checkForUpdate, downloadApk, installApk, Manifest } from './update';

type State =
  | { step: 'checking' }
  | { step: 'downloading'; label: string; p: number }
  | { step: 'install'; uri: string; m: Manifest }
  | { step: 'error'; msg: string };

/** Antes de abrir el editor: busca actualización, la descarga y recién ahí arranca. */
export default function Boot({ onReady }: { onReady: () => void }) {
  const [st, setSt] = useState<State>({ step: 'checking' });
  const started = useRef(false);

  const run = async () => {
    setSt({ step: 'checking' });
    try {
      const plan = await checkForUpdate();
      if (plan.kind === 'none') return onReady();
      if (plan.kind === 'bundle') {
        const label = `Actualizando a v${plan.m.version ?? ''}…`;
        setSt({ step: 'downloading', label, p: 0 });
        await applyBundle(plan.m, (p) => setSt({ step: 'downloading', label, p }));
        return;
      }
      const label = `Descargando v${plan.m.version ?? ''}…`;
      setSt({ step: 'downloading', label, p: 0 });
      const uri = await downloadApk(plan.m, (p) => setSt({ step: 'downloading', label, p }));
      setSt({ step: 'install', uri, m: plan.m });
      await installApk(uri);
    } catch (e: any) {
      // Sin internet o GitHub caído: no bloquear, abrir igual.
      if (e?.name === 'AbortError' || /network|fetch/i.test(String(e?.message))) return onReady();
      setSt({ step: 'error', msg: String(e?.message ?? e) });
    }
  };

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    if (started.current) return;
    started.current = true;
    run();
  }, []);

  return (
    <View style={b.root}>
      <Logo size={96} />
      <Text style={b.name}>Ghost</Text>
      <View style={b.box}>
        {st.step === 'checking' && <Text style={b.msg}>Buscando actualizaciones…</Text>}
        {st.step === 'downloading' && (
          <>
            <Text style={b.msg}>{st.label}</Text>
            <View style={ui.bar}>
              <View style={[ui.barFill, { width: `${Math.round(st.p * 100)}%` }]} />
            </View>
          </>
        )}
        {st.step === 'install' && (
          <>
            <Text style={b.msg}>Hay una versión nueva lista. Toca instalar.</Text>
            <Btn primary label="Instalar" icon="save" onPress={() => installApk(st.uri)} />
            <Btn label="Ahora no" onPress={onReady} />
          </>
        )}
        {st.step === 'error' && (
          <>
            <Text style={b.msg}>No se pudo actualizar.</Text>
            <Text style={[b.msg, { fontSize: 12 }]}>{st.msg}</Text>
            <Btn primary label="Reintentar" onPress={run} />
            <Btn label="Continuar" onPress={onReady} />
          </>
        )}
      </View>
    </View>
  );
}

const b = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 14 },
  name: { color: C.text, fontSize: 28, fontWeight: '800', letterSpacing: 1 },
  box: { width: '70%', alignItems: 'center', gap: 12, minHeight: 120, marginTop: 20 },
  msg: { color: C.dim, textAlign: 'center' },
});
