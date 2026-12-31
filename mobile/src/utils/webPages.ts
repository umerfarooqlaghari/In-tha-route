import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';

import { WEB_URL } from '@/constants/api';

/** Pages of the Velogo website that the app links to. */
export const WebPage = {
  privacy: '/privacy',
  terms: '/terms',
  deleteAccount: '/delete-account',
} as const;

/** Opens a page of the Velogo website in the in-app browser (the system browser if that fails). */
export function openWebPage(path: (typeof WebPage)[keyof typeof WebPage]) {
  const url = `${WEB_URL}${path}`;
  WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => {}));
}
