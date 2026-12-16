// Valores que inyecta GitHub Actions al compilar. En local quedan los de por defecto.
const apkVersion = Number(process.env.APK_VERSION || 1);

module.exports = {
  expo: {
    name: 'Ghost',
    slug: 'ghost',
    version: process.env.APP_VERSION || require('./package.json').version,
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'dark',
    backgroundColor: '#000000',
    android: {
      package: 'app.ghost.editor',
      versionCode: apkVersion,
      adaptiveIcon: {
        backgroundColor: '#000000',
        foregroundImage: './assets/android-icon-foreground.png',
        backgroundImage: './assets/android-icon-background.png',
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      permissions: ['android.permission.REQUEST_INSTALL_PACKAGES'],
      blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.SYSTEM_ALERT_WINDOW'],
      predictiveBackGestureEnabled: false,
    },
    plugins: [
      ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160, backgroundColor: '#000000' }],
      ['expo-build-properties', { android: { enableMinifyInReleaseBuilds: true, enableShrinkResourcesInReleaseBuilds: true } }],
      'expo-video',
      ['expo-audio', { microphonePermission: false }],
      ['expo-image-picker', { microphonePermission: false, cameraPermission: false }],
      ['expo-media-library', { savePhotosPermission: 'Ghost guarda tus ediciones en la galería.', granularPermissions: ['photo', 'video', 'audio'] }],
      './plugins/withReleaseSigning',
    ],
    extra: {
      updateRepo: process.env.GITHUB_REPOSITORY || '',
      runtime: process.env.RUNTIME || 'dev',
      apkVersion,
    },
  },
};
