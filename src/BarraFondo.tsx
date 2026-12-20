import { useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { avanceFondo } from './update';

/** Barrita fina arriba mientras se baja una actualización por detrás. No tapa nada ni recibe toques. */
export default function BarraFondo() {
  const p = useSyncExternalStore(avanceFondo.oir, avanceFondo.valor);
  if (p === null) return null;
  const pct = Math.round(p * 100);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 50, alignItems: 'center' }}>
      <View style={{ alignSelf: 'stretch', height: 2, backgroundColor: 'rgba(255,255,255,0.12)' }}>
        <View style={{ height: 2, width: `${pct}%`, backgroundColor: '#fff' }} />
      </View>
      <Text style={{ marginTop: 4, color: '#fff', fontSize: 11, backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' }}>
        Actualizando… {pct}%
      </Text>
    </View>
  );
}
