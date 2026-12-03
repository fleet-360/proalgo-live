import { z } from "zod";
import { InsightsSchema } from "./schema";
import {
  DEFAULT_THEME,
  EMPTY_ANSWER,
  FONTS,
  type Answer,
  type FieldType,
  type FontKey,
  type FormField,
  type FormSpec,
  type FormTheme,
  type FormValues,
} from "./form-types";

/* Zod schemas for forms: what the AI returns, and what the forms manager may save. Server only. */

const FIELD_TYPES = ["text", "longtext", "number", "date", "choice", "multi", "table", "list"] as const;

const GenFieldSchema = z.object({
  id: z.string().describe("ה-id הקיים של השדה כשמשנים טופס קיים. בטופס חדש ובשדה חדש: ריק"),
  label: z.string().describe("שם השדה כפי שמופיע במסמך"),
  type: z
    .enum(FIELD_TYPES)
    .describe(
      "text: שורה קצרה. longtext: כמה שורות. number: מספר (עם unit). date: תאריך. choice: בחירה אחת מתוך options. multi: אפשר לסמן כמה. table: טבלה. list: רשימת פריטים חופשית",
    ),
  options: z.array(z.string()).describe("choice/multi: התיבות לסימון בדיוק כפי שבמסמך. אחרת ריק"),
  allowOther: z.boolean().describe("choice/multi: true אם יש במסמך תיבת 'אחר' עם קו לכתיבה. אל תכניס 'אחר' ל-options"),
  detailLabel: z.string().describe("קו לכתיבה ליד התשובה, למשל 'פירוט', 'מועד', 'עובי'. ריק אם אין"),
  detailUnit: z.string().describe("יחידה אחרי קו הפירוט, למשל ס\"מ. ריק אם אין"),
  unit: z.string().describe("יחידה אחרי התשובה, למשל מטר, מ\"ר. ריק אם אין"),
  hint: z.string().describe("הערה קטנה שמודפסת ליד השדה במסמך. ריק אם אין"),
  columns: z
    .array(z.object({ label: z.string(), options: z.array(z.string()).describe("אם כל תא הוא סימון אחד מתוך כמה (למשל מצורף/יישלח/אין): האפשרויות. אחרת ריק") }))
    .describe("table: העמודות שממלאים (בלי עמודת שם השורה). אחרת ריק"),
  rows: z.array(z.string()).describe("table: שמות השורות הקבועות (למשל תפקידים, מסמכים). ריק אם השורות חופשיות"),
  rowHints: z.array(z.string()).describe("table: הערה קבועה לכל שורה, באותו סדר כמו rows. ריק אם אין"),
  instructions: z.string().describe("איך למלא את השדה הזה משיחה: ממה להסיק, מה לא להמציא, באיזה פורמט לכתוב. משפט או שניים"),
});

const GenSectionSchema = z.object({
  id: z.string().describe("ה-id הקיים של החלק כשמשנים טופס קיים. בטופס חדש ובחלק חדש: ריק"),
  letter: z.string().describe("אות או מספר של החלק כפי שבמסמך (A, B...), ריק אם אין"),
  title: z.string(),
  caption: z.string().describe("כיתוב קטן בצד השני של הכותרת אם יש (למשל PROJECT), אחרת ריק"),
  note: z.string().describe("טקסט קבוע בחלק שלא ממלאים, אם יש. ריק אם אין"),
  fields: z.array(GenFieldSchema),
});

