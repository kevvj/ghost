import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { COLORS, Layer, LayerKind, newLayer, SHAPES } from '../layers';
import { C } from '../theme';
import { Btn, Chip, Chips } from './ui';

type Props = {
  layers: Layer[];
  selected: string | null;
  frameH: number; // alto del lienzo en unidades (ancho = 1000)
  onLayers: (l: Layer[]) => void;
  onSelect: (id: string | null) => void;
};

/** Panel de la pestaña Añadir: texto, figuras y las opciones de lo seleccionado. */
export default function LayerPanel(p: Props) {
  const sel = p.layers.find((l) => l.id === p.selected) ?? null;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const update = (l: Layer) => p.onLayers(p.layers.map((x) => (x.id === l.id ? l : x)));
  const add = (kind: LayerKind) => {
    const l = newLayer(kind, p.frameH);
    p.onLayers([...p.layers, l]);
    p.onSelect(l.id);
    if (kind === 'text') openText(l);
  };
  const openText = (l: Layer) => {
    setDraft(l.text === 'Texto' ? '' : l.text ?? '');
    setEditing(l.id);
  };
  const closeText = () => {
    const l = p.layers.find((x) => x.id === editing);
    if (l) {
      if (draft.trim()) update({ ...l, text: draft.trim() });
      else if (l.text === 'Texto') p.onLayers(p.layers.filter((x) => x.id !== l.id));
    }
    setEditing(null);
  };

  return (
    <View style={{ gap: 10 }}>
      <Chips>
        <Chip label="+ Texto" onPress={() => add('text')} />
        {SHAPES.map((s) => (
          <Chip key={s.kind} label={`+ ${s.label}`} onPress={() => add(s.kind)} />
        ))}
      </Chips>

      {sel ? (
        <>
          <Swatches value={sel.color} onPick={(color) => update({ ...sel, color })} />
          {sel.kind === 'text' ? (
            <View style={st.row}>
              <Btn label="Editar texto" onPress={() => openText(sel)} />
              <Text style={st.lbl}>Fondo</Text>
              <Swatches value={sel.bg ?? ''} onPick={(bg) => update({ ...sel, bg })} withNone compact />
            </View>
          ) : (
            <Chips>
              {sel.kind !== 'line' && (
                <>
                  <Chip label="Relleno" active={sel.fill} onPress={() => update({ ...sel, fill: true })} />
                  <Chip label="Borde" active={!sel.fill} onPress={() => update({ ...sel, fill: false })} />
                </>
              )}
              <Chip label="Duplicar" onPress={() => { const c = { ...sel, id: sel.id + 'c' + Date.now().toString(36), cx: sel.cx + 40, cy: sel.cy + 40 }; p.onLayers([...p.layers, c]); p.onSelect(c.id); }} />
              <Chip label="Borrar" onPress={() => { p.onLayers(p.layers.filter((x) => x.id !== sel.id)); p.onSelect(null); }} />
            </Chips>
          )}
        </>
      ) : (
        <Text style={st.hint}>{p.layers.length ? 'Toca algo para editarlo. Esquina: tamaño y giro.' : 'Añade texto o figuras. Sirven también para tapar o rellenar huecos.'}</Text>
      )}

      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={closeText} statusBarTranslucent>
        <Pressable style={st.modalBg} onPress={closeText}>
          <Pressable style={st.modal} onPress={() => {}}>
            <TextInput
              autoFocus
              multiline
              value={draft}
              onChangeText={setDraft}
              placeholder="Escribe aquí"
              placeholderTextColor={C.dim}
              style={st.input}
            />
            <Btn primary label="Listo" icon="check" onPress={closeText} />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function Swatches({ value, onPick, withNone, compact }: { value: string; onPick: (c: string) => void; withNone?: boolean; compact?: boolean }) {
  const list = withNone ? ['', '#000000', '#FFFFFF', '#FF3B30', '#FFCC00'] : COLORS;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: compact ? 0 : 16, alignItems: 'center' }}>
      {list.map((c) => (
        <Pressable key={c || 'none'} onPress={() => onPick(c)} hitSlop={6}>
          <View style={[st.sw, { backgroundColor: c || 'transparent' }, value === c && st.swOn]}>
            {!c && <View style={st.none} />}
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  lbl: { color: C.dim, fontSize: 13 },
  hint: { color: C.dim, textAlign: 'center', paddingHorizontal: 24, fontSize: 13 },
  sw: { width: 30, height: 30, borderRadius: 15, borderWidth: 1.5, borderColor: '#555', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  swOn: { borderColor: '#fff', borderWidth: 3 },
  none: { width: 40, height: 2, backgroundColor: '#FF3B30', transform: [{ rotate: '45deg' }] },
  modalBg: { flex: 1, backgroundColor: '#000c', justifyContent: 'flex-start', paddingTop: 80, paddingHorizontal: 20 },
  modal: { backgroundColor: C.panel, borderRadius: 18, padding: 16, gap: 12 },
  input: { color: C.text, fontSize: 22, fontWeight: '700', minHeight: 60, textAlignVertical: 'top' },
});
