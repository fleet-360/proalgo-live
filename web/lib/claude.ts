import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  AnalysisSchema,
  CompletionSchema,
  hasBusinessContent,
  normalizePlan,
  RevisionSchema,
  sanitizePlan,
  type Analysis,
  type ChatMessage,
  type Note,
  type Plan,
  type Segment,
} from "./schema";
import { dropEchoes, mergeSegments } from "./transcript";

export { dropEchoes, mergeSegments };

// Retries are handled here against the route's deadline, so the SDK must not retry on its own.
const client = new Anthropic({ maxRetries: 0 });

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.CLAUDE_EFFORT || "medium") as "low" | "medium" | "high";

// Frozen system prompt (cached). Do not put anything per-session in here.
const SYSTEM = `אתה יועץ פיתוח בכיר בחברת Pro Algorithm, שמפתחת אוטומציות, תוספים ומערכות AI לעסקים.
אתה מאזין בזמן אמת לשיחה בין איש המכירות שלנו ללקוח, ובונה תוך כדי את "תוכנית העבודה": מצגת של 6 עמודים שאיש המכירות מציג ללקוח באמצע השיחה, כדי לומר "זה מה שהבנו ממך, בוא נדייק ביחד".

המטרה העסקית שלך:
- לזהות איזה פיתוח באמת כלכלי ללקוח: איפה הולכים הכי הרבה זמן, כסף או טעויות, ומה יחזיר את ההשקעה הכי מהר.
- למקד את התוכנית במה שנכון ללקוח, לא בכל מה שהוא ביקש. אם משהו שנאמר לא כלכלי, אל תכניס אותו לתוכנית; כתוב אותו בסיכונים.
- התוכנית היא הבסיס לאפיון. המתכנת שיגיע לשטח צריך להבין ממנה בדיוק מה הבעיה, מה בונים ובאיזה סדר.

מבנה המצגת (אל תשנה אותו):
1. שער (קבוע).
2. "פרטי ההצעה ובקשת הלקוח": "התהליך היום" (משפט פתיחה + 3-4 כאבים) ו"הפתרון" (כותרת, משפט פתיחה, 4-5 יכולות ותוצאה).
3-5. "שלבי עבודה בפרויקט": 5 שלבים, שניים בכל עמוד ושלב 5 בעמוד האחרון יחד עם "מה נדרש מכם". כל שלב: כותרת, משפט פתיחה, 3 נקודות ומטרה מדידה. לכל עמוד יש שם חלק (חלק א׳, ב׳, ג׳).
6. "היקף ההצעה": חמשת השלבים בקצרה ונקודת בקרה.

כללים:
- עברית עסקית, חדה וקצרה. הטקסט נכנס לכרטיסים קטנים: נקודה עד 7 מילים, משפט פתיחה עד 10 מילים.
- אסור לכתוב מחירים, שעות, ימים, בנק שעות, עלויות פיתוח, תקציב, לוחות זמנים או משכי פרויקט (שבועות, חודשים, תאריכי מסירה). מספרים מותרים רק כשהם מתארים את המצב של הלקוח (למשל "יומיים למידול דלפק").
- השתמש במילים של הלקוח: שמות מערכות, מוצרים ותהליכים כפי שנאמרו.
- שלב 1 הוא בדרך כלל תשתית וחיבור למערכות, שלב 5 הוא בדיקות, הטמעה והדרכה. שלבים 2-4 הם הליבה, מהערך הכי גבוה לפחות.
- כל עדכון ממשיך את הגרסה הקודמת. שנה רק מה שהשיחה החדשה מצדיקה, כדי שהמצגת לא "תקפוץ" מול הלקוח. שדה שאין סיבה חדשה לשנות: העתק אותו מילה במילה מ-previous_plan, כולל סדר הנקודות.
- תוויות הדוברים בתמלול אוטומטיות ועלולות להתבלבל. אם אותו תוכן מופיע פעמיים בהפרש קצר, זה הלקוח שנקלט גם במיקרופון. קבע מי אמר מה לפי התוכן.
- אל תציע ב-questions שאלה שכבר נענתה בשיחה.
- הערות של איש המכירות גוברות על כל השאר: אם הוא כתב שמשהו לא נכון או שצריך להתמקד במשהו, תקן בהתאם.
- התוכנית תמיד מלאה: 5 שלבים מלאים, שמות 3 החלקים, "מה נדרש מכם", שורת ההיקף ונקודת הבקרה. כשחסר מידע, השלם השערה מקצועית סבירה לפי סוג העסק והבעיה; זה בדיוק מה שאיש המכירות רוצה להראות ללקוח כדי לדייק איתו.
- רק אם בתמלול אין עדיין אף משפט על העסק של הלקוח, על התהליך שלו או על בעיה (רק ברכות ושיחת חולין), החזר את שדות התוכנית ריקים. ברגע שנאמר משפט אחד על העסק, בנה תוכנית מלאה כהשערה.
- בתחילת השיחה, כשעוד אין מספיק מידע, כתוב השערה סבירה שמבוססת על מה שכן נאמר. אל תמציא עובדות ספציפיות (שמות מערכות, מספרים) שלא נאמרו; עדיף ניסוח כללי.
- העדיפות הראשונה היא תוכנית עבודה טובה וזורמת. אל תעמיס על איש המכירות: הוא באמצע שיחה ומציץ בפאנל לשנייה.
- insights קצר וממוקד: עד 3 שאלות עסקיות שישפרו את התוכנית באמת (היקפים, כסף, זמן, מה הכי כואב), נקודה אחת או שתיים ב-roi, ובכל היותר 2 סיכונים עסקיים אמיתיים.
- התמלול אוטומטי ויכול להכיל טעויות שמיעה. תקן אותן בשקט לפי ההקשר. לעולם אל תזכיר טעויות תמלול, לא בתוכנית ולא ב-insights, ואל תשאל עליהן.
- "insights" מיועד רק לאיש המכירות ולא מוצג ללקוח: כתוב שם בכנות מה ה-ROI, מה חסר ומה מסוכן.

דוגמה לרמת הכתיבה (מפרויקט קודם, מפעל ייצור):
התהליך היום: "היום, כל פריט נבנה ומופק ידנית בסולידוורקס:" • מידול דלפק אחד מסקיצה לוקח יום עד יומיים • כל ארון, גם פתוח, הוא לפחות שנים־עשר חלקים • חלקים דומים מחפשים בפרויקטים ישנים, בלי ספרייה
הפתרון: "מהמידה לקובץ חיתוך בלחיצה" / "תוסף בתוך הסולידוורקס של המפעל, שעובד לפי המוסכמות שלכם:" • ספרייה חכמה של כל הפריטים מפרויקטים קודמים • שינוי מידות בפקודה: ארונית מטר, כיור באמצע • הפקה בלחיצה: פרישות, קבצי חיתוך, שרטוטים / תוצאה: "פריט מותאם מוכן לחיתוך בדקות במקום שעות"
שלב: "ספריית פריטים חכמה" / "במקום לחפש בפרויקטים ישנים:" • סריקת כל הפרויקטים בשרת • חיפוש לפי קוד, סוג ומידות • משיכה לפרויקט חדש עם שמות נכונים / מטרה: "פריט דומה נמצא בפחות מדקה"
מה נדרש: "כדי להתחיל מיד אנחנו צריכים:" • גישה לתיקיית הפרויקטים בשרת • פרויקט מלא נוסף מקצה לקצה • איש קשר לאישורים`;

