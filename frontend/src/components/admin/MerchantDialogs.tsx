"use client";

import { Check, Copy, KeyRound, Minus, Plus } from "lucide-react";
import { useState } from "react";

import { Button, Modal } from "@/components/ui";
import { Field } from "@/components/ui/field";
import { useAdmin } from "@/lib/admin-store";
import { cn, formatGbp, shortName } from "@/lib/format";
import type { DriverProfile, RestaurantPartner } from "@/lib/types";

/** Sets a merchant's own per-delivery fee, or puts them back on the standard fee. */
export function FeeDialog({ merchant, onClose }: { merchant: RestaurantPartner | null; onClose: () => void }) {
  return (
    <Modal
      open={!!merchant}
      onClose={onClose}
      title="Minimum delivery fee"
      subtitle={merchant ? `What ${shortName(merchant.name)} is charged for a platform delivery within the included distance, in credits. Longer trips add the per-mile charge.` : undefined}
      width="max-w-md"
    >
      {merchant && <FeeForm key={merchant.id} merchant={merchant} onDone={onClose} />}
    </Modal>
  );
}

function FeeForm({ merchant, onDone }: { merchant: RestaurantPartner; onDone: () => void }) {
  const { data, updateMerchantFee } = useAdmin();
  const standard = data?.algorithm.baseRestaurantChargeGbp ?? 0;
  const [value, setValue] = useState(merchant.customFeeGbp != null ? String(merchant.customFeeGbp) : "");
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const n = Number(value);
  const error =
    value === "" ? undefined : !Number.isFinite(n) || n < 0 ? "Enter an amount of £0 or more." : n > 100 ? "The most is £100." : undefined;
  const credits = merchant.credits?.available ?? 0;

  const run = async (k: "save" | "reset", fee: number | null) => {
    setBusy(k);
    const ok = await updateMerchantFee(merchant.id, fee);
    setBusy(null);
    if (ok) onDone();
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-surface-alt/70 p-4 text-sm">
        <div className="flex justify-between">
          <span className="text-ink-3">Standard fee (everyone)</span>
          <span className="font-bold text-ink tabular">{formatGbp(standard)}</span>
        </div>
        <div className="mt-1 flex justify-between">
          <span className="text-ink-3">This merchant now</span>
          <span className="font-bold text-ink tabular">
            {formatGbp(merchant.feePerDeliveryGbp ?? standard)} {merchant.customFeeGbp != null ? "(custom)" : ""}
          </span>
        </div>
      </div>
      <Field
        label="Custom minimum delivery fee (£)"
        inputMode="decimal"
        placeholder={standard.toFixed(2)}
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))}
        error={error}
        hint={
          value !== "" && !error && n > 0
            ? `${Math.floor(credits / n)} deliveries with their ${credits.toFixed(2)} credits. Longer trips add the per-mile charge.`
            : "Live orders are re-priced straight away."
        }
        autoFocus
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        {merchant.customFeeGbp != null && (
          <Button variant="secondary" className="flex-1" loading={busy === "reset"} disabled={!!busy} onClick={() => run("reset", null)}>
            Use standard fee
          </Button>
        )}
        <Button
          variant="dark"
          className="flex-1"
          loading={busy === "save"}
          disabled={!!busy || value === "" || !!error}
          onClick={() => run("save", Math.round(n * 100) / 100)}
        >
          Save fee
        </Button>
      </div>
    </div>
  );
}

/** Adds or removes a merchant's credits by hand. */
export function CreditAdjustDialog({ merchant, onClose }: { merchant: RestaurantPartner | null; onClose: () => void }) {
  return (
    <Modal
      open={!!merchant}
      onClose={onClose}
      title="Adjust credits"
      subtitle={merchant ? `${shortName(merchant.name)} has ${(merchant.credits?.available ?? 0).toFixed(2)} credits available.` : undefined}
      width="max-w-md"
    >
      {merchant && <AdjustForm key={merchant.id} merchant={merchant} onDone={onClose} />}
    </Modal>
  );
}

