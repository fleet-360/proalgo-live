import { expired, managerTenant, noStore } from "@/lib/forms-api";
import { store } from "@/lib/store";
import { getTemplate, hasWorkplan, WORKPLAN_ID } from "@/lib/templates";

export const dynamic = "force-dynamic";

/** Which form the app preselects for everyone in the organization. Body: { id }. */
export async function POST(req: Request) {
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const ok = id === WORKPLAN_ID ? hasWorkplan(tenant) : !!(await getTemplate(tenant, id));
  if (!ok) return Response.json({ error: "הטופס לא נמצא" }, { status: 404 });
  await store.setDefaultTemplateId(tenant, id);
  return Response.json({ defaultId: id }, noStore);
}
