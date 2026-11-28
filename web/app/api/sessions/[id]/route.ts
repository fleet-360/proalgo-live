import { isAuthorized, publicOrigin, unauthorized } from "@/lib/auth";
import { editUrlFor, ensureEditKey } from "@/lib/edit";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Full session for the salesperson's app: plan, private insights, transcript, notes and the edit link. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthorized(req)) return unauthorized();
  const { id } = await params;
  const found = await store.getMeta(id);
  if (!found) return Response.json({ error: "not found" }, { status: 404 });
  // A call from before editing existed gets its edit key the first time the app asks for it.
  const meta = await ensureEditKey(found);
  const [segments, notes] = await Promise.all([store.getSegments(id), store.getNotes(id)]);
  return Response.json({ meta, segments, notes, editUrl: editUrlFor(publicOrigin(req), meta) });
}
