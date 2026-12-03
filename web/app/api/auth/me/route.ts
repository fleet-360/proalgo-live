import { isUserToken, orgName, userOfToken } from "@/lib/accounts";
import { unauthorized } from "@/lib/auth";
import { tenantOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** Who the desktop app is signed in as: { kind: "user", username, orgName } or { kind: "code", orgName }. 401 when signed out. */
export async function GET(req: Request) {
  const token = req.headers.get("x-app-token") ?? "";
  if (isUserToken(token)) {
    const user = await userOfToken(token);
    if (!user) return unauthorized();
    return Response.json({ kind: "user", username: user.username, orgName: await orgName(user.tenant) });
  }
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  return Response.json({ kind: "code", orgName: await orgName(tenant) });
}
