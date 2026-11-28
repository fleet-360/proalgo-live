import { createHash, timingSafeEqual } from "node:crypto";

/** Desktop app requests carry the shared APP_TOKEN in the x-app-token header. */
export function isAuthorized(req: Request): boolean {
  const expected = process.env.APP_TOKEN;
  if (!expected) {
    // Allow unauthenticated use only for local development.
    return process.env.NODE_ENV !== "production";
  }
  const got = req.headers.get("x-app-token") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

/** Constant-time string compare that does not leak the length either. An empty expected value never matches. */
export function safeEqual(got: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Server-to-server calls from the CRM and the sales site carry "Authorization: Bearer <CRM_LINK_SECRET>". */
export function hasCrmSecret(req: Request): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  return !!m && safeEqual(m[1].trim(), process.env.CRM_LINK_SECRET ?? "");
}

/** The address the salesperson and the client reach this server at (behind Vercel's proxy too). */
export function publicOrigin(req: Request): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}
