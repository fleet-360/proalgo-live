import { unauthorized } from "@/lib/auth";
import { MAIN_TENANT, tenantOf } from "@/lib/tenant";
import { crmClients } from "@/lib/crm";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

/**
 * The CRM's clients for the app's "pick a client" field, and the client the calendar says the salesperson
 * is meeting right now. Always answers 200: without a CRM (not configured, down, slow) the answer is
 * { clients: [], suggested: null, available: false } and the app falls back to a free-text name.
 */
export async function GET(req: Request) {
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  // The CRM is Pro Algorithm's: other organizations type the client's name.
  if (tenant !== MAIN_TENANT) return Response.json({ clients: [], suggested: null, available: false }, { headers: { "Cache-Control": "no-store" } });
  const salesEmail = (new URL(req.url).searchParams.get("salesEmail") ?? "").trim().slice(0, 200);
  return Response.json(await crmClients(salesEmail), { headers: { "Cache-Control": "no-store" } });
}
