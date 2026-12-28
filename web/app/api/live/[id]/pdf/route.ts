import { pagePdf } from "@/lib/pdf";
import { SAMPLE_FORM, SAMPLE_PLAN } from "@/lib/sample";
import { isFormSession } from "@/lib/schema";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The document of a call as a PDF download. Public like the page itself: whoever has the link can save it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let path: string;
  let title: string;
  let client: string;
  if (id === "demo" || id === "demo-form") {
    path = id === "demo" ? "/demo" : "/demo?form=1";
    title = id === "demo" ? "תוכנית עבודה" : SAMPLE_FORM.name;
    client = SAMPLE_PLAN.clientName;
  } else {
    const meta = await store.getMeta(id);
    if (!meta) return Response.json({ error: "not found" }, { status: 404 });
    path = `/live/${encodeURIComponent(id)}`;
    title = isFormSession(meta) ? meta.form.theme.title || meta.form.name : "תוכנית עבודה";
    client = meta.clientName || meta.plan?.clientName || "";
  }
  try {
    const pdf = await pagePdf(new URL(path, req.url).href);
    // Characters Windows does not allow in a file name, and line breaks
    const name = `${client ? `${title} – ${client}` : title}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const encoded = encodeURIComponent(`${name}.pdf`).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="document.pdf"; filename*=UTF-8''${encoded}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("pdf", id, e);
    return Response.json({ error: "pdf failed" }, { status: 500 });
  }
}
