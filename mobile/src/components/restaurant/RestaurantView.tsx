import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { LiveMap, MapPin } from '@/components/LiveMap';
import { ReceiptSheet } from '@/components/ReceiptSheet';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  EmptyState,
  Field,
  Hint,
  IconTile,
  ListRow,
  Screen,
  SectionLabel,
  Segmented,
  Sheet,
  SourceBadge,
  Stat,
  Stepper,
} from '@/components/ui';
import { Brand, formatCountdown, formatGbp, formatPoolTime, sourceColor, stepPoolTime } from '@/constants/brand';
import { coordsForPostcode } from '@/constants/geo';
import {
  DriverPolicy,
  LiveOrder,
  ReceiptTemplate,
  useInThaRoute,
  Vehicle,
} from '@/context/InThaRouteContext';
import { InboxScreen } from '@/components/chat/Chat';
import { AnalyticsScreen, PastOrdersScreen } from '@/components/restaurant/MerchantInsights';
import { useChat } from '@/context/ChatContext';
import { CreditsScreen, OutOfCredits, creditCheck, isLow } from '@/components/restaurant/MerchantCredits';
import { LiveRidersScreen } from '@/components/restaurant/LiveRiders';
import { pickImage } from '@/utils/pickImage';
import { AccountScreen } from '@/components/AccountScreen';

const C = Brand.colors;

export function RestaurantView() {
  return (
    <>
      <RestaurantScreens />
      <NoDriversPrompt />
    </>
  );
}

function RestaurantScreens() {
  const { activeScreen } = useInThaRoute();
  switch (activeScreen) {
    case 'account':
      return <AccountScreen />;
    case 'live_orders':
      return <LiveOrdersScreen />;
    case 'own_drivers':
      return <MyDriversScreen />;
    case 'messages':
      return <InboxScreen />;
    case 'past_orders':
      return <PastOrdersScreen />;
    case 'analytics':
      return <AnalyticsScreen />;
    case 'dispatch_policy':
      return <DeliverySettingsScreen />;
    case 'credits':
      return <CreditsScreen />;
    case 'live_riders':
      return <LiveRidersScreen />;
    default:
      return <NewOrderScreen />;
  }
}

/* ========================================================================== */
/* Nobody took an order in time                                                */
/* ========================================================================== */

/** In the open pool and its time ran out: nobody took it. */
const isWaiting = (o: LiveOrder) =>
  o.dispatchType === 'open_platform' && !o.batchId &&
  (o.status === 'preparing' || o.status === 'ready_for_pickup') &&
  o.poolSecondsLeft === 0;

/**
 * An order nobody accepted while it was in the pool leaves the pool. On any screen, the
 * merchant is asked at once; if they close it, the same choices stay on the order's card.
 */
function NoDriversPrompt() {
  const { orders } = useInThaRoute();
  const [dismissed, setDismissed] = useState<string[]>([]);
  // Closed with the cross: it asks again only if the order goes back into the pool and runs out again
  // (that is a new window, so a new key).
  const windowKey = (o: LiveOrder) => `${o.id}|${o.poolExpiresAt ?? ''}`;
  const order = orders.filter(isWaiting).find((o) => !dismissed.includes(windowKey(o))) ?? null;
  return <NoDriversSheet order={order} onClose={() => order && setDismissed((d) => [...d, windowKey(order)])} />;
}

