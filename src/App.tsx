import { File, Paths } from 'expo-file-system';
import { useIncomingShare } from 'expo-sharing';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Boot from './Boot';
import { findUrl } from './links';
import { pickAudio, pickImage, Picked, pickVideo } from './media';
import { createProject, Project } from './projects';
import { checkForUpdate } from './update';
import AudioEditor from './screens/AudioEditor';
import Home, { Action, Kind } from './screens/Home';
import ImageEditor from './screens/ImageEditor';
import LinkScreen from './screens/LinkScreen';
import VideoEditor from './screens/VideoEditor';
import { C } from './theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

type Screen = { name: 'boot' } | { name: 'home' } | { name: 'link'; url?: string } | { name: Kind; project: Project };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'boot' });
  const home = () => setScreen({ name: 'home' });
  const share = useIncomingShare();
  // Todo lo que se abre queda como proyecto reciente.
  const open = async (kind: Kind, file: Picked) => setScreen({ name: kind, project: await createProject(kind, file) });
  const reopen = (p: Project) => setScreen({ name: p.kind, project: p });

  // En el menú principal: con cada toque (máx. cada 20 s) o al volver a la app, busca actualización.
  // Si hay, pasa a la pantalla de carga y la aplica sin reiniciar. Editando nunca se interrumpe.
  const screenRef = useRef(screen.name);
  screenRef.current = screen.name;
  const lastCheck = useRef(Date.now());
  const offeredApk = useRef(0); // un APK que ya se ofreció y se dejó para después no vuelve a insistir
  const maybeCheck = () => {
    if (screenRef.current !== 'home' || Date.now() - lastCheck.current < 20_000) return;
    lastCheck.current = Date.now();
    checkForUpdate()
      .then((plan) => {
        if (plan.kind === 'none' || screenRef.current !== 'home') return;
        if (plan.kind === 'apk') {
          if (offeredApk.current === plan.m.apkVersion) return;
          offeredApk.current = plan.m.apkVersion;
        }
        setScreen({ name: 'boot' });
      })
      .catch(() => {});
  };
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && maybeCheck());
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen.name === 'home' || screen.name === 'boot') return false;
      home();
      return true;
    });
    return () => sub.remove();
  }, [screen.name]);

  // Lo que se comparte a Ghost desde otra app: un link se descarga; un video/foto/audio se abre directo.
  useEffect(() => {
    if (screen.name === 'boot' || share.isResolving) return;
    const p = share.sharedPayloads[0];
    if (!p) return;
    const url = p.shareType === 'text' || p.shareType === 'url' ? findUrl(p.value) : null;
    if (url) {
      share.clearSharedPayloads();
      setScreen({ name: 'link', url });
      return;
    }
    const r = share.resolvedSharedPayloads[0];
    if (r?.contentUri && (r.contentType === 'video' || r.contentType === 'image' || r.contentType === 'audio')) {
      // Copia propia: expo-sharing borra la suya al limpiar.
      const ext = (r.originalName?.split('.').pop() || (r.contentType === 'image' ? 'jpg' : r.contentType === 'audio' ? 'm4a' : 'mp4')).toLowerCase();
      const dest = new File(Paths.cache, `ghost-share-${Date.now()}.${ext}`);
      try {
        new File(r.contentUri).copySync(dest);
        open(r.contentType, { uri: dest.uri, name: r.originalName ?? 'compartido' });
      } catch {}
      share.clearSharedPayloads();
    }
  }, [screen.name, share.sharedPayloads, share.resolvedSharedPayloads, share.isResolving]);

  const pick = async (k: Action) => {
    if (k === 'link') return setScreen({ name: 'link' });
    const f = await (k === 'video' ? pickVideo() : k === 'image' ? pickImage() : pickAudio());
    if (f) open(k, f);
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <StatusBar style="light" />
        {screen.name === 'boot' && <Boot onReady={home} />}
        {screen.name === 'home' && (
          <View style={{ flex: 1 }} onTouchStart={maybeCheck}>
            <Home onPick={pick} onOpen={reopen} />
          </View>
        )}
        {screen.name === 'link' && (
          <LinkScreen
            key={screen.url ?? 'manual'}
            initialUrl={screen.url}
            onBack={home}
            onOpen={(kind, uri) => open(kind, { uri, name: 'link' })}
          />
        )}
        {screen.name === 'video' && <VideoEditor key={screen.project.id} project={screen.project} onBack={home} />}
        {screen.name === 'image' && <ImageEditor key={screen.project.id} project={screen.project} onBack={home} />}
        {screen.name === 'audio' && <AudioEditor key={screen.project.id} project={screen.project} onBack={home} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
