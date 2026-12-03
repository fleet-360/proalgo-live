import { randomBytes } from "node:crypto";
import { safeEqual } from "./auth";
import { crmLinkSession } from "./crm";
import type { FormValues } from "./form-types";
import { EMPTY_PLAN, isFormSession, type ChatMessage, type EditState, type Plan, type SessionMeta } from "./schema";
import { store } from "./store";
import { tenantOf, tenantOfMeta } from "./tenant";

/** How many earlier versions "undo" can go back, and how much of the AI chat is kept. */
export const HISTORY_MAX = 10;
export const CHAT_MAX = 40;

export function newEditKey(): string {
  return randomBytes(18).toString("base64url");
}

export function editUrlFor(origin: string, meta: SessionMeta): string {
  return meta.editKey ? `${origin}/edit/${meta.id}?k=${meta.editKey}` : "";
}

export const publicUrlFor = (origin: string, id: string) => `${origin}/live/${id}`;

/** True when `k` is this session's edit key. A session without a key cannot be edited by anyone yet. */
export function editKeyMatches(meta: SessionMeta, k: string | null | undefined): boolean {
  return !!meta.editKey && !!k && safeEqual(k, meta.editKey);
}

/** The session behind an /api/edit request, or the error response to send. */
export async function sessionForEdit(req: Request, id: string): Promise<{ meta: SessionMeta } | { error: Response }> {
  const meta = await store.getMeta(id);
  if (!meta) return { error: Response.json({ error: "not found" }, { status: 404 }) };
  if (!editKeyMatches(meta, new URL(req.url).searchParams.get("k"))) {
    return { error: Response.json({ error: "unauthorized" }, { status: 401 }) };
  }
  return { meta };
}

/**
 * The session behind a desktop-app request (/api/sessions/...), or the error response to send.
 * A call is visible only to the organization it belongs to; to anyone else it does not exist.
 */
export async function sessionForApp(req: Request, id: string): Promise<{ meta: SessionMeta; tenant: string } | { error: Response }> {
  const tenant = await tenantOf(req);
  if (!tenant) return { error: Response.json({ error: "unauthorized" }, { status: 401 }) };
  const meta = await store.getMeta(id);
  if (!meta || tenantOfMeta(meta) !== tenant) return { error: Response.json({ error: "not found" }, { status: 404 }) };
  return { meta, tenant };
}

/** The plan the salesperson edits: never null, and it carries the name shown on the page. */
export function planForEdit(meta: SessionMeta): Plan {
  const plan = meta.plan ?? EMPTY_PLAN;
  return { ...plan, clientName: meta.clientName || plan.clientName };
}

export function editPayload(meta: SessionMeta, edit: EditState) {
  if (isFormSession(meta)) {
    return {
      kind: "form" as const,
      form: meta.form,
      values: meta.values ?? {},
      version: meta.version,
      clientName: meta.clientName,
      status: meta.status,
      updatedAt: meta.updatedAt,
      chat: edit.chat,
      canUndo: edit.history.length > 0,
    };
  }
  return {
    kind: "workplan" as const,
    plan: planForEdit(meta),
    hasPlan: !!meta.plan,
    version: meta.version,
    clientName: meta.clientName || meta.plan?.clientName || "",
    status: meta.status,
    updatedAt: meta.updatedAt,
    chat: edit.chat,
    canUndo: edit.history.length > 0,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Takes the session lock, waiting a few seconds for a short edit to finish. Null when a long run holds it. */
export async function lockForEdit(id: string, ttlSec: number, waitMs = 4000): Promise<string | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    const token = await store.tryLock(id, ttlSec);
    if (token || Date.now() >= until) return token;
    await sleep(400);
  }
}

export const busyResponse = () =>
  Response.json({ busy: true, error: "the plan is being updated from the call right now" }, { status: 423 });

/**
 * Replaces the plan with an edited one. Call it while holding the lock, with `meta` read after taking it.
 * Keeps the old version for undo, bumps `version` (so the public page refreshes by itself) and leaves a
 * binding note for the live analyzer, the same way a salesperson's note is binding.
 */
