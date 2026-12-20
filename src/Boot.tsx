import { useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform, StyleSheet, Text, View } from 'react-native';
import { Ghost } from '../modules/ghost-native/src';
import * as SplashScreen from 'expo-splash-screen';
import { Logo } from './components/Icon';
import { Btn, s as ui } from './components/ui';
import { C } from './theme';
import { applyBundle, askInstallPermission, askReopenPermission, canInstall, needsInstallPermission, needsReopenPermission, skipInstallPermission, skipReopenPermission, checkForUpdate, downloadApk, installApk, installError, prepareBundleForApk } from './update';

type State =
  | { step: 'checking' }
  | { step: 'downloading'; label: string; p: number }
  | { step: 'permission' }
  | { step: 'reopen' }
  | { step: 'installing'; version: string }
  | { step: 'error'; msg: string };

/** Pantalla de carga: antes de abrir nada busca la actualización, la aplica y recién ahí entra. */
export default function Boot({ onReady }: { onReady: () => void }) {
  const [st, setSt] = useState<State>({ step: 'checking' });
  const started = useRef(false);
  const pidiendo = useRef(false); // pidiendo permisos al abrir
  const pendingApk = useRef<{ uri: string; version: string } | null>(null);

  const install = async (uri: string, version: string) => {
    if (!canInstall()) {
      // Solo la primera vez: Android pide "permitir de esta fuente".
      pendingApk.current = { uri, version };
      return setSt({ step: 'permission' });
    }
    if (needsReopenPermission()) {
      pendingApk.current = { uri, version };
      pidiendo.current = true;
      return setSt({ step: 'reopen' });
    }
    pendingApk.current = null;
    // Para avisar con una notificación si Android no deja reabrir la app sola (se pide una vez).
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any).catch(() => {});
    }
    setSt({ step: 'installing', version });
    await installApk(uri);
    // Se espera aquí: Android cierra la app al instalar y la vuelve a abrir ya actualizada.
    // Si falla o se cancela, entra sola; si en 2 min no pasó nada, también.
    const t0 = Date.now();
    const poll = setInterval(() => {
      const err = installError();
      if (err || Date.now() - t0 > 120_000) {
        clearInterval(poll);
        onReady();
      }
    }, 1000);
  };

  // Pide una vez lo que falte, de a uno; después sigue instalando lo que esperaba, o entra.
  const entrar = () => {
    pidiendo.current = true;
    if (needsInstallPermission()) return setSt({ step: 'permission' });
    if (needsReopenPermission()) return setSt({ step: 'reopen' });
    pidiendo.current = false;
    const p = pendingApk.current;
    if (p) install(p.uri, p.version);
    else onReady();
  };

  const run = async () => {
    setSt({ step: 'checking' });
    try {
      const plan = await checkForUpdate();
      if (plan.kind === 'none') return entrar();
      const v = plan.m.version ?? '';
      const label = `Actualizando a v${v}…`;
      setSt({ step: 'downloading', label, p: 0 });
      if (plan.kind === 'bundle') {
        await applyBundle(plan.m, (p) => setSt({ step: 'downloading', label, p }));
        return;
      }
      const uri = await downloadApk(plan.m, (p) => setSt({ step: 'downloading', label, p }));
      await prepareBundleForApk(plan.m);
      await install(uri, v);
    } catch (e: any) {
      // Sin internet o GitHub caído: no bloquear, abrir igual.
      if (e?.name === 'AbortError' || /network|fetch|timeout/i.test(String(e?.message))) return onReady();
      // Cualquier otro error: se muestra un momento y entra sola.
      setSt({ step: 'error', msg: String(e?.message ?? e) });
      setTimeout(onReady, 2500);
    }
  };

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    try { Ghost?.clearUpdateNotice(); } catch {}
    if (!started.current) {
      started.current = true;
      run();
    }
    // Al volver del ajuste de permiso, seguir solo.
    const sub = AppState.addEventListener('change', (s) => {
      const p = pendingApk.current;
      if (s !== 'active') return;
      if (pidiendo.current) entrar();
      else if (p && canInstall()) install(p.uri, p.version);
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
            <Btn label="Ahora no" onPress={() => { if (!pidiendo.current) return onReady(); skipInstallPermission(); entrar(); }} />
          </>
        )}
        {st.step === 'reopen' && (
          <>
            <Text style={b.msg}>Para que Ghost se abra sola después de actualizarse, activa «Mostrar sobre otras apps». Solo se pide esta vez.</Text>
            <Text style={[b.msg, { fontSize: 12 }]}>Si sale una lista, toca «Ghost», enciende el interruptor y vuelve.</Text>
            <Btn primary label="Dar permiso" onPress={askReopenPermission} />
            <Btn label="Ahora no" onPress={() => { skipReopenPermission(); entrar(); }} />
          </>
        )}
        {st.step === 'installing' && (
          <>
            <Text style={b.msg}>Instalando v{st.version}…</Text>
            <Text style={[b.msg, { fontSize: 12 }]}>Ghost se cierra y se vuelve a abrir sola.</Text>
            <View style={ui.bar}>
              <View style={[ui.barFill, { width: '100%' }]} />
            </View>
          </>
        )}
        {st.step === 'error' && (
          <>
            <Text style={b.msg}>No se pudo actualizar.</Text>
            <Text style={[b.msg, { fontSize: 12 }]}>{st.msg}</Text>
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
