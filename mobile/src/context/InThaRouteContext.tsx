import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';

import { LatLng, registerPostcodeCoords } from '@/constants/geo';
import { ApiError, AuthSession, AuthUser, logoutRequest } from '@/services/authApi';
import {
  api,
  configureApiClient,
  currentRefreshToken,
  refreshSession,
  setApiSession,
} from '@/services/apiClient';
import { useDriverLocation } from '@/services/driverLocation';
import {
  announceNewPoolOrders,
  resetPoolAnnouncements,
  unregisterForPush,
  usePushNotifications,
} from '@/services/pushNotifications';
import { clearSession, loadSession, saveSession } from '@/services/sessionStore';
import type { PickedImage } from '@/utils/pickImage';

export type UserRole = 'restaurant' | 'driver' | 'admin';

export type OrderSource = 'Deliveroo' | 'Uber Eats' | 'Eat Presto POS' | 'Just Eat' | 'Phone order' | 'Other';

export type DriverPolicy = 'open_platform' | 'own_drivers' | 'hybrid';

export type Vehicle = 'Motorcycle / Scooter' | 'Car' | 'E-Bike';

export interface OrderItem {
  quantity: number;
  name: string;
  price: number;
}

/** A receipt read by OCR on the server: a draft order the staff check before posting. */
/** What the staff type in for an order taken on the phone. */
export interface ManualOrderFields {
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  postcode: string;
  phoneAccessCode: string;
  deliveryInstructions: string;
  orderTotalGbp: number;
}

export interface ReceiptTemplate {
  id: string;
  source: OrderSource;
  externalOrderId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPostcode: string;
  customerName: string;
  customerPhone: string;
  phoneAccessCode?: string;
  directCustomerPhone?: string;
  deliveryAddress: string;
  postcode: string;
  deliveryInstructions: string;
  restaurantPickupNote: string;
  distanceMiles: number;
  suggestedPrepMinutes: number;
  printedTime: string;
  orderTotalGbp: number;
  items: OrderItem[];
  /** What the restaurant will be charged for a platform driver. */
  estimatedFeeGbp: number;
  /** The scanned photo, kept on the server and attached to the order when it is posted. */
  receiptFileId?: string;
  pickupCoords?: LatLng | null;
  dropoffCoords?: LatLng | null;
  mapCoords: {
    pickupX: number;
    pickupY: number;
    dropoffX: number;
    dropoffY: number;
  };
}

export type OrderStatus =
  | 'preparing'
  | 'ready_for_pickup'
  | 'batched_offered'
  | 'driver_assigned'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export interface LiveOrder {
  id: string;
  source: OrderSource;
  externalOrderId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPostcode: string;
  /** Only sent to drivers and admins. */
  restaurantPhone?: string;
  customerName: string;
  customerPhone: string;
  phoneAccessCode?: string;
  directCustomerPhone?: string;
  deliveryAddress: string;
  postcode: string;
  deliveryInstructions: string;
  restaurantPickupNote: string;
  /** Delivery trip: restaurant to customer. */
  distanceMiles: number;
  /** Pool only: straight-line miles from the driver's GPS position to the restaurant, or null if unknown. */
  pickupMilesAway?: number | null;
  prepMinutes: number;
  readyAt?: string;
  /** Counts down locally between refreshes. */
  remainingSeconds: number;
  orderTotalGbp: number;
  items: OrderItem[];
  dispatchType: 'open_platform' | 'own_driver';
  status: OrderStatus;
  assignedDriverId?: string;
  assignedDriverName?: string;
  /** Whether the driver who has it is the restaurant's own or a platform driver. */
  assignedDriverType?: 'platform_contracted' | 'restaurant_own';
  /** Posted to the pool for the restaurant's own drivers and platform drivers alike. */
  hybrid?: boolean;
  batchId?: string;
  batchPosition?: number;
  restaurantFeeGbp: number;
  driverPayoutGbp: number;
  /** Admin only. */
  platformMarginGbp?: number;
  /** Order pool only: what this order would pay the driver if added now. */
  nextPayoutGbp?: number;
  /** Order pool only: orders that fit one run together share this id (a double or triple delivery). */
  poolGroupId?: string;
  /** Order pool only: how many orders are in its double or triple delivery. */
  poolGroupSize?: number;
  /** Order pool only: this driver tapped Reject on it. It stays at the bottom of their pool. */
  rejectedByYou?: boolean;
  /** Driver, in their run: seconds left to cancel it (only for 2 minutes after accepting). Counts down locally. */
  driverCancelSecondsLeft?: number;
  /** In the pool: seconds left before it leaves the pool (0: nobody took it in time). Counts down locally. */
  poolSecondsLeft?: number;
  /** Which pool window this is; it changes each time the order goes back into the pool. */
  poolExpiresAt?: string;
  /** Restaurant and admin: nobody has taken it yet, or the delivery is running late. */
  attention?: 'no_driver' | 'late_delivery';
  /** The photo of the scanned receipt was kept and can be opened (a driver: only for orders in their run). */
  hasReceipt?: boolean;
  /** The customer didn't answer and the driver left it at the door. */
  leftAtDoor?: boolean;
  /** The driver's photo of where it was left (merchant and admin only). */
  hasDeliveryPhoto?: boolean;
  createdAtLabel: string;
  pickupCoords?: LatLng | null;
  dropoffCoords?: LatLng | null;
  mapCoords: {
    pickupX: number;
    pickupY: number;
    dropoffX: number;
    dropoffY: number;
  };
}

