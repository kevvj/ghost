// Versión automática según la importancia del cambio (no según si hay APK nuevo):
//   normal            -> sube el último   (1.2.3 -> 1.2.4)
//   "[minor]" en commit -> sube el del medio (1.2.3 -> 1.3.0)
//   "[major]" en commit -> sube el primero  (1.2.3 -> 2.0.0), casi nunca.
// Uso: node scripts/next-version.js <versión anterior o vacío> <mensajes de los commits>
const prev = (process.argv[2] || '').replace(/^v/, '').split('.').map(Number);
const msg = process.argv[3] || '';
if (prev.length !== 3 || !prev.every(Number.isFinite)) {
  process.stdout.write('1.0.0');
} else {
  const [ma, mi, pa] = prev;
  if (/\[major\]/i.test(msg)) process.stdout.write(`${ma + 1}.0.0`);
  else if (/\[minor\]/i.test(msg)) process.stdout.write(`${ma}.${mi + 1}.0`);
  else process.stdout.write(`${ma}.${mi}.${pa + 1}`);
}