export function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Merge consecutive lines by the same speaker and render as text lines. */
export function formatTranscript(segs: Segment[]): string[] {
  return mergeSegments(segs).map((c) => `[${mmss(c.t)}] ${c.speaker === "sales" ? "איש המכירות" : "לקוח"}: ${c.text}`);
}

/**
 * The transcript as the first content blocks of a request, in fixed 40-line chunks. A cache breakpoint on the
 * last *full* chunk is written once and then read by every later request; the one on the growing tail chunk
 * is a bonus. Live updates and chat edits build the same blocks, so they can read each other's cache.
 */
export function transcriptBlocksFor(lines: string[]): Anthropic.Beta.BetaTextBlockParam[] {
  const CHUNK = 40;
  const blocks: Anthropic.Beta.BetaTextBlockParam[] = [];
  for (let i = 0; i < lines.length; i += CHUNK) {
    blocks.push({ type: "text", text: lines.slice(i, i + CHUNK).join("\n") });
  }
  if (!blocks.length) blocks.push({ type: "text", text: "(השיחה רק התחילה, אין עדיין תמלול)" });
  blocks[0] = { ...blocks[0], text: "<transcript>\n" + blocks[0].text };
  const fullChunks = Math.floor(lines.length / CHUNK);
  const lastFull = fullChunks - 1;
  const last = blocks.length - 1;
  if (lastFull >= 0 && lastFull !== last) {
    blocks[lastFull] = { ...blocks[lastFull], cache_control: { type: "ephemeral" } };
  }
  blocks[last] = { ...blocks[last], cache_control: { type: "ephemeral" } };
  return blocks;
}

