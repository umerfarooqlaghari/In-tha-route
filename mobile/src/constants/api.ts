/**
 * Base URL of the Velogo API.
 * Override per build with EXPO_PUBLIC_API_URL (e.g. http://localhost:5000 for a local backend).
 */
export const API_URL = (
  process.env.EXPO_PUBLIC_API_URL ?? 'https://in-the-route-app.onrender.com'
).replace(/\/+$/, '');

/** The Velogo website (privacy policy, terms, account deletion). Override with EXPO_PUBLIC_WEB_URL. */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? 'https://in-tha-route.vercel.app').replace(/\/+$/, '');
