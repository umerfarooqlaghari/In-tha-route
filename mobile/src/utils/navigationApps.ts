import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';

import type { LatLng } from '@/constants/geo';

type NavApp = { name: string; url: string };

/** Google's web directions: opens the Google Maps app if it is installed, the browser if not. */
const webDirections = (to: string) => `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=driving`;

/**
 * The maps apps on this phone that can drive to `c`. On iOS only installed apps are listed
 * (Apple Maps is always there); the app checks for Google Maps and Waze through the schemes
 * declared in app.json (LSApplicationQueriesSchemes).
 */
async function availableApps(c: LatLng): Promise<NavApp[]> {
  const to = `${c.latitude},${c.longitude}`;
  if (Platform.OS === 'ios') {
    const apps: NavApp[] = [{ name: 'Apple Maps', url: `maps://?daddr=${to}&dirflg=d` }];
    const has = (scheme: string) => Linking.canOpenURL(scheme).catch(() => false);
    if (await has('comgooglemaps://')) {
      apps.push({ name: 'Google Maps', url: `comgooglemaps://?daddr=${to}&directionsmode=driving` });
    }
    if (await has('waze://')) apps.push({ name: 'Waze', url: `waze://?ll=${to}&navigate=yes` });
    return apps;
  }
  // Android: Google Maps is on nearly every phone; Waze's link opens the Waze app when it is
  // installed (its web page otherwise).
  return [
    { name: 'Google Maps', url: `google.navigation:q=${to}&mode=d` },
    { name: 'Waze', url: `https://waze.com/ul?ll=${to}&navigate=yes` },
  ];
}

const open = (url: string, to: string) =>
  Linking.openURL(url).catch(() => Linking.openURL(webDirections(to)).catch(() => {}));

/**
 * Turn-by-turn directions in the driver's own maps app. With more than one app installed,
 * the driver picks Apple Maps, Google Maps or Waze each time.
 */
export async function openNavigation(c: LatLng) {
  const to = `${c.latitude},${c.longitude}`;
  const apps = await availableApps(c);
  if (apps.length === 1) {
    open(apps[0].url, to);
    return;
  }
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { title: 'Navigate with', options: [...apps.map((a) => a.name), 'Cancel'], cancelButtonIndex: apps.length },
      (i) => {
        if (i < apps.length) open(apps[i].url, to);
      }
    );
    return;
  }
  Alert.alert('Navigate with', undefined, [
    ...apps.map((a) => ({ text: a.name, onPress: () => open(a.url, to) })),
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}
