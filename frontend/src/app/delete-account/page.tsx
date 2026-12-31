import type { Metadata } from "next";
import Link from "next/link";

import { DeleteAccountForm } from "@/components/legal/DeleteAccountForm";
import { CONTACT_EMAIL, H2, LegalPage, List } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Delete your account" };

export default function DeleteAccountPage() {
  return (
    <LegalPage title="Delete your Velogo account">
      <p>
        You can delete your account in the Velogo app (<strong>Account → Delete account</strong>) or here, by signing
        in below. This works for merchant and driver accounts.
      </p>

      <H2>What is deleted</H2>
      <List>
        <li>
          <strong>Merchants:</strong> your login, name, email, phone and logo. Your own drivers can no longer sign in.
          Unused credits are lost.
        </li>
        <li>
          <strong>Drivers:</strong> your login, name, email, phone, number plate and uploaded documents.
        </li>
      </List>

      <H2>What is kept</H2>
      <p>
        Records of past orders, deliveries, earnings and credit purchases stay, without your name (shown as
        &ldquo;Deleted account&rdquo;), because we must keep them for accounting and legal reasons, usually for six
        years. See the <Link href="/privacy" className="font-semibold text-brand">privacy policy</Link>.
      </p>

      <H2>Delete now</H2>
      <DeleteAccountForm />

      <p className="text-sm">
        Can&rsquo;t sign in? Email{" "}
        <a href={`mailto:${CONTACT_EMAIL}?subject=Delete%20my%20Velogo%20account`} className="font-semibold text-brand">
          {CONTACT_EMAIL}
        </a>{" "}
        from the email address on your account, and we will delete it within 30 days.
      </p>
    </LegalPage>
  );
}
