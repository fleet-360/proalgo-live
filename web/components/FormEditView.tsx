"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { progress, type Answer, type FormValues } from "@/lib/form-types";
import type { ChatMessage, SessionForm } from "@/lib/schema";
import { Chat } from "./EditView";
import { FormDoc } from "./FormDoc";
import { PdfButton } from "./PdfButton";

/** What /api/edit/[id] answers for a form call (see editPayload in lib/edit.ts). */
export interface FormEditData {
  kind: "form";
  form: SessionForm;
  values: FormValues;
  version: number;
  clientName: string;
  status: "live" | "ended";
  updatedAt: number;
  chat: ChatMessage[];
  canUndo: boolean;
}

const POLL_MS = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const failText = (status: number) =>
  status === 401 || status === 404
    ? "הקישור לעריכה לא תקף יותר."
    : status === 423
      ? "הטופס מתעדכן עכשיו מהשיחה. נסה שוב בעוד רגע."
      : "משהו השתבש. נסה שוב.";

interface Notice {
  kind: "error" | "ok" | "info";
  text: string;
  tech?: string;
}

const EXAMPLES = ["הלקוח אמר שהגובה 3.2 מטר, תעדכן", "תנקה את מה שסומן לבדיקה", "תוסיף בהערות שצריך לחזור אליו בשבוע הבא"];

