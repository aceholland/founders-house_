import type { CapacitorConfig } from '@capacitor/cli';

// Android app that packages the web app and all of its models (works fully offline).
const config: CapacitorConfig = {
  appId: 'org.guideagent.web.contest',
  appName: 'Riri',
  // Allow the Android build to run alongside browser tests of the prior bundle.
  webDir: process.env.RIRI_STAGED_BUILD==='1'?'dist52':'dist',
  android: {
    allowMixedContent: false,
    includePlugins: ['@capacitor-community/text-to-speech', '@capacitor-community/speech-recognition', '@capacitor/filesystem'],
    loggingBehavior: 'none'
  },
  server: { androidScheme: 'https' }
};

export default config;
