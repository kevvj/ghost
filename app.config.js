// Valores que inyecta GitHub Actions al compilar. En local quedan los de por defecto.
const apkVersion = Number(process.env.APK_VERSION || 1);

// Ícono de la app: 'invertido' (fantasma negro sobre blanco, el oficial) u 'original' (blanco sobre negro).
// Solo el ícono de fuera: dentro de la app y al cargar va siempre el original.
const logo = 'invertido';
const arte = logo === 'invertido' ? './assets/invertido' : './assets';
const fondo = logo === 'invertido' ? '#FFFFFF' : '#000000';

module.exports = {
  expo: {
    name: 'Ghost',
    slug: 'ghost',
    version: process.env.APP_VERSION || require('./package.json').version,
    orientation: 'portrait',
    icon: `${arte}/icon.png`,
    userInterfaceStyle: 'dark',
    backgroundColor: '#000000',
    android: {
      package: 'app.ghost.editor',
      versionCode: apkVersion,
      adaptiveIcon: {
        backgroundColor: fondo,
        foregroundImage: `${arte}/android-icon-foreground.png`,
        backgroundImage: `${arte}/android-icon-background.png`,
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      permissions: ['android.permission.REQUEST_INSTALL_PACKAGES'],
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      predictiveBackGestureEnabled: false,
    },
    plugins: [
      ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160, backgroundColor: '#000000' }],
      ['expo-build-properties', { android: { enableMinifyInReleaseBuilds: true, enableShrinkResourcesInReleaseBuilds: true } }],
      'expo-video',
      ['expo-audio', { microphonePermission: false }],
      ['expo-image-picker', { microphonePermission: false, cameraPermission: false }],
      ['expo-media-library', { savePhotosPermission: 'Ghost guarda tus ediciones en la galería.', granularPermissions: ['photo', 'video', 'audio'] }],
      // Recibir links, videos, fotos y audios desde "Compartir" de otras apps.
      ['expo-sharing', { android: { enabled: true, singleShareMimeTypes: ['text/plain', 'video/*', 'image/*', 'audio/*'] } }],
      './plugins/withReleaseSigning',
    ],
    extra: {
      updateRepo: process.env.GITHUB_REPOSITORY || '',
      runtime: process.env.RUNTIME || 'dev',
      apkVersion,
      // Descargas por link: API en el VPS (servidor/). La clave solo frena a curiosos.
      linkServer: 'https://ghost.157-137-234-182.sslip.io',
      linkKey: process.env.GHOST_KEY || '',
    },
  },
};
