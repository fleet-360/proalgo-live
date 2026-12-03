import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { formatTranscript, mmss, transcriptBlocksFor } from "./claude";
import {
  applyChanges,
  cleanSpec,
  FillSchema,
  FormRevisionSchema,
  GenerateSchema,
  SpecRevisionSchema,
  type Generated,
} from "./form-schema";
import type { FormField, FormSpec, FormValues } from "./form-types";
import type { ChatMessage, Insights, Note, Segment } from "./schema";

/*
 * The AI for organizations' own forms:
 *  - generateTemplate: reads the organization's document and writes the form and the instructions for the AI
 *    that will fill it ("generate instructions for the AI").
 *  - fillForm: the live update during a call, the form counterpart of analyze() in claude.ts.
 *  - reviseForm: "edit with AI" on a filled form.
 *  - reviseSpec: "change the form with AI" in the forms manager.
 */

const client = new Anthropic({ maxRetries: 0 });
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.CLAUDE_EFFORT || "medium") as "low" | "medium" | "high";

// Frozen (cached). Nothing per organization or per call in here: that goes in the second system block.
const FILL_SYSTEM = `אתה מאזין בזמן אמת לשיחה בין נציג של ארגון (איש מכירות, מהנדס, מתאם פרויקטים) לבין לקוח, וממלא תוך כדי את הטופס של הארגון.
הטופס מוצג ללקוח בקישור שמתעדכן לבד, כדי לומר לו "זה מה שהבנו ממך, בוא נדייק ביחד". בסוף השיחה הטופס עובר לצוות של הארגון ומשמש אותם בעבודה.

איך ממלאים:
- מלא רק מה שנאמר בשיחה או שנובע ממנה בבירור. שדה שלא דיברו עליו נשאר ריק. אל תמציא שמות, מספרים, טלפונים, כתובות או מידות.
- כשאתה מסיק משהו סביר שלא נאמר במפורש (למשל ייעוד "מגורים" כשהלקוח מתאר בניין דירות), מלא וסמן inferred=true. הטופס יסמן את זה לבדיקה.
- choice/multi: ב-selected רק אפשרויות מתוך options בדיוק כפי שהן כתובות. תשובה שלא מתאימה לאף אפשרות ובשדה יש allowOther: selected=["אחר"] ו-text עם התשובה.
- unit: היחידה כבר מודפסת ליד השדה. כתוב רק את המספר או הערך.
- detailLabel: הקו שליד התשובה (פירוט, מועד, עובי). מלא אותו כשנאמר משהו רלוונטי.
- table עם rows קבועות: החזר מערך שורות באורך rows ובאותו סדר; שורה שלא ידוע עליה כלום: תאים ריקים. עמודה עם options: כל תא הוא אחת מהאפשרויות או ריק.
- list: פריט לכל דבר, קצר.
- כתיבה קצרה ועניינית, במילים של הלקוח. שמות, מספרים ויחידות בדיוק כפי שנאמרו.
- כל עדכון ממשיך את current_values. ב-changes מחזירים רק שדה שיש עליו מידע חדש או תיקון, ואז את התשובה המלאה שלו (לא רק את התוספת). שדה שלא השתנה לא מחזירים, כדי שהטופס לא "יקפוץ" מול הלקוח. כדי לרוקן שדה שהתברר כשגוי, מחזירים אותו ריק.
- הלקוח עשוי לתקן את עצמו: הגרסה האחרונה של מה שנאמר קובעת.
- תוויות הדוברים בתמלול אוטומטיות ועלולות להתבלבל. אם אותו תוכן מופיע פעמיים בהפרש קצר, זה הלקוח שנקלט גם במיקרופון. קבע מי אמר מה לפי התוכן.
- הערות הנציג (salesperson_notes) הן מידע ותיקונים שהנציג כתב בעצמו במהלך השיחה. מלא לפיהן את השדות המתאימים (למשל "היזם הוא X" → שורת היזם בטבלת אנשי הקשר), והן גוברות על כל השאר.
- התמלול אוטומטי ויכול להכיל טעויות שמיעה. תקן אותן בשקט לפי ההקשר, במיוחד מונחים מקצועיים. לעולם אל תזכיר טעויות תמלול, לא בטופס ולא ב-insights.
- clientName: שם הלקוח, החברה או הפרויקט, כפי שיופיע בכותרת הקישור.
- insights מיועד רק לנציג ולא מוצג ללקוח: עד 3 שאלות קצרות שימלאו את השדות החשובים שעוד ריקים (לא שאלות שכבר נענו), ועד 2 דברים שנאמרו בצורה לא ברורה או סותרת. הנציג באמצע שיחה ומציץ לשנייה: קצר.
- ההנחיות של הארגון (organization_instructions) וההנחיות לכל שדה גוברות על הכללים כאן כשיש סתירה, חוץ מהאיסור להמציא.`;

