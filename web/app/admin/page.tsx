import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AdminLogin, AdminPanel } from "@/components/AdminPanel";
import { ADMIN_COOKIE, adminConfigured, adminCookieValid } from "@/lib/accounts";
import { adminData } from "@/lib/admin-api";
import "../admin.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "ניהול משתמשים | Pro Algorithm Live",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/** /admin: the admin creates organizations and users. Signs in with ADMIN_USERNAME and ADMIN_PASSWORD from Vercel. */
export default async function AdminPage() {
  if (!adminConfigured()) {
    return (
      <div className="center-msg">
        <div>
          <h1>ניהול המשתמשים עוד לא מוגדר</h1>
          <p>
            מוסיפים ב-Vercel שני משתנים, <code>ADMIN_USERNAME</code> ו-<code>ADMIN_PASSWORD</code>, ומעלים מחדש (Redeploy).
          </p>
        </div>
      </div>
    );
  }
  const cookie = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!adminCookieValid(cookie)) return <AdminLogin />;
  return <AdminPanel initial={await adminData()} />;
}
