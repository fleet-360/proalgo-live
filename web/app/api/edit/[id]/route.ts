import { busyResponse, commitEdit, commitFormEdit, editPayload, lockForEdit, planForEdit, sessionForEdit } from "@/lib/edit";
import { cleanValues } from "@/lib/form-schema";
import { allFields, answerFilled } from "@/lib/form-types";
import { changedParts, isFormSession, normalizePlan, PlanSchema, samePlan, sanitizePlan } from "@/lib/schema";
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

  const body = (await req.json().catch(() => null)) as { plan?: unknown; values?: unknown; clientName?: unknown; baseVersion?: unknown } | null;
  if (isFormSession(found.meta)) return saveForm(id, body);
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

/** A manual save of a form call. Body: { values, clientName, baseVersion }. Same conflict and lock rules as the plan. */
async function saveForm(id: string, body: { values?: unknown; clientName?: unknown; baseVersion?: unknown } | null) {
  if (!body || typeof body.baseVersion !== "number" || typeof body.values !== "object") {
    return Response.json({ error: "invalid form" }, { status: 400 });
  }
  const lock = await lockForEdit(id, 20);
  if (!lock) return busyResponse();
  try {
    const meta = await store.getMeta(id);
    if (!meta || !isFormSession(meta)) return Response.json({ error: "not found" }, { status: 404 });
    const edit = await store.getEdit(id);
    if (meta.version !== body.baseVersion) {
      return Response.json({ conflict: true, ...editPayload(meta, edit) }, { status: 409, ...noStore });
    }
    const values = cleanValues(meta.form.spec, body.values);
    const clientName = typeof body.clientName === "string" ? body.clientName.replace(/\s+/g, " ").trim().slice(0, 120) : meta.clientName;
    const before = meta.values ?? {};
    if (JSON.stringify(values) === JSON.stringify(before) && clientName === meta.clientName) {
      return Response.json({ ...editPayload(meta, edit), changed: false }, noStore);
    }
    // In the words the salesperson sees on the form, so the live AI knows what was set by hand.
    const changed = allFields(meta.form.spec)
      .filter((f) => JSON.stringify(values[f.id] ?? null) !== JSON.stringify(before[f.id] ?? null))
      .map((f) => `"${f.label}"${answerFilled(values[f.id]) ? "" : " (רוקן)"}`);
    if (clientName !== meta.clientName) changed.unshift("שם הלקוח");
    const parts = changed.slice(0, 20).join(", ");
    await commitFormEdit({
      meta,
      edit,
      values,
      clientName,
      label: `עריכה ידנית: ${parts}`,
      note:
        meta.status === "live"
          ? `הנציג ערך בעצמו את הטופס וקבע את: ${parts}. השדות האלה מחייבים: אל תשנה אותם, גם כשהשיחה ממשיכה, אלא אם הלקוח אומר במפורש משהו אחר.`
          : "",
    });
    return Response.json({ ...editPayload(meta, edit), changed: true }, noStore);
  } finally {
    await store.unlock(id, lock);
  }
}