/** The organization's form as the second, per-form cached system block. */
function formBlock(name: string, spec: FormSpec): string {
  const describe = (f: FormField) => {
    const bits = [`[${f.id}] ${f.label} — ${f.type}`];
    if (f.options.length) bits.push(`options: ${f.options.join(" | ")}`);
    if (f.allowOther) bits.push("allowOther");
    if (f.detailLabel) bits.push(`detailLabel: ${f.detailLabel}${f.detailUnit ? ` (${f.detailUnit})` : ""}`);
    if (f.unit) bits.push(`unit: ${f.unit}`);
    if (f.hint) bits.push(`הערה בטופס: ${f.hint}`);
    if (f.type === "table") {
      bits.push(`columns: ${f.columns.map((c) => (c.options.length ? `${c.label} (${c.options.join("/")})` : c.label || "ערך")).join(" | ")}`);
      bits.push(f.rows.length ? `rows: ${f.rows.join(" | ")}` : "rows: חופשיות");
    }
    if (f.instructions) bits.push(`איך למלא: ${f.instructions}`);
    return "  " + bits.join(" · ");
  };
  const sections = spec.sections
    .map((s) => [`${s.letter ? s.letter + ". " : ""}${s.title}${s.note ? ` (${s.note})` : ""}`, ...s.fields.map(describe)].join("\n"))
    .join("\n\n");
  return [
    `<form_name>${name}</form_name>`,
    `<organization_instructions>\n${spec.instructions || "(אין הנחיות מיוחדות)"}\n</organization_instructions>`,
    `<form_fields>\n${sections}\n</form_fields>`,
  ].join("\n\n");
}

function systemFor(name: string, spec: FormSpec): Anthropic.Beta.BetaTextBlockParam[] {
  return [
    { type: "text", text: FILL_SYSTEM, cache_control: { type: "ephemeral" } },
    { type: "text", text: formBlock(name, spec), cache_control: { type: "ephemeral" } },
  ];
}

async function parse<S extends z.ZodType>(
  label: string,
  schema: S,
  params: { system: Anthropic.Beta.BetaTextBlockParam[]; content: Anthropic.Beta.BetaContentBlockParam[]; maxTokens: number; effort?: typeof EFFORT },
  deadline: number,
): Promise<z.infer<S>> {
  const timeout = Math.min(250_000, deadline - Date.now() - 5_000);
  if (timeout < 20_000) throw new Error("Not enough time left for a Claude call");
  const response = await client.beta.messages.parse(
    {
      model: MODEL,
      max_tokens: params.maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: params.effort ?? EFFORT, format: betaZodOutputFormat(schema) },
      system: params.system,
      messages: [{ role: "user", content: params.content }],
    },
    { timeout },
  );
  const u = response.usage;
  console.log(
    `${label}: model=${response.model} stop=${response.stop_reason} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`,
  );
  if (response.stop_reason === "refusal") throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
  if (response.stop_reason === "max_tokens") throw new Error("Claude output was cut off (max_tokens)");
  if (!response.parsed_output) throw new Error("Claude returned output that did not match the schema");
  return response.parsed_output as z.infer<S>;
}

/** Only the filled answers, keyed by field id: what "current_values" shows the model. */
const valuesText = (values: FormValues | null) => (values && Object.keys(values).length ? JSON.stringify(values) : "אין עדיין, זו הגרסה הראשונה");

