// Versión automática: APK nuevo (cambio nativo) -> sube el del medio (1.1.0).
// Solo cambio de interfaz -> sube el último (1.1.1). Nada que tocar a mano.
// Uso: node scripts/next-version.js <versión anterior o vacío> <true|false: APK nuevo>
const prev = (process.argv[2] || '').replace(/^v/, '').split('.').map(Number);
const newApk = process.argv[3] === 'true';
if (prev.length !== 3 || !prev.every(Number.isFinite)) {
  process.stdout.write('1.0.0');
} else {
  const [ma, mi, pa] = prev;
  process.stdout.write(newApk ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`);
}
