/**
 * The link to the CRM. The CRM exposes one function (CRM_LIVE_URL) that this server calls with the shared
 * CRM_LINK_SECRET. Both are optional: without them the tool works as before, with a free-text client name.
 * The secret stays on the server; the desktop app only ever talks to this server.
 */

export interface CrmClient {
  id: string;
  name: string;
  contact: string;
  phone: string;
}

export interface CrmSuggested {
  clientId: string;
  meeting: { subject: string; start: string; end: string };
}

export interface CrmClientsAnswer {
  clients: CrmClient[];
  /** The client the calendar says this salesperson is meeting right now. */
  suggested: CrmSuggested | null;
  /** false when the CRM is not configured or did not answer: the app then offers a free-text name only. */
  available: boolean;
}

const TIMEOUT_MS = 6000;
const LIST_TTL_MS = 60_000;
const MAX_CLIENTS = 5000;

export function crmConfigured(): boolean {
  return !!(process.env.CRM_LIVE_URL && process.env.CRM_LINK_SECRET);
}

async function callCrm(body: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const res = await fetch(process.env.CRM_LIVE_URL as string, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.CRM_LINK_SECRET}` },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`CRM answered ${res.status}`);
  return res.json();
}

const str = (v: unknown, max = 200) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

function parseClients(raw: unknown): CrmClient[] {
  if (!Array.isArray(raw)) return [];
  const out: CrmClient[] = [];
  for (const c of raw.slice(0, MAX_CLIENTS)) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const id = str(o.id);
    const name = str(o.name);
    if (id && name) out.push({ id, name, contact: str(o.contact), phone: str(o.phone, 40) });
  }
  return out;
}

function parseSuggested(raw: unknown): CrmSuggested | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const clientId = str(o.clientId);
  if (!clientId) return null;
  const m = (o.meeting && typeof o.meeting === "object" ? o.meeting : {}) as Record<string, unknown>;
  return { clientId, meeting: { subject: str(m.subject), start: str(m.start, 60), end: str(m.end, 60) } };
}

// The list changes rarely, so it is kept for a minute per salesperson. `suggested` depends on the clock and is
// never served from here: every request asks the CRM again, and the kept list only covers a slow or failing CRM.
const g = globalThis as unknown as { __crmLists?: Map<string, { at: number; clients: CrmClient[] }> };
const lists = g.__crmLists ?? (g.__crmLists = new Map());

const listKey = (salesEmail: string) => salesEmail.trim().toLowerCase();

function freshList(salesEmail: string): CrmClient[] | null {
  const hit = lists.get(listKey(salesEmail));
  return hit && Date.now() - hit.at < LIST_TTL_MS ? hit.clients : null;
}

export async function crmClients(salesEmail: string): Promise<CrmClientsAnswer> {
  if (!crmConfigured()) return { clients: [], suggested: null, available: false };
  const kept = freshList(salesEmail);
  try {
    // With a list already in hand the answer is only needed for `suggested`, so do not wait as long for it.
    const data = (await callCrm({ action: "clients", ...(salesEmail ? { salesEmail } : {}) }, kept ? 2500 : TIMEOUT_MS)) as Record<
      string,
      unknown
    >;
    const clients = parseClients(data?.clients);
    lists.set(listKey(salesEmail), { at: Date.now(), clients });
    return { clients, suggested: parseSuggested(data?.suggested), available: true };
  } catch (e) {
    console.warn("crm clients failed:", e instanceof Error ? e.message : e);
    if (kept) return { clients: kept, suggested: null, available: true };
    return { clients: [], suggested: null, available: false };
  }
}

/** The CRM's own name for a client, when the list it came from is still in memory. */
export function knownClientName(salesEmail: string, clientId: string): string {
  return freshList(salesEmail)?.find((c) => c.id === clientId)?.name ?? "";
}

/** Tells the CRM about a call so it can keep the links on the client's card. Throws when the CRM did not take it. */
export async function crmLinkSession(input: {
  clientId: string;
  sessionId: string;
  url: string;
  editUrl: string;
  startedAt: number;
  salesEmail?: string;
}): Promise<void> {
  if (!crmConfigured()) throw new Error("CRM is not configured (CRM_LIVE_URL, CRM_LINK_SECRET)");
  const data = (await callCrm({
    action: "session",
    clientId: input.clientId,
    sessionId: input.sessionId,
    url: input.url,
    editUrl: input.editUrl,
    startedAt: new Date(input.startedAt).toISOString(),
    ...(input.salesEmail ? { salesEmail: input.salesEmail } : {}),
  })) as { ok?: boolean; error?: string } | null;
  if (!data || data.ok !== true) throw new Error(`CRM did not confirm${data?.error ? `: ${String(data.error).slice(0, 200)}` : ""}`);
}
