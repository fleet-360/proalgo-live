import { tenantOf, verifyManageKey } from "./tenant";

/** The organization managing its forms: the signed key of the manager page (?m=), or the app's sign-in. */
export async function managerTenant(req: Request): Promise<string | null> {
  const key = new URL(req.url).searchParams.get("m");
  return key ? verifyManageKey(key) : req.headers.get("x-app-token") ? tenantOf(req) : null;
}

export const expired = () =>
  Response.json({ error: "הקישור לניהול הטפסים פג תוקף. פתחו אותו שוב מהאפליקציה." }, { status: 401 });

export const noStore = { headers: { "Cache-Control": "no-store" } };
