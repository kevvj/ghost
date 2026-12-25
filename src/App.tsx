import { File, Paths } from 'expo-file-system';
import { useIncomingShare } from 'expo-sharing';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, BackHandler, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Boot from './Boot';
import { findUrl } from './links';
import { pickAudio, pickImage, Picked, pickVideo } from './media';
import { createProject, Project } from './projects';
import BarraFondo from './BarraFondo';
import { apkLista, interfazLista, prepararEnFondo, recargar } from './update';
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
  const openResult = (kind: Kind, uri: string) => open(kind, { uri, name: 'resultado' });
  const reopen = (p: Project) => setScreen({ name: p.kind, project: p });

  // Las actualizaciones se bajan por detrás mientras se usa (al entrar, al volver y con cada toque en el
  // menú, máx. cada 20 s). La interfaz se aplica apenas baja (abajo); la APK, al abrir. Una APK ya bajada se instala al volver
  // a la app tras 2 min fuera, solo en el menú principal (editando nunca se interrumpe).
  const screenRef = useRef(screen.name);
  screenRef.current = screen.name;
  const maybeCheck = () => { prepararEnFondo(); };
  useEffect(() => { if (screen.name !== 'boot') prepararEnFondo(); }, [screen.name]);
  useEffect(() => {
    let salio = 0;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') { salio = Date.now(); return; }
      if (s !== 'active') return;
      if (salio && Date.now() - salio > 120_000 && screenRef.current === 'home' && apkLista()) return setScreen({ name: 'boot' });
      prepararEnFondo();
    });
    return () => sub.remove();
  }, []);

  // Interfaz nueva lista: se recarga sola, pero solo en el menú, con la app a la vista y sin nada a medias
  // (eligiendo un archivo o recibiendo algo compartido). Si se está editando, al volver al menú.
  const nueva = useSyncExternalStore(interfazLista.oir, interfazLista.valor);
  const [visible, setVisible] = useState(true);
  const [eligiendo, setEligiendo] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setVisible(s === 'active'));
    return () => sub.remove();
  }, []);
  const libre = screen.name === 'home' && visible && !eligiendo && !share.isResolving && !share.sharedPayloads.length;
  useEffect(() => {
    if (!nueva || !libre) return;
    const t = setTimeout(recargar, 1000); // da tiempo a guardar lo último que se editó
    return () => clearTimeout(t);
  }, [nueva, libre]);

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
    setEligiendo(true);
    try {
      const f = await (k === 'video' ? pickVideo() : k === 'image' ? pickImage() : pickAudio());
      if (f) await open(k, f);
    } finally {
      setEligiendo(false);
    }
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <StatusBar style="light" />
        <BarraFondo />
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
        {screen.name === 'video' && <VideoEditor key={screen.project.id} project={screen.project} onBack={home} onOpenResult={openResult} />}
        {screen.name === 'image' && <ImageEditor key={screen.project.id} project={screen.project} onBack={home} />}
        {screen.name === 'audio' && <AudioEditor key={screen.project.id} project={screen.project} onBack={home} onOpenResult={openResult} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
