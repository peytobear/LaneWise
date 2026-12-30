import type { CapacitorConfig } from '@capacitor/cli';

// The iPhone app wraps the same web build (dist/) in a native shell with native GPS
// (keeps running with the screen locked) and the native iOS speech engine.
const config: CapacitorConfig = {
  appId: 'app.lanewise.nav',
  appName: 'LaneWise',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    backgroundColor: '#0f1720',
  },
};

export default config;
