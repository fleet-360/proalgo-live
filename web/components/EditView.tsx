"use client";

import { useCallback, useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { BULLET_LIMITS, EMPTY_PLAN, EMPTY_STAGE } from "@/lib/plan-shape";
import type { ChatMessage, Plan, Stage } from "@/lib/schema";
import { Deck, PlanText, STAGE_COLORS } from "./Deck";
import { PdfButton } from "./PdfButton";

/** What /api/edit/[id] answers (see lib/edit.ts). */
export interface EditData {
  plan: Plan;
  hasPlan: boolean;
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

/** Always 5 stages and 3 parts, whatever was stored. */
function shaped(p: Plan): Plan {
  const stages = [...p.stages.slice(0, 5)];
  while (stages.length < 5) stages.push({ ...EMPTY_STAGE });
  const parts = [...p.parts.slice(0, 3)];
  while (parts.length < 3) parts.push("");
  return { ...EMPTY_PLAN, ...p, stages, parts };
}

const failText = (status: number) =>
  status === 401 || status === 404
    ? "הקישור לעריכה לא תקף יותר."
    : status === 423
      ? "התוכנית מתעדכנת עכשיו מהשיחה. נסה שוב בעוד רגע."
      : "משהו השתבש. נסה שוב.";

interface Notice {
  kind: "error" | "ok" | "info";
  text: string;
  tech?: string;
}

export function EditView({ id, editKey, initial }: { id: string; editKey: string; initial: EditData }) {
  const [server, setServer] = useState<EditData>(() => ({ ...initial, plan: shaped(initial.plan) }));
  const [draft, setDraft] = useState<Plan>(() => shaped(initial.plan));
  const [tab, setTab] = useState<"manual" | "ai">("manual");
  const [busy, setBusy] = useState<"" | "save" | "undo" | "chat">("");
  const [waiting, setWaiting] = useState(false); // a live update holds the plan; we retry by ourselves
  const [notice, setNotice] = useState<Notice | null>(null);
  const [newer, setNewer] = useState<EditData | null>(null); // the plan moved on while there are unsaved changes
  const [pending, setPending] = useState(""); // the chat message Claude is working on
  const [chatError, setChatError] = useState<{ message: string; text: string; tech?: string } | null>(null);
  const [chatText, setChatText] = useState("");

  const dirty = !same(draft, server.plan);
  const preview = useDeferredValue(draft);
  const live = server.status === "live";
  const name = draft.clientName;

  // The latest values for the timers and handlers below.
  const ref = useRef({ server, draft, dirty, busy });
  ref.current = { server, draft, dirty, busy };

  const url = useCallback((path = "") => `/api/edit/${id}${path}?k=${encodeURIComponent(editKey)}`, [id, editKey]);

  /** One request to the edit API. Waits out a live update (423) instead of failing. */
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

  const adopt = useCallback((data: EditData) => {
    const next = { ...data, plan: shaped(data.plan) };
    setServer(next);
    setDraft(next.plan);
    setNewer(null);
  }, []);

  /** Saves the form. `base` overrides the version to save on top of ("save mine anyway"). */
  const save = useCallback(
    async (base?: number): Promise<boolean> => {
      const cur = ref.current;
      if (cur.busy) return false;
      setBusy("save");
      setNotice(null);
      try {
        const { status, data } = await call("PUT", "", { plan: cur.draft, baseVersion: base ?? cur.server.version });
        if (status === 409 && data.conflict) {
          setNewer(data as unknown as EditData);
          return false;
        }
        if (status !== 200) {
          setNotice({ kind: "error", text: `השמירה נכשלה. ${failText(status)}`, tech: String(data.error ?? "") });
          return false;
        }
        adopt(data as unknown as EditData);
        const removed = (data.removed as string[] | undefined) ?? [];
        setNotice(
          removed.length
            ? { kind: "info", text: `נשמר, חוץ מטקסט עם מחיר, שעות או לוח זמנים, שלא נכנס למצגת של הלקוח: ${removed.join(" · ")}` }
            : { kind: "ok", text: "נשמר. הדף של הלקוח מתעדכן לבד." },
        );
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
        adopt(data as unknown as EditData);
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
    // Claude works on the saved plan, so anything typed in the form is saved first.
    if (ref.current.dirty && !(await save())) {
      setTab("manual");
      return;
    }
    setBusy("chat");
    setPending(message);
    setChatText("");
    try {
      const { status, data } = await call("POST", "/chat", { message });
      if (status !== 200) {
        setChatError({ message, text: status === 502 ? "ה-AI לא הצליח לעדכן את התוכנית הפעם." : failText(status), tech: String(data.error ?? "") });
        setChatText(message);
        return;
      }
      adopt(data as unknown as EditData);
      const removed = (data.removed as string[] | undefined) ?? [];
      setNotice(removed.length ? { kind: "info", text: `טקסט עם מחיר, שעות או לוח זמנים לא נכנס למצגת: ${removed.join(" · ")}` } : null);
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
    const tick = async () => {
      await sleep(POLL_MS);
      while (!stopped) {
        const cur = ref.current;
        if (!document.hidden && !cur.busy) {
          try {
            const res = await fetch(url(), { cache: "no-store", signal: AbortSignal.timeout(8000) });
            if (res.ok && !stopped && !ref.current.busy) {
              const data = (await res.json()) as EditData;
              const now = ref.current;
              if (data.version !== now.server.version) {
                if (now.dirty) setNewer(data);
                else adopt(data);
              } else if (data.status !== now.server.status || data.chat.length !== now.server.chat.length || data.canUndo !== now.server.canUndo) {
                setServer((s) => ({ ...s, status: data.status, chat: data.chat, canUndo: data.canUndo }));
              }
            }
          } catch {
            // offline for a moment; try again on the next round
          }
        }
        await sleep(POLL_MS);
      }
    };
    tick();
    return () => {
      stopped = true;
    };
  }, [url, adopt]);

  // Leaving with unsaved changes asks first.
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
    document.title = `${dirty ? "● " : ""}עריכת התוכנית${name ? ` – ${name}` : ""} | Pro Algorithm`;
  }, [name, dirty]);

  const pickTab = (next: "manual" | "ai") => {
    setTab(next);
    setNotice((n) => (n && n.kind === "ok" ? null : n)); // a "saved" line has done its job
  };

  const change = (fn: (p: Plan) => void) =>
    setDraft((d) => {
      const next = structuredClone(d);
      fn(next);
      return next;
    });

  return (
    <div className="edit-page">
      <header className="topbar">
        <div>
          <h1>עריכת התוכנית{name ? ` – ${name}` : ""}</h1>
          <div className="sub">Pro Algorithm · {live ? "השיחה עדיין פעילה, התוכנית ממשיכה להתעדכן ממנה" : "גרסה סופית"}</div>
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
          <div className="tabs" role="tablist">
            <button type="button" role="tab" id="tab-manual" aria-selected={tab === "manual"} aria-controls="panel-manual" onClick={() => pickTab("manual")}>
              עריכה ידנית
            </button>
            <button type="button" role="tab" id="tab-ai" aria-selected={tab === "ai"} aria-controls="panel-ai" onClick={() => pickTab("ai")}>
              עריכה עם AI
            </button>
          </div>

          {newer && (
            <div className="notice" role="alert">
              התוכנית התעדכנה בינתיים ({live ? "מהשיחה או מעריכה אחרת" : "מעריכה אחרת"}), ויש לך כאן שינויים שלא נשמרו.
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
              התוכנית מתעדכנת עכשיו מהשיחה. ממשיך לבד ברגע שזה מסתיים<span className="dots" />
            </div>
          )}
          {notice && (
            <div className={`notice ${notice.kind === "info" ? "" : notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
              {notice.text}
              {notice.tech && <span className="tech">{notice.tech}</span>}
            </div>
          )}

          {tab === "manual" ? (
            <>
              <div className="pane-scroll" id="panel-manual" role="tabpanel" aria-labelledby="tab-manual">
                <ManualForm plan={draft} change={change} />
              </div>
              <div className="save-bar">
                <span className={`save-state ${dirty ? "dirty" : ""}`} role="status">
                  <span className="dot" />
                  {dirty ? "יש שינויים שלא נשמרו" : "הכול שמור"}
                </span>
                <button type="button" className="btn primary" onClick={() => save()} disabled={!dirty || !!busy}>
                  {busy === "save" ? "שומר…" : "שמירה"}
                </button>
              </div>
            </>
          ) : (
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
            />
          )}
        </section>

        <section className="edit-pane preview" aria-label="תצוגה מקדימה">
          <div className="preview-head">כך הלקוח רואה את התוכנית{dirty ? " · כולל שינויים שעוד לא נשמרו" : ""}</div>
          <div className="pane-scroll">
            <main className="deck">
              <Deck plan={preview} clientName={preview.clientName} />
            </main>
            <PlanText plan={preview} />
          </div>
        </section>
      </div>
    </div>
  );
}

/* ---------- manual form ---------- */

function Section({ title, tag, n, open = false, children }: { title: string; tag?: string; n?: number; open?: boolean; children: React.ReactNode }) {
  const [isOpen, setOpen] = useState(open);
  return (
    <details className="f-sec" open={isOpen} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        {n !== undefined && (
          <span className="n" style={{ background: STAGE_COLORS[n - 1].small ?? STAGE_COLORS[n - 1].bg, color: STAGE_COLORS[n - 1].ink }}>
            {String(n).padStart(2, "0")}
          </span>
        )}
        <span>{title}</span>
        {tag && <span className="tag">{tag}</span>}
      </summary>
      {isOpen && <div className="f-body">{children}</div>}
    </details>
  );
}

function Text({ label, value, onChange, hint, long = false }: { label: string; value: string; onChange: (v: string) => void; hint?: string; long?: boolean }) {
  const fid = useId();
  return (
    <div className="f-field">
      <label htmlFor={fid}>{label}</label>
      {long ? (
        <textarea id={fid} className="inp" rows={2} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={fid} className="inp" type="text" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

function Bullets({ label, items, max, onChange }: { label: string; items: string[]; max: number; onChange: (next: string[]) => void }) {
  const move = (i: number, by: number) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    onChange(next);
  };
  return (
    <div className="f-field" role="group" aria-label={label}>
      <span className="lbl">{label}</span>
      <div>
        {items.map((b, i) => (
          <div className="b-row" key={i}>
            <textarea
              className="inp"
              rows={1}
              value={b}
              aria-label={`${label}, נקודה ${i + 1}`}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            />
            <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`הזז למעלה את נקודה ${i + 1}`} title="הזז למעלה">
              ↑
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => move(i, 1)}
              disabled={i === items.length - 1}
              aria-label={`הזז למטה את נקודה ${i + 1}`}
              title="הזז למטה"
            >
              ↓
            </button>
            <button type="button" className="icon-btn del" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`מחק את נקודה ${i + 1}`} title="מחק">
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="b-row">
        <button type="button" className="btn small" onClick={() => onChange([...items, ""])} disabled={items.length >= max}>
          + נקודה
        </button>
        <span className="hint">{items.length >= max ? `יש מקום ל-${max} נקודות בשקף` : `עד ${max} נקודות`}</span>
      </div>
    </div>
  );
}

const PART_LETTERS = ["א׳", "ב׳", "ג׳"];
const PART_STAGES = ["שלבים 1-2", "שלבים 3-4", "שלב 5 ומה נדרש"];

function ManualForm({ plan, change }: { plan: Plan; change: (fn: (p: Plan) => void) => void }) {
  const stage = (i: number, fn: (s: Stage) => void) => change((p) => fn(p.stages[i]));
  return (
    <div className="form">
      <Section title="שער" tag="עמוד 1">
        <Text label="שם הלקוח" value={plan.clientName} onChange={(v) => change((p) => void (p.clientName = v))} hint="מופיע בשער ובכותרת הדף" />
      </Section>

      <Section title="התהליך היום" tag="עמוד 2" open>
        <Text label="משפט פתיחה" value={plan.currentProcess.intro} onChange={(v) => change((p) => void (p.currentProcess.intro = v))} long />
        <Bullets label="הכאבים" items={plan.currentProcess.bullets} max={BULLET_LIMITS.currentProcess} onChange={(b) => change((p) => void (p.currentProcess.bullets = b))} />
      </Section>

      <Section title="הפתרון" tag="עמוד 2" open>
        <Text label="כותרת הפתרון" value={plan.solution.title} onChange={(v) => change((p) => void (p.solution.title = v))} hint='בלי המילה "הפתרון:", היא כבר בשקף' />
        <Text label="משפט פתיחה" value={plan.solution.intro} onChange={(v) => change((p) => void (p.solution.intro = v))} long />
        <Bullets label="היכולות" items={plan.solution.bullets} max={BULLET_LIMITS.solution} onChange={(b) => change((p) => void (p.solution.bullets = b))} />
        <Text label="התוצאה" value={plan.solution.result} onChange={(v) => change((p) => void (p.solution.result = v))} long />
      </Section>

      <Section title="שמות החלקים" tag="עמודים 3-5">
        {plan.parts.map((part, i) => (
          <Text key={i} label={`חלק ${PART_LETTERS[i]} (${PART_STAGES[i]})`} value={part} onChange={(v) => change((p) => void (p.parts[i] = v))} />
        ))}
      </Section>

      {plan.stages.map((s, i) => (
        <Section key={i} n={i + 1} title={s.title || `שלב ${i + 1}`} tag={`עמוד ${i < 2 ? 3 : i < 4 ? 4 : 5}`}>
          <Text label="כותרת השלב" value={s.title} onChange={(v) => stage(i, (x) => void (x.title = v))} />
          <Text label="משפט פתיחה" value={s.intro} onChange={(v) => stage(i, (x) => void (x.intro = v))} long />
          <Bullets label="מה עושים בשלב" items={s.bullets} max={BULLET_LIMITS.stage} onChange={(b) => stage(i, (x) => void (x.bullets = b))} />
          <Text label="המטרה" value={s.goal} onChange={(v) => stage(i, (x) => void (x.goal = v))} hint='בלי המילה "מטרה:", היא כבר בשקף' long />
          <Text label="כותרת קצרה (עמוד ההיקף)" value={s.shortTitle} onChange={(v) => stage(i, (x) => void (x.shortTitle = v))} />
          <Text label="משפט סיכום (עמוד ההיקף)" value={s.summary} onChange={(v) => stage(i, (x) => void (x.summary = v))} long />
        </Section>
      ))}

      <Section title="מה נדרש מכם" tag="עמוד 5">
        <Text label="משפט פתיחה" value={plan.requirements.intro} onChange={(v) => change((p) => void (p.requirements.intro = v))} long />
        <Bullets label="מה נדרש מהלקוח" items={plan.requirements.bullets} max={BULLET_LIMITS.requirements} onChange={(b) => change((p) => void (p.requirements.bullets = b))} />
      </Section>

      <Section title="היקף ההצעה" tag="עמוד 6">
        <Text label="שורת הסיכום" value={plan.scopeSubtitle} onChange={(v) => change((p) => void (p.scopeSubtitle = v))} long />
        <Text label="נקודת הבקרה" value={plan.checkpoint} onChange={(v) => change((p) => void (p.checkpoint = v))} hint='למשל "אחרי שלב 02"' />
      </Section>
    </div>
  );
}

/* ---------- AI chat ---------- */

const EXAMPLES = ["תקצר את שלב 2", "תוסיף דרישה: גישה למערכת הקיימת", "תנסח את התוצאה פשוט יותר"];

export function Chat({
  panelId,
  examples = EXAMPLES,
  noun = "התוכנית",
  chat,
  pending,
  error,
  text,
  setText,
  disabled,
  dirty,
  onSend,
}: {
  panelId: string;
  chat: ChatMessage[];
  pending: string;
  error: { message: string; text: string; tech?: string } | null;
  text: string;
  setText: (v: string) => void;
  disabled: boolean;
  dirty: boolean;
  onSend: (text: string) => void;
  examples?: string[];
  /** What is being edited, in the chat's sentences ("התוכנית", "הטופס"). */
  noun?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length, pending, error]);

  return (
    <div className="chat" id={panelId} role="tabpanel" aria-labelledby="tab-ai">
      <div className="chat-list" ref={list} aria-live="polite">
        {!chat.length && !pending && (
          <div className="chat-empty">
            כותבים כאן מה לשנות, וה-AI מעדכן את {noun === "התוכנית" ? "כל התוכנית" : noun}. אפשר לבטל כל שינוי בכפתור &quot;ביטול השינוי האחרון&quot;.
            <div className="examples">
              {examples.map((ex) => (
                <button key={ex} type="button" className="btn small" onClick={() => setText(ex)} disabled={disabled}>
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((m, i) => (
          <div key={`${m.t}-${i}`} className={`msg ${m.role}`}>
            {m.text}
          </div>
        ))}
        {pending && (
          <>
            <div className="msg user">{pending}</div>
            <div className="msg assistant pending" role="status">
              ה-AI עורך את {noun}<span className="dots" />
            </div>
          </>
        )}
        {error && (
          <div className="notice error" role="alert" style={{ margin: 0 }}>
            {error.text} {noun} לא {noun === "התוכנית" ? "השתנתה" : "השתנה"}.
            {error.tech && <span className="tech">{error.tech}</span>}
            <div className="row">
              <button type="button" className="btn small" onClick={() => onSend(error.message)} disabled={disabled}>
                נסה שוב
              </button>
            </div>
          </div>
        )}
      </div>
      {dirty && !pending && <div className="notice" style={{ marginBottom: 10 }}>יש שינויים ידניים שלא נשמרו. הם יישמרו לפני שה-AI מתחיל.</div>}
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSend(text);
        }}
      >
        <textarea
          className="inp"
          rows={2}
          value={text}
          placeholder={`מה לשנות ב${noun.slice(1)}?`}
          aria-label={`מה לשנות ב${noun.slice(1)}`}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSend(text);
            }
          }}
        />
        <button type="submit" className="btn primary" disabled={disabled || !text.trim()}>
          שלח
        </button>
      </form>
    </div>
  );
}
