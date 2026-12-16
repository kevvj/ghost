// Firma el APK de release con el keystore que pasa GitHub Actions (siempre el mismo,
// si no Android no deja instalar las actualizaciones encima).
const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = (config) =>
  withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (g.includes('ghostRelease')) return cfg;
    g = g.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ghostRelease {
            storeFile file(System.getenv("KEYSTORE_PATH") ?: "debug.keystore")
            storePassword System.getenv("KEYSTORE_PASSWORD") ?: "android"
            keyAlias System.getenv("KEY_ALIAS") ?: "androiddebugkey"
            keyPassword System.getenv("KEY_PASSWORD") ?: "android"
        }`
    );
    g = g.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig System.getenv("KEYSTORE_PATH") ? signingConfigs.ghostRelease : signingConfigs.debug`
    );
    cfg.modResults.contents = g;
    return cfg;
  });
