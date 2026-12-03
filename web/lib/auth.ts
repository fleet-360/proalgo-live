import { safeEqual, tenantOf } from "./tenant";

export { safeEqual };

/** Desktop app requests carry a user's sign-in token (or the old shared code) in the x-app-token header (see tenant.ts). */
export async function isAuthorized(req: Request): Promise<boolean> {
  return (await tenantOf(req)) !== null;
}

export function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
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