export interface KycDocument {
  id: string;
  type?: string;
  title: string;
  subtitle: string;
  value: string;
  status: 'verified' | 'pending' | 'missing';
  updatedAt: string;
  hasFile?: boolean;
  /** What was uploaded: a photo, a PDF or a .docx file. */
  fileType?: 'image' | 'pdf' | 'word';
  /** Licence, insurance, ID and right to work run out; NI and bank details don't. */
  canExpire?: boolean;
  /** YYYY-MM-DD, set by an admin; null when not recorded. */
  expiresOn?: string | null;
  /** 'expiring' means within 30 days. */
  expiryState?: 'valid' | 'expiring' | 'expired' | null;
}

export interface DriverProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  driverType: 'platform_contracted' | 'restaurant_own';
  employerRestaurantId?: string;
  employerRestaurantName?: string;
  vehicle: Vehicle;
  plateNumber: string;
  status: 'approved_online' | 'pending_kyc' | 'offline';
  approval?: 'approved' | 'rejected' | 'pending';
  isOnline?: boolean;
  /** Last GPS position, if recent (admin map and the driver's own profile). */
  location?: (LatLng & { updatedAt: string }) | null;
  rating: number;
  completedDeliveries: number;
  /** Orders still to collect or deliver; at the admin's max the driver can take no more. */
  activeOrders?: number;
  niNumber?: string;
  bankAccount?: string;
  kycDocuments: KycDocument[];
}

export interface RestaurantPartner {
  id: string;
  name: string;
  address: string;
  postcode: string;
  phone: string;
  driverPolicy: DriverPolicy;
  /** Its own time (seconds) in the pool, or null for the admin's standard time. */
  poolWindowSeconds?: number | null;
  activeOrdersCount: number;
  completedTodayCount: number;
  pickupSafetyNote: string;
  coords?: LatLng | null;
  /** Admin dashboard only. */
  isActive?: boolean;
  ownerName?: string;
  ownerEmail?: string;
  /** The fee the admin set for this merchant; null means the standard fee. */
  customFeeGbp?: number | null;
  feePerDeliveryGbp?: number;
  credits?: MerchantCreditTotals;
}

/** Per-merchant credit totals on the admin dashboard (1 credit = £1). */
export interface MerchantCreditTotals {
  balance: number;
  held: number;
  available: number;
  addedCredits: number;
  purchasedCredits: number;
  usedCredits: number;
  paidGbp: number;
  lastPurchaseAt: string | null;
  deliveriesLeft: number | null;
}

/** A merchant's own credits. Bought on the web; the app only shows them. */
export interface CreditSummary {
  balance: number;
  /** Fees of live platform orders, taken when each is delivered. */
  held: number;
  available: number;
  feePerDeliveryGbp: number;
  customFee: boolean;
  /** The minimum fee covers this many miles; each 0.1 mile beyond adds extraPerTenthMileGbp. */
  includedMiles?: number;
  extraPerTenthMileGbp?: number;
  deliveriesLeft: number | null;
  addedCredits: number;
  usedCredits: number;
  paidGbp: number;
  deliveriesCharged: number;
}

export type CreditKind = 'purchase' | 'grant' | 'adjustment' | 'delivery';

export interface CreditTransaction {
  id: string;
  restaurantId: string;
  restaurantName: string;
  kind: CreditKind;
  credits: number;
  amountPaidGbp: number | null;
  orderId?: string;
  externalOrderId?: string;
  note: string;
  createdByName?: string;
  createdAt: string;
}

export interface AlgorithmConfig {
  baseDistanceMiles: number;
  baseRestaurantChargeGbp: number;
  extraMileRestaurantChargeGbp: number;
  extraMileDriverPayoutGbp: number;
  maxBatchSize: number;
  steppedDriverPayoutsGbp: number[];
  /** Driver's share (%) of an order's charge by its place in the run: 80, 75, 70, ... */
  driverPayoutPercents: number[];
  maxPrepTimeWindowMinutes: number;
  maxPickupRadiusMiles: number;
  /** Pool orders delivered within this many miles of each other can be shown as one double or triple. */
  maxDropoffRadiusMiles: number;
  /** Platform drivers within this many miles of the restaurant see a new order. */
  offerRadiusMiles: number;
  /** On: every platform driver sees every open order, however far away. */
  noDistanceLimit: boolean;
  /** Standard time (seconds) an order stays in the pool; a merchant may set its own. */
  poolWindowSeconds: number;
}

/** How full a driver's run is (the admin's max orders at once applies to every driver). */
export interface DriverCapacity {
  activeOrders: number;
  maxOrders: number;
  /** Why the open pool is empty for this driver, if it is. */
  poolBlockedBy: 'offline' | 'no_location' | 'full' | null;
}

export interface DriverEarnings {
  week: { day: string; value: number }[];
  totalGbp: number;
  trips: number;
  onlineHours: number;
  rating: number;
  recentTrips: { id: string; title: string; time: string; pay: number }[];
}

/** Admin pricing screen figures, calculated by the server. */
export interface PricingSummary {
  tiers: { position: number; percent?: number; driverPayGbp: number; platformKeepsGbp: number }[];
  simulations: {
    orders: number;
    restaurantsPayGbp: number;
    driverEarnsGbp: number;
    profitGbp: number;
    driverShare: number;
  }[];
}

export interface AdminTotals {
  billedGbp: number;
  driverPayGbp: number;
  profitGbp: number;
}

type BatchStatus = 'offered' | 'accepted_navigating' | 'declined';

/** Server estimate for the stops still to do in the current run. */
export interface RouteEstimate {
  miles: number;
  minutes: number;
  /** Google encoded road route from the driver through the remaining stops; '' when not available. */
  polyline?: string;
  source?: 'road' | 'straight';
}

