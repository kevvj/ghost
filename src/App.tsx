import { File, Paths } from 'expo-file-system';
import { useIncomingShare } from 'expo-sharing';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Boot from './Boot';
import { findUrl } from './links';
import { pickAudio, pickImage, Picked, pickVideo } from './media';
import AudioEditor from './screens/AudioEditor';
import Home, { Action, Kind } from './screens/Home';
import ImageEditor from './screens/ImageEditor';
import LinkScreen from './screens/LinkScreen';
import VideoEditor from './screens/VideoEditor';
import { C } from './theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

type Screen = { name: 'boot' } | { name: 'home' } | { name: 'link'; url?: string } | { name: Kind; file: Picked };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'boot' });
  const home = () => setScreen({ name: 'home' });
  const share = useIncomingShare();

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
        new File(r.contentUri).copy(dest);
        setScreen({ name: r.contentType, file: { uri: dest.uri, name: r.originalName ?? 'compartido' } });
      } catch {}
      share.clearSharedPayloads();
    }
  }, [screen.name, share.sharedPayloads, share.resolvedSharedPayloads, share.isResolving]);

  const pick = async (k: Action) => {
    if (k === 'link') return setScreen({ name: 'link' });
    const f = await (k === 'video' ? pickVideo() : k === 'image' ? pickImage() : pickAudio());
    if (f) setScreen({ name: k, file: f });
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <StatusBar style="light" />
        {screen.name === 'boot' && <Boot onReady={home} />}
        {screen.name === 'home' && <Home onPick={pick} />}
        {screen.name === 'link' && (
          <LinkScreen
            key={screen.url ?? 'manual'}
            initialUrl={screen.url}
            onBack={home}
            onOpen={(kind, uri) => setScreen({ name: kind, file: { uri, name: 'link' } })}
          />
        )}
        {screen.name === 'video' && <VideoEditor file={screen.file} onBack={home} />}
        {screen.name === 'image' && <ImageEditor file={screen.file} onBack={home} />}
        {screen.name === 'audio' && <AudioEditor file={screen.file} onBack={home} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
