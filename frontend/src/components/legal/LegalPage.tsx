import Link from "next/link";

import { Wordmark } from "@/components/brand/Logo";

/** Who runs Velogo, for the legal pages. */
export const OPERATOR = "In tha Kitchen Ltd";
export const CONTACT_EMAIL = "christian@velogo.net";

/** A plain, readable page for legal text (privacy policy, account deletion). */
export function LegalPage({ title, updated, children }: { title: string; updated?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-surface-alt/50">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4 sm:px-8">
          <Link href="/" aria-label="Velogo home">
            <Wordmark className="h-6" />
          </Link>
          <nav className="flex gap-4 text-sm font-semibold text-ink-2">
            <Link href="/privacy" className="hover:text-brand">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-brand">
              Terms
            </Link>
            <Link href="/delete-account" className="hover:text-brand">
              Delete account
            </Link>
          </nav>
        </div>
      </header>
      <article className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">{title}</h1>
        {updated && <p className="mt-2 text-sm text-ink-3">Last updated: {updated}</p>}
        <div className="legal mt-8 space-y-4 text-[15px] leading-relaxed text-ink-2">{children}</div>
      </article>
      <footer className="mx-auto max-w-3xl px-5 pb-10 text-xs text-ink-3 sm:px-8">
        © Velogo · operated by {OPERATOR} · <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </footer>
    </main>
  );
}

/** A section heading inside a legal page. */
export function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="pt-4 text-lg font-bold text-ink">{children}</h2>;
}

/** A bulleted list inside a legal page. */
export function List({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
}
