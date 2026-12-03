import { deleteOrg, orgNameProblem, renameOrg } from "@/lib/accounts";
import { adminData, adminGuard, bad, noStore } from "@/lib/admin-api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const p = orgNameProblem(name);
  if (p) return bad(p);
  if (!(await renameOrg(id, name))) return bad("את הארגון הזה אי אפשר לשנות.", 404);
  return Response.json(await adminData(), { headers: noStore });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const { id } = await params;
  const r = await deleteOrg(id);
  if (r === "has-users") return bad("יש בארגון משתמשים. מחקו או העבירו אותם קודם.");
  if (r === "missing") return bad("את הארגון הזה אי אפשר למחוק.", 404);
  return Response.json(await adminData(), { headers: noStore });
}
