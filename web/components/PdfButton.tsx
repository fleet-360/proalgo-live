"use client";

import { useState } from "react";

/** Saves the call's document as a PDF file. `before` runs first (the edit page saves there); false stops. */
export function PdfButton({ id, className = "btn small", disabled, before }: { id: string; className?: string; disabled?: boolean; before?: () => Promise<boolean> }) {
  const [state, setState] = useState<"" | "busy" | "failed">("");

  const download = async () => {
    setState("busy");
    try {
      if (before && !(await before())) return setState("");
      const res = await fetch(`/api/live/${id}/pdf`, { cache: "no-store", signal: AbortSignal.timeout(70_000) });
      if (!res.ok) throw new Error(String(res.status));
      const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("content-disposition") ?? "")?.[1];
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name ? decodeURIComponent(name) : "document.pdf";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState("");
    } catch {
      setState("failed");
    }
  };

  return (
    <button type="button" className={`${className} pdf-btn`} onClick={download} disabled={disabled || state === "busy"} aria-live="polite">
      {state === "busy" ? "מכין PDF…" : state === "failed" ? "ההורדה נכשלה, נסה שוב" : "הורדה כ-PDF"}
    </button>
  );
}
