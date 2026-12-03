import { adminData, adminGuard, noStore } from "@/lib/admin-api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = adminGuard(req);
  if (denied) return denied;
  return Response.json(await adminData(), { headers: noStore });
}
