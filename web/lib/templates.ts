import { randomBytes } from "node:crypto";
import type { FormSpec, FormTheme, TemplateInfo } from "./form-types";
import { store } from "./store";
import { MAIN_TENANT } from "./tenant";

/**
 * The forms an organization fills during calls. "main" (Pro Algorithm) also has the built-in work plan,
 * which stays its default until someone picks another one, so the app works exactly as before.
 */
export interface Template {
  id: string;
  tenant: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  spec: FormSpec;
  theme: FormTheme;
  /** File name of the document the instructions were generated from. */
  sourceName: string;
}

export const WORKPLAN_ID = "workplan";
const WORKPLAN_NAME = "תוכנית עבודה (איפיון ROI)";

export const hasWorkplan = (tenant: string) => tenant === MAIN_TENANT;

export const newTemplateId = () => `f_${randomBytes(6).toString("base64url")}`;

export async function getTemplate(tenant: string, id: string): Promise<Template | null> {
  return (await store.listTemplates(tenant)).find((t) => t.id === id) ?? null;
}

/** The default the app preselects: what the organization picked, else the work plan (main), else its newest form. */
export async function defaultTemplateId(tenant: string, templates?: Template[]): Promise<string | null> {
  const list = templates ?? (await store.listTemplates(tenant));
  const picked = await store.getDefaultTemplateId(tenant);
  if (picked === WORKPLAN_ID && hasWorkplan(tenant)) return WORKPLAN_ID;
  if (picked && list.some((t) => t.id === picked)) return picked;
  if (hasWorkplan(tenant)) return WORKPLAN_ID;
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
}

export async function templateInfos(tenant: string): Promise<{ templates: TemplateInfo[]; defaultId: string | null }> {
  const list = await store.listTemplates(tenant);
  const defaultId = await defaultTemplateId(tenant, list);
  const templates: TemplateInfo[] = [
    ...(hasWorkplan(tenant)
      ? [{ id: WORKPLAN_ID, name: WORKPLAN_NAME, kind: "workplan" as const, builtin: true, isDefault: defaultId === WORKPLAN_ID, updatedAt: 0 }]
      : []),
    ...list
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((t) => ({ id: t.id, name: t.name, kind: "form" as const, builtin: false, isDefault: defaultId === t.id, updatedAt: t.updatedAt })),
  ];
  return { templates, defaultId };
}

/**
 * Which template a new call uses. No id (an app from before forms existed) means the default.
 * Returns the work plan, a form, or an error to show in the app.
 */
export async function resolveTemplate(
  tenant: string,
  wanted: string | undefined,
): Promise<{ kind: "workplan" } | { kind: "form"; template: Template } | { error: string }> {
  const list = await store.listTemplates(tenant);
  const id = wanted || (await defaultTemplateId(tenant, list));
  if (!id) return { error: "עוד אין טופס למילוי. פתחו את ניהול הטפסים באפליקציה והעלו את המסמך שרוצים למלא." };
  if (id === WORKPLAN_ID) return hasWorkplan(tenant) ? { kind: "workplan" } : { error: "הטופס הזה לא זמין." };
  const template = list.find((t) => t.id === id);
  return template ? { kind: "form", template } : { error: "הטופס שנבחר לא נמצא. אולי נמחק? בחרו טופס אחר." };
}
