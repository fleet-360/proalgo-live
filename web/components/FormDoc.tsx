"use client";

import { useEffect, useRef, useState } from "react";
import {
  EMPTY_ANSWER,
  FONTS,
  type Answer,
  type FormField,
  type FormSpec,
  type FormTheme,
  type FormValues,
} from "@/lib/form-types";

/*
 * An organization's form, drawn in its own look: the header band with its logo and titles, lettered sections,
 * label/answer rows, check boxes, tables. The same component shows the client's live page, the editor
 * (with `onChange`, every answer becomes editable in place) and the preview in the forms manager.
 */

export function themeStyle(theme: FormTheme): React.CSSProperties {
  return {
    ["--f-primary" as string]: theme.primary,
    ["--f-accent" as string]: theme.accent,
    ["--f-on-primary" as string]: theme.onPrimary,
    ["--f-page" as string]: theme.page,
    ["--f-surface" as string]: theme.surface,
    ["--f-ink" as string]: theme.ink,
    ["--f-muted" as string]: theme.muted,
    ["--f-font" as string]: `${FONTS[theme.font]?.css ?? FONTS.heebo.css}, "Segoe UI", Arial, sans-serif`,
  };
}

/** The organization's own CSS. Rules are meant to target .fdoc and what is inside it. */
export function ThemeCss({ theme }: { theme: FormTheme }) {
  return theme.css ? <style dangerouslySetInnerHTML={{ __html: theme.css }} /> : null;
}

type Change = (fieldId: string, next: Answer) => void;

/** Briefly highlights a field when its answer changes (not on the first render, not while editing). */
function useFlash(value: string, enabled: boolean) {
  const prev = useRef(value);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== value) {
      prev.current = value;
      if (enabled) setN((x) => x + 1);
    }
  }, [value, enabled]);
  return n;
}