/** "Generate instructions for the AI": what Claude reads out of the organization's document. */
export const GenerateSchema = z.object({
  name: z.string().describe("שם קצר לטופס, לרשימת הטפסים באפליקציה"),
  eyebrow: z.string().describe("השורה הקטנה מעל הכותרת במסמך (למשל PROJECT QUESTIONNAIRE), ריק אם אין"),
  title: z.string().describe("כותרת המסמך"),
  subtitle: z.string().describe("שורת המשנה בכותרת המסמך, ריק אם אין"),
  footer: z.string().describe("שורת התחתית של המסמך בלי מספרי עמודים ותאריכים, ריק אם אין"),
  instructions: z
    .string()
    .describe(
      "ההנחיות ל-AI שימלא את הטופס בזמן שיחה: מי הארגון ומה הוא מוכר, מטרת הטופס, מי בשיחה, מונחים מקצועיים ואיך לשמוע אותם, מה חשוב לדייק, מה לא להמציא, ואילו שאלות עוזרות למלא את מה שחסר. בעברית, 8-20 שורות",
    ),
  sections: z.array(GenSectionSchema),
  colors: z.object({
    primary: z.string().describe("צבע הפס העליון/כותרות הטבלה במסמך, hex"),
    accent: z.string().describe("צבע ההדגשה (אותיות החלקים, קווים), hex"),
    onPrimary: z.string().describe("צבע הטקסט על הצבע הראשי, hex"),
    page: z.string().describe("רקע הדף, hex"),
    surface: z.string().describe("רקע שורות/שדות בהיר, hex"),
    ink: z.string().describe("צבע הטקסט הראשי, hex"),
    muted: z.string().describe("צבע הערות קטנות, hex"),
  }),
});
export type Generated = z.infer<typeof GenerateSchema>;

/** One field the AI fills or changes. Only fields with something new are returned. */
export const AnswerChangeSchema = z.object({
  fieldId: z.string().describe("ה-id של השדה מתוך form_fields"),
  text: z.string().describe("text/longtext/number/date: התשובה. choice/multi: הטקסט של 'אחר' אם סומן. אחרת ריק"),
  selected: z.array(z.string()).describe("choice/multi: האפשרויות שסומנו, בדיוק כפי שמופיעות ב-options, או 'אחר'. אחרת ריק"),
  detail: z.string().describe("מה שנכתב על קו הפירוט (detailLabel). ריק אם אין"),
  table: z.array(z.array(z.string())).describe("table: כל השורות, כל שורה מערך תאים לפי columns. בשורות קבועות: שורה לכל אחת מ-rows באותו סדר"),
  items: z.array(z.string()).describe("list: הפריטים. אחרת ריק"),
  inferred: z.boolean().describe("true אם הסקת את זה ולא נאמר במפורש"),
});

export const FormInsightsSchema = z.object({
  questions: InsightsSchema.shape.questions.describe("עד 3 שאלות קצרות לשאול עכשיו כדי למלא שדות חשובים שעוד ריקים. אף פעם לא על טעויות תמלול"),
  risks: z.array(z.string()).describe("עד 2 דברים שנאמרו בצורה לא ברורה או סותרת וכדאי לוודא. ריק אם אין"),
  confidence: InsightsSchema.shape.confidence,
});

export const FillSchema = z.object({
  clientName: z.string().describe("שם הלקוח, החברה או הפרויקט לכותרת הקישור. ריק אם לא ידוע"),
  changes: z.array(AnswerChangeSchema).describe("רק שדות שיש בהם משהו חדש או שהשתנו. שדה שלא השתנה לא מחזירים. כדי לרוקן שדה מחזירים אותו ריק"),
  insights: FormInsightsSchema,
});

export const FormRevisionSchema = z.object({
  clientName: z.string().describe("שם הלקוח/הפרויקט אחרי השינוי (או כמו שהיה)"),
  changes: z.array(AnswerChangeSchema).describe("רק השדות שהבקשה משנה"),
  reply: z.string().describe("משפט או שניים בעברית פשוטה: מה שינית בטופס. אם לא שינית משהו שביקש, למה"),
});

/** Asking the AI to change a template's structure ("add a phone field", "split section C"). */
export const SpecRevisionSchema = z.object({
  sections: z.array(GenSectionSchema),
  instructions: z.string(),
  reply: z.string().describe("משפט או שניים: מה שינית בטופס"),
});

// ---------------------------------------------------------------------------------------------------
// Cleaning what comes in (from the AI or from the manager page) into the exact shapes the pages expect.
// ---------------------------------------------------------------------------------------------------

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const longStr = (v: unknown, max = 20000) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
const strList = (v: unknown, max = 60, len = 500) =>
  Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : [];

