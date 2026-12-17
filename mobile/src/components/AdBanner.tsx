import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand } from '@/constants/brand';
import { API_URL } from '@/constants/api';
import { useInThaRoute } from '@/context/InThaRouteContext';
import { api } from '@/services/apiClient';

/** An ad from the admin's Ads Manager, as the server sends it to this merchant or driver. */
type Ad = {
  id: string;
  title: string;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  /** This role's screens it is placed on, e.g. ['open_pool', 'earnings']. */
  screens: string[];
  endsAt: string | null;
  /** Where "Claim offer" goes, opened in the browser; null shows only "No thanks". */
  claimUrl: string | null;
};

const REFRESH_MS = 5 * 60_000;
/** How long an ad shows before it can be skipped. */
const SKIP_AFTER_S = 15;

/** The ads for the signed-in merchant or driver, read now and every few minutes while the app is open. */
function useAds(enabled: boolean) {
  const [ads, setAds] = useState<Ad[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      api<{ ads: Ad[] }>('GET', '/api/ads')
        .then((res) => alive && setAds(res.ads))
        .catch(() => {}); // ads are extra: a failed read just keeps the last ones
    load();
    const timer = setInterval(load, REFRESH_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && load());
    return () => {
      alive = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [enabled]);
  return enabled ? ads : [];
}

/**
 * The banner at the top of the screen for the ads placed on it, one at a time.
 * A 15-second countdown runs first; then a Skip button removes the ad and the next one (if any) appears.
 * Under the ad, "No thanks" removes it straight away, without waiting for the countdown, and
 * "Claim offer" opens the advertiser's link in the browser. Removed ads come back the next time the app starts.
 */
export function AdBanner() {
  const { role, activeScreen } = useInThaRoute();
  const ads = useAds(role === 'restaurant' || role === 'driver');
  const [skipped, setSkipped] = useState<string[]>([]);

  const ad = ads.find(
    (a) => a.screens.includes(activeScreen) && !skipped.includes(a.id) && (!a.endsAt || new Date(a.endsAt) > new Date())
  );
  if (!ad) return null;
  // Keyed by ad and screen, so each new ad (or the same ad on another screen) starts its own countdown.
  return <AdCard key={`${ad.id}:${activeScreen}`} ad={ad} onSkip={() => setSkipped((s) => [...s, ad.id])} />;
}

/** Seconds left before the ad can be skipped. Counts only while the app is open on screen. */
function useCountdown(seconds: number) {
  const [left, setLeft] = useState(seconds);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!active || left <= 0) return;
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [active, left]);
  return left;
}

function AdCard({ ad, onSkip }: { ad: Ad; onSkip: () => void }) {
  const left = useCountdown(SKIP_AFTER_S);
  const claim = ad.claimUrl;
  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.mediaBox} accessibilityLabel={`Ad: ${ad.title}`}>
          {ad.mediaType === 'video' ? (
            <AdVideo uri={`${API_URL}${ad.mediaUrl}`} />
          ) : (
            <Image source={{ uri: `${API_URL}${ad.mediaUrl}` }} style={styles.media} contentFit="cover" transition={200} />
          )}
          <View style={styles.tag}>
            <Text style={styles.tagText}>Ad</Text>
          </View>
          {left > 0 ? (
            <View style={styles.timer} accessibilityLabel={`You can skip this ad in ${left} seconds`}>
              <Text style={styles.timerText}>Skip in {left}s</Text>
            </View>
          ) : (
            <Pressable style={styles.skip} hitSlop={8} accessibilityRole="button" accessibilityLabel="Skip ad" onPress={onSkip}>
              <Text style={styles.skipText}>Skip ad</Text>
              <Ionicons name="play-skip-forward" size={12} color="#fff" />
            </Pressable>
          )}
        </View>
        <View style={styles.footer}>
          <Pressable
            style={({ pressed }) => [styles.btn, styles.noThanks, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="No thanks, close this ad"
            testID="ad-no-thanks"
            onPress={onSkip}>
            <Text style={styles.noThanksText}>No thanks</Text>
          </Pressable>
          {claim ? (
            <Pressable
              style={({ pressed }) => [styles.btn, styles.claim, pressed && { backgroundColor: Brand.colors.primaryPressed }]}
              accessibilityRole="link"
              accessibilityLabel={`Claim offer: ${ad.title}. Opens in your browser`}
              testID="ad-claim"
              onPress={() => Linking.openURL(claim).catch(() => {})}>
              <Text style={styles.claimText}>Claim offer</Text>
              <Ionicons name="open-outline" size={14} color="#fff" />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** A video ad: muted, looping, no controls. */
function AdVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.muted = true;
    p.loop = true;
    p.play();
  });
  return <VideoView player={player} style={styles.media} contentFit="cover" nativeControls={false} />;
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 2, backgroundColor: Brand.colors.bg },
  card: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Brand.colors.surface,
    borderWidth: 1,
    borderColor: Brand.colors.line,
  },
  mediaBox: { aspectRatio: 3, backgroundColor: Brand.colors.surfaceAlt },
  footer: { flexDirection: 'row', gap: 8, padding: 8 },
  btn: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pressed: { opacity: 0.7 },
  noThanks: { backgroundColor: Brand.colors.surfaceAlt },
  noThanksText: { color: Brand.colors.ink2, fontSize: 13, fontWeight: '600' },
  claim: { backgroundColor: Brand.colors.primary },
  claimText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  media: { width: '100%', height: '100%' },
  tag: {
    position: 'absolute',
    left: 8,
    top: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  tagText: { color: '#fff', fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  timer: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  timerText: { color: '#fff', fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  skip: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.7)',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  skipText: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
