import type { Metadata } from "next";
import { EditView, type EditData } from "@/components/EditView";
import { FormEditView, type FormEditData } from "@/components/FormEditView";
import { editKeyMatches, editPayload } from "@/lib/edit";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";

// The address carries the edit key: keep it out of search engines and out of the Referer of outgoing links.
const PRIVATE = { robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" } as const;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const meta = await store.getMeta(id);
  const title = meta?.kind === "form" && meta.form ? `עריכת ${meta.form.name}` : "עריכת התוכנית | Pro Algorithm";
  return { title, ...PRIVATE };
}

/** The salesperson's edit page for one call: /edit/{id}?k={editKey}. */
export default async function EditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ k?: string | string[] }>;
}) {
  const { id } = await params;
  const { k } = await searchParams;
  const key = Array.isArray(k) ? k[0] : k;
  const meta = await store.getMeta(id);
  if (!meta) {
    return <div className="center-msg">הקישור לא נמצא או שפג תוקפו.</div>;
  }
  if (!key || !editKeyMatches(meta, key)) {
    return (
      <div className="center-msg">
        <div>
          <h1>אי אפשר לערוך מהקישור הזה</h1>
          <p>פותחים את העריכה מתוך האפליקציה: שיחות אחרונות, כפתור &quot;עריכה&quot;.</p>
        </div>
      </div>
    );
  }
  const payload = editPayload(meta, await store.getEdit(id));
  if (payload.kind === "form") return <FormEditView id={id} editKey={key} initial={payload as FormEditData} />;
  return <EditView id={id} editKey={key} initial={payload as EditData} />;
}
