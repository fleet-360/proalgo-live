import { unauthorized } from "@/lib/auth";
import { templateInfos } from "@/lib/templates";
import { tenantOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** The forms the app offers on its start screen: { templates: [{ id, name, kind, isDefault }], defaultId }. */
export async function GET(req: Request) {
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  return Response.json(await templateInfos(tenant), { headers: { "Cache-Control": "no-store" } });
}
