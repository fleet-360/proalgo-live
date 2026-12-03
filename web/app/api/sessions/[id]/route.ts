import { publicOrigin } from "@/lib/auth";
import { editUrlFor, ensureEditKey, sessionForApp } from "@/lib/edit";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Full session for the salesperson's app: plan, private insights, transcript, notes and the edit link. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const app = await sessionForApp(req, id);
  if ("error" in app) return app.error;
  const found = app.meta;
  // A call from before editing existed gets its edit key the first time the app asks for it.
  const meta = await ensureEditKey(found);
  const [segments, notes] = await Promise.all([store.getSegments(id), store.getNotes(id)]);
  return Response.json({ meta, segments, notes, editUrl: editUrlFor(publicOrigin(req), meta) });
}
