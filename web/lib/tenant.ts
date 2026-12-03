import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Constant-time string compare that does not leak the length either. An empty expected value never matches. */
export function safeEqual(got: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Who is calling. Every organization that uses the app has its own access code:
 *  - APP_TOKEN          → "main", Pro Algorithm itself (the work plan, the CRM). Unchanged since day one.
 *  - APP_TOKEN_<NAME>   → "<name>", another organization, e.g. APP_TOKEN_ICON → "icon".
 * Each organization sees only its own forms and its own calls.
 */
export const MAIN_TENANT = "main";

function tenantTokens(): { tenant: string; token: string }[] {
  const out: { tenant: string; token: string }[] = [];
  if (process.env.APP_TOKEN) out.push({ tenant: MAIN_TENANT, token: process.env.APP_TOKEN });
  for (const [key, value] of Object.entries(process.env)) {
    const m = /^APP_TOKEN_([A-Z0-9_]+)$/i.exec(key);
    if (m && value) out.push({ tenant: m[1].toLowerCase(), token: value });
  }
  return out;
}

/** The organization behind a desktop-app request (x-app-token header), or null when the code is wrong. */
export function tenantOf(req: Request): string | null {
  const got = req.headers.get("x-app-token") ?? "";
  if (got) {
    for (const { tenant, token } of tenantTokens()) if (safeEqual(got, token)) return tenant;
  }
  // Local development without any code configured: everything is "main".
  if (!process.env.APP_TOKEN && process.env.NODE_ENV !== "production") return MAIN_TENANT;
  return null;
}

/** Sessions from before organizations existed belong to "main". */
export const tenantOfMeta = (meta: { tenant?: string }) => meta.tenant || MAIN_TENANT;

function tokenOf(tenant: string): string {
  const found = tenantTokens().find((t) => t.tenant === tenant)?.token;
  // Local development without codes: a fixed dev secret, so links still work.
  return found ?? (process.env.NODE_ENV !== "production" ? "dev-only-secret" : "");
}

/**
 * The forms manager opens in the browser from the desktop app. Its link carries a signed key instead of
 * the access code itself: the organization, an expiry, and an HMAC made with that organization's code.
 * Changing the code invalidates every link given out with it.
 */
export function signManageKey(tenant: string, ttlMs = 1000 * 60 * 60 * 12): string {
  const exp = Date.now() + ttlMs;
  const payload = `${tenant}.${exp}`;
  const mac = createHmac("sha256", tokenOf(tenant)).update(`manage:${payload}`).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifyManageKey(key: string | null | undefined): string | null {
  if (!key) return null;
  const m = /^([a-z0-9_]+)\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(key);
  if (!m) return null;
  const [, tenant, exp, mac] = m;
  if (Number(exp) < Date.now()) return null;
  const secret = tokenOf(tenant);
  if (!secret) return null;
  const want = createHmac("sha256", secret).update(`manage:${tenant}.${exp}`).digest("base64url");
  return safeEqual(mac, want) ? tenant : null;
}