/** An online platform driver as a merchant's live map shows them (short name, no contact details). */
export interface PlatformRider {
  id: string;
  name: string;
  driverType: 'platform_contracted';
  isOnline: true;
  location: (LatLng & { updatedAt: string }) | null;
  activeOrders: number;
}

/** What `GET /api/{role}/dashboard` returns. Every change endpoint returns a fresh one too. */
interface Dashboard {
  role: UserRole;
  orders: LiveOrder[];
  drivers: DriverProfile[];
  restaurants: RestaurantPartner[];
  algorithm: AlgorithmConfig;
  activeRestaurantId?: string;
  me?: DriverProfile;
  currentBatchId?: string | null;
  driverBatchStatus?: BatchStatus;
  activeStopIndex?: number;
  isOnline?: boolean;
  routeEstimate?: RouteEstimate | null;
  earnings?: DriverEarnings;
  capacity?: DriverCapacity;
  pricingSummary?: PricingSummary;
  totals?: AdminTotals;
  /** Restaurant: its credits. */
  credits?: CreditSummary;
  /** Restaurant: every online platform driver, for the live riders map. */
  platformRiders?: PlatformRider[];
}

export interface RoleScreen {
  key: string;
  title: string;
  subtitle: string;
  icon: string;
}

export const ROLE_SCREENS: Record<UserRole, RoleScreen[]> = {
  restaurant: [
    { key: 'scan_receipt', title: 'New order', subtitle: 'Scan a receipt or type one in', icon: 'scan-outline' },
    { key: 'live_orders', title: 'Live orders', subtitle: 'Prep timers & couriers', icon: 'time-outline' },
    { key: 'past_orders', title: 'Past orders', subtitle: 'Delivered orders', icon: 'receipt-outline' },
    { key: 'analytics', title: 'Analytics', subtitle: 'Sales, orders & trends', icon: 'stats-chart-outline' },
    { key: 'live_riders', title: 'Live riders', subtitle: 'Drivers on the map', icon: 'locate-outline' },
    { key: 'messages', title: 'Messages', subtitle: 'Chats with drivers', icon: 'chatbubbles-outline' },
    { key: 'own_drivers', title: 'My drivers', subtitle: 'Your in-house team', icon: 'people-outline' },
    { key: 'credits', title: 'Credits', subtitle: 'Balance & usage', icon: 'wallet-outline' },
    { key: 'dispatch_policy', title: 'Delivery settings', subtitle: 'Who delivers your orders', icon: 'options-outline' },
    { key: 'account', title: 'Account', subtitle: 'Profile, password & delete', icon: 'person-circle-outline' },
  ],
  driver: [
    { key: 'live_route', title: 'Drive', subtitle: 'Offers & navigation', icon: 'navigate-outline' },
    { key: 'open_pool', title: 'Order pool', subtitle: 'Orders near you · first to accept', icon: 'layers-outline' },
    { key: 'messages', title: 'Messages', subtitle: 'Chats with merchants', icon: 'chatbubbles-outline' },
    { key: 'earnings', title: 'Earnings', subtitle: 'Payouts & trips', icon: 'wallet-outline' },
    { key: 'order_history', title: 'Past orders', subtitle: 'Deliveries & pay', icon: 'receipt-outline' },
    { key: 'kyc_docs', title: 'Documents', subtitle: 'Licence, insurance & ID', icon: 'document-text-outline' },
    { key: 'driver_guide', title: 'Driver guide', subtitle: 'How it works, step by step', icon: 'book-outline' },
    { key: 'account', title: 'Account', subtitle: 'Profile, password & delete', icon: 'person-circle-outline' },
  ],
  admin: [
    { key: 'live_ledger', title: 'Overview', subtitle: 'Live map & revenue', icon: 'map-outline' },
    { key: 'admin_orders', title: 'Live orders', subtitle: 'Search, filter & manage', icon: 'receipt-outline' },
    { key: 'pricing_algorithm', title: 'Pricing', subtitle: 'Fees & batch payouts', icon: 'calculator-outline' },
    { key: 'driver_kyc', title: 'Drivers', subtitle: 'Approve & contract', icon: 'shield-checkmark-outline' },
    { key: 'partner_restaurants', title: 'Merchants', subtitle: 'Partners & policies', icon: 'storefront-outline' },
    { key: 'admin_credits', title: 'Credits', subtitle: 'Payments & usage', icon: 'wallet-outline' },
    { key: 'account', title: 'Account', subtitle: 'Profile, password & delete', icon: 'person-circle-outline' },
  ],
};

/** Shown until the first dashboard arrives; the server's values replace it. */
const DEFAULT_ALGORITHM: AlgorithmConfig = {
  baseDistanceMiles: 2.0,
  baseRestaurantChargeGbp: 5.0,
  extraMileRestaurantChargeGbp: 1.9,
  extraMileDriverPayoutGbp: 0,
  maxBatchSize: 5,
  steppedDriverPayoutsGbp: [4.0, 3.2, 2.8, 2.5, 2.2, 2.0, 1.9, 1.8],
  driverPayoutPercents: [80, 75, 70, 65, 60, 55, 50, 50],
  maxPrepTimeWindowMinutes: 15,
  maxPickupRadiusMiles: 0.8,
  maxDropoffRadiusMiles: 1.5,
  offerRadiusMiles: 3,
  noDistanceLimit: false,
  poolWindowSeconds: 1800,
};

const POLL_MS = 12_000;
/** The admin panel matches the web panel, which re-reads every 10 seconds. */
const ADMIN_POLL_MS = 10_000;

