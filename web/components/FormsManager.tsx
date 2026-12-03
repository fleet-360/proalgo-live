"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  FONTS,
  type FieldType,
  type FontKey,
  type FormField,
  type FormSection,
  type FormSpec,
  type FormTheme,
  type FormValues,
} from "@/lib/form-types";
import type { Template } from "@/lib/templates";
import { FormDoc } from "./FormDoc";

/*
 * "ניהול טפסים": an organization uploads the document it wants filled during calls, has the AI write the
 * instructions for filling it, and then controls everything: the instructions, every field, and the look
 * of the page its clients get (colors, font, logo, titles, and free CSS).
 */

interface ListData {
  tenant: string;
  templates: Template[];
  defaultId: string | null;
  hasWorkplan: boolean;
}

const WORKPLAN_ID = "workplan";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const TYPE_LABELS: Record<FieldType, string> = {
  text: "שורה קצרה",
  longtext: "טקסט ארוך",
  number: "מספר",
  date: "תאריך",
  choice: "בחירה אחת (תיבות)",
  multi: "כמה אפשרויות (תיבות)",
  table: "טבלה",
  list: "רשימה",
};

const NEW_FIELD: FormField = {
  id: "",
  label: "שדה חדש",
  type: "text",
  options: [],
  allowOther: false,
  detailLabel: "",
  detailUnit: "",
  unit: "",
  hint: "",
  columns: [],
  rows: [],
  rowHints: [],
  instructions: "",
};

const newId = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Example answers so the preview shows ticked boxes and filled lines in the chosen colors. */
function sampleValues(spec: FormSpec): FormValues {
  const out: FormValues = {};
  for (const s of spec.sections) {
    for (const f of s.fields) {
      const base = { text: "", selected: [] as string[], detail: "", table: [] as string[][], items: [] as string[], inferred: false };
      if (f.type === "choice" || f.type === "multi") out[f.id] = { ...base, selected: f.options.slice(0, 1), detail: f.detailLabel ? "לדוגמה" : "" };
      else if (f.type === "table")
        out[f.id] = { ...base, table: (f.rows.length ? f.rows : ["", ""]).map(() => f.columns.map((c) => (c.options.length ? c.options[0] : "לדוגמה"))) };
      else if (f.type === "list") out[f.id] = { ...base, items: ["פריט לדוגמה", "עוד פריט"] };
      else if (f.type === "number") out[f.id] = { ...base, text: "120" };
      else out[f.id] = { ...base, text: "לדוגמה", inferred: f.type === "longtext" };
    }
  }
  return out;
}

