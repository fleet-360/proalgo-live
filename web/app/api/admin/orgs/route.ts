import { createOrg, orgNameProblem } from "@/lib/accounts";
import { adminData, adminGuard, bad, noStore } from "@/lib/admin-api";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const p = orgNameProblem(name);
  if (p) return bad(p);
  await createOrg(name);
  return Response.json(await adminData(), { headers: noStore });
}
