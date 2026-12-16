import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { Logo } from './components/Icon';
import { Btn, s as ui } from './components/ui';
import { C } from './theme';
import { applyBundle, askInstallPermission, canInstall, checkForUpdate, downloadApk, installApk, installError } from './update';

type State =
  | { step: 'checking' }
  | { step: 'downloading'; label: string; p: number }
  | { step: 'permission'; uri: string; version: string }
  | { step: 'installing'; version: string; slow: boolean }
  | { step: 'error'; msg: string };

/** Pantalla de carga: antes de abrir nada busca la actualización, la aplica y recién ahí entra. */
export default function Boot({ onReady }: { onReady: () => void }) {
  const [st, setSt] = useState<State>({ step: 'checking' });
  const started = useRef(false);
  const pendingApk = useRef<{ uri: string; version: string } | null>(null);

  const install = async (uri: string, version: string) => {
    if (!canInstall()) {
      // Solo la primera vez: Android pide "permitir de esta fuente".
      pendingApk.current = { uri, version };
      return setSt({ step: 'permission', uri, version });
    }
    pendingApk.current = null;
    setSt({ step: 'installing', version, slow: false });
    await installApk(uri);
    // Si en 25 s Android no cerró la app, algo falló: dejar continuar.
    setTimeout(() => {
      const err = installError();
      if (err) setSt({ step: 'error', msg: err });
      else setSt({ step: 'installing', version, slow: true });
    }, 25000);
  };

  const run = async () => {
    setSt({ step: 'checking' });
    try {
      const plan = await checkForUpdate();
      if (plan.kind === 'none') return onReady();
      const v = plan.m.version ?? '';
      const label = `Actualizando a v${v}…`;
      setSt({ step: 'downloading', label, p: 0 });
      if (plan.kind === 'bundle') {
        await applyBundle(plan.m, (p) => setSt({ step: 'downloading', label, p }));
        return;
      }
      const uri = await downloadApk(plan.m, (p) => setSt({ step: 'downloading', label, p }));
      await install(uri, v);
    } catch (e: any) {
      // Sin internet o GitHub caído: no bloquear, abrir igual.
      if (e?.name === 'AbortError' || /network|fetch|timeout/i.test(String(e?.message))) return onReady();
      setSt({ step: 'error', msg: String(e?.message ?? e) });
    }
  };

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    if (!started.current) {
      started.current = true;
      run();
    }
    // Al volver del ajuste de permiso, seguir solo.
    const sub = AppState.addEventListener('change', (s) => {
      const p = pendingApk.current;
      if (s === 'active' && p && canInstall()) install(p.uri, p.version);
    });
    return () => sub.remove();
  }, []);

  return (
    <View style={b.root}>
      <Logo size={96} />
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
        {st.step === 'permission' && (
          <>
            <Text style={b.msg}>Para actualizarse sola, Ghost necesita permiso para instalar. Solo se pide esta vez.</Text>
            <Btn primary label="Dar permiso" onPress={askInstallPermission} />
            <Btn label="Ahora no" onPress={onReady} />
          </>
        )}
        {st.step === 'installing' && (
          <>
            <Text style={b.msg}>Instalando v{st.version}…</Text>
            <View style={ui.bar}>
              <View style={[ui.barFill, { width: '100%' }]} />
            </View>
            {st.slow && <Btn label="Continuar" onPress={onReady} />}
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
  box: { width: '70%', alignItems: 'center', gap: 12, minHeight: 140, marginTop: 24 },
  msg: { color: C.dim, textAlign: 'center' },
});