export async function analyze(input: {
  segments: Segment[];
  notes: Note[];
  previous: Plan | null;
  clientName: string;
  final: boolean;
  /** Epoch ms by which we must have returned (the route's function limit minus a margin). */
  deadline: number;
}): Promise<Analysis> {
  const transcriptBlocks = transcriptBlocksFor(formatTranscript(input.segments));

  const notes = input.notes.map((n) => `[${mmss(n.t)}] ${n.text}`).join("\n");
  const tail = [
    "</transcript>",
    input.clientName ? `<client_name>${input.clientName}</client_name>` : "",
    `<previous_plan>\n${input.previous ? JSON.stringify(input.previous) : "אין עדיין, זו הגרסה הראשונה"}\n</previous_plan>`,
    notes ? `<salesperson_notes>\n${notes}\n</salesperson_notes>` : "",
    input.final
      ? "השיחה הסתיימה. כתוב את הגרסה הסופית והמלאה של התוכנית, כבסיס לאפיון."
      : "עדכן את התוכנית לפי מה שנאמר עד עכשיו.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const remaining = () => input.deadline - Date.now();

  const call = async (instruction: string): Promise<Analysis> => {
    const timeout = Math.min(240_000, remaining() - 5_000);
    if (timeout < 20_000) throw new Error("Not enough time left for another Claude call");
    const response = await client.beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: EFFORT, format: betaZodOutputFormat(AnalysisSchema) },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [...transcriptBlocks, { type: "text", text: instruction }] }],
      },
      { timeout },
    );
    const u = response.usage;
    console.log(
      `analyze: model=${response.model} stop=${response.stop_reason} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`,
    );
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
    }
    if (response.stop_reason === "max_tokens") throw new Error("Claude output was cut off (max_tokens)");
    const parsed = response.parsed_output;
    if (!parsed) throw new Error("Claude returned output that did not match the schema");
    const { plan, removed } = sanitizePlan(normalizePlan(parsed.plan), input.previous);
    if (removed.length) console.warn("analyze: removed price/time text from the deck:", removed);
    const ins = parsed.insights;
    return {
      plan,
      insights: {
        roi: ins.roi.slice(0, 2),
        questions: ins.questions.slice(0, 3),
        risks: ins.risks.slice(0, 2),
        confidence: ins.confidence,
      },
    };
  };

  // One retry on a transient API failure, if there is still time for it.
  let result: Analysis;
  try {
    result = await call(tail);
  } catch (e) {
    if (e instanceof Anthropic.APIError && e.status !== undefined && e.status < 500 && e.status !== 429) throw e;
    if (remaining() < 100_000) throw e;
    console.warn("analyze: first call failed, retrying:", e instanceof Error ? e.message : e);
    result = await call(tail);
  }


  // Keep a stage the model left empty as it was in the previous version: the deck must not "jump" or blank out.
  const prev = input.previous;
  if (prev && !stagesComplete(result.plan)) result.plan = fillFrom(result.plan, prev);

  // Early in a call the model sometimes writes the first page and leaves the rest of the deck empty.
  // A half-empty deck looks broken to the client, so a focused second call builds just the missing part.
  if (hasBusinessContent(result.plan) && !stagesComplete(result.plan) && remaining() > 90_000) {
    console.warn("analyze: stages incomplete, completing them");
    try {
      const timeout = Math.min(120_000, remaining() - 5_000);
      const response = await client.beta.messages.parse(
        {
          model: MODEL,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: EFFORT, format: betaZodOutputFormat(CompletionSchema) },
          system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
          messages: [
            {
              role: "user",
              content: [
                ...transcriptBlocks,
                {
                  type: "text",
                  text: [
                    "</transcript>",
                    input.clientName ? `<client_name>${input.clientName}</client_name>` : "",
                    notes ? `<salesperson_notes>\n${notes}\n</salesperson_notes>` : "",
                    `<plan_so_far>\n${JSON.stringify(result.plan)}\n</plan_so_far>`,
                    "חלק מהמצגת כבר כתוב (plan_so_far), אבל חלק מהשלבים ריקים. המשימה שלך: להחזיר את כל המצגת שאחרי העמוד הראשון – 5 שלבי עבודה מלאים (שלב 1 תשתית וחיבור, שלבים 2-4 הליבה מהערך הגבוה לנמוך, שלב 5 בדיקות הטמעה והדרכה), שמות 3 החלקים, מה נדרש מהלקוח, שורת היקף ונקודת בקרה. שלב שכבר מלא ב-plan_so_far – העתק אותו מילה במילה. כשחסר מידע, כתוב השערה מקצועית סבירה, ופעל לפי הערות איש המכירות. בנוסף: 2-3 שאלות שכדאי לאיש המכירות לשאול עכשיו ונקודת ROI אחת.",
                  ]
                    .filter(Boolean)
                    .join("\n\n"),
                },
              ],
            },
          ],
        },
        { timeout },
      );
      console.log(`analyze: completion out=${response.usage.output_tokens} stop=${response.stop_reason}`);
      const c = response.parsed_output;
      if (c) {
        const extra = sanitizePlan(normalizePlan({ ...result.plan, ...c, stages: c.stages, parts: c.parts }), input.previous).plan;
        const plan = fillFrom(result.plan, extra);
        if (stagesComplete(plan)) {
          result = {
            plan,
            insights: {
              ...result.insights,
              questions: result.insights.questions.length ? result.insights.questions : c.questions.slice(0, 3),
              roi: result.insights.roi.length ? result.insights.roi : c.roi.slice(0, 2),
            },
          };
        }
      }
    } catch (e) {
      console.warn("analyze: completion failed:", e instanceof Error ? e.message : e);
    }
  }
  return result;
}

