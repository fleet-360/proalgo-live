"use client";

import { useEffect, useRef, useState } from "react";
import { progress, type FormValues } from "@/lib/form-types";
import type { SessionForm } from "@/lib/schema";
import { FormDoc } from "./FormDoc";
import { PdfButton } from "./PdfButton";

interface FormLiveState {
  status: "live" | "ended";
  clientName: string;
  values: FormValues;
  version: number;
  updatedAt: number;
}

const POLL_MS = 3000;

/** The client's live page of a form call: the organization's form, filling up as the call goes on. */
export function FormLiveView({ id, form, initial }: { id: string; form: SessionForm; initial: FormLiveState }) {
  const [state, setState] = useState(initial);
  const [toast, setToast] = useState(0);
  const [missing, setMissing] = useState(false);
  const ref = useRef(initial);

  useEffect(() => {
    if (state.status === "ended" || missing) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      timer = undefined;
      if (!document.hidden) {
        try {
          const res = await fetch(`/api/live/${id}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
          if (res.status === 404) {
            stopped = true;
            setMissing(true);
          } else if (res.ok && !stopped) {
            const next = (await res.json()) as FormLiveState;
            const cur = ref.current;
            if (next.version > cur.version || (next.version === cur.version && next.status !== cur.status)) {
              if (cur.version > 0 && JSON.stringify(next.values) !== JSON.stringify(cur.values)) setToast((n) => n + 1);
              next.values ??= {};
              ref.current = next;
              setState(next);
            }
          }
        } catch {
          // offline for a moment; the next tick tries again
        }
      }
      if (!stopped && ref.current.status !== "ended") timer = setTimeout(tick, POLL_MS);
    };
    const onVisible = () => {
      if (!document.hidden && timer) {
        clearTimeout(timer);
        tick();
      }
    };
    timer = setTimeout(tick, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id, state.status, missing]);

  const title = form.theme.title || form.name;
  useEffect(() => {
    document.title = state.clientName ? `${title} – ${state.clientName}` : title;
  }, [title, state.clientName]);

  if (missing) return <div className="center-msg">הקישור לא נמצא או שפג תוקפו.</div>;

  const live = state.status === "live";
  const p = progress(form.spec, state.values);
  const date = new Date(state.updatedAt).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
  return (
    <div className="fdoc-page">
      <div className="fdoc-progress">
        <span>{state.clientName}</span>
        <span className="fdoc-tools">
          מולאו {p.filled} מתוך {p.total} שדות
          <PdfButton id={id} />
        </span>
      </div>
      <FormDoc
        spec={form.spec}
        theme={form.theme}
        values={state.values}
        status={{ live, text: live ? "מתמלא בזמן אמת מתוך השיחה" : `גרסה סופית · ${date}` }}
      />
      {toast > 0 && (
        <div className="fdoc-toast" key={toast}>
          הטופס עודכן לפי השיחה
        </div>
      )}
    </div>
  );
}
