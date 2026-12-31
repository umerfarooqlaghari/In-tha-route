import type { Metadata } from "next";
import Link from "next/link";

import { CONTACT_EMAIL, H2, LegalPage, List, OPERATOR } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms and conditions" };

const mail = <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-brand">{CONTACT_EMAIL}</a>;

export default function TermsPage() {
  return (
    <LegalPage title="Terms and conditions" updated="31 December 2026">
      <p>
        These terms apply to the Velogo apps and website (&ldquo;Velogo&rdquo;), run by <strong>{OPERATOR}</strong>{" "}
        (&ldquo;we&rdquo;, &ldquo;us&rdquo;). By creating an account or using Velogo you agree to them. Questions:{" "}
        {mail}.
      </p>

      <H2>1. The service</H2>
      <p>
        Velogo connects merchants (restaurants and shops) with delivery drivers. Merchants post delivery orders;
        drivers accept and deliver them. Velogo is a dispatch tool: the merchant remains responsible for the goods it
        sells, and the driver for carrying out the delivery.
      </p>

      <H2>2. Your account</H2>
      <List>
        <li>You must be at least 18 and give true, up-to-date details.</li>
        <li>Keep your password private. You are responsible for what is done with your account.</li>
        <li>One person or business per account. Accounts may not be sold or shared.</li>
      </List>

      <H2>3. Merchants</H2>
      <List>
        <li>
          Deliveries are paid for with prepaid credits, bought on the Velogo website. The fee for each delivery is
          shown before an order is posted. It is set aside when you post the order and taken from your credits when
          the order is delivered (or collected and then cancelled). Orders carried by your own drivers have no fee.
        </li>
        <li>Credits are not cash and cannot be exchanged for money. Unused credits are lost when an account is deleted.</li>
        <li>
          Order details you post (customer name, address, phone, notes) must be correct and used only to deliver that
          order. You are responsible for having the customer&rsquo;s permission to share them for delivery.
        </li>
        <li>Orders must be ready at the preparation time you set, and must not contain anything illegal or unsafe.</li>
      </List>

      <H2>4. Drivers</H2>
      <List>
        <li>
          You may take orders only after we have approved your documents. You must keep a valid driving licence,
          hire &amp; reward insurance and the right to work in the UK, and tell us straight away if any of these
          change.
        </li>
        <li>Drive safely and follow the law, including the Highway Code. Never use the phone in a way that is unsafe.</li>
        <li>Treat customers&rsquo; details as private and use them only for the delivery.</li>
        <li>
          While you are online or on a delivery, the app shares your location with us and with the merchant on your
          order. See the <Link href="/privacy" className="font-semibold text-brand">privacy policy</Link>.
        </li>
        <li>You are responsible for your own tax and National Insurance on your earnings.</li>
      </List>

      <H2>5. Acceptable use</H2>
      <p>
        Do not misuse Velogo: no false orders, harassment in chat, attempts to break or overload the service, or use of
        other people&rsquo;s accounts or data.
      </p>

      <H2>6. Offers and outside links</H2>
      <p>
        The app may show offers. Links in them open other websites, which have their own terms; we are not responsible
        for them.
      </p>

      <H2>7. Suspension and closing your account</H2>
      <p>
        We may suspend or close an account that breaks these terms, puts people at risk, or is used for fraud. You can
        delete your account at any time in the app (Account → Delete account) or on the{" "}
        <Link href="/delete-account" className="font-semibold text-brand">delete account page</Link>.
      </p>

      <H2>8. Availability and liability</H2>
      <p>
        We work to keep Velogo running but cannot promise it will always be available or error-free; distances, times
        and addresses read from receipts are estimates and should be checked. As far as the law allows, we are not
        liable for indirect or business losses (such as lost profit) arising from use of Velogo. Nothing in these terms
        limits liability for death or personal injury caused by negligence, for fraud, or any other liability that
        cannot be limited by law.
      </p>

      <H2>9. Changes</H2>
      <p>
        We may update these terms. If a change is important we will tell you in the app or by email before it applies.
      </p>

      <H2>10. Law</H2>
      <p>These terms are governed by the law of England and Wales, and its courts have jurisdiction.</p>
    </LegalPage>
  );
}
