import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LiveMap, MapPin } from '@/components/LiveMap';
import { ReceiptSheet } from '@/components/ReceiptSheet';
import {
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  IconButton,
  IconTile,
  ListRow,
  Screen,
  SectionLabel,
  Sheet,
  SourceBadge,
  Stat,
} from '@/components/ui';
import { Brand, formatCountdown, formatGbp, sourceColor } from '@/constants/brand';
import { coordsForPostcode, DRIVER_START, LatLng } from '@/constants/geo';
import { KycDocument, LiveOrder, useInThaRoute } from '@/context/InThaRouteContext';
import { InboxScreen } from '@/components/chat/Chat';
import { showPhone, useChat } from '@/context/ChatContext';
import { api } from '@/services/apiClient';
import { errorMessage } from '@/context/InThaRouteContext';
import { UploadedFile } from '@/components/UploadedFile';
import { chooseDocument, chooseImage, PickedImage, pickImage } from '@/utils/pickImage';
import { DriverGuideScreen, driverGuideSeen, markDriverGuideSeen } from '@/components/driver/DriverGuide';
import { decodePolyline } from '@/utils/polyline';
import { openNavigation } from '@/utils/navigationApps';
import { AccountScreen } from '@/components/AccountScreen';

const C = Brand.colors;

export function DriverView() {
  const { activeScreen, setActiveScreen } = useInThaRoute();

  // The guide opens by itself the first time a driver uses the app on this phone.
  useEffect(() => {
    let cancelled = false;
    driverGuideSeen().then((seen) => {
      if (seen || cancelled) return;
      markDriverGuideSeen();
      setActiveScreen('driver_guide');
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the driver app opens
  }, []);

  switch (activeScreen) {
    case 'driver_guide':
      return <DriverGuideScreen />;
    case 'account':
      return <AccountScreen />;
    case 'open_pool':
      return <OrderPoolScreen />;
    case 'earnings':
      return <EarningsScreen />;
    case 'kyc_docs':
      return <DocumentsScreen />;
    case 'messages':
      return <InboxScreen />;
    case 'order_history':
      return <PastOrdersScreen />;
    default:
      return <DriveScreen />;
  }
}

/* ========================================================================== */
/* Helpers                                                                     */
/* ========================================================================== */

interface Stop {
  key: string;
  type: 'pickup' | 'dropoff';
  order: LiveOrder;
  coordinate: LatLng;
}

function useActiveBatch() {
  const { orders, currentBatchId } = useInThaRoute();
  return useMemo(() => {
    const inBatch = (o: LiveOrder) => !!currentBatchId && o.batchId === currentBatchId;
    const batch = orders
      .filter((o) => inBatch(o) && o.status !== 'delivered')
      .sort((a, b) => (a.batchPosition ?? 0) - (b.batchPosition ?? 0));
    const stops: Stop[] = [
      ...batch.map((o) => ({
        key: `p-${o.id}`,
        type: 'pickup' as const,
        order: o,
        coordinate: coordsForPostcode(o.restaurantPostcode),
      })),
      ...batch.map((o) => ({
        key: `d-${o.id}`,
        type: 'dropoff' as const,
        order: o,
        coordinate: coordsForPostcode(o.postcode),
      })),
    ];
    const delivered = orders.filter((o) => inBatch(o) && o.status === 'delivered');
    return { batch, stops, delivered };
  }, [orders, currentBatchId]);
}

/** Shows the number in a pop-up; "Call" opens the phone's dialer. */
const callNumber = (name: string, phone?: string) =>
  showPhone(name, phone ?? '', (digits) => Linking.openURL(`tel:${digits}`).catch(() => {}));

/** Shows a spinner on a button while its request runs, and ignores double taps. */
function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

/** An order whose time in the pool has run out is gone from every driver's pool at once. */
const stillInPool = (o: LiveOrder) => o.poolSecondsLeft === undefined || o.poolSecondsLeft > 0;

const shortArea = (address: string) => {
  const parts = address.split(',').map((p) => p.trim());
  return parts[parts.length - 1] || address;
};

/* ========================================================================== */
/* Drive — map + bottom sheet                                                  */
/* ========================================================================== */

function DriveScreen() {
  const insets = useSafeAreaInsets();
  const {
    driverBatchStatus,
    activeStopIndex,
    acceptCurrentBatch,
    declineCurrentBatch,
    advanceActiveStop,
    leaveAtDoor,
    findNewOrders,
    cancelMyOrder,
    setActiveScreen,
    isOnline: online,
    setOnline,
    myLocation,
    routeEstimate,
    orders,
    me,
  } = useInThaRoute();
  // A merchant's own driver is paid by the merchant, not through the app: no money is shown.
  const inHouse = me?.driverType === 'restaurant_own';
  const { batch, stops, delivered } = useActiveBatch();
  const { busy, run } = useBusy();
  const { openForOrder } = useChat();
  const [sheetHeight, setSheetHeight] = useState(320);
  const [receiptOrder, setReceiptOrder] = useState<LiveOrder | null>(null);
  const toggleOnline = () => run('online', () => setOnline(!online));

  // The customer didn't answer: a photo of the order where it was left, then the drop-off is done.
  const leaveAtTheDoor = async () => {
    const go = await new Promise<boolean>((resolve) =>
      Alert.alert(
        'Customer didn’t answer?',
        'Leave the order somewhere safe and take a photo of it there. The restaurant can see the photo.',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Take photo', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    );
    if (!go) return;
    const image: PickedImage | null = __DEV__
      ? // A development build on the simulator has no camera, so it may pick a photo instead.
        await chooseImage('Photo of where you left it')
      : await pickImage('camera');
    if (image) await leaveAtDoor(image);
  };

  // Orders the driver may still hand back: within 2 minutes of accepting, not collected.
  const cancellable = batch.filter((o) => (o.driverCancelSecondsLeft ?? 0) > 0 && o.status === 'driver_assigned');
  const cancelOrder = async (order: LiveOrder) => {
    const go = await new Promise<boolean>((resolve) =>
      Alert.alert(
        'Cancel this order?',
        `${order.externalOrderId || 'This order'} from ${order.restaurantName} goes back to the pool for other drivers. You won’t see it again for a while.`,
        [
          { text: 'Keep it', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Cancel order', style: 'destructive', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    );
    if (go) await cancelMyOrder(order.id);
  };

  const navigating = driverBatchStatus === 'accepted_navigating' && batch.length > 0;
  const offered = driverBatchStatus === 'offered' && batch.length > 0;
  const completed = driverBatchStatus === 'accepted_navigating' && batch.length === 0;

  const stopIndex = Math.min(activeStopIndex, Math.max(stops.length - 1, 0));
  const current = stops[stopIndex];
  // Real GPS position when available; otherwise the last stop reached, or the area default.
  const driverPos: LatLng =
    myLocation ?? (navigating && stopIndex > 0 ? stops[stopIndex - 1].coordinate : DRIVER_START);
  const poolCount = orders.filter(
    (o) => !o.batchId && o.status !== 'delivered' && o.dispatchType === 'open_platform' && stillInPool(o)
  ).length;

  const pins: MapPin[] = useMemo(() => {
    const list: MapPin[] = [{ id: 'driver', kind: 'driver', coordinate: driverPos }];
    if (!online || (!offered && !navigating)) return list;
    const seenPickup = new Set<string>();
    stops.forEach((s, i) => {
      if (navigating && i < stopIndex) return;
      if (s.type === 'pickup') {
        if (seenPickup.has(s.order.restaurantPostcode)) return;
        seenPickup.add(s.order.restaurantPostcode);
      }
      list.push({
        id: s.key,
        kind: s.type,
        color: s.type === 'dropoff' ? sourceColor(s.order.source) : undefined,
        coordinate: s.coordinate,
        label: s.type === 'dropoff' ? `${s.order.batchPosition ?? 1}` : undefined,
        active: navigating && i === stopIndex,
      });
    });
    return list;
  }, [stops, stopIndex, navigating, offered, online, driverPos]);

  // The real road route when the server has one; otherwise straight lines between the stops.
  const encodedRoute = routeEstimate?.polyline;
  const roadRoute = useMemo(() => (encodedRoute ? decodePolyline(encodedRoute) : null), [encodedRoute]);
  const route: LatLng[] | undefined =
    online && (offered || navigating)
      ? roadRoute && roadRoute.length > 1
        ? roadRoute
        : [driverPos, ...stops.slice(navigating ? stopIndex : 0).map((s) => s.coordinate)]
      : undefined;

  const totalPay = batch.reduce((sum, o) => sum + o.driverPayoutGbp, 0);
  const totalMiles = batch.reduce((sum, o) => sum + o.distanceMiles, 0);

  return (
    <View style={styles.flex1}>
      <LiveMap
        style={StyleSheet.absoluteFill}
        pins={pins}
        route={route}
        bottomInset={sheetHeight}
        topInset={40}
      />

      {/* Online toggle */}
      <View style={styles.topFloat} pointerEvents="box-none">
        <Pressable
          onPress={toggleOnline}
          disabled={!!busy}
          style={[styles.onlinePill, Brand.shadow.floating]}>
          <View style={[styles.onlineDot, { backgroundColor: online ? C.success : C.ink3 }]} />
          <Text style={styles.onlineText}>{online ? 'Online' : 'Offline'}</Text>
        </Pressable>
      </View>

      {/* Bottom sheet */}
      <View
        onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height)}
        style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.handle} />

        {!online ? (
          <View style={styles.sheetBody}>
            <Text style={styles.sheetTitle}>You’re offline</Text>
            <Text style={styles.muted}>Go online to receive orders.</Text>
            <Button label="Go online" loading={busy === 'online'} onPress={toggleOnline} />
          </View>
        ) : offered ? (
          <View style={styles.sheetBody}>
            <View style={styles.rowGap}>
              <Badge label="New batch" tone="primary" icon="flash" />
              {batch.length > 1 && <Badge label="Multiple drop-offs" />}
            </View>
            <View style={styles.rowBetween}>
              <View style={styles.flexText}>
                <Text style={styles.payout}>{formatGbp(totalPay)}</Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {batch.length} {batch.length === 1 ? 'order' : 'orders'} ·{' '}
                  {(routeEstimate?.miles || totalMiles).toFixed(1)} mi
                  {routeEstimate ? ` · ~${routeEstimate.minutes} min` : ''}
                </Text>
              </View>
            </View>

            <View style={styles.timeline}>
              {stops.slice(0, 4).map((s, i) => (
                <TimelineRow key={s.key} stop={s} last={i === Math.min(stops.length, 4) - 1} />
              ))}
              {stops.length > 4 && <Text style={styles.moreText}>+{stops.length - 4} more stops</Text>}
            </View>

            <View style={styles.actions}>
              <Button
                label="Decline"
                variant="secondary"
                loading={busy === 'decline'}
                disabled={!!busy}
                onPress={() => run('decline', declineCurrentBatch)}
                style={styles.flex1}
              />
              <Button
                label="Accept"
                loading={busy === 'accept'}
                disabled={!!busy}
                onPress={() => run('accept', acceptCurrentBatch)}
                style={styles.flex2}
              />
            </View>
          </View>
        ) : navigating && current ? (
          <View style={styles.sheetBody}>
            <View style={styles.rowBetween}>
              <Text style={styles.mutedStrong}>
                Stop {stopIndex + 1} of {stops.length}
              </Text>
              {!inHouse && <Text style={styles.mutedStrong}>{formatGbp(totalPay)}</Text>}
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${((stopIndex + 1) / stops.length) * 100}%` }]} />
            </View>
            {poolCount > 0 && (
              <Pressable onPress={() => setActiveScreen('open_pool')} style={styles.poolNudge}>
                <Ionicons name="layers-outline" size={16} color={C.primary} />
                <Text style={styles.poolNudgeText} numberOfLines={1}>
                  {poolCount} new {poolCount === 1 ? 'order' : 'orders'} nearby · tap to view
                </Text>
              </Pressable>
            )}

            <View style={styles.rowGap}>
              <Badge
                label={current.type === 'pickup' ? 'Pick up' : 'Drop off'}
                tone={current.type === 'pickup' ? 'neutral' : 'primary'}
                icon={current.type === 'pickup' ? 'bag-handle-outline' : 'home-outline'}
              />
              <SourceBadge source={current.order.source} />
              {/* Big and black, so the driver and the restaurant can match the order at a glance. */}
              <Text style={styles.orderNumber} numberOfLines={1} testID="driver-order-number">
                {current.order.externalOrderId}
              </Text>
            </View>

            {current.type === 'pickup' ? (
              <View style={styles.gap2}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {current.order.restaurantName}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {current.order.restaurantAddress}
                </Text>
              </View>
            ) : (
              // At the drop-off the address matters most: shown in full, above a smaller name.
              <View style={styles.gap2}>
                <Text style={styles.dropoffAddress} numberOfLines={3} testID="driver-dropoff-address">
                  {current.order.deliveryAddress}, {current.order.postcode}
                </Text>
                {current.order.customerName ? (
                  <Text style={styles.dropoffName} numberOfLines={1}>
                    {current.order.customerName}
                  </Text>
                ) : null}
              </View>
            )}

            {current.type === 'pickup' ? (
              <View style={styles.infoRow}>
                <Ionicons name="time-outline" size={16} color={C.ink2} />
                <Text style={styles.infoText} numberOfLines={1}>
                  {current.order.remainingSeconds > 0
                    ? `Ready in ${formatCountdown(current.order.remainingSeconds)}`
                    : 'Ready for collection'}
                </Text>
              </View>
            ) : current.order.phoneAccessCode ? (
              <View style={styles.infoRow}>
                <Ionicons name="keypad-outline" size={16} color={C.ink2} />
                <Text style={styles.infoText} numberOfLines={1}>
                  Access code {current.order.phoneAccessCode}
                </Text>
              </View>
            ) : null}

            {/* What the customer or the restaurant asked for, read from the receipt. */}
            {current.order.deliveryInstructions ? (
              <View style={styles.noteRow} testID="driver-order-note">
                <Ionicons name="document-text-outline" size={16} color={C.warning} />
                <Text style={styles.noteText} numberOfLines={4}>
                  <Text style={styles.noteLabel}>Note: </Text>
                  {current.order.deliveryInstructions}
                </Text>
              </View>
            ) : null}

            <View style={styles.actions}>
              <IconButton
                icon="call-outline"
                onPress={() =>
                  current.type === 'pickup'
                    ? callNumber(current.order.restaurantName, current.order.restaurantPhone)
                    : callNumber(
                        current.order.customerName || 'Customer',
                        current.order.directCustomerPhone || current.order.customerPhone
                      )
                }
              />
              <IconButton icon="chatbubble-outline" onPress={() => openForOrder(current.order.id)} />
              <IconButton icon="navigate-outline" onPress={() => openNavigation(current.coordinate)} />
              {current.order.hasReceipt && (
                <IconButton
                  icon="receipt-outline"
                  label="Receipt"
                  testID="driver-order-receipt"
                  onPress={() => setReceiptOrder(current.order)}
                />
              )}
              <Button
                label={current.type === 'pickup' ? 'Picked up' : 'Delivered'}
                variant={current.type === 'pickup' ? 'dark' : 'success'}
                loading={busy === 'advance'}
                disabled={!!busy}
                onPress={() => run('advance', advanceActiveStop)}
                style={styles.flex1}
              />
            </View>
            {current.type === 'dropoff' && (
              <Button
                label="No answer – leave at door"
                icon="camera-outline"
                variant="secondary"
                loading={busy === 'door'}
                disabled={!!busy}
                onPress={() => run('door', leaveAtTheDoor)}
                testID="leave-at-door"
              />
            )}
            {cancellable.map((o) => (
              <Pressable
                key={o.id}
                onPress={() => run(`cancel-${o.id}`, () => cancelOrder(o))}
                disabled={!!busy}
                style={styles.cancelRow}
                testID="driver-cancel-order">
                <Ionicons name="close-circle-outline" size={16} color={C.ink2} />
                <Text style={styles.cancelText} numberOfLines={1}>
                  Cancel {cancellable.length > 1 ? o.externalOrderId || 'order' : 'order'} ·{' '}
                  {formatCountdown(o.driverCancelSecondsLeft ?? 0)} left
                </Text>
              </Pressable>
            ))}
          </View>
        ) : completed ? (
          <View style={[styles.sheetBody, styles.center]}>
            <View style={styles.successIcon}>
              <Ionicons name="checkmark" size={30} color="#FFFFFF" />
            </View>
            <Text style={styles.sheetTitle}>Batch complete</Text>
            {!inHouse && (
              <>
                <Text style={styles.payout}>
                  {formatGbp(delivered.reduce((s, o) => s + o.driverPayoutGbp, 0))}
                </Text>
                <Text style={styles.muted}>Added to this week’s earnings</Text>
              </>
            )}
            <Button
              label="Find new orders"
              loading={busy === 'next'}
              disabled={!!busy}
              onPress={() => run('next', findNewOrders)}
              style={styles.stretch}
            />
          </View>
        ) : (
          <View style={styles.sheetBody}>
            <SearchingRow poolCount={poolCount} />
            <View style={styles.actions}>
              <Button
                label="Order pool"
                variant="secondary"
                icon="layers-outline"
                onPress={() => setActiveScreen('open_pool')}
                style={styles.flex1}
              />
              <Button
                label="Refresh"
                icon="refresh"
                loading={busy === 'next'}
                disabled={!!busy}
                onPress={() => run('next', findNewOrders)}
                style={styles.flex1}
              />
            </View>
          </View>
        )}
      </View>

      <ReceiptSheet order={receiptOrder} as="driver" onClose={() => setReceiptOrder(null)} />
    </View>
  );
}

function TimelineRow({ stop, last }: { stop: Stop; last: boolean }) {
  const pickup = stop.type === 'pickup';
  return (
    <View style={styles.tlRow}>
      <View style={styles.tlRail}>
        <View style={[styles.tlDot, pickup ? styles.tlDotPickup : styles.tlDotDrop]} />
        {!last && <View style={styles.tlLine} />}
      </View>
      <View style={[styles.flexText, styles.tlContent]}>
        <Text style={styles.tlTitle} numberOfLines={1}>
          {pickup ? stop.order.restaurantName : shortArea(stop.order.deliveryAddress)}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {pickup ? 'Pick up' : `Drop off · ${stop.order.postcode}`}
        </Text>
      </View>
    </View>
  );
}

function SearchingRow({ poolCount }: { poolCount: number }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <View style={styles.rowGap}>
      <Animated.View
        style={[
          styles.searchDot,
          { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) },
        ]}
      />
      <View style={styles.flexText}>
        <Text style={styles.sheetTitle}>Finding orders</Text>
        <Text style={styles.muted}>
          {poolCount > 0
            ? `${poolCount} open ${poolCount === 1 ? 'order' : 'orders'} in the pool`
            : 'No open orders right now'}
        </Text>
      </View>
    </View>
  );
}

/* ========================================================================== */
/* Order pool                                                                  */
/* ========================================================================== */

function OrderPoolScreen() {
  const {
    orders, algorithm, appendOrderToDriverBatch, rejectPoolOrder, acceptPoolGroup, rejectPoolGroup,
    setActiveScreen, myLocation, capacity, me,
  } = useInThaRoute();
  // In-house drivers see their own restaurant's hybrid orders here, with no platform pay.
  const inHouse = me?.driverType === 'restaurant_own';
  const { busy, run } = useBusy();
  const [toast, setToast] = useState<{ ok: boolean; message: string } | null>(null);

  // The server sends only orders this driver can take: near them, while they have room.
  const pool = orders.filter(
    (o) => !o.batchId && o.status !== 'delivered' && o.dispatchType === 'open_platform' && stillInPool(o)
  );
  const maxOrders = capacity?.maxOrders ?? algorithm.maxBatchSize;
  const activeOrders = capacity?.activeOrders ?? 0;
  const full = activeOrders >= maxOrders;
  const emptyReason =
    capacity?.poolBlockedBy === 'full'
      ? { title: 'Your run is full', subtitle: `You have ${activeOrders} of ${maxOrders} orders. Deliver one to see new orders.` }
      : capacity?.poolBlockedBy === 'no_location'
        ? { title: 'Location is off', subtitle: 'Turn on location so we can show you orders nearby.' }
        : capacity?.poolBlockedBy === 'offline'
          ? { title: 'You’re offline', subtitle: 'Go online to see orders near you.' }
          : { title: 'No orders nearby', subtitle: 'New orders near you appear here straight away.' };

  // Where to collect each order (one pin per restaurant), then where each one goes.
  const pickups = new Map<string, LiveOrder>();
  for (const o of pool) if (!pickups.has(o.restaurantId)) pickups.set(o.restaurantId, o);
  const pins: MapPin[] = [
    { id: 'driver', kind: 'driver', coordinate: myLocation ?? DRIVER_START },
    ...[...pickups.values()].map((o) => ({
      id: `p-${o.restaurantId}`,
      kind: 'pickup' as const,
      coordinate: o.pickupCoords ?? coordsForPostcode(o.restaurantPostcode),
    })),
    ...pool.map((o, i) => ({
      id: o.id,
      kind: 'dropoff' as const,
      label: `${i + 1}`,
      color: sourceColor(o.source),
      coordinate: coordsForPostcode(o.postcode),
    })),
  ];

  const showToast = (res: { ok: boolean; message: string }) => {
    setToast(res);
    setTimeout(() => setToast(null), 2500);
  };
  const add = (id: string) => run(id, async () => showToast(await appendOrderToDriverBatch(id)));
  const addGroup = (key: string, ids: string[]) => run(key, async () => showToast(await acceptPoolGroup(ids)));

  // Orders that fit one run together (ready close together, delivered near each other) come
  // from the server as a double or triple delivery, listed next to each other.
  const entries: { key: string; orders: LiveOrder[] }[] = [];
  for (const o of pool) {
    const last = entries[entries.length - 1];
    if (o.poolGroupId && last && last.key === o.poolGroupId) last.orders.push(o);
    else entries.push({ key: o.poolGroupId ?? o.id, orders: [o] });
  }
  const numberOf = (o: LiveOrder) => pool.indexOf(o) + 1;
  // Once the driver has orders in their route, "Go" takes them straight to the Drive screen.
  const insets = useSafeAreaInsets();
  const hasRoute = activeOrders > 0;

  return (
    <View style={styles.fill}>
      <Screen contentStyle={hasRoute ? { paddingBottom: insets.bottom + 110 } : undefined}>
      <Card style={styles.noPad}>
        <LiveMap style={styles.map} pins={pins} />
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Your route</Text>
          <Text style={styles.mutedStrong}>
            {activeOrders} / {maxOrders} orders
          </Text>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${Math.min(1, activeOrders / maxOrders) * 100}%` },
            ]}
          />
        </View>
        <Text style={styles.muted}>First driver to accept an order gets it.</Text>
      </Card>

      {toast && (
        <View style={[styles.toast, !toast.ok && styles.toastError]}>
          <Ionicons
            name={toast.ok ? 'checkmark-circle' : 'alert-circle'}
            size={18}
            color={toast.ok ? C.success : C.primary}
          />
          <Text style={styles.toastText} numberOfLines={2}>
            {toast.message}
          </Text>
        </View>
      )}

      <SectionLabel>{`Nearby · ${pool.length}`}</SectionLabel>
      {pool.length === 0 ? (
        <Card>
          <EmptyState icon="layers-outline" title={emptyReason.title} subtitle={emptyReason.subtitle} />
          <Button label="Back to map" variant="secondary" onPress={() => setActiveScreen('live_route')} />
        </Card>
      ) : (
        entries.map(({ key, orders: group }) => {
          if (group.length > 1) {
            return (
              <PoolGroupCard
                key={key}
                orders={group}
                numberOf={numberOf}
                inHouse={inHouse}
                busy={busy}
                full={activeOrders + group.length > maxOrders}
                onReject={() => run(`reject-${key}`, () => rejectPoolGroup(group.map((g) => g.id)))}
                onAccept={() => addGroup(key, group.map((g) => g.id))}
                busyKey={key}
              />
            );
          }
          const o = group[0];
          const i = numberOf(o) - 1;
          // Worked out by the server for the position this order would take in your run.
          const pay = o.nextPayoutGbp ?? o.driverPayoutGbp;
          return (
            <Card key={o.id}>
              <View style={styles.rowBetween}>
                <View style={styles.rowGapShrink}>
                  <View style={styles.indexDot}>
                    <Text style={styles.indexText}>{i + 1}</Text>
                  </View>
                  <SourceBadge source={o.source} />
                </View>
                {inHouse ? (
                  <Badge label="Your merchant" tone="info" />
                ) : (
                  <Text style={styles.earn}>+{formatGbp(pay)}</Text>
                )}
              </View>
              {o.rejectedByYou && <PassedOn />}
              <View style={styles.gap2}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {o.restaurantName}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  To {shortArea(o.deliveryAddress)} · {o.postcode}
                </Text>
              </View>
              {o.poolSecondsLeft !== undefined && (
                <View style={styles.rowGapShrink}>
                  <Ionicons name="timer-outline" size={16} color={o.poolSecondsLeft <= 30 ? C.primary : C.ink3} />
                  <Text style={[styles.poolTimer, o.poolSecondsLeft <= 30 && styles.poolTimerLow]} numberOfLines={1}>
                    {`Leaves the pool in ${formatCountdown(o.poolSecondsLeft)}`}
                  </Text>
                </View>
              )}
              <Divider />
              <View style={styles.gap2}>
                <ReadyIn seconds={o.remainingSeconds} />
                <Text style={styles.muted} numberOfLines={1}>
                  {o.distanceMiles} mi delivery trip
                </Text>
              </View>
              <View style={styles.poolActions}>
                <Button
                  label="Reject"
                  icon="close"
                  variant="secondary"
                  compact
                  loading={busy === `reject-${o.id}`}
                  disabled={!!busy}
                  onPress={() => run(`reject-${o.id}`, () => rejectPoolOrder(o.id))}
                  style={styles.poolAction}
                />
                <Button
                  label="Accept"
                  icon="checkmark"
                  compact
                  loading={busy === o.id}
                  disabled={full || !!busy}
                  onPress={() => add(o.id)}
                  style={styles.poolAction}
                />
              </View>
            </Card>
          );
        })
      )}
      </Screen>
      {hasRoute && (
        <View style={[styles.goBar, { paddingBottom: insets.bottom + 12 }]}>
          <Button
            label={`Go · ${activeOrders} ${activeOrders === 1 ? 'order' : 'orders'}`}
            icon="navigate"
            disabled={!!busy}
            onPress={() => setActiveScreen('live_route')}
          />
        </View>
      )}
    </View>
  );
}

/** The big "Ready in 12:30" line on a pool card: when the kitchen expects the order to be ready. */
function ReadyIn({ seconds, first = false }: { seconds: number; first?: boolean }) {
  return (
    <View style={styles.rowGapShrink}>
      <Ionicons name="restaurant-outline" size={22} color={C.ink} />
      <Text style={styles.readyIn} numberOfLines={1}>
        {seconds > 0 ? `${first ? 'First ready' : 'Ready'} in ${formatCountdown(seconds)}` : 'Ready now'}
      </Text>
    </View>
  );
}

/** On a pool card the driver rejected: it stays at the bottom of their pool and can still be taken. */
function PassedOn() {
  return (
    <View style={styles.rowGapShrink}>
      <Ionicons name="arrow-down-circle-outline" size={16} color={C.ink3} />
      <Text style={styles.muted} numberOfLines={1}>
        You rejected this · you can still accept it
      </Text>
    </View>
  );
}

const GROUP_NAMES: Record<number, string> = { 2: 'Double delivery', 3: 'Triple delivery' };

/** A double or triple delivery: orders that fit one run together, accepted in one go. */
function PoolGroupCard({
  orders: group, numberOf, inHouse, busy, busyKey, full, onAccept, onReject,
}: {
  orders: LiveOrder[];
  numberOf: (o: LiveOrder) => number;
  inHouse: boolean;
  busy: string | null;
  busyKey: string;
  full: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const pay = group.reduce((sum, o) => sum + (o.nextPayoutGbp ?? o.driverPayoutGbp), 0);
  const kitchens = [...new Set(group.map((o) => o.restaurantName))];
  const secondsLeft = Math.min(...group.map((o) => o.poolSecondsLeft ?? Infinity));
  const firstReady = Math.min(...group.map((o) => o.remainingSeconds));
  const tripMiles = +group.reduce((sum, o) => sum + o.distanceMiles, 0).toFixed(1);
  return (
    <Card style={styles.groupCard}>
      <View style={styles.rowBetween}>
        <Badge label={GROUP_NAMES[group.length] ?? `${group.length} orders together`} tone="primary" icon="layers" />
        {inHouse ? <Badge label="Your merchant" tone="info" /> : <Text style={styles.earn}>+{formatGbp(pay)}</Text>}
      </View>
      {group.every((o) => o.rejectedByYou) && <PassedOn />}
      <Text style={styles.cardTitle} numberOfLines={1}>
        {kitchens.join(' & ')}
      </Text>
      {secondsLeft !== Infinity && (
        <View style={styles.rowGapShrink}>
          <Ionicons name="timer-outline" size={16} color={secondsLeft <= 30 ? C.primary : C.ink3} />
          <Text style={[styles.poolTimer, secondsLeft <= 30 && styles.poolTimerLow]} numberOfLines={1}>
            {`Leaves the pool in ${formatCountdown(secondsLeft)}`}
          </Text>
        </View>
      )}
      <Divider />
      {group.map((o) => (
        <View key={o.id} style={styles.groupRow}>
          <View style={styles.indexDot}>
            <Text style={styles.indexText}>{numberOf(o)}</Text>
          </View>
          <View style={styles.flexText}>
            <Text style={styles.groupRowTitle} numberOfLines={1}>
              To {shortArea(o.deliveryAddress)} · {o.postcode}
            </Text>
            <Text style={styles.muted} numberOfLines={1}>
              {kitchens.length > 1 ? `${o.restaurantName} · ` : ''}
              {o.distanceMiles} mi · {o.remainingSeconds > 0 ? `Ready ${formatCountdown(o.remainingSeconds)}` : 'Ready'}
            </Text>
          </View>
          <SourceBadge source={o.source} />
        </View>
      ))}
      <Divider />
      <View style={styles.gap2}>
        <ReadyIn seconds={firstReady} first />
        <Text style={styles.muted} numberOfLines={1}>
          {tripMiles} mi of delivery trips
        </Text>
      </View>
      <View style={styles.poolActions}>
        <Button
          label="Reject"
          icon="close"
          variant="secondary"
          compact
          loading={busy === `reject-${busyKey}`}
          disabled={!!busy}
          onPress={onReject}
          style={styles.poolAction}
        />
        <Button
          label={`Accept ${group.length}`}
          icon="checkmark"
          compact
          loading={busy === busyKey}
          disabled={full || !!busy}
          onPress={onAccept}
          style={styles.poolAction}
        />
      </View>
    </Card>
  );
}

/* ========================================================================== */
/* Earnings                                                                    */
/* ========================================================================== */

function EarningsScreen() {
  const { earnings, setActiveScreen } = useInThaRoute();
  // Last 7 days from the server; the last entry is today.
  const days = earnings?.week ?? [];
  const total = earnings?.totalGbp ?? 0;
  const max = Math.max(1, ...days.map((d) => d.value));
  const recentTrips = earnings?.recentTrips ?? [];

  return (
    <Screen>
      <Card>
        <Text style={styles.muted}>This week</Text>
        <Text style={styles.display}>{formatGbp(total)}</Text>
        <View style={styles.chart}>
          {days.map((d, i) => {
            const isToday = i === days.length - 1;
            return (
              <View key={i} style={styles.barCol}>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.bar,
                      { height: `${Math.max(8, (d.value / max) * 100)}%` },
                      isToday && styles.barToday,
                    ]}
                  />
                </View>
                <Text style={[styles.barLabel, isToday && styles.barLabelToday]}>{d.day}</Text>
              </View>
            );
          })}
        </View>
      </Card>

      <Card style={styles.statsCard}>
        <Stat label="Trips" value={`${earnings?.trips ?? 0}`} />
        <View style={styles.vDivider} />
        <Stat label="Online" value={`${earnings?.onlineHours ?? 0}h`} />
        <View style={styles.vDivider} />
        <Stat label="Rating" value={(earnings?.rating ?? 5).toFixed(2)} />
      </Card>

      <SectionLabel>Recent trips</SectionLabel>
      <Card>
        {recentTrips.length === 0 && (
          <EmptyState icon="bicycle-outline" title="No trips yet" subtitle="Finished runs appear here." />
        )}
        {recentTrips.map((t, i) => (
          <View key={t.id} style={styles.gap12}>
            {i > 0 && <Divider />}
            <ListRow
              left={<IconTile icon="bicycle-outline" size={36} />}
              title={t.title}
              subtitle={t.time}
              right={<Text style={styles.cardTitle}>{formatGbp(t.pay)}</Text>}
            />
          </View>
        ))}
      </Card>
      <Button
        label="All past orders"
        icon="receipt-outline"
        variant="secondary"
        onPress={() => setActiveScreen('order_history')}
      />
    </Screen>
  );
}

/* ========================================================================== */
/* Past orders                                                                 */
/* ========================================================================== */

interface PastOrder {
  id: string;
  source: string;
  externalOrderId: string;
  restaurantName: string;
  restaurantAddress: string;
  restaurantPostcode: string;
  deliveryArea: string;
  postcode: string;
  distanceMiles: number;
  payoutGbp: number;
  dispatchType: 'open_platform' | 'own_driver';
  batchPosition: number | null;
  batchSize: number;
  itemCount: number;
  acceptedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string;
  deliveredLabel: string;
  deliveryMinutes: number | null;
}

interface HistoryPage {
  orders: PastOrder[];
  totals: { orders: number; earnedGbp: number };
  nextBefore: string | null;
}

const clock = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
};

function PastOrdersScreen() {
  const [orders, setOrders] = useState<PastOrder[]>([]);
  const [totals, setTotals] = useState<HistoryPage['totals'] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PastOrder | null>(null);

  const load = async (before?: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api<HistoryPage>(
        'GET',
        `/api/driver/history${before ? `?before=${encodeURIComponent(before)}` : ''}`
      );
      setOrders((prev) => (before ? [...prev, ...page.orders] : page.orders));
      setTotals(page.totals);
      setNextBefore(page.nextBefore);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const paidByRestaurant = (o: PastOrder) => o.dispatchType === 'own_driver';

  return (
    <Screen>
      <Card style={styles.statsCard}>
        <Stat label="Earned" value={formatGbp(totals?.earnedGbp ?? 0)} tone="success" />
        <View style={styles.vDivider} />
        <Stat label="Orders" value={`${totals?.orders ?? 0}`} />
      </Card>

      {error && (
        <Card>
          <Text style={styles.muted}>{error}</Text>
          <Button label="Try again" icon="refresh" variant="secondary" onPress={() => load()} />
        </Card>
      )}

      {!error && orders.length === 0 && !loading && (
        <Card>
          <EmptyState icon="receipt-outline" title="No deliveries yet" subtitle="Orders you deliver appear here." />
        </Card>
      )}

      {orders.length > 0 && (
        <Card>
          {orders.map((o, i) => (
            <View key={o.id} style={styles.gap12}>
              {i > 0 && <Divider />}
              <Pressable onPress={() => setSelected(o)} style={({ pressed }) => [styles.historyRow, pressed && { opacity: 0.7 }]}>
                <View style={styles.flexText}>
                  <View style={styles.rowGapShrink}>
                    <SourceBadge source={o.source} />
                    <Text style={styles.muted} numberOfLines={1}>
                      {o.externalOrderId}
                    </Text>
                  </View>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {o.restaurantName}
                  </Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    To {o.deliveryArea} · {o.postcode} · {o.deliveredLabel}
                  </Text>
                </View>
                <View style={styles.historyPay}>
                  {paidByRestaurant(o) ? (
                    <Badge label="In-house" tone="info" />
                  ) : (
                    <Text style={styles.earnSmall}>+{formatGbp(o.payoutGbp)}</Text>
                  )}
                  <Ionicons name="chevron-forward" size={16} color={C.ink3} />
                </View>
              </Pressable>
            </View>
          ))}
        </Card>
      )}

      {loading ? (
        <ActivityIndicator color={C.primary} />
      ) : (
        nextBefore && <Button label="Load more" variant="secondary" onPress={() => load(nextBefore)} />
      )}

      <Sheet
        visible={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.source === 'Eat Presto POS' ? 'Eat Presto' : selected.source} ${selected.externalOrderId}` : ''}>
        {selected && (
          <>
            <View style={styles.center}>
              <Text style={styles.muted}>{paidByRestaurant(selected) ? 'Paid by merchant' : 'You earned'}</Text>
              <Text style={styles.payout}>
                {paidByRestaurant(selected) ? '—' : formatGbp(selected.payoutGbp)}
              </Text>
            </View>
            <Card>
              <ListRow
                left={<IconTile icon="restaurant-outline" size={36} />}
                title={selected.restaurantName}
                subtitle={`${selected.restaurantAddress} · ${selected.restaurantPostcode}`}
              />
              <Divider />
              <ListRow
                left={<IconTile icon="home-outline" size={36} />}
                title={selected.deliveryArea}
                subtitle={selected.postcode}
              />
            </Card>
            <Card>
              <DetailRow label="Delivery trip" value={`${selected.distanceMiles} mi`} />
              <DetailRow
                label="In run"
                value={
                  selected.batchSize > 1 && selected.batchPosition
                    ? `Order ${selected.batchPosition} of ${selected.batchSize}`
                    : 'Single order'
                }
              />
              <DetailRow label="Items" value={`${selected.itemCount}`} />
              <DetailRow label="Accepted" value={clock(selected.acceptedAt)} />
              <DetailRow label="Picked up" value={clock(selected.pickedUpAt)} />
              <DetailRow label="Delivered" value={`${clock(selected.deliveredAt)} · ${selected.deliveredLabel.split(',')[0]}`} />
              {selected.deliveryMinutes != null && (
                <DetailRow label="On the road" value={`${selected.deliveryMinutes} min`} />
              )}
            </Card>
          </>
        )}
      </Sheet>
    </Screen>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.payRow}>
      <Text style={styles.cardBody}>{label}</Text>
      <Text style={styles.cardTitle}>{value}</Text>
    </View>
  );
}

/* ========================================================================== */
/* Documents                                                                   */
/* ========================================================================== */

const DOC_ICONS: (keyof typeof Ionicons.glyphMap)[] = [
  'car-outline',
  'id-card-outline',
  'card-outline',
  'shield-checkmark-outline',
  'person-outline',
  'briefcase-outline',
];

const cleanTitle = (t: string) => t.replace(/\s*\(.*?\)/g, '');

function DocumentsScreen() {
  const { me, uploadDriverKycDoc } = useInThaRoute();
  const [openDoc, setOpenDoc] = useState<KycDocument | null>(null);
  const [uploading, setUploading] = useState(false);

  const docs = me?.kycDocuments ?? [];
  const verified = docs.filter((d) => d.status === 'verified').length;
  const missing = docs.filter((d) => d.status === 'missing').length;
  const allGood = verified === docs.length;
  const rejected = me?.approval === 'rejected';
  const headline = allGood
    ? 'You’re verified'
    : rejected
    ? 'Not approved yet'
    : missing > 0
    ? 'Upload your documents'
    : 'Under review';

  const upload = async (doc: KycDocument) => {
    const image = await chooseDocument(cleanTitle(doc.title));
    if (!image) return;
    setUploading(true);
    const ok = await uploadDriverKycDoc(doc.id, image);
    setUploading(false);
    if (ok) setOpenDoc(null);
  };

  return (
    <Screen>
      <Card>
        <View style={styles.rowGap}>
          <IconTile
            icon={allGood ? 'shield-checkmark' : 'hourglass-outline'}
            tone={allGood ? 'success' : 'warning'}
            size={44}
          />
          <View style={styles.flexText}>
            <Text style={styles.cardTitle}>{headline}</Text>
            <Text style={styles.muted}>
              {verified} of {docs.length} documents approved
            </Text>
          </View>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${(verified / Math.max(docs.length, 1)) * 100}%`, backgroundColor: allGood ? C.success : C.warning },
            ]}
          />
        </View>
      </Card>

      <SectionLabel>Required documents</SectionLabel>
      <Card>
        {docs.map((d, i) => (
          <View key={d.id} style={styles.gap12}>
            {i > 0 && <Divider />}
            <ListRow
              onPress={() => setOpenDoc(d)}
              left={<IconTile icon={DOC_ICONS[i] ?? 'document-outline'} size={36} />}
              title={cleanTitle(d.title)}
              subtitle={d.updatedAt}
              right={
                <Badge
                  label={d.status === 'verified' ? 'Verified' : d.status === 'pending' ? 'Pending' : 'Missing'}
                  tone={d.status === 'verified' ? 'success' : d.status === 'pending' ? 'warning' : 'primary'}
                />
              }
            />
          </View>
        ))}
      </Card>

      <Sheet visible={!!openDoc} onClose={() => setOpenDoc(null)} title={openDoc ? cleanTitle(openDoc.title) : ''}>
        {openDoc && (
          <>
            <Card style={styles.docPreview}>
              <Ionicons name="document-text-outline" size={36} color={C.ink3} />
              <Text style={styles.cardTitle} numberOfLines={1}>
                {openDoc.value}
              </Text>
              <Text style={[styles.muted, styles.docHint]} numberOfLines={2}>
                {openDoc.subtitle}
              </Text>
            </Card>
            {openDoc.hasFile && (
              <UploadedFile doc={openDoc} path={`/api/driver/documents/${openDoc.id}/file`} />
            )}
            {openDoc.status !== 'verified' && (
              <Text style={styles.muted}>{openDoc.updatedAt}</Text>
            )}
            <Button
              label={openDoc.hasFile ? 'Upload new document, PDF or photo' : 'Upload document, PDF or photo'}
              icon="cloud-upload-outline"
              loading={uploading}
              disabled={uploading}
              onPress={() => upload(openDoc)}
            />
          </>
        )}
      </Sheet>
    </Screen>
  );
}

