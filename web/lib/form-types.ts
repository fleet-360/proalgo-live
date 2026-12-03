/*
 * A form an organization fills during its calls: the structure the AI read from the organization's own
 * document, the instructions for the AI that fills it, and the look of the page its client sees.
 * Plain types and helpers only (no zod), so the pages in the browser can use them too.
 */

export type FieldType = "text" | "longtext" | "number" | "date" | "choice" | "multi" | "table" | "list";

export interface TableColumn {
  label: string;
  /** Non-empty: each cell is one of these (drawn as check boxes). Empty: free text. */
  options: string[];
}

export interface FormField {
  id: string;
  label: string;
  type: FieldType;
  /** choice / multi: the boxes to tick. */
  options: string[];
  /** choice / multi: an extra "אחר" box with a line to write on. */
  allowOther: boolean;
  /** A line written next to the answer, e.g. "פירוט", "מועד", "עובי". Empty: none. */
  detailLabel: string;
  /** Unit after the detail line, e.g. ס"מ. */
  detailUnit: string;
  /** Unit after a text / number answer, e.g. מטר, מ"ר. */
  unit: string;
  /** Small grey note printed with the field, e.g. "לפי הלקוח או האדריכל". */
  hint: string;
  /** table: the columns, and fixed row labels (empty: rows are added as they come up). */
  columns: TableColumn[];
  rows: string[];
  /** table: a grey note per fixed row, e.g. "DWG, DXF או PDF וקטורי". */
  rowHints: string[];
  /** How the AI should fill this field from a conversation. */
  instructions: string;
}

export interface FormSection {
  id: string;
  /** "A", "B"... or "1", "2"; empty for none. */
  letter: string;
  title: string;
  /** Small caption on the other side of the title, e.g. "PROJECT". */
  caption: string;
  /** Static text shown under the title (not filled by the AI). */
  note: string;
  fields: FormField[];
}

export interface FormSpec {
  sections: FormSection[];
  /** The general instructions for the AI that fills the form during a call. */
  instructions: string;
}

export const FONTS = {
  rubik: { label: "Rubik", css: "var(--font-rubik)" },
  heebo: { label: "Heebo", css: "var(--font-heebo)" },
  assistant: { label: "Assistant", css: "var(--font-assistant)" },
  frank: { label: "Frank Ruhl Libre (סריף)", css: "var(--font-frank)" },
  system: { label: "גופן המערכת", css: '"Segoe UI", Arial, sans-serif' },
} as const;
export type FontKey = keyof typeof FONTS;

/** The look of the client's page. Everything here is the organization's to choose. */
export interface FormTheme {
  /** Header band, table headers. */
  primary: string;
  /** Section letters, lines, ticks. */
  accent: string;
  /** Text on the header band. */
  onPrimary: string;
  page: string;
  /** Background of fields and alternating rows. */
  surface: string;
  ink: string;
  muted: string;
  font: FontKey;
  /** data: URL of the logo, or "". */
  logo: string;
  logoHeight: number;
  /** Small spaced line above the title, e.g. "PROJECT QUESTIONNAIRE". */
  eyebrow: string;
  title: string;
  subtitle: string;
  footer: string;
  /** Free CSS for anything the fields above don't cover. Scoped to the page of this form. */
  css: string;
}

export const DEFAULT_THEME: FormTheme = {
  primary: "#0E1A3C",
  accent: "#4F86A8",
  onPrimary: "#FFFFFF",
  page: "#FFFFFF",
  surface: "#F2F6FA",
  ink: "#0E1A3C",
  muted: "#5B7A93",
  font: "heebo",
  logo: "",
  logoHeight: 56,
  eyebrow: "",
  title: "",
  subtitle: "",
  footer: "",
  css: "",
};

/** One filled field. Every key is always there, whatever the field's type. */
export interface Answer {
  /** text / longtext / number / date; for choice the free text of "אחר". */
  text: string;
  /** choice / multi: the ticked options (exact option text). "אחר" when the other box is ticked. */
  selected: string[];
  /** The line next to the answer (detailLabel). */
  detail: string;
  /** table: rows × columns. For fixed rows, row i belongs to rows[i]. */
  table: string[][];
  /** list: one item per line. */
  items: string[];
  /** True when the AI concluded it rather than heard it said: the page marks it for checking. */
  inferred: boolean;
}

export type FormValues = Record<string, Answer>;

export const EMPTY_ANSWER: Answer = { text: "", selected: [], detail: "", table: [], items: [], inferred: false };

export function answerFilled(a: Answer | undefined): boolean {
  if (!a) return false;
  return (
    !!a.text.trim() ||
    a.selected.length > 0 ||
    !!a.detail.trim() ||
    a.items.some((x) => x.trim()) ||
    a.table.some((r) => r.some((c) => c.trim()))
  );
}

export function allFields(spec: FormSpec): FormField[] {
  return spec.sections.flatMap((s) => s.fields);
}

export function progress(spec: FormSpec, values: FormValues | null): { filled: number; total: number } {
  const fields = allFields(spec);
  return { filled: fields.filter((f) => answerFilled(values?.[f.id])).length, total: fields.length };
}

/** A template as the browser and the app see it. */
export interface TemplateInfo {
  id: string;
  name: string;
  kind: "workplan" | "form";
  builtin: boolean;
  isDefault: boolean;
  updatedAt: number;
}
