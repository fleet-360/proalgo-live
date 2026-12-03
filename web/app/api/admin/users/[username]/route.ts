import { deleteUser, getUser, orgExists, passwordProblem, updateUser } from "@/lib/accounts";
import { adminData, adminGuard, bad, noStore } from "@/lib/admin-api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ username: string }> };

/** { password } sets a new password (signs the user out everywhere), { tenant } moves the user to another organization. */
export async function PATCH(req: Request, { params }: Ctx) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const { username } = await params;
  const body = (await req.json().catch(() => ({}))) as { password?: unknown; tenant?: unknown };
  const password = typeof body.password === "string" ? body.password : undefined;
  const tenant = typeof body.tenant === "string" ? body.tenant : undefined;
  if (password !== undefined) {
    const p = passwordProblem(password);
    if (p) return bad(p);
  }
  if (tenant !== undefined && !(await orgExists(tenant))) return bad("הארגון לא נמצא.");
  const user = await updateUser(decodeURIComponent(username), { password, tenant });
  if (!user) return bad("המשתמש לא נמצא.", 404);
  return Response.json(await adminData(), { headers: noStore });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const { username } = await params;
  if (!(await getUser(decodeURIComponent(username)))) return bad("המשתמש לא נמצא.", 404);
  await deleteUser(decodeURIComponent(username));
  return Response.json(await adminData(), { headers: noStore });
}
