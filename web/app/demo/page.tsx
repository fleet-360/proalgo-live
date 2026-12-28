import { FormLiveView } from "@/components/FormLiveView";
import { LiveView } from "@/components/LiveView";
import { SAMPLE_FORM, SAMPLE_PLAN, SAMPLE_VALUES } from "@/lib/sample";

export const metadata = { title: "דוגמה | Pro Algorithm Live" };

/** Static preview of the deck with sample content (no server state, no polling). */
export default async function Demo({ searchParams }: { searchParams: Promise<{ empty?: string; form?: string }> }) {
  const { empty, form } = await searchParams;
  if (form) {
    return (
      <FormLiveView
        id="demo-form"
        form={SAMPLE_FORM}
        initial={{ status: "ended", clientName: SAMPLE_PLAN.clientName, values: SAMPLE_VALUES, version: 1, updatedAt: Date.now() }}
      />
    );
  }
  return (
    <LiveView
      id="demo"
      initial={{
        status: "ended",
        clientName: empty ? "" : SAMPLE_PLAN.clientName,
        plan: empty ? null : SAMPLE_PLAN,
        version: 1,
        updatedAt: Date.now(),
      }}
    />
  );
}