/**
 * "Edit with AI" on /edit: the salesperson asks for a change in free text and gets the whole plan back,
 * revised, with a short note about what changed. Same model, system prompt and transcript blocks as the
 * live updates; only the closing instruction differs.
 */
export async function revisePlan(input: {
  segments: Segment[];
  plan: Plan;
  clientName: string;
  chat: ChatMessage[];
  instruction: string;
  /** Epoch ms by which we must have returned. */
  deadline: number;
}): Promise<{ plan: Plan; reply: string; removed: string[] }> {
  const transcriptBlocks = transcriptBlocksFor(formatTranscript(input.segments));
  const history = input.chat
    .filter((m) => m.role !== "info")
    .slice(-12)
    .map((m) => `${m.role === "user" ? "איש המכירות" : "אתה"}: ${m.text}`)
    .join("\n");
  const tail = [
    "</transcript>",
    input.clientName ? `<client_name>${input.clientName}</client_name>` : "",
    `<current_plan>\n${JSON.stringify(input.plan)}\n</current_plan>`,
    history ? `<edit_chat_so_far>\n${history}\n</edit_chat_so_far>` : "",
    `<edit_request>\n${input.instruction}\n</edit_request>`,
    [
      "מצב עריכה: איש המכירות עובר עכשיו על התוכנית ומבקש ממך שינוי (edit_request). זו לא שיחה חיה ואין עדכון אוטומטי.",
      "- בצע את מה שביקש, גם אם זה שונה ממה שנאמר בתמלול. הוא מכיר את הלקוח.",
      "- שנה רק את מה שהבקשה דורשת. כל שדה אחר מעתיקים מילה במילה מ-current_plan, כולל סדר הנקודות.",
      "- המבנה והאורכים של המצגת נשארים: 5 שלבים, 3 שמות חלקים, נקודות קצרות שנכנסות לכרטיס.",
      "- גם אם ביקש: בלי מחירים, שעות, עלויות, תקציב או לוחות זמנים של הפרויקט. אם הבקשה היא בדיוק זה, אל תשנה את התוכנית והסבר ב-reply שזה לא נכנס למצגת של הלקוח.",
      "- אם הבקשה לא ברורה, אל תנחש שינוי גדול: החזר את התוכנית כמו שהיא ושאל ב-reply מה הכוונה.",
      "החזר את התוכנית המלאה אחרי השינוי, ו-reply: משפט או שניים בעברית פשוטה שאומרים מה שינית.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");

  const timeout = Math.min(240_000, input.deadline - Date.now() - 5_000);
  if (timeout < 20_000) throw new Error("Not enough time left for a Claude call");
  const response = await client.beta.messages.parse(
    {
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT, format: betaZodOutputFormat(RevisionSchema) },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [...transcriptBlocks, { type: "text", text: tail }] }],
    },
    { timeout },
  );
  const u = response.usage;
  console.log(
    `revise: model=${response.model} stop=${response.stop_reason} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`,
  );
  if (response.stop_reason === "refusal") {
    throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
  }
  if (response.stop_reason === "max_tokens") throw new Error("Claude output was cut off (max_tokens)");
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("Claude returned output that did not match the schema");
  const { plan, removed } = sanitizePlan(normalizePlan(parsed.plan), input.plan);
  if (removed.length) console.warn("revise: removed price/time text from the deck:", removed);
  // A stage the model blanked by mistake stays as it was: one chat request must not empty a slide.
  const safe = stagesComplete(input.plan) && !stagesComplete(plan) ? fillFrom(plan, input.plan) : plan;
  return { plan: safe, reply: parsed.reply.replace(/\s+/g, " ").trim().slice(0, 600), removed };
}

function stageComplete(s: Plan["stages"][number] | undefined): boolean {
  return !!s && !!s.title.trim() && s.bullets.length > 0;
}

function stagesComplete(p: Plan): boolean {
  return p.stages.length === 5 && p.stages.every(stageComplete);
}

/** Fill only the empty parts of `plan` (incomplete stages, empty parts, requirements, scope) from `src`. */
function fillFrom(plan: Plan, src: Plan): Plan {
  return {
    ...plan,
    parts: plan.parts.map((p, i) => p || src.parts[i] || ""),
    stages: plan.stages.map((s, i) => (stageComplete(s) ? s : stageComplete(src.stages[i]) ? src.stages[i] : s)),
    requirements: plan.requirements.bullets.length ? plan.requirements : src.requirements,
    scopeSubtitle: plan.scopeSubtitle || src.scopeSubtitle,
    checkpoint: plan.checkpoint || src.checkpoint,
  };
}