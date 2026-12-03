import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isUserToken, MAIN_TENANT, serverSecret, userOfToken } from "./accounts";

export { MAIN_TENANT };

/** Constant-time string compare that does not leak the length either. An empty expected value never matches. */
export function safeEqual(got: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * The organization behind a desktop-app request, from its x-app-token header, or null when it may not in:
 *  - a sign-in token ("u1.…") of a user the admin created → that user's organization (see accounts.ts);
 *  - the old shared code APP_TOKEN → "main", Pro Algorithm itself, so apps installed before sign-in keep working.
 * Each organization sees only its own forms and its own calls.
 */
export async function tenantOf(req: Request): Promise<string | null> {
  const got = req.headers.get("x-app-token") ?? "";
  if (isUserToken(got)) return (await userOfToken(got))?.tenant ?? null;
  if (got && safeEqual(got, process.env.APP_TOKEN ?? "")) return MAIN_TENANT;
  // Local development without a code: everything is "main".
  if (!got && !process.env.APP_TOKEN && process.env.NODE_ENV !== "production") return MAIN_TENANT;
  return null;
}

/** Sessions from before organizations existed belong to "main". */
export const tenantOfMeta = (meta: { tenant?: string }) => meta.tenant || MAIN_TENANT;

/**
 * The forms manager opens in the browser. Its link carries a signed key instead of a password:
 * the organization, an expiry, and an HMAC made with the server's own secret.
 */
export async function signManageKey(tenant: string, ttlMs = 1000 * 60 * 60 * 12): Promise<string> {
  const exp = Date.now() + ttlMs;
  const payload = `${tenant}.${exp}`;
  const mac = createHmac("sha256", await serverSecret()).update(`manage:${payload}`).digest("base64url");
  return `${payload}.${mac}`;
}

export async function verifyManageKey(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  const m = /^([a-z0-9_]+)\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(key);
  if (!m) return null;
  const [, tenant, exp, mac] = m;
  if (Number(exp) < Date.now()) return null;
  const want = createHmac("sha256", await serverSecret()).update(`manage:${tenant}.${exp}`).digest("base64url");
  return safeEqual(mac, want) ? tenant : null;
}
