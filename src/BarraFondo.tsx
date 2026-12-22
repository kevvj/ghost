import { useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { avanceFondo } from './update';

/** Línea fina arriba (sin texto: se montaba sobre el título) mientras se baja una actualización por detrás. No tapa nada ni recibe toques. */
export default function BarraFondo() {
  const p = useSyncExternalStore(avanceFondo.oir, avanceFondo.valor);
  const { top } = useSafeAreaInsets(); // debajo de la barra de estado y la cámara
  if (p === null) return null;
  const pct = Math.round(p * 100);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top, left: 0, right: 0, zIndex: 50, alignItems: 'center' }}>
      <View style={{ alignSelf: 'stretch', height: 3, backgroundColor: 'rgba(255,255,255,0.12)' }}>
        <View style={{ height: 3, width: `${pct}%`, backgroundColor: '#fff' }} />
      </View>
    </View>
  );
}