export async function fillForm(input: {
  name: string;
  spec: FormSpec;
  segments: Segment[];
  notes: Note[];
  previous: FormValues | null;
  clientName: string;
  final: boolean;
  deadline: number;
}): Promise<{ values: FormValues; clientName: string; insights: Insights }> {
  const notes = input.notes.map((n) => `[${mmss(n.t)}] ${n.text}`).join("\n");
  const tail = [
    "</transcript>",
    input.clientName ? `<client_name>${input.clientName}</client_name>` : "",
    `<current_values>\n${valuesText(input.previous)}\n</current_values>`,
    notes ? `<salesperson_notes>\n${notes}\n</salesperson_notes>` : "",
    input.final
      ? "השיחה הסתיימה. עבור על כל השיחה והשלם כל שדה שנאמר עליו משהו ועוד לא מולא, ותקן מה שהתברר אחרת."
      : "עדכן את הטופס לפי מה שנאמר עד עכשיו.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const content = [...transcriptBlocksFor(formatTranscript(input.segments)), { type: "text" as const, text: tail }];
  const call = () => parse("fill", FillSchema, { system: systemFor(input.name, input.spec), content, maxTokens: 16000 }, input.deadline);
  let out: z.infer<typeof FillSchema>;
  try {
    out = await call();
  } catch (e) {
    if (e instanceof Anthropic.APIError && e.status !== undefined && e.status < 500 && e.status !== 429) throw e;
    if (input.deadline - Date.now() < 100_000) throw e;
    console.warn("fill: first call failed, retrying:", e instanceof Error ? e.message : e);
    out = await call();
  }
  return {
    values: applyChanges(input.spec, input.previous, out.changes),
    clientName: out.clientName.replace(/\s+/g, " ").trim().slice(0, 120),
    insights: { roi: [], questions: out.insights.questions.slice(0, 3), risks: out.insights.risks.slice(0, 2), confidence: out.insights.confidence },
  };
}

export async function reviseForm(input: {
  name: string;
  spec: FormSpec;
  segments: Segment[];
  values: FormValues | null;
  clientName: string;
  chat: ChatMessage[];
  instruction: string;
  deadline: number;
}): Promise<{ values: FormValues; clientName: string; reply: string }> {
  const history = input.chat
    .filter((m) => m.role !== "info")
    .slice(-12)
    .map((m) => `${m.role === "user" ? "הנציג" : "אתה"}: ${m.text}`)
    .join("\n");
  const tail = [
    "</transcript>",
    input.clientName ? `<client_name>${input.clientName}</client_name>` : "",
    `<current_values>\n${valuesText(input.values)}\n</current_values>`,
    history ? `<edit_chat_so_far>\n${history}\n</edit_chat_so_far>` : "",
    `<edit_request>\n${input.instruction}\n</edit_request>`,
    [
      "מצב עריכה: הנציג עובר עכשיו על הטופס ומבקש שינוי (edit_request). זו לא שיחה חיה.",
      "- בצע את מה שביקש, גם אם זה שונה ממה שנאמר בתמלול. הוא מכיר את הלקוח.",
      "- ב-changes רק השדות שהבקשה משנה, כל אחד עם התשובה המלאה שלו אחרי השינוי.",
      "- אם הבקשה לא ברורה, אל תנחש: אל תחזיר שינויים, ושאל ב-reply מה הכוונה.",
      "reply: משפט או שניים בעברית פשוטה שאומרים מה שינית.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
  const content = [...transcriptBlocksFor(formatTranscript(input.segments)), { type: "text" as const, text: tail }];
  const out = await parse("revise-form", FormRevisionSchema, { system: systemFor(input.name, input.spec), content, maxTokens: 16000 }, input.deadline);
  return {
    values: applyChanges(input.spec, input.values, out.changes),
    clientName: (out.clientName || input.clientName).replace(/\s+/g, " ").trim().slice(0, 120),
    reply: out.reply.replace(/\s+/g, " ").trim().slice(0, 600),
  };
}

// ---------------------------------------------------------------------------------------------------
// "Generate instructions for the AI" from the organization's document
// ---------------------------------------------------------------------------------------------------

const GEN_SYSTEM = `אתה מקבל מסמך של ארגון: טופס, שאלון אפיון, צ'קליסט או דף פרטים שהארגון ממלא עם הלקוחות שלו בשיחה.
המשימה: להפוך אותו לטופס דיגיטלי שבינה מלאכותית אחרת תמלא בזמן אמת מתוך תמלול של שיחה, ולכתוב לה הנחיות.

1. המבנה: עבור על המסמך מההתחלה עד הסוף ותעתיק כל חלק וכל שדה, באותו סדר ובאותם שמות בדיוק. אל תדלג על שדה ואל תמציא שדות שאין במסמך.
   - תיבות סימון → choice (אפשר לסמן אחת) או multi (סביר לסמן כמה). האפשרויות בדיוק כמו במסמך. "אחר" עם קו → allowOther, ולא כאפשרות.
   - "יש/אין ... פירוט ___", "כן/לא ... מועד ___" → choice עם detailLabel.
   - קו עם יחידה ("___ מטר") → text או number עם unit. הערה קטנה ליד השדה → hint.
   - טבלה עם שורות קבועות (תפקידים, מסמכים) → table עם rows, columns (בלי עמודת שם השורה), ו-rowHints אם יש הערה קבועה לכל שורה. עמודות של סימון אחד מכמה (מצורף/יישלח/אין) → עמודה אחת עם options.
   - תיבת טקסט גדולה (הערות) → longtext. רשימה של נושאים פתוחים שהמסמך מצפה לה → list.
   - טקסט קבוע שלא ממלאים (הסבר, רשימת "פתוח להכרעה" שכבר כתובה) → note של החלק. אם זו רשימת נושאים שאמורה להתמלא מהשיחה, עשה ממנה שדה list והעבר את הנושאים הכתובים ל-instructions שלו.
2. לכל שדה instructions: משפט או שניים איך למלא אותו משיחה – ממה להסיק, איך לכתוב (מספר בלבד, שם מלא, טלפון), ומה לא להניח.
3. instructions של הטופס: הנחיות כלליות ל-AI הממלא, בעברית. מי הארגון ובאיזה תחום (לפי המסמך), מה מטרת הטופס, מי משתתף בשיחה, מונחים מקצועיים שכדאי להכיר כדי לשמוע אותם נכון בתמלול (ואיך הם עלולים להישמע), מה הכי חשוב לדייק, ומה לא להמציא. בלי לחזור על רשימת השדות.
4. העיצוב: הצבעים שבמסמך (hex) ושורות הכותרת והתחתית כפי שהן, כדי שהדף הדיגיטלי ייראה כמו המסמך של הארגון.
אם המשתמש הוסיף הערות על הטופס (user_notes), הן גוברות.`;

export interface SourceFile {
  name: string;
  mediaType: string;
  /** base64 */
  data: string;
}

export function documentBlock(file: SourceFile): Anthropic.Beta.BetaContentBlockParam {
  if (file.mediaType === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data }, title: file.name };
  }
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.mediaType)) {
    return { type: "image", source: { type: "base64", media_type: file.mediaType as "image/png", data: file.data } };
  }
  // Plain text, Markdown, CSV, HTML: as text.
  return { type: "text", text: `<document name="${file.name}">\n${Buffer.from(file.data, "base64").toString("utf8").slice(0, 200_000)}\n</document>` };
}

