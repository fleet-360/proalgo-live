import { expired, managerTenant, noStore } from "@/lib/forms-api";
import { reviseSpec } from "@/lib/form-ai";
import { cleanSpec } from "@/lib/form-schema";
import { getTemplate } from "@/lib/templates";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * "Change the form with AI" in the manager. Body: { request, spec, name }: the draft as it is on screen.
 * Answer: { spec, reply }. Nothing is saved: the manager shows the change and the user saves it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = Date.now() + (maxDuration - 15) * 1000;
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const { id } = await params;
  const current = await getTemplate(tenant, id);
  if (!current) return Response.json({ error: "הטופס לא נמצא" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { request?: unknown; spec?: unknown; name?: unknown } | null;
  const request = typeof body?.request === "string" ? body.request.trim().slice(0, 3000) : "";
  if (!request) return Response.json({ error: "כתבו מה לשנות" }, { status: 400 });
  try {
    const out = await reviseSpec({
      name: typeof body?.name === "string" ? body.name : current.name,
      spec: body?.spec ? cleanSpec(body.spec) : current.spec,
      request,
      deadline,
    });
    return Response.json(out, noStore);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("revise spec failed", error);
    return Response.json({ error: `ה-AI לא הצליח לשנות את הטופס (${error}). נסו שוב.` }, { status: 502 });
  }
}