export async function commitEdit(input: {
  meta: SessionMeta;
  edit: EditState;
  plan: Plan;
  label: string;
  /** Note for the analyzer of a call that is still running (empty: none). */
  note: string;
  chat?: ChatMessage[];
}): Promise<void> {
  const { meta, edit, plan } = input;
  edit.history = [...edit.history, { plan: meta.plan ? planForEdit(meta) : null, clientName: meta.clientName, label: input.label, at: Date.now() }].slice(
    -HISTORY_MAX,
  );
  if (input.chat?.length) edit.chat = [...edit.chat, ...input.chat].slice(-CHAT_MAX);
  meta.plan = plan;
  meta.clientName = plan.clientName;
  await finishCommit(meta, edit, input.note);
}

/** The same as commitEdit, for a form call: replaces the answers (and the name in the page's title). */
export async function commitFormEdit(input: {
  meta: SessionMeta;
  edit: EditState;
  values: FormValues;
  clientName: string;
  label: string;
  /** Note for the analyzer of a call that is still running (empty: none). */
  note: string;
  chat?: ChatMessage[];
}): Promise<void> {
  const { meta, edit } = input;
  edit.history = [
    ...edit.history,
    { plan: null, values: meta.values ?? null, clientName: meta.clientName, label: input.label, at: Date.now() },
  ].slice(-HISTORY_MAX);
  if (input.chat?.length) edit.chat = [...edit.chat, ...input.chat].slice(-CHAT_MAX);
  meta.values = input.values;
  meta.clientName = input.clientName;
  await finishCommit(meta, edit, input.note);
}

async function finishCommit(meta: SessionMeta, edit: EditState, note: string) {
  meta.version += 1;
  meta.updatedAt = Date.now();
  await Promise.all([store.saveMeta(meta), store.saveEdit(meta.id, edit)]);
  if (note) await store.appendNote(meta.id, { t: Date.now() - meta.createdAt, text: note.slice(0, 2000), kind: "edit" });
}

/**
 * Gives a session from before editing existed its edit key. Only for app-token callers.
 * Takes the lock so the write cannot collide with a running update; when one is running, returns the
 * session unchanged and the caller simply asks again later.
 */
export async function ensureEditKey(meta: SessionMeta): Promise<SessionMeta> {
  if (meta.editKey) return meta;
  const lock = await lockForEdit(meta.id, 10, 3000);
  if (!lock) return meta;
  try {
    const fresh = (await store.getMeta(meta.id)) ?? meta;
    if (!fresh.editKey) {
      fresh.editKey = newEditKey();
      await store.saveMeta(fresh);
    }
    return fresh;
  } finally {
    await store.unlock(meta.id, lock);
  }
}

/** Sends the call's links to the client's card in the CRM and records in meta whether that worked. */
export async function linkSessionToCrm(id: string, origin: string): Promise<void> {
  const meta = await store.getMeta(id);
  if (!meta?.crmClientId) return;
  let crmError: string | null = null;
  try {
    await crmLinkSession({
      clientId: meta.crmClientId,
      sessionId: id,
      url: publicUrlFor(origin, id),
      editUrl: editUrlFor(origin, meta),
      startedAt: meta.createdAt,
      salesEmail: meta.salesEmail,
    });
  } catch (e) {
    crmError = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    console.warn("crm session link failed:", crmError);
  }
  // Record the outcome under the session lock, on a fresh read: a live update may be saving the plan
  // at this very moment, and this small write must never put an older plan back.
  const lock = await lockForEdit(id, 10, 8000);
  if (!lock) return;
  try {
    const fresh = await store.getMeta(id);
    if (!fresh || (fresh.crmError ?? null) === crmError) return;
    fresh.crmError = crmError;
    await store.saveMeta(fresh);
  } finally {
    await store.unlock(id, lock);
  }
}
