import { useEffect, useState } from 'react';
import { Alert, FlatList, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { deleteProject, loadProjects, onProjects, Project } from '../projects';
import { C } from '../theme';
import { Icon } from './Icon';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
};

const LABEL = { video: 'Video', image: 'Foto', audio: 'Audio' } as const;

/** Últimos proyectos: tocar abre con todo lo que se hizo; mantener presionado lo borra. */
export default function Recents({ onOpen }: { onOpen: (p: Project) => void }) {
  const [list, setList] = useState<Project[]>([]);

  useEffect(() => {
    loadProjects().then((l) => setList([...l]));
    const off = onProjects((l) => setList([...l]));
    return () => { off(); };
  }, []);

  if (!list.length) return null;

  const remove = (p: Project) =>
    Alert.alert('Borrar proyecto', 'Se borra de recientes (no de tu galería).', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: () => deleteProject(p.id) },
    ]);

  return (
    <View style={{ gap: 10 }}>
      <Text style={st.title}>Recientes</Text>
      <FlatList
        horizontal
        data={list}
        keyExtractor={(p) => p.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 10 }}
        renderItem={({ item }) => (
          <Pressable onPress={() => onOpen(item)} onLongPress={() => remove(item)} style={({ pressed }) => [st.card, pressed && { opacity: 0.7 }]}>
            {item.thumb ? (
              <Image source={{ uri: item.thumb }} style={st.thumb} resizeMode="cover" />
            ) : (
              <View style={[st.thumb, st.empty]}>
                <Icon name={item.kind} size={28} color={C.dim} />
              </View>
            )}
            <View style={st.badge}>
              <Icon name={item.kind} size={12} color={C.onAccent} />
            </View>
            {Object.keys(item.edits).length > 0 && <View style={st.dot} />}
            <Text style={st.name} numberOfLines={1}>{LABEL[item.kind]}</Text>
            <Text style={st.time}>{ago(item.updatedAt)}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const st = StyleSheet.create({
  title: { color: C.dim, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
  card: { width: 110 },
  thumb: { width: 110, height: 140, borderRadius: 14, backgroundColor: C.panel },
  empty: { alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 8, left: 8, width: 22, height: 22, borderRadius: 11, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent },
  name: { color: C.text, fontWeight: '600', marginTop: 6 },
  time: { color: C.dim, fontSize: 12 },
});