export function FormsManager({ manageKey }: { manageKey: string }) {
  const [data, setData] = useState<ListData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<string>("new");
  const q = `m=${encodeURIComponent(manageKey)}`;

  const load = async (pick?: string) => {
    try {
      const res = await fetch(`/api/forms?${q}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "שגיאה");
      setData(json);
      setLoadError("");
      if (pick) setSelected(pick);
      else if (selected === "new" && json.templates.length) setSelected(json.templates[0].id);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setDefault = async (id: string) => {
    const res = await fetch(`/api/forms/default?${q}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    if (res.ok) setData((d) => (d ? { ...d, defaultId: id } : d));
  };

  if (loadError) return <div className="center-msg">{loadError}</div>;
  if (!data) return <div className="center-msg">טוען…</div>;

  const current = data.templates.find((t) => t.id === selected) ?? null;

  return (
    <div className="fm">
      <header className="topbar">
        <div>
          <h1>ניהול טפסים</h1>
          <div className="sub">הטפסים שה-AI ממלא בזמן השיחות. הטופס שמסומן &quot;ברירת מחדל&quot; נבחר מראש באפליקציה אצל כולם.</div>
        </div>
      </header>
      <div className="fm-split">
        <nav className="fm-list" aria-label="הטפסים">
          <button type="button" className={`fm-item new ${selected === "new" ? "on" : ""}`} onClick={() => setSelected("new")}>
            + טופס חדש מתוך מסמך
          </button>
          {data.hasWorkplan && (
            <div className={`fm-item static ${data.defaultId === WORKPLAN_ID ? "default" : ""}`}>
              <div className="fm-item-name">תוכנית עבודה (איפיון ROI)</div>
              <div className="fm-item-meta">מובנה · מצגת של 6 עמודים</div>
              {data.defaultId === WORKPLAN_ID ? (
                <span className="fm-badge">ברירת מחדל</span>
              ) : (
                <button type="button" className="btn small" onClick={() => setDefault(WORKPLAN_ID)}>
                  קבע כברירת מחדל
                </button>
              )}
            </div>
          )}
          {data.templates.map((t) => (
            <button type="button" key={t.id} className={`fm-item ${selected === t.id ? "on" : ""}`} onClick={() => setSelected(t.id)}>
              <div className="fm-item-name">{t.name}</div>
              <div className="fm-item-meta">
                {t.spec.sections.reduce((n, s) => n + s.fields.length, 0)} שדות
                {t.sourceName ? ` · מתוך ${t.sourceName}` : ""}
              </div>
              {data.defaultId === t.id && <span className="fm-badge">ברירת מחדל</span>}
            </button>
          ))}
        </nav>
        <main className="fm-main">
          {selected === "new" || !current ? (
            <NewForm q={q} onCreated={(t) => load(t.id)} />
          ) : (
            <TemplateEditor
              key={current.id}
              q={q}
              template={current}
              isDefault={data.defaultId === current.id}
              onDefault={() => setDefault(current.id)}
              onSaved={(t) => setData((d) => (d ? { ...d, templates: d.templates.map((x) => (x.id === t.id ? t : x)) } : d))}
              onDeleted={() => {
                setSelected("new");
                load("new");
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

/* ---------- upload a document, "generate instructions for the AI" ---------- */

function NewForm({ q, onCreated }: { q: string; onCreated: (t: Template) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const t = setInterval(() => setSeconds(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const pick = (f: File | undefined | null) => {
    setError("");
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) return setError("הקובץ גדול מדי (עד 3MB).");
    if (/\.docx?$/i.test(f.name)) return setError("קובץ Word: שמרו אותו קודם כ-PDF (קובץ > שמירה בשם > PDF) והעלו את ה-PDF.");
    setFile(f);
  };

  const generate = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const dataUrl = await readFile(file);
      const [head, data] = dataUrl.split(",", 2);
      const mediaType = /^data:([^;]+)/.exec(head)?.[1] || file.type || "application/octet-stream";
      const res = await fetch(`/api/forms?${q}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: { name: file.name, mediaType, data }, notes }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `שגיאה ${res.status}`);
      onCreated(json.template);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fm-new">
      <h2>טופס חדש</h2>
      <p className="fm-lead">
        מעלים את המסמך שרוצים למלא בשיחות: שאלון, טופס אפיון, צ&apos;קליסט. ה-AI קורא אותו, בונה ממנו טופס דיגיטלי באותו מבנה ובאותם צבעים, וכותב הנחיות ל-AI שימלא
        אותו בזמן השיחה. אחר כך אפשר לשנות כל דבר.
      </p>
      <div
        className={`fm-drop ${drag ? "drag" : ""} ${file ? "has" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          pick(e.dataTransfer.files[0]);
        }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      >
        {file ? (
          <>
            <b>{file.name}</b>
            <span>{Math.round(file.size / 1024)}KB · לחצו כדי להחליף</span>
          </>
        ) : (
          <>
            <b>גררו לכאן את המסמך, או לחצו לבחירה</b>
            <span>PDF, תמונה (PNG/JPG) או קובץ טקסט · עד 3MB</span>
          </>
        )}
        <input
          ref={input}
          type="file"
          hidden
          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,application/pdf,image/*,text/plain"
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </div>
      <label className="fm-field">
        <span>מה חשוב לדעת על הטופס? (לא חובה)</span>
        <textarea
          className="inp"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="למשל: אנחנו חברת חיפוי חזיתות. ממלאים את השאלון בשיחת אפיון עם הקבלן או היזם. הכמויות חשובות במיוחד."
        />
      </label>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <button type="button" className="btn primary big" onClick={generate} disabled={!file || busy}>
        {busy ? `ה-AI קורא את המסמך וכותב הוראות… ${seconds} שנ'` : "צור הוראות ל-AI"}
      </button>
      {busy && <p className="fm-lead small">זה לוקח בדרך כלל דקה עד שתיים. אפשר להשאיר את הדף פתוח ולחכות.</p>}
    </div>
  );
}

/* ---------- edit a form: instructions, fields, design ---------- */

function TemplateEditor({
  q,
  template,
  isDefault,
  onDefault,
  onSaved,
  onDeleted,
}: {
  q: string;
  template: Template;
  isDefault: boolean;
  onDefault: () => void;
  onSaved: (t: Template) => void;
  onDeleted: () => void;
}) {
  const [saved, setSaved] = useState(template);
  const [name, setName] = useState(template.name);
  const [spec, setSpec] = useState<FormSpec>(template.spec);
  const [theme, setTheme] = useState<FormTheme>(template.theme);
  const [tab, setTab] = useState<"ai" | "fields" | "design">("ai");
  const [busy, setBusy] = useState<"" | "save" | "ai" | "delete">("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [aiText, setAiText] = useState("");
  const [sample, setSample] = useState(true);

  const dirty = name !== saved.name || !same(spec, saved.spec) || !same(theme, saved.theme);
  const values = useMemo(() => (sample ? sampleValues(spec) : {}), [sample, spec]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = async (force = false) => {
    setBusy("save");
    setNotice(null);
    try {
      const res = await fetch(`/api/forms/${template.id}?${q}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, spec, theme, updatedAt: force ? undefined : saved.updatedAt }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        if (window.confirm("הטופס נשמר בינתיים ממקום אחר. לשמור את הגרסה שלך מעליו?")) return save(true);
        return;
      }
      if (!res.ok) throw new Error(json.error || `שגיאה ${res.status}`);
      const t = json.template as Template;
      setSaved(t);
      setName(t.name);
      setSpec(t.spec);
      setTheme(t.theme);
      onSaved(t);
      setNotice({ kind: "ok", text: "נשמר. שיחות חדשות ימולאו לפי הגרסה הזו." });
    } catch (e) {
      setNotice({ kind: "error", text: `השמירה נכשלה: ${e instanceof Error ? e.message : e}` });
    } finally {
      setBusy("");
    }
  };

  const askAi = async () => {
    const request = aiText.trim();
    if (!request || busy) return;
    setBusy("ai");
    setNotice(null);
    try {
      const res = await fetch(`/api/forms/${template.id}/ai?${q}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request, spec, name }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `שגיאה ${res.status}`);
      setSpec(json.spec);
      setAiText("");
      setNotice({ kind: "info", text: `${json.reply} (עוד לא נשמר: בדקו בתצוגה ולחצו "שמירה")` });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    if (!window.confirm(`למחוק את "${saved.name}"? שיחות שכבר נעשו איתו לא נפגעות.`)) return;
    setBusy("delete");
    const res = await fetch(`/api/forms/${template.id}?${q}`, { method: "DELETE" });
    setBusy("");
    if (res.ok) onDeleted();
  };

  const setSection = (si: number, fn: (s: FormSection) => void) =>
    setSpec((sp) => {
      const next = structuredClone(sp);
      fn(next.sections[si]);
      return next;
    });

  return (
    <div className="fm-editor">
      <div className="fm-editor-side">
        <div className="fm-head">
          <label className="fm-field">
            <span>שם הטופס (כך הוא מופיע באפליקציה)</span>
            <input className="inp" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="row">
            {isDefault ? (
              <span className="fm-badge">ברירת מחדל</span>
            ) : (
              <button type="button" className="btn small" onClick={onDefault}>
                קבע כברירת מחדל
              </button>
            )}
            <button type="button" className="btn small danger" onClick={remove} disabled={!!busy}>
              מחיקה
            </button>
          </div>
        </div>
        <div className="tabs" role="tablist">
          {(
            [
              ["ai", "הוראות ל-AI"],
              ["fields", "שדות"],
              ["design", "עיצוב"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        {notice && (
          <div className={`notice ${notice.kind === "info" ? "" : notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
            {notice.text}
          </div>
        )}
        <div className="pane-scroll fm-pane">
          {tab === "ai" && (
            <>
              <label className="fm-field">
                <span>ההוראות הכלליות ל-AI שממלא את הטופס בשיחה</span>
                <textarea className="inp" rows={16} value={spec.instructions} onChange={(e) => setSpec({ ...spec, instructions: e.target.value })} />
                <span className="fm-help">מי אתם, מה מטרת הטופס, מונחים מקצועיים, מה הכי חשוב לדייק ומה לא להמציא. להוראות לשדה מסוים: לשונית &quot;שדות&quot;.</span>
              </label>
              <div className="fm-ai">
                <label className="fm-field">
                  <span>לשנות את הטופס עם AI</span>
                  <textarea
                    className="inp"
                    rows={3}
                    value={aiText}
                    onChange={(e) => setAiText(e.target.value)}
                    placeholder='למשל: "תוסיף שדה טלפון ליזם", "תאחד את חלקים F ו-G", "בשדה הכמות תבקש תמיד מ"ר"'
                  />
                </label>
                <button type="button" className="btn" onClick={askAi} disabled={!aiText.trim() || !!busy}>
                  {busy === "ai" ? "ה-AI משנה את הטופס…" : "בצע"}
                </button>
              </div>
            </>
          )}
          {tab === "fields" && (
            <div className="fm-sections">
              {spec.sections.map((s, si) => (
                <details key={s.id} className="f-sec">
                  <summary>
                    {s.letter && <span className="tag">{s.letter}</span>}
                    {s.title || "חלק בלי שם"}
                    <span className="n">{s.fields.length}</span>
                  </summary>
                  <div className="fm-sec-body">
                    <div className="fm-grid3">
                      <Inp label="אות" value={s.letter} onChange={(v) => setSection(si, (x) => void (x.letter = v))} />
                      <Inp label="כותרת" value={s.title} onChange={(v) => setSection(si, (x) => void (x.title = v))} />
                      <Inp label="כיתוב באנגלית" value={s.caption} onChange={(v) => setSection(si, (x) => void (x.caption = v))} />
                    </div>
                    <Inp label="טקסט קבוע בחלק (לא ממולא)" value={s.note} onChange={(v) => setSection(si, (x) => void (x.note = v))} long />
                    {s.fields.map((f, fi) => (
                      <FieldEditor
                        key={f.id}
                        field={f}
                        first={fi === 0}
                        last={fi === s.fields.length - 1}
                        onChange={(next) => setSection(si, (x) => void (x.fields[fi] = next))}
                        onMove={(d) =>
                          setSection(si, (x) => {
                            const [it] = x.fields.splice(fi, 1);
                            x.fields.splice(fi + d, 0, it);
                          })
                        }
                        onDelete={() => setSection(si, (x) => void x.fields.splice(fi, 1))}
                      />
                    ))}
                    <div className="row">
                      <button type="button" className="btn small" onClick={() => setSection(si, (x) => void x.fields.push({ ...NEW_FIELD, id: newId("f") }))}>
                        + שדה
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => window.confirm(`למחוק את החלק "${s.title}" על כל השדות שבו?`) && setSpec({ ...spec, sections: spec.sections.filter((_, i) => i !== si) })}
                      >
                        מחיקת החלק
                      </button>
                    </div>
                  </div>
                </details>
              ))}
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  setSpec({ ...spec, sections: [...spec.sections, { id: newId("s"), letter: "", title: "חלק חדש", caption: "", note: "", fields: [{ ...NEW_FIELD, id: newId("f") }] }] })
                }
              >
                + חלק
              </button>
            </div>
          )}
          {tab === "design" && <DesignPanel theme={theme} setTheme={setTheme} />}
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
      </div>
      <section className="fm-preview" aria-label="תצוגה מקדימה">
        <div className="preview-head">
          כך הלקוח יראה את הקישור
          <label className="check-inline">
            <input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} /> עם תשובות לדוגמה
          </label>
        </div>
        <div className="pane-scroll fdoc-page">
          <FormDoc spec={spec} theme={theme} values={values} status={{ live: true, text: "מתמלא בזמן אמת מתוך השיחה" }} flash={false} />
        </div>
      </section>
    </div>
  );
}

function Inp({ label, value, onChange, long = false, ltr = false }: { label: string; value: string; onChange: (v: string) => void; long?: boolean; ltr?: boolean }) {
  return (
    <label className="fm-field">
      <span>{label}</span>
      {long ? (
        <textarea className="inp" rows={2} value={value} onChange={(e) => onChange(e.target.value)} dir={ltr ? "ltr" : undefined} />
      ) : (
        <input className="inp" value={value} onChange={(e) => onChange(e.target.value)} dir={ltr ? "ltr" : undefined} />
      )}
    </label>
  );
}

/** A list edited as one item per line. */
function LinesInp({ label, items, onChange }: { label: string; items: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(items.join("\n"));
  useEffect(() => {
    if (!same(text.split("\n").map((x) => x.trim()).filter(Boolean), items)) setText(items.join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  return (
    <label className="fm-field">
      <span>{label}</span>
      <textarea
        className="inp"
        rows={Math.min(8, Math.max(2, items.length + 1))}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.split("\n").map((x) => x.trim()).filter(Boolean));
        }}
      />
    </label>
  );
}

function FieldEditor({
  field: f,
  first,
  last,
  onChange,
  onMove,
  onDelete,
}: {
  field: FormField;
  first: boolean;
  last: boolean;
  onChange: (f: FormField) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const set = (patch: Partial<FormField>) => onChange({ ...f, ...patch });
  const choice = f.type === "choice" || f.type === "multi";
  return (
    <div className="fm-fieldcard">
      <div className="fm-fieldcard-head">
        <input className="inp strong" value={f.label} onChange={(e) => set({ label: e.target.value })} aria-label="שם השדה" />
        <select className="inp" value={f.type} onChange={(e) => set({ type: e.target.value as FieldType })} aria-label="סוג השדה">
          {Object.entries(TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button type="button" className="icon-btn" onClick={() => onMove(-1)} disabled={first} aria-label="הזז למעלה" title="הזז למעלה">
          ↑
        </button>
        <button type="button" className="icon-btn" onClick={() => onMove(1)} disabled={last} aria-label="הזז למטה" title="הזז למטה">
          ↓
        </button>
        <button type="button" className="icon-btn del" onClick={onDelete} aria-label="מחיקת השדה" title="מחיקה">
          ✕
        </button>
      </div>
      {choice && (
        <>
          <LinesInp label="האפשרויות לסימון (אחת בכל שורה)" items={f.options} onChange={(options) => set({ options })} />
          <label className="check-inline">
            <input type="checkbox" checked={f.allowOther} onChange={(e) => set({ allowOther: e.target.checked })} /> תיבת &quot;אחר&quot; עם קו לכתיבה
          </label>
        </>
      )}
      {f.type === "table" && (
        <>
          <LinesInp
            label='עמודות (אחת בכל שורה; עמודת סימון: "סטטוס: מצורף/יישלח/אין")'
            items={f.columns.map((c) => (c.options.length ? `${c.label}: ${c.options.join("/")}` : c.label))}
            onChange={(lines) =>
              set({
                columns: lines.map((l) => {
                  const m = /^(.*?):\s*(.+\/.+)$/.exec(l);
                  return m ? { label: m[1].trim(), options: m[2].split("/").map((x) => x.trim()).filter(Boolean) } : { label: l, options: [] };
                }),
              })
            }
          />
          <LinesInp label="שורות קבועות (ריק: שורות חופשיות)" items={f.rows} onChange={(rows) => set({ rows })} />
        </>
      )}
      <div className="fm-grid3">
        {f.type !== "table" && f.type !== "list" && f.type !== "longtext" && <Inp label="יחידה" value={f.unit} onChange={(unit) => set({ unit })} />}
        {f.type !== "table" && f.type !== "list" && <Inp label="קו פירוט ליד התשובה" value={f.detailLabel} onChange={(detailLabel) => set({ detailLabel })} />}
        <Inp label="הערה קטנה בטופס" value={f.hint} onChange={(hint) => set({ hint })} />
      </div>
      <Inp label="איך ה-AI ימלא את השדה" value={f.instructions} onChange={(instructions) => set({ instructions })} long />
    </div>
  );
}

const COLOR_FIELDS: [keyof FormTheme, string][] = [
  ["primary", "צבע ראשי (פס עליון, כותרות טבלה)"],
  ["onPrimary", "טקסט על הצבע הראשי"],
  ["accent", "צבע הדגשה (אותיות, קווים, סימונים)"],
  ["ink", "טקסט"],
  ["muted", "הערות קטנות"],
  ["page", "רקע הדף"],
  ["surface", "רקע שורות"],
];

function DesignPanel({ theme, setTheme }: { theme: FormTheme; setTheme: (t: FormTheme) => void }) {
  const [logoError, setLogoError] = useState("");
  const set = (patch: Partial<FormTheme>) => setTheme({ ...theme, ...patch });
  const logo = async (f: File | undefined) => {
    setLogoError("");
    if (!f) return;
    if (f.size > 280 * 1024) return setLogoError("הלוגו גדול מדי (עד 280KB). עדיף PNG או SVG קטן.");
    set({ logo: await readFile(f) });
  };
  return (
    <div className="fm-design">
      <h3>צבעים</h3>
      <div className="fm-colors">
        {COLOR_FIELDS.map(([k, label]) => (
          <label key={k} className="fm-color">
            <input type="color" value={String(theme[k])} onChange={(e) => set({ [k]: e.target.value.toUpperCase() } as Partial<FormTheme>)} />
            <span>{label}</span>
            <input className="inp" dir="ltr" value={String(theme[k])} onChange={(e) => set({ [k]: e.target.value } as Partial<FormTheme>)} aria-label={label} />
          </label>
        ))}
      </div>
      <h3>לוגו וגופן</h3>
      <div className="fm-logo">
        {theme.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={theme.logo} alt="הלוגו" style={{ background: theme.primary }} />
        ) : (
          <span className="fm-help">אין לוגו</span>
        )}
        <label className="btn small">
          העלאת לוגו
          <input type="file" hidden accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={(e) => logo(e.target.files?.[0])} />
        </label>
        {theme.logo && (
          <button type="button" className="btn small" onClick={() => set({ logo: "" })}>
            הסרה
          </button>
        )}
      </div>
      {logoError && <div className="notice error">{logoError}</div>}
      <div className="fm-grid3">
        <label className="fm-field">
          <span>גובה הלוגו ({theme.logoHeight}px)</span>
          <input type="range" min={20} max={160} value={theme.logoHeight} onChange={(e) => set({ logoHeight: Number(e.target.value) })} />
        </label>
        <label className="fm-field">
          <span>גופן</span>
          <select className="inp" value={theme.font} onChange={(e) => set({ font: e.target.value as FontKey })}>
            {Object.entries(FONTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h3>כותרות</h3>
      <Inp label="שורה קטנה מעל הכותרת" value={theme.eyebrow} onChange={(eyebrow) => set({ eyebrow })} ltr />
      <Inp label="כותרת" value={theme.title} onChange={(title) => set({ title })} />
      <Inp label="שורת משנה" value={theme.subtitle} onChange={(subtitle) => set({ subtitle })} />
      <Inp label="שורת תחתית" value={theme.footer} onChange={(footer) => set({ footer })} />
      <h3>CSS חופשי</h3>
      <label className="fm-field">
        <span>לכל מה שלא מופיע למעלה. הדף כולו נמצא בתוך .fdoc (למשל .fdoc-head, .fdoc-section, .fdoc-row, .fdoc-box).</span>
        <textarea
          className="inp mono"
          dir="ltr"
          rows={8}
          value={theme.css}
          onChange={(e) => set({ css: e.target.value })}
          placeholder={".fdoc-head { border-bottom: 6px solid #4F86A8; }\n.fdoc-title { letter-spacing: .02em; }"}
        />
      </label>
    </div>
  );
}
