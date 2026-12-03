import { isAdminRequest, listOrgs, listUsers } from "./accounts";

export const noStore = { "Cache-Control": "no-store" };

/** The error to send unless the request comes from the signed-in admin, from this site's own page. */
export function adminGuard(req: Request): Response | null {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (req.method !== "GET" && origin && host && new URL(origin).host !== host) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isAdminRequest(req)) return Response.json({ error: "צריך להתחבר מחדש." }, { status: 401 });
  return null;
}

export const bad = (error: string, status = 400) => Response.json({ error }, { status });

export interface AdminUser {
  username: string;
  tenant: string;
  createdAt: number;
  lastLogin: number | null;
}

export interface AdminOrg {
  id: string;
  name: string;
  builtin: boolean;
  users: number;
}

/** Everything the admin page shows. Password hashes never leave the server. */
export async function adminData(): Promise<{ users: AdminUser[]; orgs: AdminOrg[] }> {
  const [users, orgs] = await Promise.all([listUsers(), listOrgs()]);
  return {
    users: users.map((u) => ({ username: u.username, tenant: u.tenant, createdAt: u.createdAt, lastLogin: u.lastLogin ?? null })),
    orgs: orgs.map((o) => ({ id: o.id, name: o.name, builtin: o.builtin, users: users.filter((u) => u.tenant === o.id).length })),
  };
}