export function FormDoc({
  spec,
  theme,
  values,
  status,
  onChange,
  flash = true,
}: {
  spec: FormSpec;
  theme: FormTheme;
  values: FormValues | null;
  /** Shown as a chip in the header band. Omit for none. */
  status?: { live: boolean; text: string };
  onChange?: Change;
  flash?: boolean;
}) {
  return (
    <div className="fdoc" style={themeStyle(theme)}>
      <ThemeCss theme={theme} />
      <header className="fdoc-head">
        <div className="fdoc-titles">
          {theme.eyebrow && <div className="fdoc-eyebrow">{theme.eyebrow}</div>}
          <h1 className="fdoc-title">{theme.title || "טופס"}</h1>
          {theme.subtitle && <div className="fdoc-subtitle">{theme.subtitle}</div>}
          {status && (
            <span className={`fdoc-chip ${status.live ? "live" : ""}`}>
              <span className="dot" />
              {status.text}
            </span>
          )}
        </div>
        {theme.logo && (
          // A data: URL the organization uploaded; next/image adds nothing here.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="fdoc-logo" src={theme.logo} alt="" style={{ height: theme.logoHeight }} />
        )}
      </header>
      <div className="fdoc-body">
        {spec.sections.map((s) => (
          <section className="fdoc-section" key={s.id} data-section={s.id}>
            <div className="fdoc-sec-head">
              <h2>
                {s.letter && <span className="fdoc-letter">{s.letter}</span>}
                {s.title}
              </h2>
              {s.caption && <span className="fdoc-caption">{s.caption}</span>}
            </div>
            {s.note && <div className="fdoc-note">{s.note}</div>}
            <div className="fdoc-rows">
              {s.fields.map((f) => (
                <FieldRow key={f.id} field={f} answer={values?.[f.id]} onChange={onChange} flash={flash && !onChange} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {theme.footer && <footer className="fdoc-foot">{theme.footer}</footer>}
    </div>
  );
}

function FieldRow({ field, answer, onChange, flash }: { field: FormField; answer?: Answer; onChange?: Change; flash: boolean }) {
  const a = answer ?? EMPTY_ANSWER;
  const n = useFlash(JSON.stringify(answer ?? null), flash);
  const set = onChange ? (patch: Partial<Answer>) => onChange(field.id, { ...a, ...patch, inferred: false }) : undefined;
  const wide = field.type === "table" || field.type === "longtext" || field.type === "list";
  return (
    <div className={`fdoc-row ${wide ? "wide" : ""} ${a.inferred ? "inferred" : ""}`} data-field={field.id}>
      <div className="fdoc-label">
        {field.label}
        {a.inferred && (
          <span className="fdoc-guess" title="הוסק מהשיחה ולא נאמר במפורש. כדאי לוודא.">
            לבדיקה
          </span>
        )}
      </div>
      <div className={`fdoc-value ${n ? "flash" : ""}`} key={n}>
        <Value field={field} a={a} set={set} />
        {field.hint && <div className="fdoc-hint">{field.hint}</div>}
      </div>
    </div>
  );
}

function Line({ value, set, unit, wide = false, placeholder }: { value: string; set?: (v: string) => void; unit?: string; wide?: boolean; placeholder?: string }) {
  return (
    <span className={`fdoc-line ${wide ? "wide" : ""}`}>
      {set ? (
        <input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      ) : (
        <span className="fdoc-line-text">{value || " "}</span>
      )}
      {unit && <span className="fdoc-unit">{unit}</span>}
    </span>
  );
}

/** Drawn, not a "✓" character: it looks the same whatever fonts the computer (or the PDF server) has. */
const Tick = () => (
  <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 6.5 4.8 9.3 10 3" />
  </svg>
);

function Box({ on, label, toggle }: { on: boolean; label: string; toggle?: () => void }) {
  const inner = (
    <>
      <span className={`fdoc-box ${on ? "on" : ""}`} aria-hidden>
        {on && <Tick />}
      </span>
      <span>{label}</span>
    </>
  );
  return toggle ? (
    <button type="button" className="fdoc-opt" role="checkbox" aria-checked={on} onClick={toggle}>
      {inner}
    </button>
  ) : (
    <span className={`fdoc-opt ${on ? "on" : ""}`} role="img" aria-label={`${label}${on ? " (מסומן)" : ""}`}>
      {inner}
    </span>
  );
}

function Value({ field, a, set }: { field: FormField; a: Answer; set?: (p: Partial<Answer>) => void }) {
  switch (field.type) {
    case "choice":
    case "multi": {
      const toggle = (opt: string) => () => {
        if (!set) return;
        const on = a.selected.includes(opt);
        const selected = field.type === "choice" ? (on ? [] : [opt]) : on ? a.selected.filter((x) => x !== opt) : [...a.selected, opt];
        set({ selected });
      };
      return (
        <div className="fdoc-opts">
          {field.options.map((o) => (
            <Box key={o} on={a.selected.includes(o)} label={o} toggle={set && toggle(o)} />
          ))}
          {field.allowOther && (
            <span className="fdoc-other">
              <Box on={a.selected.includes("אחר")} label="אחר" toggle={set && toggle("אחר")} />
              {(set || a.text) && <Line value={a.text} set={set && ((v) => set({ text: v }))} placeholder="אחר" />}
            </span>
          )}
          {field.detailLabel && (
            <span className="fdoc-detail">
              <span className="fdoc-detail-label">{field.detailLabel}</span>
              <Line value={a.detail} set={set && ((v) => set({ detail: v }))} unit={field.detailUnit} wide placeholder={field.detailLabel} />
            </span>
          )}
        </div>
      );
    }
    case "longtext":
      return set ? (
        <textarea className="fdoc-area" value={a.text} rows={4} onChange={(e) => set({ text: e.target.value })} aria-label={field.label} />
      ) : (
        <div className="fdoc-area">{a.text || " "}</div>
      );
    case "list":
      return set ? (
        <textarea
          className="fdoc-area"
          value={a.items.join("\n")}
          rows={Math.max(3, a.items.length + 1)}
          placeholder="פריט בכל שורה"
          onChange={(e) => set({ items: e.target.value.split("\n") })}
          aria-label={field.label}
        />
      ) : a.items.length ? (
        <ul className="fdoc-list">
          {a.items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <div className="fdoc-area empty"> </div>
      );
    case "table":
      return <Table field={field} a={a} set={set} />;
    default:
      return (
        <div className="fdoc-opts">
          <Line value={a.text} set={set && ((v) => set({ text: v }))} unit={field.unit} wide placeholder={field.label} />
          {field.detailLabel && (
            <span className="fdoc-detail">
              <span className="fdoc-detail-label">{field.detailLabel}</span>
              <Line value={a.detail} set={set && ((v) => set({ detail: v }))} unit={field.detailUnit} wide placeholder={field.detailLabel} />
            </span>
          )}
        </div>
      );
  }
}

function Table({ field, a, set }: { field: FormField; a: Answer; set?: (p: Partial<Answer>) => void }) {
  const fixed = field.rows.length > 0;
  const cols = field.columns;
  const count = fixed ? field.rows.length : Math.max(a.table.length + (set ? 1 : 0), set ? 1 : 2);
  const cell = (r: number, c: number) => a.table[r]?.[c] ?? "";
  const put = (r: number, c: number, v: string) => {
    if (!set) return;
    const rows = Array.from({ length: Math.max(count, r + 1) }, (_, i) => Array.from({ length: cols.length }, (_, j) => a.table[i]?.[j] ?? ""));
    rows[r][c] = v;
    set({ table: fixed ? rows : rows.filter((row) => row.some((x) => x.trim())) });
  };
  return (
    <div className="fdoc-table-wrap">
      <table className="fdoc-table">
        <thead>
          <tr>
            {fixed && <th className="rowhead">{field.label}</th>}
            {fixed && field.rowHints.some(Boolean) && <th>הערה</th>}
            {cols.flatMap((c, ci) =>
              c.options.length ? c.options.map((o) => <th key={`${ci}-${o}`} className="opt">{o}</th>) : [<th key={ci}>{c.label}</th>],
            )}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: count }, (_, r) => (
            <tr key={r}>
              {fixed && <th scope="row" className="rowhead">{field.rows[r]}</th>}
              {fixed && field.rowHints.some(Boolean) && <td className="rowhint">{field.rowHints[r] ?? ""}</td>}
              {cols.flatMap((c, ci) =>
                c.options.length
                  ? c.options.map((o) => {
                      const on = cell(r, ci) === o;
                      return (
                        <td key={`${ci}-${o}`} className="opt">
                          {set ? (
                            <button
                              type="button"
                              className={`fdoc-box ${on ? "on" : ""}`}
                              role="checkbox"
                              aria-checked={on}
                              aria-label={`${field.rows[r] ?? `שורה ${r + 1}`}: ${o}`}
                              onClick={() => put(r, ci, on ? "" : o)}
                            >
                              {on && <Tick />}
                            </button>
                          ) : (
                            <span className={`fdoc-box ${on ? "on" : ""}`} aria-label={on ? o : undefined}>
                              {on && <Tick />}
                            </span>
                          )}
                        </td>
                      );
                    })
                  : [
                      <td key={ci}>
                        {set ? (
                          <input value={cell(r, ci)} onChange={(e) => put(r, ci, e.target.value)} aria-label={`${field.rows[r] ?? `שורה ${r + 1}`}: ${c.label}`} />
                        ) : (
                          cell(r, ci)
                        )}
                      </td>,
                    ],
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The answers as plain text (for the edit page's AI context and for copying). */
export function formAsText(spec: FormSpec, values: FormValues | null): string {
  const lines: string[] = [];
  for (const s of spec.sections) {
    lines.push(`${s.letter ? s.letter + ". " : ""}${s.title}`);
    for (const f of s.fields) {
      const a = values?.[f.id];
      if (!a) continue;
      const parts = [a.text, a.selected.join(", "), a.detail, a.items.join("; "), a.table.map((r) => r.join(" / ")).join("; ")].filter(Boolean);
      if (parts.length) lines.push(`  ${f.label}: ${parts.join(" · ")}`);
    }
  }
  return lines.join("\n");
}