/* ========================================================================== */
/* Styles                                                                      */
/* ========================================================================== */

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  flex2: { flex: 2 },
  flexText: { flex: 1, minWidth: 0, gap: 2 },
  stretch: { alignSelf: 'stretch' },
  center: { alignItems: 'center' },
  gap2: { gap: 2 },
  gap12: { gap: 12 },
  noPad: { padding: 0, gap: 0, overflow: 'hidden' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rowGapShrink: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10 },

  cardTitle: { ...Brand.type.bodyStrong, color: C.ink },
  cardBody: { ...Brand.type.body, color: C.ink2 },
  muted: { ...Brand.type.caption, color: C.ink3, flexShrink: 1 },
  mutedStrong: { ...Brand.type.captionStrong, color: C.ink2 },
  display: { ...Brand.type.display, color: C.ink },

  map: { height: 220 },
  topFloat: { position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surface,
  },
  onlineDot: { width: 10, height: 10, borderRadius: 5 },
  onlineText: { ...Brand.type.bodyStrong, color: C.ink },

  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: C.surface,
    borderTopLeftRadius: Brand.radius.xl,
    borderTopRightRadius: Brand.radius.xl,
    paddingHorizontal: 20,
    paddingTop: 8,
    ...Brand.shadow.floating,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: C.lineStrong,
    marginBottom: 14,
  },
  sheetBody: { gap: 14 },
  sheetTitle: { ...Brand.type.title, color: C.ink },
  payout: { fontSize: 32, fontWeight: '700', color: C.ink, letterSpacing: -0.8 },

  timeline: { paddingVertical: 2 },
  tlRow: { flexDirection: 'row', gap: 12 },
  tlRail: { width: 14, alignItems: 'center' },
  tlDot: { width: 12, height: 12, marginTop: 4 },
  tlDotPickup: { backgroundColor: C.ink, borderRadius: 3 },
  tlDotDrop: { backgroundColor: C.primary, borderRadius: 6 },
  tlLine: { flex: 1, width: 2, backgroundColor: C.line, marginVertical: 2 },
  tlContent: { paddingBottom: 12 },
  tlTitle: { ...Brand.type.bodyStrong, color: C.ink },
  moreText: { ...Brand.type.captionStrong, color: C.ink3, marginLeft: 26 },

  progressTrack: { height: 4, borderRadius: 2, backgroundColor: C.line, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: C.primary },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: Brand.radius.md,
    backgroundColor: C.surfaceAlt,
  },
  infoText: { ...Brand.type.captionStrong, color: C.ink, flex: 1 },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: Brand.radius.md,
    backgroundColor: C.warningSoft,
  },
  noteText: { ...Brand.type.caption, color: C.ink, flex: 1 },
  noteLabel: { ...Brand.type.captionStrong, color: C.ink },
  successIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: C.success },

  indexDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  historyPay: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  earnSmall: { ...Brand.type.bodyStrong, color: C.success },
  poolNudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: C.primarySoft,
  },
  poolNudgeText: { ...Brand.type.captionStrong, color: C.ink, flexShrink: 1 },
  dropoffAddress: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: C.ink },
  dropoffName: { fontSize: 15, fontWeight: '500', color: C.ink2 },
  orderNumber: { fontSize: 20, fontWeight: '700', color: C.ink, flexShrink: 1, fontVariant: ['tabular-nums'] },
  cancelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  cancelText: { ...Brand.type.captionStrong, color: C.ink2, fontVariant: ['tabular-nums'] },
  poolTimer: { ...Brand.type.captionStrong, color: C.ink3, fontVariant: ['tabular-nums'] },
  poolTimerLow: { color: C.primary },
  poolActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  groupCard: { borderWidth: 1.5, borderColor: C.primary },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  groupRowTitle: { fontSize: 15, fontWeight: '600', color: C.ink },
  poolAction: { flex: 1 },
  readyIn: { fontSize: 22, fontWeight: '700', color: C.ink, flexShrink: 1, fontVariant: ['tabular-nums'] },
  fill: { flex: 1 },
  goBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: C.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  earn: { ...Brand.type.heading, color: C.success },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: Brand.radius.md,
    backgroundColor: C.successSoft,
  },
  toastError: { backgroundColor: C.primarySoft },
  toastText: { ...Brand.type.captionStrong, color: C.ink, flex: 1 },

  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: 130, marginTop: 8 },
  barCol: { flex: 1, alignItems: 'center', gap: 6, height: '100%' },
  barTrack: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 6, backgroundColor: C.line },
  barToday: { backgroundColor: C.primary },
  barLabel: { ...Brand.type.captionStrong, color: C.ink3 },
  barLabelToday: { color: C.ink },
  statsCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  vDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: C.line },
  payRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },

  docHint: { textAlign: 'center' },
  docPreview: { alignItems: 'center', backgroundColor: C.surfaceAlt, borderWidth: 0, shadowOpacity: 0 },
});
