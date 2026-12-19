import type { CapacitorConfig } from '@capacitor/cli';

// Android app that packages the web app and all of its models (works fully offline).
const config: CapacitorConfig = {
  appId: 'org.guideagent.web',
  appName: 'Guide',
  webDir: 'dist',
  android: { allowMixedContent: false },
  server: { androidScheme: 'https' }
};

export default config;