/** A message the user can act on, preferring the first field error. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const first = Object.values(err.fields)[0];
    return first ?? err.message;
  }
  return 'Something went wrong. Please try again.';
}

const showError = (err: unknown, title = 'Couldn’t complete that') => Alert.alert(title, errorMessage(err));

/** Remember real coordinates the server sent, so map pins land in the right place. */
function registerCoords(d: Dashboard) {
  d.restaurants.forEach((r) => registerPostcodeCoords(r.postcode, r.coords));
  d.orders.forEach((o) => {
    registerPostcodeCoords(o.restaurantPostcode, o.pickupCoords);
    registerPostcodeCoords(o.postcode, o.dropoffCoords);
  });
}

type AddDriverResult = { ok: true } | { ok: false; message: string; fields: Record<string, string> };

interface InThaRouteContextType {
  /** True while the saved session is being read on launch. */
  isRestoring: boolean;
  isLoggedIn: boolean;
  role: UserRole;
  activeScreen: string;
  setActiveScreen: (screen: string) => void;
  /** Screens this account may open (a driver awaiting approval only sees Documents). */
  screens: RoleScreen[];
  /** The signed-in account, as returned by the API. */
  user: AuthUser | null;
  /** Enter the app with a session from the signup or login API. */
  signIn: (session: AuthSession) => void;
  logout: () => void;
  /** The account's details changed (name, email, logo): show and keep the new ones. */
  updateUser: (user: AuthUser) => void;
  /** The account was deleted on the server: leave the app without calling it again. */
  accountDeleted: () => void;

  /** True once the first dashboard for this account has loaded. */
  isDashboardReady: boolean;
  dashboardError: string | null;
  refreshDashboard: () => Promise<void>;
  /** When the dashboard last arrived from the server (ms since epoch, 0 before the first). */
  dashboardSyncedAt: number;

  orders: LiveOrder[];
  drivers: DriverProfile[];
  /** Restaurant: every online platform driver (live riders map). */
  platformRiders: PlatformRider[];
  restaurants: RestaurantPartner[];
  algorithm: AlgorithmConfig;
  activeRestaurantId: string;
  setActiveRestaurantId: (id: string) => void;

  // Driver
  me: DriverProfile | null;
  isOnline: boolean;
  setOnline: (online: boolean) => Promise<boolean>;
  /** This device's GPS position while the driver is online or on a run. */
  myLocation: LatLng | null;
  routeEstimate: RouteEstimate | null;
  earnings: DriverEarnings | null;
  capacity: DriverCapacity | null;
  currentBatchId: string | null;
  driverBatchStatus: BatchStatus;
  activeStopIndex: number;
  acceptCurrentBatch: () => Promise<boolean>;
  declineCurrentBatch: () => Promise<boolean>;
  advanceActiveStop: () => Promise<boolean>;
  /** Driver, at a drop-off: the customer didn't answer, so the order is left at the door with a photo. */
  leaveAtDoor: (image: PickedImage) => Promise<boolean>;
  /** "Find new orders" / "Refresh": closes a finished run and asks for the next offer. */
  findNewOrders: () => Promise<boolean>;
  appendOrderToDriverBatch: (orderId: string) => Promise<{ ok: boolean; message: string }>;
  /** Driver: remove a pool order from my pool only. */
  rejectPoolOrder: (orderId: string) => Promise<boolean>;
  /** Driver: cancel an order I accepted (within 2 minutes, before collecting); it goes back to the pool. */
  cancelMyOrder: (orderId: string) => Promise<boolean>;
  /** Driver: take a double or triple delivery from the pool in one go. */
  acceptPoolGroup: (orderIds: string[]) => Promise<{ ok: boolean; message: string }>;
  /** Driver: move a double or triple delivery to the bottom of my pool. */
  rejectPoolGroup: (orderIds: string[]) => Promise<boolean>;
  uploadDriverKycDoc: (docId: string, image: PickedImage) => Promise<boolean>;

  // Restaurant
  scanReceipt: (image: PickedImage) => Promise<ReceiptTemplate | null>;
  /** An order taken on the phone and typed in: a draft like a scanned one (distance, fee), to check and post. */
  draftManualOrder: (fields: ManualOrderFields) => Promise<ReceiptTemplate | null>;
  publishScannedOrder: (params: {
    template: ReceiptTemplate;
    prepMinutes: number;
    dispatchType: 'open_platform' | 'own_driver' | 'hybrid';
    ownDriverId?: string;
    customAddress?: string;
    customPostcode?: string;
    customAccessCode?: string;
    /** The note for the driver, as the restaurant left it after checking the scan. */
    customNote?: string;
  }) => Promise<LiveOrder | null>;
  markOrderReady: (orderId: string) => Promise<boolean>;
  /** Restaurant: an order nobody took goes back into the pool for a new window. */
  findDriversAgain: (orderId: string) => Promise<boolean>;
  /** Restaurant: an order nobody took is given to one of its own drivers. */
  assignOrderToOwnDriver: (orderId: string, driverId: string) => Promise<boolean>;
  /** Restaurant or admin: cancel an order the driver has not collected yet. */
  cancelOrder: (orderId: string, reason?: string) => Promise<boolean>;
  /** Admin: take an order off its driver and offer it to other drivers. */
  releaseOrder: (orderId: string) => Promise<boolean>;
  addRestaurantOwnDriver: (params: {
    name: string;
    email: string;
    password: string;
    phone: string;
    vehicle: Vehicle;
    plateNumber: string;
  }) => Promise<AddDriverResult>;
  updateRestaurantPolicy: (restaurantId: string, policy: DriverPolicy) => Promise<boolean>;
  /** Merchant: its own pool time in seconds, or null for the admin's standard time. */
  updatePoolTime: (restaurantId: string, seconds: number | null) => Promise<boolean>;

