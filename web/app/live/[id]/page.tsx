import type { Metadata } from "next";
import { FormLiveView } from "@/components/FormLiveView";
import { LiveView } from "@/components/LiveView";
import { effectiveStatus, isFormSession } from "@/lib/schema";
import { store } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const meta = await store.getMeta(id);
  const name = meta?.clientName || meta?.plan?.clientName;
  if (meta && isFormSession(meta)) {
    const title = meta.form.theme.title || meta.form.name;
    return { title: name ? `${title} – ${name}` : title };
  }
  return { title: name ? `תוכנית עבודה – ${name} | Pro Algorithm` : "תוכנית עבודה | Pro Algorithm" };
}

export default async function LivePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = await store.getMeta(id);
  if (!meta) {
    return <div className="center-msg">הקישור לא נמצא או שפג תוקפו.</div>;
  }
  const status = effectiveStatus(meta, meta.status === "live" && (await store.isFinalRequested(id)));
  if (isFormSession(meta)) {
    return (
      <FormLiveView
        id={id}
        form={meta.form}
        initial={{ status, clientName: meta.clientName, values: meta.values ?? {}, version: meta.version, updatedAt: meta.updatedAt }}
      />
    );
  }
  return (
    <LiveView
      id={id}
      initial={{
        status,
        clientName: meta.clientName,
        plan: meta.plan,
        version: meta.version,
        updatedAt: meta.updatedAt,
      }}
    />
  );
}
