import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Brush, BRUSHES, DRAW_COLORS, SIZES } from '../draw';
import type { Layer } from '../layers';
import { C } from '../theme';
import { Icon } from './Icon';

type Props = {
  brush: Brush;
  onBrush: (b: Brush) => void;
  layers: Layer[];
  onLayers: (l: Layer[]) => void;
  /** Solo foto: el video ya tiene deshacer y rehacer en su barra. */
  history?: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
};

/** Panel de la pestaña Dibujar: pincel, grosor y color. */
export default function DrawPanel({ brush, onBrush, layers, onLayers, history }: Props) {
  const erasing = brush.tool === 'eraser';
  const any = layers.some((l) => l.kind === 'draw');
  const act = (icon: string, label: string, onPress: () => void, off: boolean) => (
    <Pressable accessibilityLabel={label} accessibilityRole="button" disabled={off} onPress={onPress} style={({ pressed }) => [st.act, { opacity: off ? 0.25 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={21} color={C.text} />
    </Pressable>
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={st.tools}>
        {BRUSHES.map((b) => {
          const on = b.v === brush.tool;
          return (
            <Pressable key={b.v} accessibilityLabel={b.label} accessibilityRole="button" onPress={() => onBrush({ ...brush, tool: b.v })} style={[st.tool, on && st.toolOn]}>
              <Icon name={b.icon} size={21} color={on ? C.accent : C.dim} />
              <Text numberOfLines={1} style={[st.toolText, on && { color: C.accent }]}>{b.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={st.row}>
        <View style={st.sizes}>
          {SIZES.map((v, i) => {
            const d = 5 + i * 5;
            return (
              <Pressable key={v} accessibilityLabel={`Grosor ${i + 1}`} accessibilityRole="button" onPress={() => onBrush({ ...brush, size: v })} style={[st.size, v === brush.size && st.sizeOn]}>
                <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: erasing ? C.dim : brush.color, borderWidth: !erasing && brush.color === '#000000' ? 1 : 0, borderColor: '#777' }} />
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row' }}>
          {history && act('undo', 'Deshacer', history.undo, !history.canUndo)}
          {history && act('redo', 'Rehacer', history.redo, !history.canRedo)}
          {act('trash', 'Borrar todo el dibujo', () => onLayers(layers.filter((l) => l.kind !== 'draw')), !any)}
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.colors}>
        {DRAW_COLORS.map((c) => (
          <Pressable
            key={c}
            accessibilityLabel={`Color ${c}`}
            accessibilityRole="button"
            hitSlop={5}
            // Con el borrador puesto, elegir un color vuelve a pintar.
            onPress={() => onBrush({ ...brush, color: c, tool: erasing ? 'pen' : brush.tool })}
            style={[st.ring, !erasing && c === brush.color && { borderColor: C.accent }]}
          >
            <View style={[st.color, { backgroundColor: c }]} />
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  tools: { flexDirection: 'row', gap: 8, paddingHorizontal: 16 },
  tool: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 7, borderRadius: 12, backgroundColor: C.panel2, borderWidth: 1, borderColor: 'transparent' },
  toolOn: { borderColor: C.accent, backgroundColor: C.accentDim },
  toolText: { color: C.dim, fontSize: 11, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  sizes: { flexDirection: 'row', gap: 2 },
  size: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  sizeOn: { backgroundColor: '#3A3A3A' },
  act: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  colors: { gap: 8, paddingHorizontal: 14, alignItems: 'center' },
  ring: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  color: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: '#555' },
});
