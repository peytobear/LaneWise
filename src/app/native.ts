// Native (iPhone app) versions of the things a browser does less well. In a normal browser
// every function here falls back to the web API, so the same build runs in both.
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin, Location as BgLocation } from '@capacitor-community/background-geolocation';
import { KeepAwake } from '@capacitor-community/keep-awake';

export const isNativeApp = Capacitor.isNativePlatform();

export interface RawFix { lon: number; lat: number; accuracy: number; speed: number | null; heading: number | null; time: number }

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

/**
 * Continuous GPS for driving. In the app this keeps working with the screen locked or while
 * another app is open (iOS shows the blue location pill). Returns a function that stops it.
 */
export function watchLocation(onFix: (f: RawFix) => void, onError: (denied: boolean, message: string) => void): () => void {
  if (isNativeApp) {
    let id: string | null = null, stopped = false;
    BackgroundGeolocation.addWatcher(
      { backgroundMessage: 'LaneWise is guiding you.', backgroundTitle: 'Navigating', requestPermissions: true, stale: false, distanceFilter: 0 },
      (loc?: BgLocation, err?: { code?: string; message?: string }) => {
        if (err) { onError(err.code === 'NOT_AUTHORIZED', err.message ?? 'Location error'); return; }
        if (loc) onFix({ lon: loc.longitude, lat: loc.latitude, accuracy: loc.accuracy, speed: loc.speed, heading: loc.bearing, time: loc.time ?? Date.now() });
      },
    ).then((w) => { if (stopped) BackgroundGeolocation.removeWatcher({ id: w }); else id = w; }).catch((e: Error) => onError(false, e.message));
    return () => { stopped = true; if (id) BackgroundGeolocation.removeWatcher({ id }); };
  }
  const wid = navigator.geolocation.watchPosition(
    (p) => onFix({ lon: p.coords.longitude, lat: p.coords.latitude, accuracy: p.coords.accuracy, speed: p.coords.speed, heading: p.coords.heading, time: p.timestamp }),
    (e) => onError(e.code === 1, e.message),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
  return () => navigator.geolocation.clearWatch(wid);
}

/** Keep the screen on while driving. Returns a release function. */
export async function keepScreenOn(): Promise<() => void> {
  if (isNativeApp) {
    await KeepAwake.keepAwake().catch(() => {});
    return () => { KeepAwake.allowSleep().catch(() => {}); };
  }
  try {
    let lock: WakeLockSentinel | null = (await navigator.wakeLock?.request('screen')) ?? null;
    const again = async () => { if (document.visibilityState === 'visible' && lock?.released) lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null; };
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); lock?.release().catch(() => {}); };
  } catch {
    return () => {};
  }
}
