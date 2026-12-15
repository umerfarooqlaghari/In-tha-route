import type { Metadata } from "next";

import { AdsScreen } from "@/components/admin/AdsScreen";

// Rendered in the browser once the admin session is read (see the panel layout).
export const instant = false;

export const metadata: Metadata = { title: "Ads Manager" };

export default function Page() {
  return <AdsScreen />;
}
