"use client";

import { ArrowLeft, KeyRound, Lock, Mail } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui";
import { Field } from "@/components/ui/field";
import { ApiError, errorMessage, request, type Portal } from "@/lib/api";
import { FormError } from "./AuthShell";

/**
 * Forgot password, shown in place of the sign-in form: the email gets a 6-digit code, then the
 * code and a new password set it. `onDone` signs in with the new password (the reset signs out
 * every other device).
 */
export function ForgotPasswordForm({
  portal,
  initialEmail,
  onBack,
  onDone,
}: {
  portal: Portal;
  initialEmail: string;
  onBack: () => void;
  onDone: (email: string, password: string) => Promise<void>;
}) {
  const [stage, setStage] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
    else setFormError(errorMessage(err));
    setLoading(false);
  };

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const address = email.trim().toLowerCase();
    setErrors(address ? {} : { email: "Email is required." });
    setFormError(null);
    if (!address) return;
    setLoading(true);
    try {
      await request<{ message: string }>("POST", "/api/auth/forgot-password", { email: address });
      setEmail(address);
      setNotice(`If ${address} has an account, we have emailed it a 6-digit code. Check your spam folder too.`);
      setStage("code");
      setLoading(false);
    } catch (err) {
      fail(err);
    }
  };

  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.replace(/\s/g, "");
    const next: Record<string, string> = {};
    if (!/^\d{6}$/.test(clean)) next.code = "Enter the 6-digit code from the email.";
    if (!password) next.newPassword = "Choose a new password.";
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length) return;
    setLoading(true);
    try {
      await request<null>("POST", "/api/auth/reset-password", { email, code: clean, newPassword: password });
      await onDone(email, password);
    } catch (err) {
      fail(err);
    }
  };

  const variant = portal === "admin" ? "dark" : "primary";

  if (stage === "email") {
    return (
      <form onSubmit={sendCode} className="space-y-5" noValidate>
        <div>
          <h3 className="text-lg font-extrabold text-ink">Forgot password</h3>
          <p className="mt-1 text-sm text-ink-3">Enter the email you sign in with. We will send you a code to set a new password.</p>
        </div>
        <FormError message={formError} />
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          icon={<Mail className="size-4" />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          autoFocus
        />
        <Button type="submit" size="lg" variant={variant} className="w-full" loading={loading}>
          {loading ? "Sending…" : "Send code"}
        </Button>
        <BackLink onClick={onBack} label="Back to sign in" />
      </form>
    );
  }

  return (
    <form onSubmit={reset} className="space-y-5" noValidate>
      <div>
        <h3 className="text-lg font-extrabold text-ink">Set a new password</h3>
        {notice && <p className="mt-1 text-sm text-ink-3">{notice}</p>}
      </div>
      <FormError message={formError} />
      <Field
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123456"
        maxLength={7}
        icon={<KeyRound className="size-4" />}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={errors.code}
        autoFocus
      />
      <Field
        label="New password"
        type="password"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        hint="At least 8 characters, with a capital letter and a number."
        icon={<Lock className="size-4" />}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={errors.newPassword}
      />
      <Button type="submit" size="lg" variant={variant} className="w-full" loading={loading}>
        {loading ? "Saving…" : "Save and sign in"}
      </Button>
      <div className="flex items-center justify-between text-sm">
        <BackLink onClick={() => setStage("email")} label="Change email" />
        <button
          type="button"
          onClick={() => sendCode()}
          disabled={loading}
          className="font-bold text-brand underline-offset-4 hover:underline disabled:opacity-50"
        >
          Send a new code
        </button>
      </div>
    </form>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
    >
      <ArrowLeft className="size-4" /> {label}
    </button>
  );
}
