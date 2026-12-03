import {
  createOrg,
  createUser,
  normUsername,
  orgExists,
  orgNameProblem,
  passwordProblem,
  usernameProblem,
} from "@/lib/accounts";
import { adminData, adminGuard, bad, noStore } from "@/lib/admin-api";

export const dynamic = "force-dynamic";

/** New user: { username, password, tenant } or { username, password, newOrgName } (makes the organization too). */
export async function POST(req: Request) {
  const denied = adminGuard(req);
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { username?: unknown; password?: unknown; tenant?: unknown; newOrgName?: unknown };
  const username = normUsername(body.username);
  const password = typeof body.password === "string" ? body.password : "";
  const problem = usernameProblem(username) ?? passwordProblem(password);
  if (problem) return bad(problem);

  let tenant = typeof body.tenant === "string" ? body.tenant : "";
  const newOrgName = typeof body.newOrgName === "string" ? body.newOrgName.trim() : "";
  if (newOrgName) {
    const p = orgNameProblem(newOrgName);
    if (p) return bad(p);
  } else if (!tenant || !(await orgExists(tenant))) {
    return bad("בחרו ארגון.");
  }
  if (newOrgName) tenant = (await createOrg(newOrgName)).id;

  const created = await createUser(username, password, tenant);
  if (created === "exists") return bad("כבר יש משתמש בשם הזה.");
  return Response.json(await adminData(), { headers: noStore });
}
