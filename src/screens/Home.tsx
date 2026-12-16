import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Recents from '../components/Recents';
import type { Project } from '../projects';
import { Icon, Logo } from '../components/Icon';
import { C } from '../theme';
import { appVersion } from '../update';

export type Kind = 'video' | 'image' | 'audio';
export type Action = Kind | 'link';

const cards: { kind: Action; title: string; sub: string; icon: 'video' | 'image' | 'audio' | 'link' }[] = [
  { kind: 'link', title: 'Desde un link', sub: 'TikTok, Instagram, YouTube, X…', icon: 'link' },
  { kind: 'video', title: 'Video', sub: 'Cortar, encuadre, texto, audio', icon: 'video' },
  { kind: 'image', title: 'Foto', sub: 'Recortar, texto, figuras, lienzo', icon: 'image' },
  { kind: 'audio', title: 'Audio', sub: 'Cortar, volumen, velocidad', icon: 'audio' },
];

export default function Home({ onPick, onOpen }: { onPick: (k: Action) => void; onOpen: (p: Project) => void }) {
  return (
    <ScrollView contentContainerStyle={st.root}>
      <View style={st.top}>
        <Logo size={64} />
        <Text style={st.brand}>Ghost</Text>
        <Text style={st.hint}>¿Qué quieres editar?</Text>
      </View>
      <Recents onOpen={onOpen} />
      <View style={{ gap: 12 }}>
        {cards.map((c) => (
          <Pressable key={c.kind} onPress={() => onPick(c.kind)} style={({ pressed }) => [st.card, pressed && { opacity: 0.7 }]}>
            <View style={st.icon}>
              <Icon name={c.icon} size={26} color={C.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{c.title}</Text>
              <Text style={st.sub}>{c.sub}</Text>
            </View>
          </Pressable>
        ))}
      </View>
      <Text style={st.ver}>v{appVersion}</Text>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flexGrow: 1, padding: 20, justifyContent: 'center', gap: 28 },
  top: { alignItems: 'center', gap: 8 },
  brand: { color: C.text, fontSize: 30, fontWeight: '800', letterSpacing: 1 },
  hint: { color: C.dim, fontSize: 15 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 18, borderRadius: 18, backgroundColor: C.panel },
  icon: { width: 52, height: 52, borderRadius: 14, backgroundColor: C.accentDim, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 18, fontWeight: '700' },
  sub: { color: C.dim, marginTop: 2 },
  ver: { color: C.line, textAlign: 'center', fontSize: 12 },
});