  // Admin
  pricingSummary: PricingSummary | null;
  totals: AdminTotals | null;
  approveDriverKyc: (driverId: string) => Promise<boolean>;
  /** Admin: when a driver's document runs out (YYYY-MM-DD); null clears it. */
  setDocumentExpiry: (documentId: string, expiresOn: string | null) => Promise<boolean>;
  rejectDriverKyc: (driverId: string, reason?: string) => Promise<boolean>;
  updateAlgorithmConfig: (partial: Partial<AlgorithmConfig>) => Promise<boolean>;
  /** Admin: the driver's share (%) of an order at this place in the run. */
  updatePayoutPercentAt: (orderPositionIndex: number, percent: number) => Promise<boolean>;
  /** Admin: this merchant's own per-delivery fee (null: back to the standard fee). */
  updateMerchantFee: (restaurantId: string, feeGbp: number | null) => Promise<boolean>;
  /** Admin: turn a merchant's account off (signed out everywhere) or back on. */
  setMerchantActive: (restaurantId: string, active: boolean) => Promise<boolean>;
  /** Admin: add (positive) or remove (negative) credits by hand. */
  adjustMerchantCredits: (restaurantId: string, credits: number, note: string) => Promise<boolean>;

  /** Restaurant: its credits (null before the first dashboard). */
  credits: CreditSummary | null;
}

const InThaRouteContext = createContext<InThaRouteContextType | undefined>(undefined);

interface DashboardState {
  data: Dashboard | null;
  /** When `data` arrived, so countdowns keep ticking between refreshes. */
  receivedAt: number;
}

const EMPTY: DashboardState = { data: null, receivedAt: 0 };

