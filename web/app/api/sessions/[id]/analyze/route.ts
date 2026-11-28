import { after } from "next/server";
import { isAuthorized, publicOrigin, unauthorized } from "@/lib/auth";
import { analyze } from "@/lib/claude";
import { linkSessionToCrm } from "@/lib/edit";
import { hasBusinessContent, samePlan, type SessionMeta } from "@/lib/schema";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The CRM did not take the call's link when it started: try once more now that the call is over. */
function relinkIfNeeded(req: Request, meta: SessionMeta) {
  if (!meta.crmClientId || !meta.crmError) return;
  const origin = publicOrigin(req);
  after(() => linkSessionToCrm(meta.id, origin));
}

/** Below this much transcript (and no notes) there is nothing to build a plan from yet. */
const MIN_CHARS = 250;

/**
 * Re-run Claude over the transcript and update the plan.
 * Body: { final?: boolean, force?: boolean }. final=true also ends the session.
 * Responses: { version, plan, insights, changed } | { skipped } | { busy } (409) | { error } (502).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = Date.now() + (maxDuration - 15) * 1000;
  if (!isAuthorized(req)) return unauthorized();
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { final?: boolean; force?: boolean };
  const final = !!body.final;

  const meta = await store.getMeta(id);
  if (!meta) return Response.json({ error: "not found" }, { status: 404 });

  const [firstSegments, firstNotes] = await Promise.all([store.getSegments(id), store.getNotes(id)]);
  let segments = firstSegments;
  let notes = firstNotes;
  const nothingNew = segments.length === meta.analyzedSegments && notes.length === meta.analyzedNotes;
  if (nothingNew && !final && !body.force) {
    return Response.json({ skipped: true, version: meta.version, plan: meta.plan, insights: meta.insights });
  }

  const chars = segments.reduce((n, s) => n + s.text.length, 0);
  if (!meta.plan && !notes.length && chars < MIN_CHARS) {
    if (final) {
      meta.status = "ended";
      meta.updatedAt = Date.now();
      await store.saveMeta(meta);
      relinkIfNeeded(req, meta);
    }
    return Response.json({ skipped: true, reason: "too little transcript", version: meta.version, plan: meta.plan });
  }

  const lock = await store.tryLock(id, maxDuration + 5);
  if (!lock) {
    // The app keeps retrying for a full final pass; the flag only matters if it never comes back (app closed).
    if (final) await store.setFinalRequested(id);
    return Response.json({ busy: true, version: meta.version }, { status: 409 });
  }
  try {
    // Read again under the lock: an edit on /edit may have finished between the first read and the lock,
    // and this run must start from the edited plan and see the note that edit left.
    const [current, nowSegments, nowNotes] = await Promise.all([store.getMeta(id), store.getSegments(id), store.getNotes(id)]);
    const start = current ?? meta;
    segments = nowSegments;
    notes = nowNotes;
    const result = await analyze({ segments, notes, previous: start.plan, clientName: start.clientName, final, deadline });
    // Re-read: other fields may have changed while Claude was thinking.
    const fresh = (await store.getMeta(id)) ?? meta;
    const showPlan = hasBusinessContent(result.plan) || !!fresh.plan;
    const changed = showPlan && !samePlan(result.plan, fresh.plan);
    if (changed) {
      fresh.plan = result.plan;
      fresh.version += 1;
    }
    fresh.insights = result.insights;
    if (!fresh.clientName && result.plan.clientName) fresh.clientName = result.plan.clientName;
    fresh.analyzedSegments = segments.length;
    fresh.analyzedNotes = notes.length;
    fresh.lastError = null;
    fresh.updatedAt = Date.now();
    if (final) fresh.status = "ended";
    await store.saveMeta(fresh);
    if (final) relinkIfNeeded(req, fresh);
    return Response.json({ version: fresh.version, plan: fresh.plan, insights: fresh.insights, changed, final });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("analyze failed", message);
    const fresh = (await store.getMeta(id)) ?? meta;
    fresh.lastError = message;
    if (final) fresh.status = "ended";
    await store.saveMeta(fresh);
    return Response.json({ error: message }, { status: 502 });
  } finally {
    await store.unlock(id, lock);
  }
}
