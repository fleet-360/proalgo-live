import type { Metadata } from "next";
import { FormsManager } from "@/components/FormsManager";
import { verifyManageKey } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// The address carries a key: keep it out of search engines and out of the Referer of outgoing links.
export const metadata: Metadata = {
  title: "ניהול טפסים",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/** The forms manager: /forms?m=<signed key>, opened from the desktop app ("ניהול טפסים"). */
export default async function FormsPage({ searchParams }: { searchParams: Promise<{ m?: string | string[] }> }) {
  const { m } = await searchParams;
  const key = Array.isArray(m) ? m[0] : m;
  if (!(await verifyManageKey(key))) {
    return (
      <div className="center-msg">
        <div>
          <h1>הקישור לניהול הטפסים לא תקף</h1>
          <p>פותחים את ניהול הטפסים מתוך האפליקציה במחשב: כפתור &quot;ניהול טפסים&quot;. הקישור תקף ל-12 שעות.</p>
        </div>
      </div>
    );
  }
  return <FormsManager manageKey={key!} />;
}