export function InThaRouteProvider({ children }: { children: React.ReactNode }) {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [role, setRoleState] = useState<UserRole>('restaurant');
  const [activeScreen, setActiveScreen] = useState<string>('scan_receipt');

  const [dash, setDash] = useState<DashboardState>(EMPTY);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const roleRef = useRef<UserRole | null>(null);
  // Responses are applied only if no newer request has already been applied,
  // so a slow poll never overwrites the result of a later change.
  const requestSeq = useRef(0);
  const appliedSeq = useRef(0);

  /* ---------------------------------------------------------------------- */
  /* Session                                                                 */
  /* ---------------------------------------------------------------------- */

  // The role always comes from the server (or from the profile it returned
  // earlier and we stored securely), never from a choice in the UI.
  const enter = useCallback((account: AuthUser) => {
    setUser(account);
    if (roleRef.current !== account.role) {
      roleRef.current = account.role;
      setRoleState(account.role);
      setActiveScreen(ROLE_SCREENS[account.role][0].key);
      setDash(EMPTY);
    }
    setIsLoggedIn(true);
  }, []);

  const signOutLocally = useCallback(() => {
    setApiSession(null);
    roleRef.current = null;
    requestSeq.current += 1;
    appliedSeq.current = requestSeq.current;
    setUser(null);
    setDash(EMPTY);
    setDashboardError(null);
    setIsLoggedIn(false);
    clearSession();
  }, []);

  const signIn = (next: AuthSession) => {
    setApiSession(next.tokens);
    enter(next.user);
    saveSession(next);
  };

  const updateUser = (next: AuthUser) => {
    setUser(next);
    const refreshToken = currentRefreshToken();
    if (refreshToken) saveSession({ user: next, tokens: { refreshToken } } as AuthSession);
  };

  const logout = () => {
    const token = currentRefreshToken();
    // Stop notifications to this phone first (needs the session), but never wait long for it.
    Promise.race([unregisterForPush(), new Promise((r) => setTimeout(r, 3000))]).finally(() => {
      if (token) logoutRequest(token);
      signOutLocally();
    });
  };

  // On launch: reopen the saved account straight away, then confirm it with the
  // server. If the server rejects the session (expired, revoked, account
  // disabled) the user is signed out; if the server is just unreachable they stay in.
  useEffect(() => {
    let cancelled = false;
    configureApiClient({
      onSession: (session) => {
        if (cancelled) return;
        enter(session.user);
        saveSession(session);
      },
      onExpired: () => {
        if (!cancelled) signOutLocally();
      },
    });
    (async () => {
      const stored = await loadSession();
      if (cancelled) return;
      if (!stored) {
        setIsRestoring(false);
        return;
      }
      setApiSession({ refreshToken: stored.refreshToken });
      enter(stored.user);
      setIsRestoring(false);
      // Sign-out on rejection is handled by onExpired; network errors keep the user in.
      refreshSession().catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [enter, signOutLocally]);

  /* ---------------------------------------------------------------------- */
  /* Dashboard                                                               */
  /* ---------------------------------------------------------------------- */

  const apply = useCallback((d: Dashboard | undefined, seq: number) => {
    if (!d || seq < appliedSeq.current || d.role !== roleRef.current) return;
    appliedSeq.current = seq;
    registerCoords(d);
    setDash({ data: d, receivedAt: Date.now() });
    setDashboardError(null);
  }, []);

  /** Calls an endpoint that answers with `{ dashboard }` and shows the new state. */
  const call = useCallback(
    async <T extends { dashboard?: Dashboard }>(
      method: 'GET' | 'POST' | 'PUT' | 'PATCH',
      path: string,
      body?: unknown
    ): Promise<T> => {
      const seq = ++requestSeq.current;
      const res = await api<T>(method, path, body);
      apply(res.dashboard, seq);
      return res;
    },
    [apply]
  );

  const refreshDashboard = useCallback(async () => {
    const current = roleRef.current;
    if (!current) return;
    const seq = ++requestSeq.current;
    try {
      const d = await api<Dashboard>('GET', `/api/${current}/dashboard`);
      apply(d, seq);
    } catch (err) {
      if (roleRef.current === current) setDashboardError(errorMessage(err));
    }
  }, [apply]);

  // Load on sign-in, then keep it fresh while the app is in the foreground.
  useEffect(() => {
    if (!isLoggedIn) return;
    refreshDashboard();
    const every = role === 'admin' ? ADMIN_POLL_MS : POLL_MS;
    let timer: ReturnType<typeof setInterval> | null = setInterval(refreshDashboard, every);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshDashboard();
        if (!timer) timer = setInterval(refreshDashboard, every);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    return () => {
      if (timer) clearInterval(timer);
      sub.remove();
    };
  }, [isLoggedIn, role, refreshDashboard]);

  // Push notifications: refresh when one arrives; tapping an offer or order opens its screen.
  usePushNotifications(isLoggedIn && (role === 'driver' || role === 'restaurant'), {
    onActivity: refreshDashboard,
    onOpen: (data) => {
      if (data?.type === 'offer' && roleRef.current === 'driver') {
        setActiveScreen('open_pool'); // a new order nearby: first to accept gets it
      } else if (data?.type === 'offer' || data?.type === 'order') {
        const home = roleRef.current ? ROLE_SCREENS[roleRef.current][0].key : null;
        if (home) setActiveScreen(home);
      }
    },
  });

  // Ring when a new order lands in an online driver's pool.
  useEffect(() => {
    const d = dash.data;
    if (!d || !isLoggedIn || role !== 'driver' || d.role !== 'driver' || !d.isOnline) {
      resetPoolAnnouncements();
      return;
    }
    announceNewPoolOrders(
      d.orders.filter(
        (o) =>
          !o.batchId &&
          o.status !== 'delivered' &&
          o.dispatchType === 'open_platform' &&
          (o.poolSecondsLeft === undefined || o.poolSecondsLeft > 0)
      )
    );
  }, [dash.data, isLoggedIn, role]);

  // One clock for every countdown on screen.
  useEffect(() => {
    if (!isLoggedIn) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [isLoggedIn]);

  const data = dash.data;

  const orders = useMemo<LiveOrder[]>(() => {
    if (!data) return [];
    const elapsed = Math.max(0, Math.floor((now - dash.receivedAt) / 1000));
    return data.orders.map((o) =>
      o.status === 'delivered'
        ? o
        : {
            ...o,
            remainingSeconds: Math.max(0, o.remainingSeconds - elapsed),
            poolSecondsLeft: o.poolSecondsLeft === undefined ? undefined : Math.max(0, o.poolSecondsLeft - elapsed),
            driverCancelSecondsLeft:
              o.driverCancelSecondsLeft === undefined ? undefined : Math.max(0, o.driverCancelSecondsLeft - elapsed),
          }
    );
  }, [data, dash.receivedAt, now]);

  /* ---------------------------------------------------------------------- */
  /* Screens                                                                 */
  /* ---------------------------------------------------------------------- */

  const me = data?.me ?? null;
  const driverApproval: DriverProfile['approval'] =
    me?.approval ??
    (user?.driver
      ? user.driver.status === 'approved_online' || user.driver.status === 'offline'
        ? 'approved'
        : user.driver.status === 'rejected'
        ? 'rejected'
        : 'pending'
      : 'approved');

  const screens = useMemo(
    () =>
      role === 'driver' && driverApproval !== 'approved'
        ? ROLE_SCREENS.driver.filter((s) => s.key === 'kyc_docs' || s.key === 'driver_guide' || s.key === 'account')
        : ROLE_SCREENS[role],
    [role, driverApproval]
  );

  useEffect(() => {
    if (!screens.some((s) => s.key === activeScreen)) setActiveScreen(screens[0].key);
  }, [screens, activeScreen]);

  // Track GPS while an approved driver is online or still on a run.
  const onRun = data?.driverBatchStatus === 'accepted_navigating' && !!data.currentBatchId;
  const myLocation = useDriverLocation(
    isLoggedIn && role === 'driver' && driverApproval === 'approved' && (!!data?.isOnline || onRun)
  );

  /* ---------------------------------------------------------------------- */
  /* Actions                                                                 */
  /* ---------------------------------------------------------------------- */

  /** Runs a change and reports failure to the user. */
  const attempt = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (err) {
      showError(err);
      return false;
    }
  };

  // Driver
  const setOnline = (online: boolean) => attempt(() => call('PUT', '/api/driver/availability', { online }));
  const acceptCurrentBatch = () => attempt(() => call('POST', '/api/driver/batch/accept'));
  const declineCurrentBatch = () => attempt(() => call('POST', '/api/driver/batch/decline'));
  const advanceActiveStop = () => attempt(() => call('POST', '/api/driver/batch/advance'));
  const leaveAtDoor = (image: PickedImage) =>
    attempt(() =>
      call('POST', '/api/driver/batch/leave-at-door', { imageBase64: image.base64, mimeType: image.mimeType })
    );
  const findNewOrders = () => attempt(() => call('POST', '/api/driver/batch/next'));

  const appendOrderToDriverBatch = async (orderId: string) => {
    try {
      const res = await call<{ ok: boolean; message: string; dashboard: Dashboard }>(
        'POST',
        `/api/driver/pool/${orderId}/add`
      );
      return { ok: res.ok, message: res.message };
    } catch (err) {
      return { ok: false, message: errorMessage(err) };
    }
  };

  const rejectPoolOrder = (orderId: string) => attempt(() => call('POST', `/api/driver/pool/${orderId}/reject`));

  const cancelMyOrder = async (orderId: string) => {
    const ok = await attempt(() => call('POST', `/api/driver/orders/${orderId}/cancel`));
    // Refused (too late, or already collected): show the run as it is now.
    if (!ok) refreshDashboard();
    return ok;
  };

  const acceptPoolGroup = async (orderIds: string[]) => {
    try {
      const res = await call<{ ok: boolean; message: string; dashboard: Dashboard }>(
        'POST',
        '/api/driver/pool-group/add',
        { orderIds }
      );
      return { ok: res.ok, message: res.message };
    } catch (err) {
      return { ok: false, message: errorMessage(err) };
    }
  };

  const rejectPoolGroup = (orderIds: string[]) =>
    attempt(() => call('POST', '/api/driver/pool-group/reject', { orderIds }));

  const uploadDriverKycDoc = (docId: string, image: PickedImage) =>
    attempt(() =>
      call('POST', `/api/driver/documents/${docId}/upload`, {
        imageBase64: image.base64,
        mimeType: image.mimeType,
      })
    );

  // Restaurant
  const scanReceipt = async (image: PickedImage) => {
    try {
      const { draft } = await api<{ draft: ReceiptTemplate }>('POST', '/api/restaurant/receipts/scan', {
        imageBase64: image.base64,
        mimeType: image.mimeType,
      });
      registerPostcodeCoords(draft.restaurantPostcode, draft.pickupCoords);
      registerPostcodeCoords(draft.postcode, draft.dropoffCoords);
      return draft;
    } catch (err) {
      showError(err, 'Couldn’t read the receipt');
      return null;
    }
  };

  const draftManualOrder = async (fields: ManualOrderFields) => {
    try {
      const { draft } = await api<{ draft: ReceiptTemplate }>('POST', '/api/restaurant/orders/draft', fields);
      registerPostcodeCoords(draft.restaurantPostcode, draft.pickupCoords);
      registerPostcodeCoords(draft.postcode, draft.dropoffCoords);
      return draft;
    } catch (err) {
      showError(err, 'Couldn’t check this order');
      return null;
    }
  };

  const publishScannedOrder: InThaRouteContextType['publishScannedOrder'] = async ({
    template,
    prepMinutes,
    dispatchType,
    ownDriverId,
    customAddress,
    customPostcode,
    customAccessCode,
    customNote,
  }) => {
    const send = async (repeat: boolean): Promise<LiveOrder | null> => {
      try {
        const res = await call<{ order: LiveOrder; dashboard: Dashboard }>('POST', '/api/restaurant/orders', {
          source: template.source,
          externalOrderId: template.externalOrderId,
          customerName: template.customerName,
          customerPhone: template.customerPhone,
          phoneAccessCode: customAccessCode ?? template.phoneAccessCode ?? '',
          directCustomerPhone: template.directCustomerPhone ?? '',
          deliveryAddress: customAddress || template.deliveryAddress,
          postcode: customPostcode || template.postcode,
          deliveryInstructions: (customNote ?? template.deliveryInstructions ?? '').trim(),
          orderTotalGbp: template.orderTotalGbp,
          items: template.items.filter((i) => i.name && i.quantity > 0),
          prepMinutes,
          dispatchType,
          ...(dispatchType === 'own_driver' && { ownDriverId }),
          ...(template.receiptFileId && { receiptFileId: template.receiptFileId }),
          ...(repeat && { repeat: true }),
        });
        return res.order;
      } catch (err) {
        // The same receipt again ("This order is already live."): the merchant can post it once more on purpose.
        if (!repeat && err instanceof ApiError && err.code === 'DUPLICATE_ORDER') {
          return new Promise<LiveOrder | null>((resolve) =>
            Alert.alert(
              err.message,
              'Would you like to post it again as a new order?',
              [
                { text: 'No', style: 'cancel', onPress: () => resolve(null) },
                { text: 'Post again', onPress: () => resolve(send(true)) },
              ],
              { cancelable: true, onDismiss: () => resolve(null) }
            )
          );
        }
        showError(err, 'Couldn’t post the order');
        return null;
      }
    };
    return send(false);
  };

  const findDriversAgain = (orderId: string) =>
    attempt(() => call('POST', `/api/restaurant/orders/${orderId}/find-drivers`));

  const assignOrderToOwnDriver = (orderId: string, driverId: string) =>
    attempt(() => call('POST', `/api/restaurant/orders/${orderId}/assign-driver`, { ownDriverId: driverId }));

  const markOrderReady = (orderId: string) =>
    attempt(() => call('POST', `/api/restaurant/orders/${orderId}/ready`));

  const cancelOrder = (orderId: string, reason?: string) =>
    attempt(() =>
      call('POST', `/api/${role === 'admin' ? 'admin' : 'restaurant'}/orders/${orderId}/cancel`, reason ? { reason } : {})
    );

  const releaseOrder = (orderId: string) => attempt(() => call('POST', `/api/admin/orders/${orderId}/release`));

  const addRestaurantOwnDriver: InThaRouteContextType['addRestaurantOwnDriver'] = async (p) => {
    try {
      await call('POST', '/api/restaurant/drivers', {
        fullName: p.name,
        email: p.email,
        password: p.password,
        phone: p.phone,
        vehicle: p.vehicle,
        ...(p.plateNumber && { plateNumber: p.plateNumber }),
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: errorMessage(err),
        fields: err instanceof ApiError ? err.fields : {},
      };
    }
  };

  const patchData = (fn: (d: Dashboard) => Dashboard) =>
    setDash((prev) => (prev.data ? { ...prev, data: fn(prev.data) } : prev));

  const updateRestaurantPolicy = async (restaurantId: string, policy: DriverPolicy) => {
    const previous = data?.restaurants.find((r) => r.id === restaurantId)?.driverPolicy;
    // Show the choice straight away; the server's answer replaces it.
    patchData((d) => ({
      ...d,
      restaurants: d.restaurants.map((r) => (r.id === restaurantId ? { ...r, driverPolicy: policy } : r)),
    }));
    // Only the merchant chooses who delivers their orders.
    const path = '/api/restaurant/policy';
    const ok = await attempt(() => call('PATCH', path, { driverPolicy: policy }));
    if (!ok && previous) {
      patchData((d) => ({
        ...d,
        restaurants: d.restaurants.map((r) => (r.id === restaurantId ? { ...r, driverPolicy: previous } : r)),
      }));
    }
    return ok;
  };

  const updatePoolTime = async (restaurantId: string, seconds: number | null) => {
    const previous = data?.restaurants.find((r) => r.id === restaurantId)?.poolWindowSeconds ?? null;
    const show = (value: number | null) =>
      patchData((d) => ({
        ...d,
        restaurants: d.restaurants.map((r) => (r.id === restaurantId ? { ...r, poolWindowSeconds: value } : r)),
      }));
    show(seconds);
    const ok = await attempt(() => call('PATCH', '/api/restaurant/policy', { poolWindowSeconds: seconds }));
    if (!ok) show(previous);
    return ok;
  };

  // Admin
  const approveDriverKyc = (driverId: string) =>
    attempt(() => call('POST', `/api/admin/drivers/${driverId}/approve`));

  const setDocumentExpiry = (documentId: string, expiresOn: string | null) =>
    attempt(() => call('PATCH', `/api/admin/kyc-documents/${documentId}/expiry`, { expiresOn }));

  const rejectDriverKyc = (driverId: string, reason?: string) =>
    attempt(() => call('POST', `/api/admin/drivers/${driverId}/reject`, reason ? { reason } : {}));

  const algorithm = data?.algorithm ?? DEFAULT_ALGORITHM;

  const updateAlgorithmConfig = async (partial: Partial<AlgorithmConfig>) => {
    // Steppers can be tapped quickly: show the new value now so the next tap
    // builds on it. All money figures still come from the server's response.
    patchData((d) => ({ ...d, algorithm: { ...d.algorithm, ...partial } }));
    const ok = await attempt(() => call('PUT', '/api/admin/pricing', partial));
    if (!ok) refreshDashboard();
    return ok;
  };

  const updatePayoutPercentAt = (orderPositionIndex: number, percent: number) => {
    const steps = [...(algorithm.driverPayoutPercents ?? [])];
    steps[orderPositionIndex] = Math.max(10, Math.min(100, Math.round(percent)));
    return updateAlgorithmConfig({ driverPayoutPercents: steps });
  };

  const updateMerchantFee = (restaurantId: string, feeGbp: number | null) =>
    attempt(() => call('PATCH', `/api/admin/restaurants/${restaurantId}/fee`, { customFeeGbp: feeGbp }));

  const setMerchantActive = (restaurantId: string, active: boolean) =>
    attempt(() => call('PATCH', `/api/admin/restaurants/${restaurantId}/status`, { active }));

  const adjustMerchantCredits = (restaurantId: string, credits: number, note: string) =>
    attempt(() => call('POST', `/api/admin/restaurants/${restaurantId}/credits`, { credits, note }));

  return (
    <InThaRouteContext.Provider
      value={{
        isLoggedIn,
        role,
        activeScreen,
        setActiveScreen,
        screens,
        isRestoring,
        user,
        signIn,
        logout,
        updateUser,
        accountDeleted: signOutLocally,
        isDashboardReady: !!data && data.role === role,
        dashboardError,
        refreshDashboard,
        dashboardSyncedAt: dash.receivedAt,
        orders,
        drivers: data?.drivers ?? [],
        platformRiders: data?.platformRiders ?? [],
        restaurants: data?.restaurants ?? [],
        algorithm,
        activeRestaurantId: data?.activeRestaurantId ?? user?.restaurant?.id ?? '',
        // A restaurant account manages exactly one restaurant.
        setActiveRestaurantId: () => {},
        me,
        isOnline: data?.isOnline ?? false,
        setOnline,
        myLocation,
        routeEstimate: data?.routeEstimate ?? null,
        earnings: data?.earnings ?? null,
        capacity: data?.capacity ?? null,
        currentBatchId: data?.currentBatchId ?? null,
        driverBatchStatus: data?.driverBatchStatus ?? 'declined',
        activeStopIndex: data?.activeStopIndex ?? 0,
        acceptCurrentBatch,
        declineCurrentBatch,
        advanceActiveStop,
        leaveAtDoor,
        findNewOrders,
        appendOrderToDriverBatch,
        rejectPoolOrder,
        cancelMyOrder,
        acceptPoolGroup,
        rejectPoolGroup,
        findDriversAgain,
        assignOrderToOwnDriver,
        uploadDriverKycDoc,
        scanReceipt,
        draftManualOrder,
        publishScannedOrder,
        markOrderReady,
        cancelOrder,
        releaseOrder,
        addRestaurantOwnDriver,
        updateRestaurantPolicy,
        updatePoolTime,
        pricingSummary: data?.pricingSummary ?? null,
        totals: data?.totals ?? null,
        approveDriverKyc,
        setDocumentExpiry,
        rejectDriverKyc,
        updateAlgorithmConfig,
        updatePayoutPercentAt,
        updateMerchantFee,
        setMerchantActive,
        adjustMerchantCredits,
        credits: data?.credits ?? null,
      }}>
      {children}
    </InThaRouteContext.Provider>
  );
}

export function useInThaRoute() {
  const ctx = useContext(InThaRouteContext);
  if (!ctx) {
    throw new Error('useInThaRoute must be used inside InThaRouteProvider');
  }
  return ctx;
}
