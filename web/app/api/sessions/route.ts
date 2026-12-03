import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { publicOrigin, unauthorized } from "@/lib/auth";
import { knownClientName } from "@/lib/crm";
import { editUrlFor, linkSessionToCrm, newEditKey, publicUrlFor } from "@/lib/edit";
import { store } from "@/lib/store";
import type { SessionMeta } from "@/lib/schema";
import { resolveTemplate } from "@/lib/templates";
import { MAIN_TENANT, tenantOf } from "@/lib/tenant";

export const dynamic = "force-dynamic";
// Telling the CRM about the call happens after the answer is sent and may wait on a slow CRM.
export const maxDuration = 30;

/**
 * Start a new live session. Returns the public link to share with the client and the private edit link.
 * Body: { clientName?, crmClientId?, salesEmail?, templateId? }. With crmClientId the call belongs to that CRM client,
 * and the CRM gets the links for the client's card. Without templateId (an app from before forms) the call
 * fills the organization's default: for Pro Algorithm, the work plan, as always.
 */
export async function POST(req: Request) {
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { clientName?: unknown; crmClientId?: unknown; salesEmail?: unknown; templateId?: unknown };
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const resolved = await resolveTemplate(tenant, text(body.templateId, 60) || undefined);
  if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 400 });
  // The CRM is Pro Algorithm's: other organizations' calls are never linked to it.
  const crmClientId = tenant === MAIN_TENANT ? text(body.crmClientId, 120) : "";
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
    ...(tenant !== MAIN_TENANT ? { tenant } : {}),
    ...(resolved.kind === "form"
      ? {
          kind: "form" as const,
          form: { templateId: resolved.template.id, name: resolved.template.name, spec: resolved.template.spec, theme: resolved.template.theme },
          values: null,
        }
      : {}),
  };
  await store.saveMeta(meta);

  const origin = publicOrigin(req);
  // The CRM hears about the call after the answer is sent: a slow or failing CRM must not hold up the call.
  if (crmClientId) after(() => linkSessionToCrm(id, origin));
  return Response.json({
    id,
    publicUrl: publicUrlFor(origin, id),
    editUrl: editUrlFor(origin, meta),
    clientName,
    kind: resolved.kind,
    formName: resolved.kind === "form" ? resolved.template.name : "",
  });
}
