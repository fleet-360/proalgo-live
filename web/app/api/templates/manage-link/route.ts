import { publicOrigin, unauthorized } from "@/lib/auth";
import { signManageKey, tenantOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** A link to the forms manager in the browser, good for 12 hours. Only the desktop app (with the code) can ask. */
export async function POST(req: Request) {
  const tenant = tenantOf(req);
  if (!tenant) return unauthorized();
  return Response.json({ url: `${publicOrigin(req)}/forms?m=${signManageKey(tenant)}` });
}
