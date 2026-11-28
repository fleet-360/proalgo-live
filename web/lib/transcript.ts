import type { Segment } from "./schema";

/* The transcript as a conversation: echoes dropped, turns merged. No model calls in here. */

const words = (s: string) =>
  new Set(
    s
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1),
  );

/**
 * Without headphones the mic also picks up the client from the speakers, so the same words arrive
 * on both channels. Drop a "sales" segment that mostly repeats a nearby "client" segment.
 */
export function dropEchoes(segs: Segment[]): Segment[] {
  const clients = segs.filter((s) => s.speaker === "client").map((s) => ({ t: s.t, w: words(s.text) }));
  return segs.filter((s) => {
    if (s.speaker !== "sales") return true;
    const w = words(s.text);
    if (w.size < 3) return true;
    return !clients.some((c) => {
      if (Math.abs(c.t - s.t) > 25_000) return false;
      let shared = 0;
      for (const x of w) if (c.w.has(x)) shared++;
      return shared / w.size >= 0.6;
    });
  });
}

/** The conversation in order, echoes dropped, consecutive lines by the same speaker merged. */
export function mergeSegments(segs: Segment[]): Segment[] {
  const turns: Segment[] = [];
  let cur: Segment | null = null;
  for (const s of dropEchoes([...segs].sort((a, b) => a.t - b.t))) {
    if (cur && cur.speaker === s.speaker && s.t - cur.t < 60_000) {
      cur.text += " " + s.text;
    } else {
      if (cur) turns.push(cur);
      cur = { t: s.t, speaker: s.speaker, text: s.text };
    }
  }
  if (cur) turns.push(cur);
  return turns;
}

/**
 * The conversation as plain lines ("מכירות: ..." / "לקוח: ..."), keeping only the end of a long call:
 * whole lines from the end up to `maxChars`, and when one line alone is longer, the end of that line.
 */
export function plainTranscript(segs: Segment[], maxChars: number): string {
  const lines = mergeSegments(segs).map((s) => `${s.speaker === "sales" ? "מכירות" : "לקוח"}: ${s.text}`);
  const kept: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const room = maxChars - size;
    if (lines[i].length + 1 > room) {
      if (!kept.length) kept.unshift(lines[i].slice(-room));
      break;
    }
    kept.unshift(lines[i]);
    size += lines[i].length + 1;
  }
  return kept.join("\n");
}
