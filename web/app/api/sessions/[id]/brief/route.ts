import { hasCrmSecret, isAuthorized, unauthorized } from "@/lib/auth";
import { effectiveStatus } from "@/lib/schema";
import { store } from "@/lib/store";
import { plainTranscript } from "@/lib/transcript";

export const dynamic = "force-dynamic";

/** The sales site reads only the end of a long call: enough to write from, small enough to send along. */
const TRANSCRIPT_CHARS = 12_000;

/**
 * Everything the sales site needs to prepare the client's page from a call.
 * Auth: "Authorization: Bearer <CRM_LINK_SECRET>" (server to server) or the app's x-app-token.
 * Answer: { clientName, status, plan, insights, transcript, notes }.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!hasCrmSecret(req) && !isAuthorized(req)) return unauthorized();
  const { id } = await params;
  const meta = await store.getMeta(id);
  if (!meta) return Response.json({ error: "not found" }, { status: 404 });
  const [segments, notes, finalRequested] = await Promise.all([
    store.getSegments(id),
    store.getNotes(id),
    meta.status === "live" ? store.isFinalRequested(id) : false,
  ]);

  return Response.json(
    {
      clientName: meta.clientName || meta.plan?.clientName || "",
      status: effectiveStatus(meta, finalRequested),
      plan: meta.plan,
      insights: meta.insights,
      transcript: plainTranscript(segments, TRANSCRIPT_CHARS),
      // What the salesperson wrote during the call. Edits made on /edit are already in the plan itself.
      notes: notes.filter((n) => n.kind !== "edit").map((n) => n.text),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
