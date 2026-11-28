import type { Plan, Stage } from "./schema";

/*
 * The fixed shape of the deck, without zod, so the pages in the browser can use it too
 * (the schemas in schema.ts are for the server).
 */

export const EMPTY_STAGE: Stage = { title: "", shortTitle: "", intro: "", bullets: [], goal: "", summary: "" };

export const EMPTY_PLAN: Plan = {
  clientName: "",
  currentProcess: { intro: "", bullets: [] },
  solution: { title: "", intro: "", bullets: [], result: "" },
  parts: ["", "", ""],
  stages: [EMPTY_STAGE, EMPTY_STAGE, EMPTY_STAGE, EMPTY_STAGE, EMPTY_STAGE],
  requirements: { intro: "", bullets: [] },
  scopeSubtitle: "",
  checkpoint: "",
};

/** How many bullets each list holds on the slides (normalizePlan cuts anything longer). */
export const BULLET_LIMITS = { currentProcess: 4, solution: 5, stage: 3, requirements: 4 } as const;
