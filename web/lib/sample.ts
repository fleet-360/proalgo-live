import { DEFAULT_THEME, EMPTY_ANSWER, type FieldType, type FormField, type FormValues } from "./form-types";
import type { Plan, SessionForm } from "./schema";

/** Fictional sample content used by /demo to check the layout. */
export const SAMPLE_PLAN: Plan = {
  clientName: "הובלות לדוגמה",
  currentProcess: {
    intro: "היום, כל הצעת מחיר מחושבת ונבנית ידנית באקסל:",
    bullets: [
      "כשעה עבודה על כל הצעת מחיר",
      "שתי מזכירות עסוקות בזה כל היום",
      "חישוב ידני: מרחק, קומה ומספר פריטים",
      "הצעה מגיעה אחרי יומיים, לקוחות הולכים",
    ],
  },
  solution: {
    title: "מבקשת לקוח להצעת מחיר בדקות",
    intro: "מערכת שקולטת בקשות ומפיקה הצעה לפי התמחור שלכם:",
    bullets: [
      "קליטת בקשות אוטומטית מהוואטסאפ",
      "חישוב מרחק אוטומטי בין מוצא ליעד",
      "תמחור לפי קומה, מרחק ופריטים",
      "זיהוי רהיטים מתמונות הלקוח",
      "הפקת PDF ושליחה אחרי אישור מזכירה",
    ],
    result: "הצעת מחיר נשלחת ללקוח באותו יום, לא אחרי יומיים",
  },
  parts: ["תשתית ומנוע תמחור", "קליטה חכמה וזיהוי פריטים", "בדיקות, הטמעה והדרכה"],
  stages: [
    {
      title: "תשתית וחיבור לערוצי הפניות",
      shortTitle: "תשתית וחיבורים",
      intro: "מחברים את המערכת לאיפה שהלקוחות כבר פונים:",
      bullets: ["חיבור לוואטסאפ העסקי של החברה", "העברת נוסחאות התמחור מהאקסל", "חיבור לשירות חישוב מרחקים"],
      goal: "כל בקשה חדשה נקלטת אוטומטית במערכת",
      summary: "חיבור הוואטסאפ, האקסל וחישוב המרחקים למערכת אחת",
    },
    {
      title: "מנוע תמחור והפקת PDF",
      shortTitle: "מנוע תמחור",
      intro: "במקום חישוב ידני של כל הצעה:",
      bullets: ["חישוב לפי מרחק, קומה ופריטים", "הפקת הצעת PDF בעיצוב שלכם", "מסך אישור מהיר למזכירה"],
      goal: "הצעת מחיר מוכנה לשליחה תוך דקות",
      summary: "תמחור אוטומטי והפקת PDF לפי הכללים הקיימים באקסל",
    },
    {
      title: "קליטת בקשה חכמה בוואטסאפ",
      shortTitle: "קליטה חכמה",
      intro: "הלקוח שולח, המערכת אוספת את כל הפרטים:",
      bullets: ["בקשת כתובת מוצא ויעד", "שאלה על קומה ומעלית", "קבלת תמונות הרהיטים לתיק הבקשה"],
      goal: "כל בקשה נכנסת מלאה, בלי הלוך ושוב",
      summary: "בוט וואטסאפ שאוסף מהלקוח את כל פרטי ההובלה",
    },
    {
      title: "זיהוי רהיטים מתמונות",
      shortTitle: "זיהוי פריטים",
      intro: "במקום לספור פריטים מהתמונות ידנית:",
      bullets: ["זיהוי סוג וכמות רהיטים", "רשימת פריטים מוצעת לאישור", "תיקון מהיר ע״י המזכירה"],
      goal: "רשימת פריטים מוכנה ללא ספירה ידנית",
      summary: "AI שמזהה רהיטים בתמונות ומציע רשימת פריטים לאישור",
    },
    {
      title: "בדיקות, הטמעה והדרכה",
      shortTitle: "הטמעה והדרכה",
      intro: "עולים לאוויר בצורה מבוקרת ובטוחה:",
      bullets: ["השוואה מול הצעות שהוכנו ידנית", "הדרכה לשתי המזכירות", "ליווי צמוד בשבועות הראשונים"],
      goal: "כל ההצעות החדשות יוצאות דרך המערכת",
      summary: "בדיקה מול הצעות אמת, הדרכת המזכירות ועלייה לאוויר",
    },
  ],
  requirements: {
    intro: "כדי להתחיל מיד אנחנו צריכים:",
    bullets: ["קובץ האקסל עם נוסחאות התמחור", "דוגמאות להצעות PDF שנשלחו", "גישה לחשבון הוואטסאפ העסקי", "איש קשר לאישורים"],
  },
  scopeSubtitle: "מערכת אוטומטית להצעות מחיר להובלות, מהוואטסאפ ועד PDF ללקוח",
  checkpoint: "אחרי שלב 02",
};

const field = (id: string, label: string, type: FieldType, extra: Partial<FormField> = {}): FormField => ({
  id, label, type, options: [], allowOther: false, detailLabel: "", detailUnit: "", unit: "", hint: "", columns: [], rows: [], rowHints: [], instructions: "", ...extra,
});

/** A small form for /demo?form=1. */
export const SAMPLE_FORM: SessionForm = {
  templateId: "demo",
  name: "שאלון אפיון",
  spec: {
    instructions: "",
    sections: [
      {
        id: "a", letter: "A", title: "פרטי הפרויקט", caption: "PROJECT", note: "",
        fields: [
          field("name", "שם הפרויקט", "text"),
          field("height", "גובה", "number", { unit: "מטר" }),
          field("kind", "סוג המבנה", "choice", { options: ["מגורים", "משרדים", "מסחר"], allowOther: true }),
        ],
      },
      {
        id: "b", letter: "B", title: "דרישות", caption: "SCOPE", note: "",
        fields: [field("needs", "מה צריך", "multi", { options: ["תכנון", "ייצור", "התקנה"] }), field("notes", "הערות", "longtext")],
      },
    ],
  },
  theme: { ...DEFAULT_THEME, title: "שאלון אפיון", eyebrow: "PROJECT QUESTIONNAIRE" },
};

export const SAMPLE_VALUES: FormValues = {
  name: { ...EMPTY_ANSWER, text: "בניין לדוגמה" },
  height: { ...EMPTY_ANSWER, text: "3.2" },
  kind: { ...EMPTY_ANSWER, selected: ["משרדים"] },
  needs: { ...EMPTY_ANSWER, selected: ["תכנון", "התקנה"] },
  notes: { ...EMPTY_ANSWER, text: "הלקוח רוצה להתחיל מהקומה הראשונה, ולקבל הדמיה לפני הייצור: תכנון → ייצור ✓" },
};
