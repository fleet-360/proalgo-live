import { isAuthorized, unauthorized } from "@/lib/auth";
import { crmClients } from "@/lib/crm";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

/**
 * The CRM's clients for the app's "pick a client" field, and the client the calendar says the salesperson
 * is meeting right now. Always answers 200: without a CRM (not configured, down, slow) the answer is
 * { clients: [], suggested: null, available: false } and the app falls back to a free-text name.
 */
export async function GET(req: Request) {
  if (!isAuthorized(req)) return unauthorized();
  const salesEmail = (new URL(req.url).searchParams.get("salesEmail") ?? "").trim().slice(0, 200);
  return Response.json(await crmClients(salesEmail), { headers: { "Cache-Control": "no-store" } });
}
