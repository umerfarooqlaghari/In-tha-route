"use client";

import { CheckCircle2, Lock, Mail, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button, ConfirmDialog } from "@/components/ui";
import { Field } from "@/components/ui/field";
import { errorMessage, loginRequest, request } from "@/lib/api";

/**
 * Deletes an account from the website, for people who no longer have the app (Google Play
 * asks for this). Any role can use it: it signs in once and deletes, keeping no session.
 */
export function DeleteAccountForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);

  if (deleted) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-5" role="status">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
        <div>
          <p className="font-bold text-ink">Your account has been deleted</p>
          <p className="mt-1 text-sm text-ink-2">You have been signed out on all devices. You can close this page.</p>
        </div>
      </div>
    );
  }

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) return setError("Enter the email and password of the account to delete.");
    setConfirming(true);
  };

  const remove = async () => {
    try {
      const { tokens } = await loginRequest(email.trim(), password);
      await request("DELETE", "/api/auth/account", { password }, tokens.accessToken);
      setDeleted(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-line bg-surface p-5" noValidate>
      <Field
        label="Email"
        type="email"
        autoComplete="email"
        icon={<Mail className="size-4" />}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label="Password"
        type="password"
        autoComplete="current-password"
        icon={<Lock className="size-4" />}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p className="text-sm font-semibold text-brand" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" variant="danger" icon={<Trash2 className="size-4" />}>
        Delete my account
      </Button>
      <ConfirmDialog
        open={confirming}
        title="Delete your account?"
        body="This can’t be undone. Your login and personal details are removed straight away."
        confirmLabel="Delete account"
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </form>
  );
}
