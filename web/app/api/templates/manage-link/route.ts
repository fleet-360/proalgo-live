import { publicOrigin, unauthorized } from "@/lib/auth";
import { signManageKey, tenantOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** A link to the forms manager in the browser, good for 12 hours. Only the signed-in desktop app can ask. */
export async function POST(req: Request) {
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  return Response.json({ url: `${publicOrigin(req)}/forms?m=${await signManageKey(tenant)}` });
}
