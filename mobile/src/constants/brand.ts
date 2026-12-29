/**
 * Velogo — Design System
 *
 * Neutral, airy surfaces (Uber-style) with the purple of the Velogo logo
 * used sparingly as an accent: primary actions, active states and brand
 * marks only. Everything else stays calm and neutral.
 */
export const Brand = {
  colors: {
    // Surfaces
    bg: '#F6F7F9',
    surface: '#FFFFFF',
    surfaceAlt: '#F1F2F5',
    overlay: 'rgba(17, 18, 20, 0.36)',

    // Lines
    line: '#ECEDF0',
    lineStrong: '#DADCE1',

    // Ink (text)
    ink: '#14151A',
    ink2: '#50535C',
    ink3: '#8B8F98',
    inkInverse: '#FFFFFF',

    // Brand accent — the purple of the Velogo logo
    primary: '#872CE3',
    primaryPressed: '#600FC1',
    primarySoft: '#F5EDFE',
    primaryLine: '#E3D0FC',
    brandDeep: '#270450', // the "Velogo" lettering

    // Status
    success: '#14A35A',
    successSoft: '#EAF8F0',
    warning: '#C27803',
    warningSoft: '#FFF6E6',
    info: '#2F6FED',
    infoSoft: '#EEF3FE',

    // Order sources (badge dots and drop-off pins)
    deliveroo: '#16A34A', // green
    uberEats: '#000000', // black
    eatPresto: '#7A5AF8', // purple: restaurant's own (direct) orders
    justEat: '#FF8000', // orange
  },
  radius: {
    sm: 8,
    md: 12,
    lg: 16,
    xl: 22,
    pill: 999,
  },
  space: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 28,
  },
  type: {
    display: { fontSize: 30, fontWeight: '700' as const, letterSpacing: -0.6 },
    title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
    heading: { fontSize: 17, fontWeight: '600' as const, letterSpacing: -0.2 },
    body: { fontSize: 15, fontWeight: '400' as const },
    bodyStrong: { fontSize: 15, fontWeight: '600' as const },
    caption: { fontSize: 13, fontWeight: '400' as const },
    captionStrong: { fontSize: 13, fontWeight: '600' as const },
    micro: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.4 },
  },
  shadow: {
    card: {
      shadowColor: '#0B0C10',
      shadowOpacity: 0.05,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    floating: {
      shadowColor: '#0B0C10',
      shadowOpacity: 0.12,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
  },
};

export type SourceKey = 'Deliveroo' | 'Uber Eats' | 'Eat Presto POS' | 'Just Eat';

export const SOURCE_COLORS: Record<SourceKey, string> = {
  Deliveroo: Brand.colors.deliveroo,
  'Uber Eats': Brand.colors.uberEats,
  'Eat Presto POS': Brand.colors.eatPresto,
  'Just Eat': Brand.colors.justEat,
};

/** Colour for an order's source; anything not from a delivery app counts as a direct order. */
export const sourceColor = (source: string) => SOURCE_COLORS[source as SourceKey] ?? Brand.colors.eatPresto;

export const formatGbp = (value: number) => `£${value.toFixed(2)}`;

/** Pool time: "45 s", "2 min", "2 min 30 s". */
export const formatPoolTime = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (!m) return `${s} s`;
  return s ? `${m} min ${s} s` : `${m} min`;
};
/**
 * One tap on the pool-time stepper: 30 s steps up to 5 min, 1 min steps up to 10 min, then
 * 5 min steps, from 30 s to 30 min. `direction`: 1 for +, -1 for −.
 */
export function stepPoolTime(seconds: number, direction: 1 | -1) {
  const step = (s: number) => (s < 300 ? 30 : s < 600 ? 60 : 300);
  const next =
    direction > 0
      ? Math.floor(seconds / step(seconds)) * step(seconds) + step(seconds)
      : Math.ceil(seconds / step(seconds - 1)) * step(seconds - 1) - step(seconds - 1);
  return Math.max(30, Math.min(1800, next));
}


export const formatCountdown = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
};

/** A merchant's delivery charge in words: "£5.00 for the first 2 mi, then £0.19 per 0.1 mi". */
export const feeRule = (c: { feePerDeliveryGbp: number; includedMiles?: number; extraPerTenthMileGbp?: number }) =>
  `${formatGbp(c.feePerDeliveryGbp)} for the first ${c.includedMiles ?? 2} mi` +
  ((c.extraPerTenthMileGbp ?? 0) > 0 ? `, then ${formatGbp(c.extraPerTenthMileGbp ?? 0)} per 0.1 mi` : '');
