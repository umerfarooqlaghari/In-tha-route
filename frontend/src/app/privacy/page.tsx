import type { Metadata } from "next";
import Link from "next/link";

import { CONTACT_EMAIL, H2, LegalPage, List, OPERATOR } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy policy" };

const mail = <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-brand">{CONTACT_EMAIL}</a>;

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated="31 December 2026">
      <p>
        Velogo is a delivery dispatch service for merchants (restaurants and shops) and delivery drivers in the UK.
        It is run by <strong>{OPERATOR}</strong>, the data controller for the personal data described here. Questions or
        requests about your data: {mail}.
      </p>

      <H2>What we collect</H2>
      <List>
        <li>
          <strong>Account details</strong>: name, email address, phone number and password (stored only as a secure
          hash). For merchants: business name, address and logo. For drivers: vehicle type and number plate.
        </li>
        <li>
          <strong>Driver documents</strong>: the photos or files a driver uploads so we can check they may work
          (driving licence, National Insurance number, bank account and sort code, hire &amp; reward insurance, an
          identity document and right to work in the UK).
        </li>
        <li>
          <strong>Location (drivers)</strong>: the phone&rsquo;s precise location while the driver is online or on a
          delivery, also when the app is in the background or the phone is locked. It is used to offer nearby orders,
          show merchants where their delivery is and estimate arrival times. Location is not collected while the
          driver is offline.
        </li>
        <li>
          <strong>Orders</strong>: photos of order receipts and the details read from them or typed in: the
          customer&rsquo;s name, delivery address, phone number or access code, delivery notes, items and total.
          Photos taken when an order is left at the door.
        </li>
        <li>
          <strong>Messages</strong> sent in the in-app chat between merchants, drivers and our team.
        </li>
        <li>
          <strong>Credits and payments</strong>: credit purchases and use. Card payments are handled by Stripe; we
          never see or store full card numbers.
        </li>
        <li>
          <strong>Device data</strong>: a push notification token, so we can send order updates.
        </li>
      </List>
      <p>
        We do not sell personal data, show third-party advertising or track you across other apps and websites. The
        offers shown inside the app are our own and are chosen only by app screen and, if set, by area.
      </p>

      <H2>Why we use it</H2>
      <List>
        <li>To run deliveries: posting orders, offering them to drivers, navigation, tracking and proof of delivery
          (performance of our contract with you).</li>
        <li>To check drivers before they are approved (legal obligation and legitimate interest in safe deliveries).</li>
        <li>To pay drivers, sell and record credits, and keep accounts (contract and legal obligation).</li>
        <li>To send account emails such as password resets, and order notifications.</li>
        <li>To keep the service secure and fix problems (legitimate interest).</li>
      </List>

      <H2>Who we share it with</H2>
      <p>Only with the people and services needed to run Velogo:</p>
      <List>
        <li>The merchant and driver on the same order see the details needed to deliver it.</li>
        <li>
          Service providers that process data for us: Render (servers and database), Vercel (website), Google (reading
          receipt photos with Gemini, addresses and routes with Google Maps, map display on Android, Android push
          notifications), Apple (iPhone push notifications and maps), Expo (sending push notifications), Stripe
          (payments), Resend (account emails), postcodes.io (postcode lookups) and OpenStreetMap (map display on the
          website).
        </li>
        <li>Authorities, when the law requires it.</li>
      </List>
      <p>
        Some of these providers process data outside the UK. Where they do, they are bound by contracts with the
        safeguards UK data protection law requires.
      </p>

      <H2>How long we keep it</H2>
      <p>
        We keep your account details for as long as your account is open. When you delete your account, your login,
        name, email, phone number, logo, plate and uploaded documents are removed. Records of past orders, deliveries,
        earnings and credit purchases are kept, without your name, for accounting and legal reasons (usually six
        years).
      </p>

      <H2>Your rights</H2>
      <p>
        Under UK data protection law you can ask to see, correct, delete or move your data, and object to or limit how
        we use it. Email {mail}. You can delete your account at any time in the app (Account → Delete account) or on
        our <Link href="/delete-account" className="font-semibold text-brand">delete account page</Link>. You can also
        complain to the Information Commissioner&rsquo;s Office (ico.org.uk).
      </p>

      <H2>Children</H2>
      <p>Velogo is for businesses and adult drivers. It is not meant for anyone under 18.</p>

      <H2>Changes</H2>
      <p>If we change this policy, we will update this page and the date at the top.</p>
    </LegalPage>
  );
}
