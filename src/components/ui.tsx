import { ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { C } from '../theme';
import { Icon } from './Icon';

export function Btn({ label, onPress, icon, primary, disabled }: { label: string; onPress: () => void; icon?: any; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.btn, primary && s.btnPrimary, (pressed || disabled) && { opacity: 0.6 }]}
    >
      {icon && <Icon name={icon} size={18} color={primary ? C.onAccent : C.text} />}
      <Text style={[s.btnText, primary && { color: C.onAccent }]}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, active && s.chipActive]}>
      <Text style={[s.chipText, active && { color: C.accent }]}>{label}</Text>
    </Pressable>
  );
}

export function Chips({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, alignItems: 'center' }}>
      {children}
    </ScrollView>
  );
}

export function Header({ title, onBack, right }: { title: string; onBack: () => void; right?: ReactNode }) {
  return (
    <View style={s.header}>
      <Pressable onPress={onBack} hitSlop={12} style={s.iconBtn}>
        <Icon name="back" />
      </Pressable>
      <Text style={s.title}>{title}</Text>
      <View style={{ minWidth: 40, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

export type Tab = { key: string; label: string; icon: any };

export function Tabs({ tabs, value, onChange }: { tabs: Tab[]; value: string; onChange: (k: string) => void }) {
  return (
    <View style={s.tabs}>
      {tabs.map((t) => {
        const on = t.key === value;
        return (
          <Pressable key={t.key} onPress={() => onChange(t.key)} style={s.tab}>
            <Icon name={t.icon} size={22} color={on ? C.accent : C.dim} />
            <Text numberOfLines={1} style={[s.tabText, tabs.length > 6 && { fontSize: 10 }, on && { color: C.accent }]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProgressModal({ visible, progress, label, onCancel }: { visible: boolean; progress: number; label: string; onCancel?: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      <View style={s.modalBg}>
        <View style={s.modal}>
          <ActivityIndicator color={C.accent} size="large" />
          <Text style={s.modalText}>{label}</Text>
          <View style={s.bar}>
            <View style={[s.barFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
          <Text style={{ color: C.dim }}>{Math.round(progress * 100)}%</Text>
          {onCancel && <Btn label="Cancelar" onPress={onCancel} />}
        </View>
      </View>
    </Modal>
  );
}

export const s = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12, backgroundColor: C.panel2 },
  btnPrimary: { backgroundColor: C.accent },
  btnText: { color: C.text, fontWeight: '600', fontSize: 15 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: C.panel2, borderWidth: 1, borderColor: 'transparent' },
  chipActive: { borderColor: C.accent, backgroundColor: C.accentDim },
  chipText: { color: C.text, fontWeight: '600' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, height: 56 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  tabs: { flexDirection: 'row', backgroundColor: C.panel, borderTopWidth: 1, borderColor: C.line, paddingBottom: 6 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10, gap: 4 },
  tabText: { color: C.dim, fontSize: 11, fontWeight: '600' },
  modalBg: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
  modal: { width: '80%', backgroundColor: C.panel, borderRadius: 20, padding: 24, alignItems: 'center', gap: 14 },
  modalText: { color: C.text, fontSize: 16, fontWeight: '600' },
  bar: { width: '100%', height: 6, borderRadius: 3, backgroundColor: C.panel2, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: C.accent },
  panelLabel: { color: C.dim, fontSize: 12, fontWeight: '700', paddingHorizontal: 16, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.8 },
});
