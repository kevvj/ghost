import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Anim, ANIMATED_GROUP, ANIMS, COLORS, isFilled, Layer, LayerKind, newLayer, SHAPE_GROUPS, shapePath, STROKE_ONLY, WEIGHTS } from '../layers';
import { C } from '../theme';
import { Btn, Chip, Chips } from './ui';

type Props = {
  layers: Layer[];
  selected: string | null;
  frameH: number; // alto del lienzo en unidades (ancho = 1000)
  onLayers: (l: Layer[]) => void;
  onSelect: (id: string | null) => void;
  /** Video: figuras con movimiento. */
  animations?: boolean;
  /** Elegir una imagen para ponerla encima. */
  onImage: () => void;
};

/** Panel de la pestaña Añadir: texto, figuras y las opciones de lo seleccionado. */
export default function LayerPanel(p: Props) {
  const sel = p.layers.find((l) => l.id === p.selected) ?? null;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [group, setGroup] = useState(0);

  const update = (l: Layer) => p.onLayers(p.layers.map((x) => (x.id === l.id ? l : x)));
  const groups = p.animations ? [...SHAPE_GROUPS, ANIMATED_GROUP] : SHAPE_GROUPS;
  const add = (kind: LayerKind, fill = false, anim: Anim = '') => {
    const l = newLayer(kind, p.frameH, fill, anim);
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
        <Chip label="+ Imagen" onPress={p.onImage} />
        {groups.map((g, i) => (
          <Chip key={g.label} label={g.label} active={i === group} onPress={() => setGroup(i)} />
        ))}
      </Chips>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
        {groups[Math.min(group, groups.length - 1)].items.map((it: { kind: LayerKind; fill: boolean; anim?: Anim }) => (
          <Pressable key={it.kind + it.fill + (it.anim ?? '')} onPress={() => add(it.kind, it.fill, it.anim ?? '')} style={({ pressed }) => [st.tile, pressed && { opacity: 0.6 }]}>
            {it.anim ? (
              <Moving anim={it.anim}>
                <ShapeIcon kind={it.kind} fill={it.fill} color="#FF3B30" />
              </Moving>
            ) : (
              <ShapeIcon kind={it.kind} fill={it.fill} />
            )}
          </Pressable>
        ))}
      </ScrollView>

      {sel ? (
        <>
          {sel.kind !== 'image' && sel.kind !== 'draw' && <Swatches value={sel.color} onPick={(color) => update({ ...sel, color })} />}
          {sel.kind === 'text' ? (
            <View style={st.row}>
              <Btn label="Editar texto" onPress={() => openText(sel)} />
              <Text style={st.lbl}>Fondo</Text>
              <Swatches value={sel.bg ?? ''} onPick={(bg) => update({ ...sel, bg })} withNone compact />
            </View>
          ) : (
            <Chips>
              {sel.kind !== 'image' && sel.kind !== 'draw' && !STROKE_ONLY.includes(sel.kind) && (
                <>
                  <Chip label="Relleno" active={sel.fill} onPress={() => update({ ...sel, fill: true })} />
                  <Chip label="Contorno" active={!sel.fill} onPress={() => update({ ...sel, fill: false })} />
                </>
              )}
              {sel.kind !== 'image' && sel.kind !== 'draw' && !isFilled(sel) &&
                WEIGHTS.map((w) => <Chip key={w.v} label={w.label} active={(sel.sw ?? 12) === w.v} onPress={() => update({ ...sel, sw: w.v })} />)}
              <Chip label="Duplicar" onPress={() => { const c = { ...sel, id: sel.id + 'c' + Date.now().toString(36), cx: sel.cx + 40, cy: sel.cy + 40 }; p.onLayers([...p.layers, c]); p.onSelect(c.id); }} />
              <Chip label="Borrar" onPress={() => { p.onLayers(p.layers.filter((x) => x.id !== sel.id)); p.onSelect(null); }} />
            </Chips>
          )}
          {p.animations && (
            <Chips>
              {ANIMS.map((an) => (
                <Chip key={an.v || 'none'} label={an.label} active={(sel.anim ?? '') === an.v} onPress={() => update({ ...sel, anim: an.v })} />
              ))}
            </Chips>
          )}
        </>
      ) : (
        <Text style={st.hint}>{p.layers.length ? 'Toca algo para editarlo. Esquina: tamaño y giro.' : 'Añade texto, imágenes o figuras. Sirven también para tapar o rellenar huecos.'}</Text>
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

/** Dibujito de la figura para el selector. */
function ShapeIcon({ kind, fill, color = '#fff' }: { kind: LayerKind; fill: boolean; color?: string }) {
  const thin = STROKE_ONLY.includes(kind);
  const w = kind === 'line' || kind.startsWith('arrow') ? 80 : kind === 'rect' || kind === 'round' ? 76 : 64;
  const h = kind === 'line' ? 0 : kind === 'arrowThin' || kind === 'arrowBoth' ? 34 : kind === 'arrow' ? 44 : kind === 'rect' || kind === 'round' ? 54 : 64;
  const filled = isFilled({ kind, fill });
  return (
    <Svg width={34} height={34} viewBox="-50 -50 100 100">
      <Path
        d={shapePath({ kind, w, h })}
        fill={filled ? color : 'none'}
        stroke={filled ? 'none' : color}
        strokeWidth={thin ? 7 : 8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Vista previa del movimiento en el selector. */
function Moving({ anim, children }: { anim: Anim; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const dur = anim === 'spin' ? 2000 : anim === 'shake' ? 500 : anim === 'nudge' ? 800 : 1000;
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: dur, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [anim]);
  const wave = v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] });
  const style =
    anim === 'spin' ? { transform: [{ rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }
    : anim === 'pulse' ? { transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) }] }
    : anim === 'nudge' ? { transform: [{ translateX: wave.interpolate({ inputRange: [0, 1], outputRange: [-3, 5] }) }] }
    : anim === 'shake' ? { transform: [{ rotate: v.interpolate({ inputRange: [0, 0.25, 0.75, 1], outputRange: ['0deg', '10deg', '-10deg', '0deg'] }) }] }
    : anim === 'blink' ? { opacity: v.interpolate({ inputRange: [0, 0.6, 0.61, 1], outputRange: [1, 1, 0, 0] }) }
    : { transform: [{ scale: v.interpolate({ inputRange: [0, 0.3, 0.4, 1], outputRange: [0, 1.15, 1, 1] }) }] };
  return <Animated.View style={style}>{children}</Animated.View>;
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
  tile: { width: 52, height: 52, borderRadius: 12, backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' },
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