/** Gives every section and field a stable, unique id (keeping ids that are already there and unique). */
export function cleanSpec(input: unknown): FormSpec {
  const raw = (input ?? {}) as { sections?: unknown; instructions?: unknown };
  const used = new Set<string>();
  const unique = (want: unknown, fallback: string) => {
    let id = typeof want === "string" && /^[a-z0-9_-]{1,40}$/i.test(want) ? want : fallback;
    while (used.has(id)) id = `${id}x`;
    used.add(id);
    return id;
  };
  const sections = (Array.isArray(raw.sections) ? raw.sections : []).slice(0, 40).map((s0, si) => {
    const s = (s0 ?? {}) as Record<string, unknown>;
    const fields = (Array.isArray(s.fields) ? s.fields : []).slice(0, 80).map((f0, fi): FormField => {
      const f = (f0 ?? {}) as Record<string, unknown>;
      const type: FieldType = (FIELD_TYPES as readonly string[]).includes(f.type as string) ? (f.type as FieldType) : "text";
      const columns = Array.isArray(f.columns)
        ? f.columns.slice(0, 12).map((c0) => {
            const c = (c0 ?? {}) as Record<string, unknown>;
            return { label: str(c.label, 120), options: strList(c.options, 12, 80) };
          })
        : [];
      const rows = strList(f.rows, 60, 200);
      return {
        id: unique(f.id, `s${si + 1}f${fi + 1}`),
        label: str(f.label, 200),
        type,
        options: type === "choice" || type === "multi" ? strList(f.options, 30, 120).filter((o) => o !== "אחר") : [],
        allowOther: (type === "choice" || type === "multi") && !!f.allowOther,
        detailLabel: str(f.detailLabel, 60),
        detailUnit: str(f.detailUnit, 30),
        unit: str(f.unit, 30),
        hint: str(f.hint, 300),
        columns: type === "table" ? (columns.length ? columns : [{ label: "", options: [] }]) : [],
        rows: type === "table" ? rows : [],
        rowHints: type === "table" ? (Array.isArray(f.rowHints) ? f.rowHints.slice(0, rows.length).map((x) => str(x, 200)) : []) : [],
        instructions: str(f.instructions, 1000),
      };
    });
    return {
      id: unique(s.id, `s${si + 1}`),
      letter: str(s.letter, 4),
      title: str(s.title, 200),
      caption: str(s.caption, 60),
      note: longStr(s.note, 2000),
      fields,
    };
  });
  return { sections, instructions: longStr(raw.instructions, 20000) };
}

