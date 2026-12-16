// Huella de todo lo nativo. Si cambia, hace falta un APK nuevo; si no, basta con el bundle JS.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const inputs = ['package-lock.json', 'app.config.js', 'plugins', 'modules/ghost-native/android', 'modules/ghost-native/expo-module.config.json', 'assets'];

function walk(p, out) {
  const full = path.join(root, p);
  if (!fs.existsSync(full)) return;
  if (fs.statSync(full).isDirectory()) {
    if (/(^|[\/])(build|\.cxx)$/.test(p)) return;
    for (const f of fs.readdirSync(full).sort()) walk(path.join(p, f), out);
  } else out.push(p.replace(/\\/g, '/'));
}

const files = [];
inputs.forEach((p) => walk(p, files));
const h = crypto.createHash('sha256');
for (const f of files) {
  h.update(f);
  // Normaliza saltos de línea para que Windows y Linux den la misma huella.
  const buf = fs.readFileSync(path.join(root, f));
  h.update(/\.(png|jpg|jks)$/.test(f) ? buf : buf.toString('utf8').replace(/\r\n/g, '\n'));
}
process.stdout.write(h.digest('hex').slice(0, 16));