export async function generateTemplate(input: { file: SourceFile; notes: string; deadline: number }): Promise<Generated> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    documentBlock(input.file),
    {
      type: "text",
      text: [
        input.notes ? `<user_notes>\n${input.notes}\n</user_notes>` : "",
        "הפוך את המסמך לטופס דיגיטלי וכתוב את ההנחיות, לפי ההוראות.",
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];
  return parse("generate", GenerateSchema, { system: [{ type: "text", text: GEN_SYSTEM }], content, maxTokens: 20000, effort: "high" }, input.deadline);
}

export async function reviseSpec(input: { name: string; spec: FormSpec; request: string; deadline: number }): Promise<{ spec: FormSpec; reply: string }> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    {
      type: "text",
      text: [
        `<form_name>${input.name}</form_name>`,
        `<current_form>\n${JSON.stringify(input.spec)}\n</current_form>`,
        `<change_request>\n${input.request}\n</change_request>`,
        "שנה את הטופס לפי הבקשה. כל מה שהבקשה לא נוגעת בו נשאר בדיוק כמו שהוא, כולל ה-id של כל חלק ושדה. שדה או חלק חדש: id ריק. החזר את כל החלקים ואת ההנחיות הכלליות (instructions) אחרי השינוי, ו-reply קצר.",
      ].join("\n\n"),
    },
  ];
  const out = await parse("revise-spec", SpecRevisionSchema, { system: [{ type: "text", text: GEN_SYSTEM }], content, maxTokens: 20000 }, input.deadline);
  return { spec: cleanSpec({ sections: out.sections, instructions: out.instructions }), reply: out.reply.replace(/\s+/g, " ").trim().slice(0, 600) };
}