/** The edit page of a form call: the form itself, editable in place, and "edit with AI" beside it. */
export function FormEditView({ id, editKey, initial }: { id: string; editKey: string; initial: FormEditData }) {
  const [server, setServer] = useState(initial);
  const [values, setValues] = useState<FormValues>(initial.values);
  const [name, setName] = useState(initial.clientName);
  const [busy, setBusy] = useState<"" | "save" | "undo" | "chat">("");
  const [waiting, setWaiting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [newer, setNewer] = useState<FormEditData | null>(null);
  const [pending, setPending] = useState("");
  const [chatError, setChatError] = useState<{ message: string; text: string; tech?: string } | null>(null);
  const [chatText, setChatText] = useState("");

  const dirty = !same(values, server.values) || name !== server.clientName;
  const live = server.status === "live";
  const { form } = server;
  const p = progress(form.spec, values);

  const ref = useRef({ server, values, name, dirty, busy });
  ref.current = { server, values, name, dirty, busy };

  const url = useCallback((path = "") => `/api/edit/${id}${path}?k=${encodeURIComponent(editKey)}`, [id, editKey]);

  const call = useCallback(
    async (method: string, path: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }> => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url(path), {
          method,
          cache: "no-store",
          headers: body === undefined ? undefined : { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.status === 423 && attempt < 40) {
          setWaiting(true);
          await sleep(3000);
          continue;
        }
        setWaiting(false);
        return { status: res.status, data };
      }
    },
    [url],
  );

  const adopt = useCallback((data: FormEditData) => {
    const next = { ...data, values: data.values ?? {} };
    setServer(next);
    setValues(next.values);
    setName(next.clientName);
    setNewer(null);
  }, []);

  const save = useCallback(
    async (base?: number): Promise<boolean> => {
      const cur = ref.current;
      if (cur.busy) return false;
      setBusy("save");
      setNotice(null);
      try {
        const { status, data } = await call("PUT", "", { values: cur.values, clientName: cur.name, baseVersion: base ?? cur.server.version });
        if (status === 409 && data.conflict) {
          setNewer(data as unknown as FormEditData);
          return false;
        }
        if (status !== 200) {
          setNotice({ kind: "error", text: `השמירה נכשלה. ${failText(status)}`, tech: String(data.error ?? "") });
          return false;
        }
        adopt(data as unknown as FormEditData);
        setNotice({ kind: "ok", text: "נשמר. הדף של הלקוח מתעדכן לבד." });
        return true;
      } catch {
        setNotice({ kind: "error", text: "השמירה נכשלה: אין חיבור לשרת. השינויים עדיין כאן, נסה שוב." });
        return false;
      } finally {
        setBusy("");
      }
    },
    [adopt, call],
  );

  const undo = async () => {
    if (busy) return;
    if (dirty && !window.confirm("יש שינויים שלא נשמרו. לבטל את השינוי האחרון שנשמר ולוותר עליהם?")) return;
    setBusy("undo");
    setNotice(null);
    try {
      const { status, data } = await call("POST", "/undo");
      if (status === 200) {
        adopt(data as unknown as FormEditData);
        setNotice({ kind: "ok", text: "השינוי האחרון בוטל." });
      } else if (status === 409) {
        setNotice({ kind: "info", text: "אין שינוי לבטל." });
      } else {
        setNotice({ kind: "error", text: `הביטול נכשל. ${failText(status)}`, tech: String(data.error ?? "") });
      }
    } catch {
      setNotice({ kind: "error", text: "הביטול נכשל: אין חיבור לשרת." });
    } finally {
      setBusy("");
    }
  };

  const sendChat = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setChatError(null);
    // The AI works on the saved form, so anything typed into it is saved first.
    if (ref.current.dirty && !(await save())) return;
    setBusy("chat");
    setPending(message);
    setChatText("");
    try {
      const { status, data } = await call("POST", "/chat", { message });
      if (status !== 200) {
        setChatError({ message, text: status === 502 ? "ה-AI לא הצליח לעדכן את הטופס הפעם." : failText(status), tech: String(data.error ?? "") });
        setChatText(message);
        return;
      }
      adopt(data as unknown as FormEditData);
      setNotice(null);
    } catch {
      setChatError({ message, text: "אין חיבור לשרת." });
      setChatText(message);
    } finally {
      setPending("");
      setBusy("");
    }
  };

  // Pick up changes made elsewhere: a live update from the call, or another tab.
  useEffect(() => {
    let stopped = false;
    (async () => {
      await sleep(POLL_MS);
      while (!stopped) {
        const cur = ref.current;
        if (!document.hidden && !cur.busy) {
          try {
            const res = await fetch(url(), { cache: "no-store", signal: AbortSignal.timeout(8000) });
            if (res.ok && !stopped && !ref.current.busy) {
              const data = (await res.json()) as FormEditData;
              const now = ref.current;
              if (data.version !== now.server.version) {
                if (now.dirty) setNewer(data);
                else adopt(data);
              } else if (data.status !== now.server.status || data.chat.length !== now.server.chat.length || data.canUndo !== now.server.canUndo) {
                setServer((s) => ({ ...s, status: data.status, chat: data.chat, canUndo: data.canUndo }));
              }
            }
          } catch {
            // offline for a moment
          }
        }
        await sleep(POLL_MS);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [url, adopt]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    document.title = `${dirty ? "● " : ""}עריכת ${form.name}${name ? ` – ${name}` : ""}`;
  }, [form.name, name, dirty]);

  const onChange = (fieldId: string, next: Answer) => setValues((v) => ({ ...v, [fieldId]: next }));

  return (
    <div className="edit-page">
      <header className="topbar">
        <div>
          <h1>
            עריכת {form.name}
            {name ? ` – ${name}` : ""}
          </h1>
          <div className="sub">
            {live ? "השיחה עדיין פעילה, הטופס ממשיך להתמלא ממנה" : "גרסה סופית"} · מולאו {p.filled} מתוך {p.total} שדות
          </div>
        </div>
        <div className="top-actions">
          <PdfButton id={id} className="btn" disabled={!!busy} before={async () => !dirty || (await save())} />
          <button type="button" className="btn" onClick={undo} disabled={!server.canUndo || !!busy}>
            {busy === "undo" ? "מבטל…" : "ביטול השינוי האחרון"}
          </button>
          <a className="btn" href={`/live/${id}`} target="_blank" rel="noreferrer">
            הדף של הלקוח
          </a>
        </div>
      </header>

      <div className="edit-split">
        <section className="edit-pane editor" aria-label="עריכה">
          <div className="f-name">
            <label htmlFor="client-name">שם הלקוח או הפרויקט (בכותרת הקישור)</label>
            <input id="client-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {newer && (
            <div className="notice" role="alert">
              הטופס התעדכן בינתיים ({live ? "מהשיחה או מעריכה אחרת" : "מעריכה אחרת"}), ויש לך כאן שינויים שלא נשמרו.
              <div className="row">
                <button type="button" className="btn small" onClick={() => adopt(newer)} disabled={!!busy}>
                  טען את הגרסה החדשה
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={!!busy}
                  onClick={() => {
                    const base = newer.version;
                    setNewer(null);
                    save(base);
                  }}
                >
                  שמור את שלי בכל זאת
                </button>
              </div>
            </div>
          )}
          {waiting && (
            <div className="notice" role="status">
              הטופס מתעדכן עכשיו מהשיחה. ממשיך לבד ברגע שזה מסתיים<span className="dots" />
            </div>
          )}
          {notice && (
            <div className={`notice ${notice.kind === "info" ? "" : notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              {notice.text}
              {notice.tech && <span className="tech">{notice.tech}</span>}
            </div>
          )}
          <div className="preview-head">עריכה עם AI</div>
          <Chat
            panelId="panel-ai"
            chat={server.chat}
            pending={pending}
            error={chatError}
            text={chatText}
            setText={setChatText}
            disabled={!!busy}
            dirty={dirty}
            onSend={sendChat}
            examples={EXAMPLES}
            noun="הטופס"
          />
          <div className="save-bar">
            <span className={`save-state ${dirty ? "dirty" : ""}`} role="status">
              <span className="dot" />
              {dirty ? "יש שינויים שלא נשמרו" : "הכול שמור"}
            </span>
            <button type="button" className="btn primary" onClick={() => save()} disabled={!dirty || !!busy}>
              {busy === "save" ? "שומר…" : "שמירה"}
            </button>
          </div>
        </section>

        <section className="edit-pane preview" aria-label="הטופס">
          <div className="preview-head">עורכים ישירות בטופס: לוחצים על שדה ומקלידים, מסמנים תיבות. הלקוח רואה את השינוי אחרי &quot;שמירה&quot;.</div>
          <div className="pane-scroll fdoc-page">
            <FormDoc spec={form.spec} theme={form.theme} values={values} onChange={onChange} />
          </div>
        </section>
      </div>
    </div>
  );
}
