/* eslint-disable @next/next/no-img-element -- small static brand images */
import { cn } from "@/lib/format";

/**
 * The Velogo "V" mark exactly as in the logo, on its own transparent background.
 * `animated` is kept so older call sites still compile; the mark is static.
 */
export function LogoMark({ className }: { className?: string; animated?: boolean }) {
  return (
    <img
      src="/velogo-mark.png"
      alt=""
      aria-hidden
      draggable={false}
      className={cn("size-10 shrink-0 object-contain", className)}
    />
  );
}

/**
 * The "Velogo" lettering from the logo: white on the dark brand screens,
 * the logo's deep purple on light panels. Sized by the font size it's given.
 */
export function Wordmark({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cn("inline-flex items-center text-base", className)}>
      <img
        src={light ? "/velogo-word-white.png" : "/velogo-word.png"}
        alt="Velogo"
        draggable={false}
        className="h-[1.15em] w-auto"
      />
    </span>
  );
}

/** The whole logo, "V" above "Velogo" in white letters, for the dark brand screens. */
export function FullLogo({ className }: { className?: string }) {
  return (
    <img
      src="/velogo-logo-white.png"
      alt="Velogo"
      draggable={false}
      className={cn("h-24 w-auto object-contain", className)}
    />
  );
}
