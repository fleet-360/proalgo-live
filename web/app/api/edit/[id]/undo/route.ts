import { busyResponse, CHAT_MAX, editPayload, lockForEdit, sessionForEdit } from "@/lib/edit";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Takes back the last edit (manual or AI): the plan returns to what it was right before it. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await sessionForEdit(req, id);
  if ("error" in found) return found.error;

  const lock = await lockForEdit(id, 20);
  if (!lock) return busyResponse();
  try {
    const meta = (await store.getMeta(id)) ?? found.meta;
    const edit = await store.getEdit(id);
    const last = edit.history.pop();
    if (!last) return Response.json({ error: "nothing to undo", ...editPayload(meta, edit) }, { status: 409 });

    if (meta.kind === "form") meta.values = last.values ?? null;
    else meta.plan = last.plan;
    meta.clientName = last.clientName;
    meta.version += 1;
    meta.updatedAt = Date.now();
    edit.chat = [...edit.chat, { role: "info" as const, text: `בוטל: ${last.label}`, t: Date.now() }].slice(-CHAT_MAX);
    await Promise.all([store.saveMeta(meta), store.saveEdit(id, edit)]);
    if (meta.status === "live") {
      await store.appendNote(id, {
        t: Date.now() - meta.createdAt,
        text: `איש המכירות ביטל את העריכה האחרונה שלו ("${last.label}"). היא כבר לא מחייבת, ו${meta.kind === "form" ? "הטופס חזר" : "התוכנית חזרה"} לגרסה שלפניה.`.slice(0, 2000),
        kind: "edit",
      });
    }
    return Response.json({ ...editPayload(meta, edit), undone: last.label }, { headers: { "Cache-Control": "no-store" } });
  } finally {
    await store.unlock(id, lock);
  }
}
