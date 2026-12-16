import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Boot from './Boot';
import { pickAudio, pickImage, Picked, pickVideo } from './media';
import AudioEditor from './screens/AudioEditor';
import Home, { Kind } from './screens/Home';
import ImageEditor from './screens/ImageEditor';
import VideoEditor from './screens/VideoEditor';
import { C } from './theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

type Screen = { name: 'boot' } | { name: 'home' } | { name: Kind; file: Picked };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'boot' });
  const home = () => setScreen({ name: 'home' });

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen.name === 'home' || screen.name === 'boot') return false;
      home();
      return true;
    });
    return () => sub.remove();
  }, [screen.name]);

  const pick = async (k: Kind) => {
    const f = await (k === 'video' ? pickVideo() : k === 'image' ? pickImage() : pickAudio());
    if (f) setScreen({ name: k, file: f });
  };

  return (
    <SafeAreaProvider>
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="light" />
      {screen.name === 'boot' && <Boot onReady={home} />}
      {screen.name === 'home' && <Home onPick={pick} />}
      {screen.name === 'video' && <VideoEditor file={screen.file} onBack={home} />}
      {screen.name === 'image' && <ImageEditor file={screen.file} onBack={home} />}
      {screen.name === 'audio' && <AudioEditor file={screen.file} onBack={home} />}
    </SafeAreaView>
    </SafeAreaProvider>
  );
}