/** The choices for an order nobody took: look for drivers again, or give it to one of your own. */
function NoDriversSheet({ order, onClose }: { order: LiveOrder | null; onClose: () => void }) {
  const { drivers, restaurants, activeRestaurantId, algorithm, findDriversAgain, assignOrderToOwnDriver } =
    useInThaRoute();
  const [busy, setBusy] = useState<string | null>(null);
  const [pickedDriverId, setPickedDriverId] = useState<string | undefined>();

  const restaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? restaurants[0];
  // Their own drivers who can take it: online first, and only those with room in their run.
  const ownDrivers = drivers
    .filter(
      (d) =>
        d.driverType === 'restaurant_own' && d.employerRestaurantId === restaurant?.id &&
        (d.activeOrders ?? 0) < algorithm.maxBatchSize
    )
    .sort((a, b) => Number(!!b.isOnline) - Number(!!a.isOnline));
  const driverId = ownDrivers.some((d) => d.id === pickedDriverId) ? pickedDriverId : ownDrivers[0]?.id;

  const run = async (key: string, fn: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(key);
    const ok = await fn();
    setBusy(null);
    if (ok) onClose();
  };

  if (!order) return null;
  return (
    <Sheet visible onClose={onClose} title="No drivers available right now">
      <Text style={styles.muted}>
        {`Nobody accepted ${[order.source, order.externalOrderId].filter(Boolean).join(' ')} in time, so it has left the pool.`}
      </Text>

      <Card>
        <Text style={styles.cardTitle}>Look for drivers again</Text>
        <Text style={styles.muted}>It goes back into the pool for every driver, with a fresh countdown.</Text>
        <Button
          label="Find drivers again"
          icon="refresh"
          loading={busy === 'find'}
          disabled={!!busy}
          onPress={() => run('find', () => findDriversAgain(order.id))}
        />
      </Card>

      {ownDrivers.length > 0 && (
        <Card>
          <Text style={styles.cardTitle}>Or give it to your driver</Text>
          {ownDrivers.map((d) => (
            <ListRow
              key={d.id}
              onPress={() => setPickedDriverId(d.id)}
              left={<Avatar name={d.name} tone="info" size={36} />}
              title={d.name}
              subtitle={`${d.isOnline ? 'Online' : 'Offline'} · ${d.activeOrders ?? 0}/${algorithm.maxBatchSize} orders`}
              right={
                <Ionicons
                  name={driverId === d.id ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                  color={driverId === d.id ? C.primary : C.lineStrong}
                />
              }
            />
          ))}
          <Button
            label="Give to this driver"
            icon="person"
            variant="dark"
            loading={busy === 'assign'}
            disabled={!!busy || !driverId}
            onPress={() => driverId && run('assign', () => assignOrderToOwnDriver(order.id, driverId))}
          />
        </Card>
      )}
    </Sheet>
  );
}

/* ========================================================================== */
/* New order — 2 step flow                                                     */
/* ========================================================================== */

/** Who an order is posted for: the platform pool, one of the restaurant's drivers, or both (hybrid). */
type Dispatch = 'open_platform' | 'own_driver' | 'hybrid';

const defaultDispatch = (policy: DriverPolicy): Dispatch =>
  policy === 'own_drivers' ? 'own_driver' : policy === 'hybrid' ? 'hybrid' : 'open_platform';

/** "Your driver" or "Platform driver", for the driver who has an order. */
const driverKind = (o: LiveOrder) => (o.assignedDriverType === 'restaurant_own' ? 'Your driver' : 'Platform driver');

// 'manual': an order taken on the phone, typed in instead of scanned.
type Step = 'scan' | 'manual' | 'confirm' | 'done';
const STEP_INDEX: Record<Step, number> = { scan: 0, manual: 0, confirm: 1, done: 2 };
const PREP_OPTIONS = [10, 15, 20, 30, 40];
const AUTO_DRIVER = 'auto';

function StepProgress({ step, typed }: { step: Step; typed: boolean }) {
  const idx = STEP_INDEX[step];
  const labels = [typed ? 'Order details' : 'Scan', 'Confirm'];
  return (
    <View style={styles.progressWrap}>
      <View style={styles.progressBars}>
        {labels.map((_, i) => (
          <View key={i} style={[styles.progressBar, i <= idx && styles.progressBarActive]} />
        ))}
      </View>
      <Text style={styles.progressText}>
        Step {Math.min(idx + 1, 2)} of 2 · {labels[Math.min(idx, 1)]}
      </Text>
    </View>
  );
}

type ManualForm = { name: string; phone: string; address: string; postcode: string; accessCode: string; total: string; note: string };
const EMPTY_MANUAL: ManualForm = { name: '', phone: '', address: '', postcode: '', accessCode: '', total: '', note: '' };

function NewOrderScreen() {
  const { publishScannedOrder, scanReceipt, draftManualOrder, orders, drivers, restaurants, activeRestaurantId, setActiveScreen, algorithm, credits } =
    useInThaRoute();
  const restaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? restaurants[0];
  const myDrivers = drivers.filter(
    (d) => d.driverType === 'restaurant_own' && d.employerRestaurantId === restaurant.id
  );
  // A driver already holding the max number of orders is hidden until they deliver one
  // (the list refreshes every few seconds).
  const ownDrivers = myDrivers.filter((d) => (d.activeOrders ?? 0) < algorithm.maxBatchSize);
  const platformAllowed = restaurant.driverPolicy !== 'own_drivers';
  const hybridPolicy = restaurant.driverPolicy === 'hybrid';

  const [step, setStep] = useState<Step>('scan');
  const [template, setTemplate] = useState<ReceiptTemplate | null>(null);
  const [scanning, setScanning] = useState(false);
  const [posting, setPosting] = useState(false);
  const [address, setAddress] = useState('');
  const [postcode, setPostcode] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [note, setNote] = useState('');
  const [showItems, setShowItems] = useState(false);
  const [prep, setPrep] = useState(20);
  const [pickedDispatch, setDispatch] = useState<Dispatch>(defaultDispatch(restaurant.driverPolicy));
  // Follows the delivery setting if it changes while this screen is open.
  const dispatch: Dispatch = !platformAllowed
    ? 'own_driver'
    : pickedDispatch === 'own_driver'
      ? 'own_driver'
      : hybridPolicy
        ? 'hybrid'
        : 'open_platform';
  // "auto" (the default): the server picks the nearest free driver and groups orders going the
  // same way. If a chosen driver fills up meanwhile, it falls back to Auto.
  const [pickedDriverId, setOwnDriverId] = useState<string>(AUTO_DRIVER);
  const autoDriver = pickedDriverId === AUTO_DRIVER || !ownDrivers.some((d) => d.id === pickedDriverId);
  const ownDriverId = autoDriver ? AUTO_DRIVER : pickedDriverId;
  // Auto only gives orders to drivers who are online now.
  const autoHasDriver = ownDrivers.some((d) => d.isOnline);
  const [published, setPublished] = useState<LiveOrder | null>(null);
  // A phone order: typed in, not scanned. Kept so "Back" from Confirm shows what was typed.
  const [typed, setTyped] = useState(false);
  const [manual, setManual] = useState<ManualForm>(EMPTY_MANUAL);
  const [checking, setChecking] = useState(false);

  // Camera ("Scan receipt") or photo library ("Upload receipt"); the server reads it with OCR.
  const startScan = async (source: 'camera' | 'library') => {
    const image = await pickImage(source);
    if (!image) return;
    setScanning(true);
    const draft = await scanReceipt(image);
    setScanning(false);
    if (!draft) return;
    setTyped(false);
    applyDraft(draft);
  };

  // "Continue" on a typed-in order: the server works out the distance and fee, as for a scan.
  const checkManual = async () => {
    if (checking) return;
    setChecking(true);
    const total = Number(manual.total.replace(/[£,\s]/g, ''));
    const draft = await draftManualOrder({
      customerName: manual.name.trim(),
      customerPhone: manual.phone.trim(),
      deliveryAddress: manual.address.trim(),
      postcode: manual.postcode.trim(),
      phoneAccessCode: manual.accessCode.trim(),
      deliveryInstructions: manual.note.trim(),
      orderTotalGbp: Number.isFinite(total) && total > 0 ? total : 0,
    });
    setChecking(false);
    if (!draft) return;
    applyDraft(draft);
  };

  const applyDraft = (draft: ReceiptTemplate) => {
    setTemplate(draft);
    setAddress(draft.deliveryAddress);
    setPostcode(draft.postcode);
    setAccessCode(draft.phoneAccessCode ?? '');
    setNote(draft.deliveryInstructions ?? '');
    setPrep(PREP_OPTIONS.reduce((a, b) =>
      Math.abs(b - draft.suggestedPrepMinutes) < Math.abs(a - draft.suggestedPrepMinutes) ? b : a
    ));
    setShowItems(false);
    setStep('confirm');
  };

  // Out of credits blocks every order, whoever delivers it (the server checks the same).
  // A platform order also needs enough for its own fee; an own-driver order uses none.
  const check = creditCheck(credits, dispatch === 'own_driver' ? 0 : template?.estimatedFeeGbp ?? 0);
  const blockedByCredits = !check.enough;

  const post = async () => {
    if (!template || posting || blockedByCredits) return;
    setPosting(true);
    const order = await publishScannedOrder({
      template,
      prepMinutes: prep,
      dispatchType: dispatch,
      ownDriverId: dispatch === 'own_driver' && !autoDriver ? ownDriverId : undefined,
      customAddress: address.trim(),
      customPostcode: postcode.trim(),
      customAccessCode: accessCode.trim(),
      customNote: note.trim(),
    });
    setPosting(false);
    if (!order) return;
    setPublished(order);
    setStep('done');
  };

  const reset = () => {
    setStep('scan');
    setPublished(null);
    setTemplate(null);
    setShowItems(false);
    setTyped(false);
    setManual(EMPTY_MANUAL);
  };
  const setField = (key: keyof ManualForm) => (value: string) => setManual((m) => ({ ...m, [key]: value }));

  if (step === 'done' && published) {
    // Follow the live copy so the countdown keeps ticking.
    const live = orders.find((o) => o.id === published.id) ?? published;
    return (
      <Screen contentStyle={styles.doneContent}>
        <View style={styles.doneIcon}>
          <Ionicons name="checkmark" size={40} color="#FFFFFF" />
        </View>
        <Text style={styles.doneTitle}>Order is live</Text>
        <Text style={styles.doneSubtitle} numberOfLines={2}>
          {live.assignedDriverName
            ? `${live.assignedDriverName} has it${live.hybrid ? ` · ${driverKind(live)}` : ''}`
            : live.hybrid
              ? 'Your drivers and nearby platform drivers can see it now'
              : 'Nearby drivers can see it now'}
        </Text>

        <Card style={styles.doneCard}>
          <View style={styles.rowBetween}>
            <SourceBadge source={live.source} />
            <Text style={styles.mutedStrong}>{live.externalOrderId}</Text>
          </View>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {live.deliveryAddress}
          </Text>
          <Divider />
          <View style={styles.rowBetween}>
            <Text style={styles.muted}>Ready in</Text>
            <Text style={styles.bigTimer}>{formatCountdown(live.remainingSeconds)}</Text>
          </View>
        </Card>

        <View style={styles.fullWidth}>
          <Button
            label="View live orders"
            variant="dark"
            onPress={() => {
              reset();
              setActiveScreen('live_orders');
            }}
          />
          <Button label="New order" variant="secondary" onPress={reset} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <StepProgress step={step} typed={typed} />

      {step === 'scan' && (
        <>
          <Viewfinder scanning={scanning} />

          {isLow(credits) && (
            <View style={styles.lowNote}>
              <Ionicons name="information-circle" size={18} color={C.primary} />
              <Text style={styles.lowNoteText}>
                {`${credits!.available.toFixed(2)} credits left. You can still scan, but no orders can be posted, with any driver, until you buy credits.`}
              </Text>
            </View>
          )}

          <Button
            label={scanning ? 'Reading receipt…' : 'Scan receipt'}
            icon="scan"
            loading={scanning}
            disabled={scanning}
            onPress={() => startScan('camera')}
          />
          <Button
            label="Upload receipt"
            icon="image-outline"
            variant="secondary"
            disabled={scanning}
            onPress={() => startScan('library')}
          />
          {/* No receipt: the order came in on the phone. */}
          <Button
            label="Manually request"
            icon="call-outline"
            variant="secondary"
            disabled={scanning}
            onPress={() => {
              setTyped(true);
              setStep('manual');
            }}
            testID="type-order"
          />
        </>
      )}

      {step === 'manual' && (
        <>
          <Card>
            <Text style={styles.cardTitle}>Phone order</Text>
            <Field label="Customer name" value={manual.name} onChangeText={setField('name')} autoCapitalize="words" maxLength={120} testID="manual-name" />
            <Field
              label="Customer phone"
              value={manual.phone}
              onChangeText={setField('phone')}
              keyboardType="phone-pad"
              maxLength={40}
              testID="manual-phone"
            />
            <Field
              label="Delivery address"
              value={manual.address}
              onChangeText={setField('address')}
              placeholder="House number and street"
              maxLength={300}
              testID="manual-address"
            />
            <View style={styles.twoCol}>
              <View style={styles.flex1}>
                <Field
                  label="Postcode"
                  value={manual.postcode}
                  onChangeText={setField('postcode')}
                  autoCapitalize="characters"
                  maxLength={10}
                  testID="manual-postcode"
                />
              </View>
              <View style={styles.flex1}>
                <Field label="Access code" value={manual.accessCode} onChangeText={setField('accessCode')} placeholder="Optional" maxLength={40} />
              </View>
            </View>
            <Field
              label="Order total (£)"
              value={manual.total}
              onChangeText={setField('total')}
              keyboardType="decimal-pad"
              placeholder="Optional"
              maxLength={10}
              testID="manual-total"
            />
            <Field
              label="Note for the driver"
              value={manual.note}
              onChangeText={setField('note')}
              placeholder="Optional"
              multiline
              maxLength={1000}
            />
          </Card>

          <View style={styles.actions}>
            <Button
              label="Back"
              variant="secondary"
              onPress={() => {
                setTyped(false);
                setStep('scan');
              }}
              style={styles.flex1}
            />
            <Button
              label="Continue"
              icon="arrow-forward"
              onPress={checkManual}
              loading={checking}
              disabled={checking || manual.address.trim().length < 3 || !manual.postcode.trim()}
              style={styles.flex2}
              testID="manual-continue"
            />
          </View>
        </>
      )}

      {step === 'confirm' && template && (
        <>
          <Card style={styles.noPad}>
            <LiveMap
              style={styles.miniMap}
              interactive={false}
              pins={[
                {
                  id: 'p',
                  kind: 'pickup',
                  coordinate: coordsForPostcode(template.restaurantPostcode),
                },
                {
                  id: 'd',
                  kind: 'dropoff',
                  color: sourceColor(template.source),
                  coordinate: coordsForPostcode(postcode),
                },
              ]}
              route={[coordsForPostcode(template.restaurantPostcode), coordsForPostcode(postcode)]}
            />
            <View style={styles.mapFooter}>
              <SourceBadge source={template.source} />
              <Text style={styles.mutedStrong} numberOfLines={1}>
                {[template.externalOrderId, template.distanceMiles ? `${template.distanceMiles} mi` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </Card>

          <Card>
            <ListRow
              left={<Avatar name={template.customerName || 'Customer'} size={36} />}
              title={template.customerName || 'Customer'}
              subtitle={template.customerPhone || '—'}
            />
            <Field label="Delivery address" value={address} onChangeText={setAddress} />
            <View style={styles.twoCol}>
              <View style={styles.flex1}>
                <Field
                  label="Postcode"
                  value={postcode}
                  onChangeText={setPostcode}
                  autoCapitalize="characters"
                />
              </View>
              <View style={styles.flex1}>
                <Field label="Access code" value={accessCode} onChangeText={setAccessCode} />
              </View>
            </View>
            {/* Read from the receipt; the restaurant can correct it or add its own. The driver sees it. */}
            <Field
              label="Note for the driver"
              value={note}
              onChangeText={setNote}
              placeholder={typed ? 'No note' : 'No note on this receipt'}
              multiline
              maxLength={1000}
              testID="order-note"
            />
          </Card>

          {template.items.length === 0 ? (
            template.orderTotalGbp > 0 && (
              <Card>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>Order total</Text>
                  <Text style={styles.cardTitle}>{formatGbp(template.orderTotalGbp)}</Text>
                </View>
              </Card>
            )
          ) : (
          <Card onPress={() => setShowItems((v) => !v)}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>
                {template.items.reduce((n, i) => n + i.quantity, 0)} items
              </Text>
              <View style={styles.rowGap}>
                <Text style={styles.cardTitle}>{formatGbp(template.orderTotalGbp)}</Text>
                <Ionicons
                  name={showItems ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={C.ink3}
                />
              </View>
            </View>
            {showItems &&
              template.items.map((item, i) => (
                <View key={i} style={styles.itemRow}>
                  <Text style={styles.itemQty}>{item.quantity}×</Text>
                  <Text style={styles.itemName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.muted}>{formatGbp(item.price)}</Text>
                </View>
              ))}
          </Card>
          )}

          <Card>
            <Text style={styles.cardTitle}>Ready in</Text>
            <Text style={styles.prepValue}>{prep} min</Text>
            <View style={styles.wrapRow}>
              {PREP_OPTIONS.map((m) => (
                <Chip key={m} label={`${m} min`} selected={m === prep} onPress={() => setPrep(m)} />
              ))}
            </View>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>Who delivers?</Text>
            <Segmented<Dispatch>
              value={dispatch}
              onChange={setDispatch}
              options={
                !platformAllowed
                  ? [{ value: 'own_driver', label: 'My driver' }]
                  : hybridPolicy
                    ? [
                        { value: 'hybrid', label: 'Everyone' },
                        { value: 'own_driver', label: 'My driver' },
                      ]
                    : [
                        { value: 'open_platform', label: 'Platform driver' },
                        { value: 'own_driver', label: 'My driver' },
                      ]
              }
            />
            {dispatch === 'own_driver' ? (
              ownDrivers.length ? (
                [
                  <ListRow
                    key={AUTO_DRIVER}
                    onPress={() => setOwnDriverId(AUTO_DRIVER)}
                    left={
                      <View style={styles.autoIcon}>
                        <Ionicons name="flash" size={18} color="#fff" />
                      </View>
                    }
                    title="Auto · nearest free driver"
                    subtitle={
                      autoHasDriver
                        ? 'Groups orders going the same way'
                        : 'None of your drivers is online right now'
                    }
                    right={
                      <Ionicons
                        name={autoDriver ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={autoDriver ? C.primary : C.lineStrong}
                      />
                    }
                  />,
                  ...ownDrivers.map((d) => (
                  <ListRow
                    key={d.id}
                    onPress={() => setOwnDriverId(d.id)}
                    left={<Avatar name={d.name} tone="info" size={36} />}
                    title={d.name}
                    subtitle={`${d.vehicle} · ${d.activeOrders ?? 0}/${algorithm.maxBatchSize} orders`}
                    right={
                      <Ionicons
                        name={ownDriverId === d.id ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={ownDriverId === d.id ? C.primary : C.lineStrong}
                      />
                    }
                  />
                  )),
                ]
              ) : myDrivers.length ? (
                <Hint>
                  {`All your drivers already have ${algorithm.maxBatchSize} orders. A driver shows here again as soon as they deliver one.`}
                </Hint>
              ) : (
                <Hint>Add a driver under My drivers first.</Hint>
              )
            ) : (
              <>
                {dispatch === 'hybrid' && (
                  <Hint>
                    Your drivers and nearby platform drivers all see this order. The first to accept gets it.
                  </Hint>
                )}
                <View style={styles.rowBetween}>
                  <Text style={styles.muted}>
                    {dispatch === 'hybrid' ? 'Delivery fee (none if your driver takes it)' : 'Delivery fee'}
                  </Text>
                  <Text style={styles.mutedStrong}>{formatGbp(template.estimatedFeeGbp)}</Text>
                </View>
              </>
            )}
          </Card>

          {blockedByCredits && <OutOfCredits available={check.available} needed={check.needed} />}

          <View style={styles.actions}>
            <Button label="Back" variant="secondary" onPress={() => setStep(typed ? 'manual' : 'scan')} style={styles.flex1} />
            <Button
              label="Post order"
              icon="send"
              onPress={post}
              loading={posting}
              disabled={
                posting ||
                blockedByCredits ||
                !address.trim() ||
                !postcode.trim() ||
                (dispatch === 'own_driver' && (!ownDrivers.length || (autoDriver && !autoHasDriver)))
              }
              style={styles.flex2}
            />
          </View>
        </>
      )}
    </Screen>
  );
}

function Viewfinder({ scanning }: { scanning: boolean }) {
  const line = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!scanning) {
      line.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(line, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(line, { toValue: 0, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [scanning, line]);

  const translateY = line.interpolate({ inputRange: [0, 1], outputRange: [0, 200] });

  return (
    <View style={styles.viewfinder}>
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <View key={c} style={[styles.corner, styles[c]]} />
      ))}
      {scanning && <Animated.View style={[styles.scanLine, { transform: [{ translateY }] }]} />}
      <Ionicons name="receipt-outline" size={44} color={scanning ? C.primary : C.ink3} />
      <Text style={styles.viewfinderText}>
        {scanning ? 'Reading receipt…' : 'Place the receipt inside the frame'}
      </Text>
    </View>
  );
}

/* ========================================================================== */
/* Live orders                                                                 */
/* ========================================================================== */

const STATUS_META: Record<
  LiveOrder['status'],
  { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'info' }
> = {
  preparing: { label: 'Finding driver', tone: 'warning' },
  batched_offered: { label: 'Offered', tone: 'info' },
  driver_assigned: { label: 'Driver assigned', tone: 'info' },
  ready_for_pickup: { label: 'Ready', tone: 'success' },
  picked_up: { label: 'Picked up', tone: 'success' },
  delivered: { label: 'Delivered', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** Not possible once the driver has collected the food. */
const canCancel = (o: LiveOrder) => o.status !== 'picked_up' && o.status !== 'delivered' && o.status !== 'cancelled';

function confirmCancel(o: LiveOrder, cancel: (id: string) => Promise<boolean>) {
  Alert.alert(
    `Cancel ${o.externalOrderId || 'this order'}?`,
    o.assignedDriverName
      ? `${o.assignedDriverName.split(' ')[0]} will be told not to collect it. You will not be charged.`
      : 'It will be taken off the board. You will not be charged.',
    [
      { text: 'Keep order', style: 'cancel' },
      { text: 'Cancel order', style: 'destructive', onPress: () => void cancel(o.id) },
    ]
  );
}

function orderPins(orders: LiveOrder[]): MapPin[] {
  const pins: MapPin[] = [];
  const seen = new Set<string>();
  orders.forEach((o, i) => {
    if (!seen.has(o.restaurantPostcode)) {
      seen.add(o.restaurantPostcode);
      pins.push({ id: `r-${o.restaurantPostcode}`, kind: 'restaurant', coordinate: coordsForPostcode(o.restaurantPostcode) });
    }
    pins.push({
      id: `d-${o.id}`,
      kind: 'dropoff',
      label: `${i + 1}`,
      color: sourceColor(o.source),
      coordinate: coordsForPostcode(o.postcode),
    });
  });
  return pins;
}

function LiveOrdersScreen() {
  const { orders, drivers, markOrderReady, cancelOrder, findDriversAgain, setActiveScreen, restaurants, activeRestaurantId } =
    useInThaRoute();
  const { openForOrder } = useChat();
  const [receiptOrder, setReceiptOrder] = useState<LiveOrder | null>(null);
  const [choiceOrder, setChoiceOrder] = useState<LiveOrder | null>(null);
  const restaurant = restaurants.find((r) => r.id === activeRestaurantId);
  const hasOwnDrivers = drivers.some(
    (d) => d.driverType === 'restaurant_own' && d.employerRestaurantId === restaurant?.id
  );
  const active = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'delivered' && o.status !== 'cancelled')
        .sort((a, b) => a.remainingSeconds - b.remainingSeconds),
    [orders]
  );
  const ready = active.filter((o) => o.remainingSeconds === 0 || o.status === 'ready_for_pickup').length;

  return (
    <Screen>
      <Card style={styles.noPad}>
        <LiveMap style={styles.map} pins={orderPins(active)} />
      </Card>

      <Card style={styles.statsCard}>
        <Stat label="Active" value={`${active.length}`} />
        <View style={styles.vDivider} />
        <Stat label="Ready" value={`${ready}`} tone="success" />
        <View style={styles.vDivider} />
        <Stat label="Today" value={`${restaurant?.completedTodayCount ?? 0}`} />
      </Card>

      <SectionLabel>Orders</SectionLabel>
      {active.length === 0 ? (
        <Card>
          <EmptyState icon="receipt-outline" title="No live orders" subtitle="Scan a receipt to post one." />
          <Button label="New order" onPress={() => setActiveScreen('scan_receipt')} />
        </Card>
      ) : (
        active.map((o, i) => {
          const isReady = o.remainingSeconds === 0 || o.status === 'ready_for_pickup';
          const meta = isReady ? STATUS_META.ready_for_pickup : STATUS_META[o.status];
          const urgent = !isReady && o.remainingSeconds < 180;
          // Chat opens once a driver has accepted the order.
          const showChat = !!o.assignedDriverId && (o.status === 'driver_assigned' || o.status === 'picked_up');
          return (
            <Card key={o.id}>
              <View style={styles.rowBetween}>
                <View style={styles.rowGapShrink}>
                  <View style={styles.indexDot}>
                    <Text style={styles.indexText}>{i + 1}</Text>
                  </View>
                  <SourceBadge source={o.source} />
                  <Text style={styles.muted} numberOfLines={1}>
                    {o.externalOrderId}
                  </Text>
                </View>
                <View style={[styles.timerPill, isReady ? styles.timerReady : urgent && styles.timerUrgent]}>
                  <Ionicons
                    name={isReady ? 'checkmark' : 'time-outline'}
                    size={14}
                    color={isReady ? C.success : urgent ? C.primary : C.ink}
                  />
                  <Text
                    style={[
                      styles.timerText,
                      { color: isReady ? C.success : urgent ? C.primary : C.ink },
                    ]}>
                    {isReady ? 'Ready' : formatCountdown(o.remainingSeconds)}
                  </Text>
                </View>
              </View>

              <View style={styles.gap2}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {o.customerName}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {o.deliveryAddress}, {o.postcode}
                </Text>
              </View>

              {o.deliveryInstructions ? (
                <View style={styles.note}>
                  <Ionicons name="document-text-outline" size={16} color={C.warning} />
                  <Text style={styles.noteText} numberOfLines={3}>
                    <Text style={styles.noteLabel}>Note: </Text>
                    {o.deliveryInstructions}
                  </Text>
                </View>
              ) : null}

              {o.attention && (
                <View style={styles.attention}>
                  <Ionicons name="alert-circle" size={16} color={C.primary} />
                  <Text style={styles.attentionText}>
                    {o.attention === 'no_driver'
                      ? 'No driver has taken this yet. We are still trying — you can also cancel it.'
                      : 'Collected a while ago and not marked delivered. Message the driver to check.'}
                  </Text>
                </View>
              )}

              <Divider />

              <View style={styles.statusLine}>
                <Badge label={meta.label} tone={meta.tone} />
                {o.assignedDriverName ? (
                  <View style={styles.driverLine}>
                    <Ionicons name="person-outline" size={14} color={C.ink2} />
                    <Text style={styles.driverName} numberOfLines={1}>
                      {o.assignedDriverName}
                    </Text>
                    {o.assignedDriverType && (
                      <Badge
                        label={driverKind(o)}
                        tone={o.assignedDriverType === 'restaurant_own' ? 'info' : 'neutral'}
                      />
                    )}
                  </View>
                ) : o.hybrid ? (
                  <Badge label="Hybrid pool" tone="neutral" />
                ) : null}
              </View>

              {/* Equal-width actions, so the row looks the same whichever ones apply. */}
              {(showChat || !isReady || o.hasReceipt) && (
                <View style={styles.orderActions}>
                  {o.hasReceipt && (
                    <Button
                      label="Receipt"
                      icon="receipt-outline"
                      compact
                      variant="secondary"
                      style={styles.orderAction}
                      onPress={() => setReceiptOrder(o)}
                    />
                  )}
                  {showChat && (
                    <Button
                      label="Chat"
                      icon="chatbubble-outline"
                      compact
                      variant="secondary"
                      style={styles.orderAction}
                      onPress={() => openForOrder(o.id)}
                    />
                  )}
                  {!isReady && (
                    <Button
                      label="Mark ready"
                      icon="checkmark"
                      compact
                      variant="secondary"
                      style={styles.orderAction}
                      onPress={() => markOrderReady(o.id)}
                    />
                  )}
                </View>
              )}
              {/* Nobody took it in time: look again whenever you like, or give it to your own driver. */}
              {isWaiting(o) && (
                <View style={styles.orderActions}>
                  <Button
                    label="Find drivers again"
                    icon="refresh"
                    compact
                    style={styles.orderAction}
                    onPress={() => findDriversAgain(o.id)}
                  />
                  {hasOwnDrivers && (
                    <Button
                      label="My drivers"
                      icon="person-outline"
                      compact
                      variant="secondary"
                      style={styles.orderAction}
                      onPress={() => setChoiceOrder(o)}
                    />
                  )}
                </View>
              )}
              {canCancel(o) && (
                <Button
                  label="Cancel order"
                  icon="close"
                  compact
                  variant="ghost"
                  onPress={() => confirmCancel(o, cancelOrder)}
                />
              )}
            </Card>
          );
        })
      )}
      <ReceiptSheet order={receiptOrder} as="restaurant" onClose={() => setReceiptOrder(null)} />
      <NoDriversSheet order={choiceOrder} onClose={() => setChoiceOrder(null)} />
    </Screen>
  );
}

/* ========================================================================== */
/* My drivers                                                                  */
/* ========================================================================== */

const VEHICLES = ['Motorcycle / Scooter', 'Car', 'E-Bike'] as const;
const VEHICLE_LABEL: Record<(typeof VEHICLES)[number], string> = {
  'Motorcycle / Scooter': 'Scooter',
  Car: 'Car',
  'E-Bike': 'E-Bike',
};

function MyDriversScreen() {
  const { drivers, activeRestaurantId, addRestaurantOwnDriver } = useInThaRoute();
  const own = drivers.filter(
    (d) => d.driverType === 'restaurant_own' && d.employerRestaurantId === activeRestaurantId
  );
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState<Vehicle>('Motorcycle / Scooter');
  const [plate, setPlate] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const canSave =
    !!name.trim() && !!email.trim() && password.length > 0 && confirmPassword === password && !saving;

  // The driver signs in with this email and password; no documents or approval needed.
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setErrors({});
    setFormError(null);
    const res = await addRestaurantOwnDriver({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
      phone: phone.trim(),
      vehicle,
      plateNumber: plate.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setErrors(res.fields);
      if (Object.keys(res.fields).length === 0) setFormError(res.message);
      return;
    }
    setName('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setPhone('');
    setPlate('');
    setOpen(false);
  };

  return (
    <Screen>
      <Hint icon="shield-checkmark-outline">
        In-house drivers only need the email address and password you set to access the app. The establishment is responsible for verifying their right to work and ensuring they meet all legal requirements to carry out deliveries.
      </Hint>

      <Card>
        {own.length === 0 ? (
          <EmptyState icon="people-outline" title="No drivers yet" />
        ) : (
          own.map((d, i) => (
            <View key={d.id} style={styles.gap12}>
              {i > 0 && <Divider />}
              <ListRow
                left={<Avatar name={d.name} tone="info" />}
                title={d.name}
                subtitle={`${VEHICLE_LABEL[d.vehicle]} · ${d.completedDeliveries} trips`}
                right={
                  d.isOnline ? <Badge label="Online" tone="success" /> : <Badge label="Offline" />
                }
              />
            </View>
          ))
        )}
      </Card>

      <Button label="Add driver" icon="person-add-outline" variant="dark" onPress={() => setOpen(true)} />

      <Sheet visible={open} onClose={() => setOpen(false)} title="Add driver">
        <Field
          label="Full name"
          value={name}
          onChangeText={setName}
          placeholder="e.g. Sam Patel"
          error={errors.fullName}
        />
        <Field
          label="Email (for login)"
          value={email}
          onChangeText={setEmail}
          placeholder="sam@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="emailAddress"
          error={errors.email}
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="8+ characters, a capital and a number"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="newPassword"
          error={errors.password}
        />
        <Field
          label="Confirm password"
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          placeholder="Type the password again"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="oneTimeCode"
          error={confirmPassword && confirmPassword !== password ? 'Passwords do not match.' : undefined}
          success={password && confirmPassword === password ? 'Passwords match' : undefined}
        />
        <Field
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          placeholder="07…"
          error={errors.phone}
        />
        <View style={styles.gap8}>
          <Text style={styles.fieldLabel}>Vehicle</Text>
          <View style={styles.wrapRow}>
            {VEHICLES.map((v) => (
              <Chip key={v} label={VEHICLE_LABEL[v]} selected={v === vehicle} onPress={() => setVehicle(v)} />
            ))}
          </View>
        </View>
        <Field
          label="Plate (optional)"
          value={plate}
          onChangeText={setPlate}
          autoCapitalize="characters"
          error={errors.plateNumber}
        />
        {formError ? <Hint icon="alert-circle-outline">{formError}</Hint> : null}
        <Button label="Add driver" onPress={save} loading={saving} disabled={!canSave} />
      </Sheet>
    </Screen>
  );
}

/* ========================================================================== */
/* Delivery settings                                                           */
/* ========================================================================== */

const POLICIES: {
  value: DriverPolicy;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { value: 'open_platform', title: 'Platform drivers', subtitle: 'Any verified driver nearby', icon: 'globe-outline' },
  { value: 'hybrid', title: 'Hybrid', subtitle: 'Your drivers and platform drivers, first to accept', icon: 'git-merge-outline' },
  { value: 'own_drivers', title: 'My drivers only', subtitle: 'Only your in-house team', icon: 'people-outline' },
];

function DeliverySettingsScreen() {
  const { restaurants, activeRestaurantId, updateRestaurantPolicy, updatePoolTime, algorithm } = useInThaRoute();
  const restaurant = restaurants.find((r) => r.id === activeRestaurantId) ?? restaurants[0];
  const ownTime = restaurant.poolWindowSeconds ?? null;
  const poolTime = ownTime ?? algorithm.poolWindowSeconds;
  const setPoolTime = (direction: 1 | -1) => updatePoolTime(restaurant.id, stepPoolTime(poolTime, direction));

  return (
    <Screen>
      <SectionLabel>Who delivers your orders</SectionLabel>
      {POLICIES.map((p) => {
        const selected = restaurant.driverPolicy === p.value;
        return (
          <Pressable
            key={p.value}
            onPress={() => updateRestaurantPolicy(restaurant.id, p.value)}
            style={({ pressed }) => [styles.optionCard, selected && styles.optionSelected, pressed && { opacity: 0.8 }]}>
            <IconTile icon={p.icon} tone={selected ? 'primary' : 'neutral'} size={44} />
            <View style={styles.flexText}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {p.title}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                {p.subtitle}
              </Text>
            </View>
            <Ionicons
              name={selected ? 'radio-button-on' : 'radio-button-off'}
              size={24}
              color={selected ? C.primary : C.lineStrong}
            />
          </Pressable>
        );
      })}

      <SectionLabel>Time in the order pool</SectionLabel>
      <Card>
        <View style={styles.rowGap12}>
          <View style={styles.flexText}>
            <Text style={styles.cardTitle}>Time in pool</Text>
            <Text style={styles.muted}>
              {ownTime == null ? 'Standard time · then the order leaves the pool' : 'Your time · then the order leaves the pool'}
            </Text>
          </View>
          <Stepper
            name="Time in pool"
            value={formatPoolTime(poolTime)}
            onDecrement={() => setPoolTime(-1)}
            onIncrement={() => setPoolTime(1)}
          />
        </View>
        {ownTime != null && (
          <Pressable onPress={() => updatePoolTime(restaurant.id, null)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>{`Use the standard time (${formatPoolTime(algorithm.poolWindowSeconds)})`}</Text>
          </Pressable>
        )}
      </Card>

      <SectionLabel>Billing</SectionLabel>
      <Card>
        <ListRow
          left={<IconTile icon="card-outline" size={36} />}
          title="Platform delivery"
          subtitle="Per order"
          right={<Text style={styles.cardTitle}>{formatGbp(algorithm.baseRestaurantChargeGbp)}</Text>}
        />
        <Divider />
        <ListRow
          left={<IconTile icon="people-outline" size={36} />}
          title="Your own drivers"
          subtitle="No platform fee"
          right={<Text style={styles.cardTitle}>{formatGbp(0)}</Text>}
        />
      </Card>
    </Screen>
  );
}

/* ========================================================================== */
/* Styles                                                                      */
/* ========================================================================== */

const styles = StyleSheet.create({
  autoIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lowNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: Brand.radius.md,
    backgroundColor: C.primarySoft,
  },
  lowNoteText: { ...Brand.type.caption, color: C.ink, flex: 1 },
  flex1: { flex: 1 },
  flex2: { flex: 2 },
  flexText: { flex: 1, minWidth: 0, gap: 2 },
  rowGap12: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  link: { ...Brand.type.captionStrong, color: C.primary },
  fullWidth: { alignSelf: 'stretch', gap: 10 },
  gap2: { gap: 2 },
  gap8: { gap: 8 },
  gap12: { gap: 12 },
  noPad: { padding: 0, gap: 0, overflow: 'hidden' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowGapShrink: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  twoCol: { flexDirection: 'row', gap: 12 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  chipRow: { gap: 8, paddingHorizontal: 2 },

  cardTitle: { ...Brand.type.bodyStrong, color: C.ink },
  muted: { ...Brand.type.caption, color: C.ink3, flexShrink: 1 },
  attention: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: C.primarySoft,
  },
  attentionText: { ...Brand.type.caption, color: C.ink, flex: 1 },
  note: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: C.warningSoft,
  },
  noteText: { ...Brand.type.caption, color: C.ink, flex: 1 },
  noteLabel: { ...Brand.type.captionStrong, color: C.ink },
  statusLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  driverLine: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 },
  driverName: { ...Brand.type.captionStrong, color: C.ink2, flexShrink: 1 },
  orderActions: { flexDirection: 'row', gap: 8 },
  orderAction: { flex: 1 },
  mutedStrong: { ...Brand.type.captionStrong, color: C.ink2, flexShrink: 1 },
  fieldLabel: { ...Brand.type.captionStrong, color: C.ink2 },

  progressWrap: { gap: 8, marginBottom: 4 },
  progressBars: { flexDirection: 'row', gap: 6 },
  progressBar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: C.line },
  progressBarActive: { backgroundColor: C.primary },
  progressText: { ...Brand.type.captionStrong, color: C.ink3 },

  viewfinder: {
    height: 260,
    borderRadius: Brand.radius.lg,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  viewfinderText: { ...Brand.type.caption, color: C.ink3 },
  corner: { position: 'absolute', width: 28, height: 28, borderColor: C.ink, borderWidth: 0 },
  tl: { top: 20, left: 20, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 10 },
  tr: { top: 20, right: 20, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 10 },
  bl: { bottom: 20, left: 20, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 10 },
  br: { bottom: 20, right: 20, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 10 },
  scanLine: {
    position: 'absolute',
    top: 30,
    left: 32,
    right: 32,
    height: 2,
    borderRadius: 1,
    backgroundColor: C.primary,
    opacity: 0.8,
  },

  miniMap: { height: 170 },
  map: { height: 220 },
  mapFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 14,
  },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  itemQty: { ...Brand.type.captionStrong, color: C.ink2, width: 26 },
  itemName: { ...Brand.type.caption, color: C.ink, flex: 1, minWidth: 0 },

  prepValue: { fontSize: 34, fontWeight: '700', color: C.ink, letterSpacing: -0.8 },

  doneContent: { alignItems: 'center', paddingTop: 40, gap: 12 },
  doneIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: C.success,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  doneTitle: { ...Brand.type.title, color: C.ink },
  doneSubtitle: { ...Brand.type.body, color: C.ink2, textAlign: 'center', marginBottom: 8 },
  doneCard: { alignSelf: 'stretch' },
  bigTimer: { fontSize: 24, fontWeight: '700', color: C.ink, fontVariant: ['tabular-nums'] },

  statsCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  vDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: C.line },
  indexDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Brand.radius.pill,
    backgroundColor: C.surfaceAlt,
    flexShrink: 0,
  },
  timerReady: { backgroundColor: C.successSoft },
  timerUrgent: { backgroundColor: C.primarySoft },
  timerText: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },

  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: Brand.radius.lg,
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.line,
  },
  optionSelected: { borderColor: C.primary, backgroundColor: C.primarySoft },
});
