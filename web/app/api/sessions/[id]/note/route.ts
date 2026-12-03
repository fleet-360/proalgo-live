import { sessionForApp } from "@/lib/edit";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";

/** A correction or focus instruction from the salesperson. Applied on the next update. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const app = await sessionForApp(req, id);
  if ("error" in app) return app.error;
  const meta = app.meta;
  const body = (await req.json().catch(() => ({}))) as { text?: string };
  const text = (body.text ?? "").trim().slice(0, 2000);
  if (!text) return Response.json({ error: "empty note" }, { status: 400 });
  await store.appendNote(id, { t: Date.now() - meta.createdAt, text });
  return Response.json({ ok: true });
}
