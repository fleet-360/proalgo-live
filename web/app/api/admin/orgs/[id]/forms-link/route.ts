import { orgExists } from "@/lib/accounts";
import { adminGuard, bad, noStore } from "@/lib/admin-api";
import { publicOrigin } from "@/lib/auth";
import { signManageKey } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** The admin opens any organization's forms manager, e.g. to upload a new client's document for them. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const { id } = await params;
  if (!(await orgExists(id))) return bad("הארגון לא נמצא.", 404);
  return Response.json({ url: `${publicOrigin(req)}/forms?m=${await signManageKey(id)}` }, { headers: noStore });
}
