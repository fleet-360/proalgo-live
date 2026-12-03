import { revisePlan } from "@/lib/claude";
import { busyResponse, CHAT_MAX, commitEdit, commitFormEdit, editPayload, lockForEdit, planForEdit, sessionForEdit } from "@/lib/edit";
import { reviseForm } from "@/lib/form-ai";
import { isFormSession, samePlan, type ChatMessage } from "@/lib/schema";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * "Edit with AI": the salesperson writes what to change, Claude returns the whole plan revised and a short
 * reply. Body: { message }. Answer: the edit payload plus { reply, changed, removed }.
 * 423 while a live update is running, 502 when Claude failed (nothing is stored, so the page can retry).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = Date.now() + (maxDuration - 15) * 1000;
  const { id } = await params;
  const found = await sessionForEdit(req, id);
  if ("error" in found) return found.error;

  const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 2000) : "";
  if (!message) return Response.json({ error: "empty message" }, { status: 400 });

  // Same lock as the live updates, so an edit and an update from the call never interleave.
  const lock = await lockForEdit(id, maxDuration + 5);
  if (!lock) return busyResponse();
  try {
    const [start, edit, segments] = await Promise.all([store.getMeta(id), store.getEdit(id), store.getSegments(id)]);
    const base = start ?? found.meta;
    if (isFormSession(base)) {
      let result: Awaited<ReturnType<typeof reviseForm>>;
      try {
        result = await reviseForm({
          name: base.form.name,
          spec: base.form.spec,
          segments,
          values: base.values ?? null,
          clientName: base.clientName,
          chat: edit.chat,
          instruction: message,
          deadline,
        });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error("revise form failed", error);
        return Response.json({ error }, { status: 502 });
      }
      const meta = (await store.getMeta(id)) ?? base;
      const now = Date.now();
      const lines: ChatMessage[] = [
        { role: "user", text: message, t: now },
        { role: "assistant", text: result.reply || "עודכן.", t: now },
      ];
      const changed = JSON.stringify(result.values) !== JSON.stringify(meta.values ?? {}) || result.clientName !== meta.clientName;
      if (changed) {
        await commitFormEdit({
          meta,
          edit,
          values: result.values,
          clientName: result.clientName,
          label: `עריכה עם AI: ${message.slice(0, 120)}`,
          note: meta.status === "live" ? `הנציג ביקש בעריכה: "${message}". השינוי כבר בוצע ב-current_values והוא מחייב: אל תחזיר את הנוסח הקודם.` : "",
          chat: lines,
        });
      } else {
        edit.chat = [...edit.chat, ...lines].slice(-CHAT_MAX);
        await store.saveEdit(id, edit);
      }
      return Response.json({ ...editPayload(meta, edit), reply: lines[1].text, changed }, { headers: { "Cache-Control": "no-store" } });
    }
    const before = planForEdit(base);
    let result: Awaited<ReturnType<typeof revisePlan>>;
    try {
      result = await revisePlan({ segments, plan: before, clientName: base.clientName, chat: edit.chat, instruction: message, deadline });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.error("revise failed", error);
      return Response.json({ error }, { status: 502 });
    }

    const meta = (await store.getMeta(id)) ?? base; // fields other than the plan may have moved meanwhile
    const now = Date.now();
    const lines: ChatMessage[] = [
      { role: "user", text: message, t: now },
      { role: "assistant", text: result.reply || "עודכן.", t: now },
    ];
    const changed = !samePlan(result.plan, before);
    if (changed) {
      await commitEdit({
        meta,
        edit,
        plan: result.plan,
        label: `עריכה עם AI: ${message.slice(0, 120)}`,
        note:
          meta.status === "live"
            ? `איש המכירות ביקש בעריכה: "${message}". השינוי כבר בוצע ב-previous_plan והוא מחייב: אל תחזיר את הנוסח הקודם.`
            : "",
        chat: lines,
      });
    } else {
      edit.chat = [...edit.chat, ...lines].slice(-CHAT_MAX);
      await store.saveEdit(id, edit);
    }
    return Response.json(
      { ...editPayload(meta, edit), reply: lines[1].text, changed, removed: result.removed },
      { headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    await store.unlock(id, lock);
  }
}