const HEX = /^#[0-9a-f]{6}$/i;
const color = (v: unknown, fallback: string) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (HEX.test(s)) return s.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${[...s.slice(1)].map((c) => c + c).join("")}`.toUpperCase();
  return fallback;
};

/** Logos are kept inside the template, so they must stay small. */
export const LOGO_MAX_CHARS = 400_000;

export function cleanTheme(input: unknown, base: FormTheme = DEFAULT_THEME): FormTheme {
  const t = (input ?? {}) as Record<string, unknown>;
  const logo = typeof t.logo === "string" ? t.logo : base.logo;
  const safeLogo = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(logo) && logo.length <= LOGO_MAX_CHARS ? logo : "";
  const font = (typeof t.font === "string" && t.font in FONTS ? t.font : base.font) as FontKey;
  const n = Number(t.logoHeight);
  return {
    primary: color(t.primary, base.primary),
    accent: color(t.accent, base.accent),
    onPrimary: color(t.onPrimary, base.onPrimary),
    page: color(t.page, base.page),
    surface: color(t.surface, base.surface),
    ink: color(t.ink, base.ink),
    muted: color(t.muted, base.muted),
    font,
    logo: safeLogo,
    logoHeight: Number.isFinite(n) ? Math.min(160, Math.max(20, Math.round(n))) : base.logoHeight,
    eyebrow: str(t.eyebrow ?? base.eyebrow, 120),
    title: str(t.title ?? base.title, 200),
    subtitle: str(t.subtitle ?? base.subtitle, 300),
    footer: str(t.footer ?? base.footer, 300),
    // A </style> inside would end the style tag early and let markup in.
    css: (typeof t.css === "string" ? t.css : base.css).replace(/<\/?style/gi, "").slice(0, 20000),
  };
}

/** One field's answer cut to the field's shape: options it really has, table columns, list length. */
export function cleanAnswer(field: FormField, a: Partial<Answer> | undefined): Answer {
  if (!a) return { ...EMPTY_ANSWER };
  const text = longStr(a.text, field.type === "longtext" ? 4000 : 600);
  let selected: string[] = [];
  if (field.type === "choice" || field.type === "multi") {
    const allowed = new Set([...field.options, ...(field.allowOther ? ["אחר"] : [])]);
    selected = [...new Set(strList(a.selected, 30, 120))].filter((x) => allowed.has(x));
    if (field.type === "choice") selected = selected.slice(0, 1);
  }
  let table: string[][] = [];
  if (field.type === "table") {
    const cols = field.columns.length;
    const rawRows = Array.isArray(a.table) ? a.table : [];
    const n = field.rows.length ? field.rows.length : Math.min(rawRows.length, 60);
    table = Array.from({ length: n }, (_, i) => {
      const r = Array.isArray(rawRows[i]) ? rawRows[i] : [];
      return Array.from({ length: cols }, (_, c) => {
        const v = str(r[c], 400);
        const opts = field.columns[c].options;
        return opts.length && v && !opts.includes(v) ? "" : v;
      });
    });
    if (!table.some((r) => r.some(Boolean))) table = [];
  }
  return {
    text: field.type === "table" || field.type === "list" ? "" : text,
    selected,
    detail: field.detailLabel || field.type === "choice" || field.type === "multi" ? str(a.detail, 600) : "",
    table,
    items: field.type === "list" ? strList(a.items, 40, 400) : [],
    inferred: !!a.inferred,
  };
}

/** Values cut to the form: unknown field ids dropped, every answer in its field's shape, empty answers left out. */
export function cleanValues(spec: FormSpec, values: unknown): FormValues {
  const v = (values ?? {}) as Record<string, Partial<Answer>>;
  const out: FormValues = {};
  for (const s of spec.sections) {
    for (const f of s.fields) {
      if (!v[f.id]) continue;
      const a = cleanAnswer(f, v[f.id]);
      if (a.text || a.selected.length || a.detail || a.table.length || a.items.length) out[f.id] = a;
    }
  }
  return out;
}

/** Applies the AI's changes on top of the current values. */
export function applyChanges(spec: FormSpec, current: FormValues | null, changes: z.infer<typeof AnswerChangeSchema>[]): FormValues {
  const next: FormValues = { ...(current ?? {}) };
  const byId = new Map(spec.sections.flatMap((s) => s.fields).map((f) => [f.id, f]));
  for (const c of changes) {
    const field = byId.get(c.fieldId);
    if (!field) continue;
    const { fieldId: _id, ...answer } = c;
    next[field.id] = answer;
  }
  return cleanValues(spec, next);
}

export function themeFromGenerated(g: Generated): FormTheme {
  return cleanTheme({ ...g.colors, eyebrow: g.eyebrow, title: g.title, subtitle: g.subtitle, footer: g.footer, font: "heebo", logo: "", css: "" });
}

/** Static check that the template can be filled: at least one field. */
export function specProblems(spec: FormSpec): string[] {
  const out: string[] = [];
  if (!spec.sections.some((s) => s.fields.length)) out.push("אין בטופס אף שדה למילוי");
  for (const s of spec.sections) {
    for (const f of s.fields) {
      if (!f.label) out.push(`יש שדה בלי שם בחלק "${s.title}"`);
      if ((f.type === "choice" || f.type === "multi") && !f.options.length && !f.allowOther) out.push(`לשדה "${f.label}" אין אפשרויות לסימון`);
    }
  }
  return out;
}

export { GenSectionSchema };
