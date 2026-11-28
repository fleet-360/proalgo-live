import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { isAuthorized, publicOrigin, unauthorized } from "@/lib/auth";
import { knownClientName } from "@/lib/crm";
import { editUrlFor, linkSessionToCrm, newEditKey, publicUrlFor } from "@/lib/edit";
import { store } from "@/lib/store";
import type { SessionMeta } from "@/lib/schema";

export const dynamic = "force-dynamic";
// Telling the CRM about the call happens after the answer is sent and may wait on a slow CRM.
export const maxDuration = 30;

/**
 * Start a new live session. Returns the public link to share with the client and the private edit link.
 * Body: { clientName?, crmClientId?, salesEmail? }. With crmClientId the call belongs to that CRM client,
 * and the CRM gets the links for the client's card.
 */
export async function POST(req: Request) {
  if (!isAuthorized(req)) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { clientName?: unknown; crmClientId?: unknown; salesEmail?: unknown };
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const crmClientId = text(body.crmClientId, 120);
  const salesEmail = text(body.salesEmail, 200);
  // The name of a picked client is the CRM's own, when the list it was picked from is still at hand.
  const clientName = (crmClientId && knownClientName(salesEmail, crmClientId)) || text(body.clientName, 120);

  const id = randomBytes(9).toString("base64url"); // unguessable public id
  const now = Date.now();
  const meta: SessionMeta = {
    id,
    createdAt: now,
    updatedAt: now,
    status: "live",
    clientName,
    plan: null,
    insights: null,
    version: 0,
    analyzedSegments: 0,
    analyzedNotes: 0,
    lastError: null,
    editKey: newEditKey(),
    ...(crmClientId ? { crmClientId, crmError: null } : {}),
    ...(salesEmail ? { salesEmail } : {}),
  };
  await store.saveMeta(meta);

  const origin = publicOrigin(req);
  // The CRM hears about the call after the answer is sent: a slow or failing CRM must not hold up the call.
  if (crmClientId) after(() => linkSessionToCrm(id, origin));
  return Response.json({ id, publicUrl: publicUrlFor(origin, id), editUrl: editUrlFor(origin, meta), clientName });
}