function AdjustForm({ merchant, onDone }: { merchant: RestaurantPartner; onDone: () => void }) {
  const { adjustCredits } = useAdmin();
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const n = Number(amount);
  const error = amount === "" ? undefined : !Number.isFinite(n) || n <= 0 ? "Enter a number above 0." : n > 100000 ? "That is too many credits." : undefined;
  const fee = merchant.feePerDeliveryGbp ?? 0;

  const save = async () => {
    if (!amount || error) return;
    setBusy(true);
    const ok = await adjustCredits(merchant.id, mode === "add" ? n : -n, note.trim());
    setBusy(false);
    if (ok) onDone();
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-alt p-1">
        {(["add", "remove"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cn(
              "flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition",
              mode === m ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink-2"
            )}
          >
            {m === "add" ? <Plus className="size-4" /> : <Minus className="size-4" />}
            {m === "add" ? "Add credits" : "Remove credits"}
          </button>
        ))}
      </div>
      <Field
        label="Credits"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
        error={error}
        hint={amount && !error && fee > 0 ? `≈ ${Math.floor(n / fee)} deliveries at ${formatGbp(fee)}` : "1 credit = £1"}
        autoFocus
      />
      <Field label="Note (shown to the merchant)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Goodwill credit" />
      <Button className="w-full" variant={mode === "add" ? "dark" : "primary"} loading={busy} disabled={!amount || !!error} onClick={save}>
        {mode === "add" ? "Add" : "Remove"} {amount && !error ? n.toFixed(2) : ""} credits
      </Button>
    </div>
  );
}

/**
 * Gives a merchant who forgot their password a new temporary one. It is shown here once, to
 * pass on to the merchant, who can then change it under their account settings.
 */
export function ResetPasswordDialog({ merchant, onClose }: { merchant: RestaurantPartner | null; onClose: () => void }) {
  return (
    <Modal
      open={!!merchant}
      onClose={onClose}
      title="Reset password"
      subtitle={merchant ? shortName(merchant.name) : undefined}
      width="max-w-md"
    >
      {merchant && <MerchantReset key={merchant.id} merchant={merchant} onDone={onClose} />}
    </Modal>
  );
}

function MerchantReset({ merchant, onDone }: { merchant: RestaurantPartner; onDone: () => void }) {
  const { resetMerchantPassword } = useAdmin();
  return (
    <ResetPasswordForm
      accountEmail={merchant.ownerEmail ?? "the merchant’s account"}
      who="merchant"
      onReset={() => resetMerchantPassword(merchant.id)}
      onDone={onDone}
    />
  );
}

/** The same for a driver who forgot their password (the apps also have "Forgot password?"). */
export function DriverResetPasswordDialog({ driver, onClose }: { driver: DriverProfile | null; onClose: () => void }) {
  const { resetDriverPassword } = useAdmin();
  return (
    <Modal open={!!driver} onClose={onClose} title="Reset password" subtitle={driver?.name} width="max-w-md">
      {driver && (
        <ResetPasswordForm
          key={driver.id}
          accountEmail={driver.email}
          who="driver"
          onReset={() => resetDriverPassword(driver.id)}
          onDone={onClose}
        />
      )}
    </Modal>
  );
}

function ResetPasswordForm({
  accountEmail,
  who,
  onReset,
  onDone,
}: {
  accountEmail: string;
  who: "merchant" | "driver";
  onReset: () => Promise<{ email: string; temporaryPassword: string } | null>;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ email: string; temporaryPassword: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const reset = async () => {
    setBusy(true);
    setResult(await onReset());
    setBusy(false);
  };
  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.temporaryPassword);
      setCopied(true);
    } catch {
      // Clipboard blocked: the password is on screen to copy by hand.
    }
  };

  if (!result) {
    return (
      <div className="space-y-5">
        <p className="text-sm text-ink-2">
          This makes a new temporary password for <b className="text-ink">{accountEmail}</b>.
          Their current password stops working and they are signed out {who === "merchant" ? "on the web and in the app" : "of the app"}.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={onDone}>
            Cancel
          </Button>
          <Button variant="dark" className="flex-1" icon={<KeyRound className="size-4" />} loading={busy} onClick={reset}>
            Reset password
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-surface-alt/70 p-4 text-sm">
        <p className="text-ink-3">Email</p>
        <p className="font-bold break-all text-ink">{result.email}</p>
        <p className="mt-3 text-ink-3">Temporary password</p>
        <div className="mt-1 flex items-center justify-between gap-3">
          <code className="text-lg font-extrabold tracking-wide text-ink">{result.temporaryPassword}</code>
          <Button size="sm" variant="secondary" icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
      <p className="text-[13px] text-ink-3">
        Send this to the {who}. It is shown only now. They can sign in with it and change it under their account settings.
      </p>
      <Button variant="dark" className="w-full" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
