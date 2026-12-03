import { expired, managerTenant, noStore } from "@/lib/forms-api";
import { generateTemplate, type SourceFile } from "@/lib/form-ai";
import { cleanSpec, themeFromGenerated } from "@/lib/form-schema";
import { store } from "@/lib/store";
import { defaultTemplateId, hasWorkplan, newTemplateId, type Template } from "@/lib/templates";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Everything the forms manager shows: the organization's forms (in full) and which one is the default. */
export async function GET(req: Request) {
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const templates = (await store.listTemplates(tenant)).sort((a, b) => a.createdAt - b.createdAt);
  return Response.json({ tenant, templates, defaultId: await defaultTemplateId(tenant, templates), hasWorkplan: hasWorkplan(tenant) }, noStore);
}

const ACCEPTED = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/(plain|markdown|csv|html))$/;
const MAX_BYTES = 3 * 1024 * 1024;

/**
 * "Generate instructions for the AI": reads the uploaded document and saves a new form from it.
 * Body: { file: { name, mediaType, data (base64) }, notes? }. Answer: the new template.
 */
export async function POST(req: Request) {
  const deadline = Date.now() + (maxDuration - 15) * 1000;
  const tenant = await managerTenant(req);
  if (!tenant) return expired();
  const body = (await req.json().catch(() => null)) as { file?: Partial<SourceFile>; notes?: unknown } | null;
  const f = body?.file;
  if (!f || typeof f.data !== "string" || typeof f.mediaType !== "string") return Response.json({ error: "לא התקבל קובץ" }, { status: 400 });
  if (!ACCEPTED.test(f.mediaType)) {
    return Response.json({ error: "אפשר להעלות PDF, תמונה (PNG/JPG) או קובץ טקסט. קובץ Word: שמרו אותו קודם כ-PDF." }, { status: 400 });
  }
  if (f.data.length * 0.75 > MAX_BYTES) return Response.json({ error: "הקובץ גדול מדי (עד 3MB)." }, { status: 400 });
  const file: SourceFile = { name: typeof f.name === "string" ? f.name.slice(0, 200) : "document", mediaType: f.mediaType, data: f.data };
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 4000) : "";

  let generated;
  try {
    generated = await generateTemplate({ file, notes, deadline });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("generate failed", error);
    return Response.json({ error: `ה-AI לא הצליח לקרוא את המסמך (${error}). נסו שוב.` }, { status: 502 });
  }
  const now = Date.now();
  const spec = cleanSpec({ sections: generated.sections, instructions: generated.instructions });
  if (!spec.sections.some((s) => s.fields.length)) {
    return Response.json({ error: "לא נמצאו במסמך שדות למילוי. האם זה הטופס הנכון?" }, { status: 422 });
  }
  const template: Template = {
    id: newTemplateId(),
    tenant,
    name: generated.name.replace(/\s+/g, " ").trim().slice(0, 120) || file.name.replace(/\.[a-z0-9]+$/i, ""),
    createdAt: now,
    updatedAt: now,
    spec,
    theme: themeFromGenerated(generated),
    sourceName: file.name,
  };
  await store.saveTemplate(template);
  return Response.json({ template }, noStore);
}
