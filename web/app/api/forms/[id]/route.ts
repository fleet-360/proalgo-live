import { expired, managerTenant, noStore } from "@/lib/forms-api";
import { cleanSpec, cleanTheme, specProblems } from "@/lib/form-schema";
import { store } from "@/lib/store";
import { getTemplate } from "@/lib/templates";

export const dynamic = "force-dynamic";

/**
 * Saves a form from the manager. Body: { name, spec, theme, updatedAt }.
 * 409 when someone else saved it since updatedAt. Calls already started keep the version they started with.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const { id } = await params;
  const current = await getTemplate(tenant, id);
  if (!current) return Response.json({ error: "הטופס לא נמצא" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; spec?: unknown; theme?: unknown; updatedAt?: unknown } | null;
  if (!body) return Response.json({ error: "invalid" }, { status: 400 });
  if (typeof body.updatedAt === "number" && body.updatedAt !== current.updatedAt) {
    return Response.json({ conflict: true, template: current, error: "הטופס נשמר בינתיים ממקום אחר." }, { status: 409, ...noStore });
  }
  const spec = body.spec === undefined ? current.spec : cleanSpec(body.spec);
  const problems = specProblems(spec);
  if (problems.length) return Response.json({ error: problems.slice(0, 3).join(". ") }, { status: 400 });
  const name = typeof body.name === "string" && body.name.trim() ? body.name.replace(/\s+/g, " ").trim().slice(0, 120) : current.name;
  const template = { ...current, name, spec, theme: body.theme === undefined ? current.theme : cleanTheme(body.theme, current.theme), updatedAt: Date.now() };
  await store.saveTemplate(template);
  return Response.json({ template }, noStore);
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const { id } = await params;
  await store.deleteTemplate(tenant, id);
  return Response.json({ ok: true }, noStore);
}
