import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import React, { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, IconTile, Screen } from '@/components/ui';
import { Brand } from '@/constants/brand';
import { useInThaRoute } from '@/context/InThaRouteContext';

const C = Brand.colors;

// Set once the driver has seen the guide, so it opens by itself only the first time.
const SEEN_KEY = 'itr.driverGuideSeen';

export async function driverGuideSeen(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(SEEN_KEY)) === '1';
  } catch {
    return true; // can't tell: don't keep opening it
  }
}

export function markDriverGuideSeen() {
  SecureStore.setItemAsync(SEEN_KEY, '1').catch(() => {});
}

type IconName = keyof typeof Ionicons.glyphMap;

interface Section {
  key: string;
  icon: IconName;
  title: string;
  steps: string[];
}

function sections({ maxOrders, inHouse }: { maxOrders: number; inHouse: boolean }): Section[] {
  return [
    {
      key: 'approved',
      icon: 'document-text-outline',
      title: 'Get approved',
      steps: [
        'Open Documents from the menu and add a photo of each one: driving licence, National Insurance number, bank details, hire & reward insurance, photo ID and right to work.',
        'We check them and send you a notification once you’re approved. You can’t take orders before that.',
        'When a document runs out, upload the new one under Documents.',
      ],
    },
    {
      key: 'online',
      icon: 'radio-button-on-outline',
      title: 'Go online',
      steps: [
        'On the Drive screen, tap Go online. Tap the Online button at the top to go offline again.',
        'Keep location on. Orders are offered by how close you are to the restaurant.',
        'You get no offers while you’re offline.',
      ],
    },
    {
      key: 'orders',
      icon: 'layers-outline',
      title: 'Get orders',
      steps: [
        'Offers: a new run shows on the Drive screen with the route and pay. Tap Accept or Decline. If you don’t answer in 2 minutes, it goes to another driver.',
        'Order pool: open Order pool from the menu to see orders near you. The first driver to tap Accept gets it. Reject moves it to the bottom of your list.',
        `You can carry up to ${maxOrders} orders at once. Orders going the same way can be taken together as a double or triple.`,
      ],
    },
    {
      key: 'pickup',
      icon: 'bag-handle-outline',
      title: 'Pick up',
      steps: [
        'Tap the arrow button to get directions in Google Maps, Waze or Apple Maps.',
        'The card shows when the food will be ready. Give the order number to the staff.',
        'If the order has a receipt photo, tap Receipt to see it.',
        'Once you have the food, tap Picked up.',
      ],
    },
    {
      key: 'deliver',
      icon: 'home-outline',
      title: 'Deliver',
      steps: [
        'Follow the directions to the customer. Check the access code and any note from the restaurant.',
        'Use the phone button to call the customer, or the chat button to message the restaurant.',
        'Hand over the food, then tap Delivered.',
      ],
    },
    {
      key: 'door',
      icon: 'camera-outline',
      title: 'Customer didn’t answer',
      steps: [
        'Knock or ring, then call the customer. Give them a few minutes.',
        'Still no answer? Tap “No answer – leave at door”.',
        'Leave the order somewhere safe and take a clear photo that shows the order and the door or house number.',
        'The order is marked delivered, and the restaurant can see your photo.',
      ],
    },
    {
      key: 'after',
      icon: 'checkmark-done-outline',
      title: 'After the run',
      steps: [
        'When the last order is delivered, tap Find new orders.',
        inHouse
          ? 'Your restaurant pays you directly. Past orders shows every delivery you made.'
          : 'Earnings shows your pay for the week, paid to your bank weekly. Past orders shows every delivery.',
        'Messages has your chats with restaurants about each order.',
      ],
    },
    {
      key: 'tips',
      icon: 'bulb-outline',
      title: 'Good to know',
      steps: [
        'Turn on notifications so you don’t miss offers and messages.',
        'If you don’t open the app for 7 days, you’re signed out and need to log in again.',
        'Look after the food: keep it upright and closed, and go straight from pick-up to drop-off.',
      ],
    },
  ];
}

/** "Driver guide": how the app works, step by step. Opens by itself the first time. */
export function DriverGuideScreen() {
  const { algorithm, me, setActiveScreen } = useInThaRoute();
  const all = sections({ maxOrders: algorithm.maxBatchSize, inHouse: me?.driverType === 'restaurant_own' });
  const [open, setOpen] = useState<string | null>(all[0].key);

  const toggle = (key: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
    setOpen((cur) => (cur === key ? null : key));
  };

  return (
    <Screen>
      <View style={styles.intro}>
        <Text style={styles.title}>Driver guide</Text>
        <Text style={styles.muted}>Everything you need for your first delivery. Tap a step to open it.</Text>
      </View>

      {all.map((s, i) => {
        const isOpen = open === s.key;
        return (
          <Card key={s.key} style={styles.card}>
            <Pressable
              onPress={() => toggle(s.key)}
              accessibilityRole="button"
              accessibilityLabel={`Step ${i + 1}, ${s.title}`}
              accessibilityState={{ expanded: isOpen }}
              testID={`guide-${s.key}`}
              style={({ pressed }) => [styles.head, pressed && { opacity: 0.7 }]}>
              <IconTile icon={s.icon} tone={s.key === 'door' ? 'warning' : 'neutral'} size={38} />
              <View style={styles.flex}>
                <Text style={styles.step}>{`Step ${i + 1}`}</Text>
                <Text style={styles.cardTitle}>{s.title}</Text>
              </View>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={C.ink3} />
            </Pressable>
            {isOpen && (
              <View style={styles.list}>
                {s.steps.map((line, j) => (
                  <View key={j} style={styles.row}>
                    <View style={styles.bullet}>
                      <Text style={styles.bulletText}>{j + 1}</Text>
                    </View>
                    <Text style={styles.body}>{line}</Text>
                  </View>
                ))}
              </View>
            )}
          </Card>
        );
      })}

      <Button label="Start driving" icon="navigate-outline" onPress={() => setActiveScreen('live_route')} testID="guide-done" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { gap: 4, marginBottom: 4 },
  title: { ...Brand.type.title, color: C.ink },
  muted: { ...Brand.type.caption, color: C.ink3 },
  card: { gap: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
  step: { ...Brand.type.micro, color: C.ink3, textTransform: 'uppercase' },
  cardTitle: { ...Brand.type.heading, color: C.ink },
  list: { gap: 10, marginTop: 14 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  bullet: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: C.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  bulletText: { ...Brand.type.micro, color: '#FFFFFF', letterSpacing: 0 },
  body: { ...Brand.type.body, color: C.ink2, flex: 1, lineHeight: 21 },
});
