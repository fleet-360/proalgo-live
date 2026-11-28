import { busyResponse, commitEdit, editPayload, lockForEdit, planForEdit, sessionForEdit } from "@/lib/edit";
import { changedParts, normalizePlan, PlanSchema, samePlan, sanitizePlan } from "@/lib/schema";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const noStore = { headers: { "Cache-Control": "no-store" } };

/** The plan as the edit page shows it: { plan, version, clientName, status, chat, canUndo }. Needs ?k=<editKey>. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await sessionForEdit(req, id);
  if ("error" in found) return found.error;
  return Response.json(editPayload(found.meta, await store.getEdit(id)), noStore);
}

/**
 * A manual save. Body: { plan, baseVersion }.
 * 409 { conflict, plan, version } when the plan moved on since baseVersion (an AI edit, a live update or
 * another tab), so nothing is overwritten silently. 423 while a live update is running.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await sessionForEdit(req, id);
  if ("error" in found) return found.error;

  const body = (await req.json().catch(() => null)) as { plan?: unknown; baseVersion?: unknown } | null;
  const parsed = PlanSchema.safeParse(body?.plan);
  if (!parsed.success || typeof body?.baseVersion !== "number") {
    return Response.json({ error: "invalid plan", issues: parsed.success ? [] : parsed.error.issues.slice(0, 10) }, { status: 400 });
  }

  const lock = await lockForEdit(id, 20);
  if (!lock) return busyResponse();
  try {
    const meta = (await store.getMeta(id)) ?? found.meta;
    const edit = await store.getEdit(id);
    if (meta.version !== body.baseVersion) {
      return Response.json({ conflict: true, ...editPayload(meta, edit) }, { status: 409, ...noStore });
    }
    const before = planForEdit(meta);
    // Same guards as every other way into the deck: slide-sized lists, and no prices, hours or timelines.
    const { plan, removed } = sanitizePlan(normalizePlan(parsed.data), meta.plan);
    if (samePlan(plan, before)) return Response.json({ ...editPayload(meta, edit), changed: false, removed }, noStore);

    const parts = changedParts(before, plan).join(", ");
    await commitEdit({
      meta,
      edit,
      plan,
      label: `עריכה ידנית: ${parts}`,
      note:
        meta.status === "live"
          ? `איש המכירות ערך בעצמו את התוכנית וקבע את: ${parts}. החלקים האלה מחייבים: העתק אותם מילה במילה מ-previous_plan ואל תשנה אותם, גם כשהשיחה ממשיכה.`
          : "",
    });
    return Response.json({ ...editPayload(meta, edit), changed: true, removed }, noStore);
  } finally {
    await store.unlock(id, lock);
  }
}
