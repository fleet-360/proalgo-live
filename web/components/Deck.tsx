"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EMPTY_PLAN } from "@/lib/plan-shape";
import type { Plan, Stage } from "@/lib/schema";

/*
 * The six-page "תוכנית עבודה" deck on a 1920x1080 stage. Everything is drawn here in CSS and SVG, in the
 * palette of the company's spec-request page (cream page, paper cards, mint band, coffee ink, tomato
 * accents, soft wavy lines). Text boxes sit at fixed positions and shrink their font until the text fits.
 */

export { EMPTY_PLAN };

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const C = {
  page: "#F4ECD6",
  ink: "#3A2418",
  ink2: "#6A4330",
  ink3: "#4F3324",
  paper: "#FFF9EC",
  line: "#DCCFB0",
  line2: "#E3D6B8",
  mint: "#9ED9C3",
  mintLine: "#7FBFA8",
  mintWave: "#86C9B0",
  tomato: "#E0432F",
  tomatoText: "#C2311E",
  dark: "#3A2418",
  darkInk: "#F4ECD6",
  darkMuted: "#E8DCC0",
  green: "#1F7A55",
};

/**
 * One color per stage, all from the palette. `ink` is the number's color on top of it.
 * White on the tomato is readable only at large sizes, so small number tags use `small` instead.
 */
export const STAGE_COLORS: { bg: string; ink: string; ring?: string; small?: string }[] = [
  { bg: C.tomato, ink: "#FFFFFF", small: "#C93824" },
  { bg: C.green, ink: C.paper },
  { bg: C.ink2, ink: C.page },
  { bg: C.mint, ink: C.ink, ring: C.mintLine },
  { bg: C.dark, ink: C.page },
];

/** Scales a 1920x1080 slide to the width of its frame. */
function Frame({ tone = "page", children }: { tone?: "page" | "mint" | "dark"; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / 1920);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="frame" ref={ref}>
      <div className={`slide tone-${tone}`} style={{ transform: `scale(${scale})`, visibility: scale ? "visible" : "hidden" }}>
        {children}
      </div>
    </div>
  );
}

/** Briefly highlights its content whenever `value` changes (after the first render). */
function useFlash(value: string) {
  const first = useRef(true);
  const prev = useRef(value);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      prev.current = value;
      return;
    }
    if (prev.current !== value) {
      prev.current = value;
      setFlash((n) => n + 1);
    }
  }, [value]);
  return flash;
}

/**
 * Absolutely positioned box whose font shrinks until the content fits,
 * so long Hebrew text never spills out of a card.
 */
function Box({
  x,
  y,
  w,
  h,
  size,
  min = 14,
  className = "",
  style,
  children,
  watch,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  min?: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
  watch: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(size);
  const flash = useFlash(watch);
  useIsoLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el || !el.getClientRects().length) return; // hidden: nothing to measure yet
      let s = size;
      el.style.fontSize = `${s}px`;
      while (s > min && (el.scrollHeight > h + 1 || el.scrollWidth > w + 1)) {
        s -= 1;
        el.style.fontSize = `${s}px`;
      }
      setFs(s);
    };
    fit();
    // The web font may finish loading after the first measure; measure again so text is never clipped.
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    let alive = true;
    fonts?.ready.then(() => alive && fit());
    fonts?.addEventListener?.("loadingdone", fit);
    // A box measured while hidden (phone layout, narrow window) has no size; measure again once it shows.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => fit()) : null;
    if (ro && ref.current) ro.observe(ref.current);
    // Printing from the phone layout shows the slides for the first time: measure them in the print layout.
    const print = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("print") : null;
    print?.addEventListener?.("change", fit);
    return () => {
      alive = false;
      fonts?.removeEventListener?.("loadingdone", fit);
      ro?.disconnect();
      print?.removeEventListener?.("change", fit);
    };
  }, [watch, size, min, w, h]);
  return (
    <div
      ref={ref}
      key={flash}
      className={`box ${className} ${flash ? "flash" : ""}`}
      style={{ left: x, top: y, width: w, height: h, fontSize: fs, ...style }}
    >
      {children}
    </div>
  );
}

function Skel({ widths }: { widths: number[] }) {
  return (
    <>
      {widths.map((wd, i) => (
        <span key={i} className="skel" style={{ width: `${wd}%` }} />
      ))}
    </>
  );
}

const RLM = "‏";

/** Intro line, bullets and an optional labelled closing line ("מטרה: ...", "התוצאה: ..."). */
function Lines({ intro, bullets, goal, goalLabel = "מטרה" }: { intro: string; bullets: string[]; goal?: string; goalLabel?: string }) {
  const empty = !intro && !bullets.some(Boolean) && !goal;
  if (empty) return <Skel widths={[70, 85, 78, 82, 60]} />;
  return (
    <>
      {intro && <div>{RLM + intro}</div>}
      {bullets.filter(Boolean).map((b, i) => (
        <div key={i} className="bullet">
          <span className="mark" aria-hidden="true" />
          <span>{RLM + b}</span>
        </div>
      ))}
      {goal && (
        <div className="goal">
          {RLM}
          <b>{goalLabel}:</b> {goal}
        </div>
      )}
    </>
  );
}

function linesKey(...parts: (string | string[] | undefined)[]) {
  return parts.map((p) => (Array.isArray(p) ? p.join("|") : p ?? "")).join("§");
}

/* ---------- drawn pieces (no images) ---------- */

/** A soft wavy line across `width`, starting off the left edge. */
function wave(y: number, amp: number, len: number, width: number, shift = 0) {
  let x = -len + shift;
  let d = `M${x} ${y} Q ${x + len / 2} ${y - amp} ${x + len} ${y}`;
  for (x += len; x < width + len; x += len) d += ` T ${x + len} ${y}`;
  return d;
}

function Waves({
  x = 0,
  y = 0,
  w = 1920,
  h = 1080,
  color,
  rows,
  amp = 26,
  len = 240,
  stroke = 3,
  opacity = 1,
}: {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  color: string;
  rows: number[];
  amp?: number;
  len?: number;
  stroke?: number;
  opacity?: number;
}) {
  return (
    <svg className="art" style={{ left: x, top: y, opacity }} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {rows.map((ry, i) => (
        <path key={i} d={wave(ry, amp, len, w, (i % 3) * (len / 3))} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" />
      ))}
    </svg>
  );
}

/** A smooth line through the points (Catmull-Rom as cubic Bezier segments). */
function smooth(pts: number[][]) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]];
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
  }
  return d;
}

// The five stops on the cover's ticket, right to left.
const TICKET_STOPS = [
  [462, 52],
  [355, 118],
  [248, 58],
  [141, 122],
  [34, 60],
];

/** The company logo (web/public/logo-dark.png, the same file the company's site uses). On the dark slide it is shown in white. */
function Logo({ x = 44, y = 36, size = 58, light = false }: { x?: number; y?: number; size?: number; light?: boolean }) {
  return (
    <div className="logo-lockup" dir="ltr" style={{ left: x, top: y, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-dark.png" alt="Pro Algorithm" style={{ height: Math.round(size * 0.44), width: "auto", display: "block", filter: light ? "brightness(0) invert(1)" : undefined }} />
    </div>
  );
}

function Badge({ n, x, y, d }: { n: number; x: number; y: number; d: number }) {
  const c = STAGE_COLORS[n - 1];
  return (
    <div
      className="badge"
      style={{
        left: x - d / 2,
        top: y - d / 2,
        width: d,
        height: d,
        background: c.bg,
        color: c.ink,
        fontSize: d * 0.42,
        borderColor: c.ring ?? c.bg,
      }}
    >
      {String(n).padStart(2, "0")}
    </div>
  );
}

/** Dotted flight-path between points, like the route on the spec-request page. */
function Route({ d, arrowAt, light = false }: { d: string; arrowAt?: [number, number, number]; light?: boolean }) {
  return (
    <svg className="art" width={1920} height={1080} viewBox="0 0 1920 1080" aria-hidden="true">
      <path d={d} fill="none" stroke={light ? C.darkMuted : C.ink2} strokeWidth="5" strokeDasharray="2 15" strokeLinecap="round" />
      {arrowAt && (
        <g transform={`translate(${arrowAt[0]},${arrowAt[1]}) rotate(${arrowAt[2]})`}>
          <circle r="27" fill={light ? C.dark : C.page} />
          <path d="M-13 0 L13 0 M3 -9 L12 0 L3 9" stroke={C.tomato} strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}

/* ---------- slides 3 to 5: the stage cards ---------- */

const CARD_W = 530;
const CARD_H = 624;
const CARD_Y = 292;
const BADGE_D = 128;

/** Paper card with a colored top edge and its badge sitting on the top-right corner. */
function CardShell({ x, color, dashed = false, children }: { x: number; color: string; dashed?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`paper-card ${dashed ? "dashed" : ""}`} style={{ left: x, top: CARD_Y, width: CARD_W, height: CARD_H }}>
      {!dashed && <span className="edge" style={{ background: color }} />}
      {children}
    </div>
  );
}

const badgeCenter = (x: number): [number, number] => [x + CARD_W - 96, CARD_Y];

function StageCard({ n, stage, x }: { n: number; stage: Stage; x: number }) {
  const [bx, by] = badgeCenter(x);
  return (
    <>
      <CardShell x={x} color={STAGE_COLORS[n - 1].bg} />
      <Badge n={n} x={bx} y={by} d={BADGE_D} />
      <Box x={x + 40} y={CARD_Y + 78} w={CARD_W - 80} h={96} size={36} min={20} className="card-title" watch={stage.title}>
        <div style={{ width: "100%" }}>{stage.title ? RLM + stage.title : <Skel widths={[55]} />}</div>
      </Box>
      <Box
        x={x + 40}
        y={CARD_Y + 186}
        w={CARD_W - 80}
        h={CARD_H - 186 - 34}
        size={30}
        min={15}
        className="lines"
        watch={linesKey(stage.intro, stage.bullets, stage.goal)}
      >
        <Lines intro={stage.intro} bullets={stage.bullets} goal={stage.goal} />
      </Box>
    </>
  );
}

/** The mint circle with the section name and this page's part ("חלק א׳ – ..."). */
function PartCircle({ cx, letter, name }: { cx: number; letter: string; name: string }) {
  const d = 640;
  const cy = 570;
  return (
    <>
      <div className="part-circle" style={{ left: cx - d / 2, top: cy - d / 2, width: d, height: d }}>
        <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} style={{ display: "block" }} aria-hidden="true">
          {[150, 250, 350, 450, 550].map((ry, i) => (
            <path key={i} d={wave(ry, 22, 200, d, i * 60)} fill="none" stroke={C.mintWave} strokeWidth="3" strokeLinecap="round" />
          ))}
        </svg>
      </div>
      <div className="circle-title" style={{ left: cx - 280, top: cy - 196, width: 560 }}>
        שלבי עבודה
        <br />
        בפרויקט
      </div>
      <div className="part-pill" style={{ left: cx - 90, top: cy + 30, width: 180 }}>
        {RLM}חלק {letter}
      </div>
      <Box x={cx - 235} y={cy + 106} w={470} h={128} size={40} min={22} className="circle-sub on-dark" watch={name}>
        <div style={{ width: "100%" }}>{name ? RLM + name : <Skel widths={[70, 50]} />}</div>
      </Box>
    </>
  );
}

/** Where the two cards and the circle sit: the circle on one side, the cards on the other, read right to left. */
function stagesLayout(circle: "left" | "right") {
  return circle === "left" ? { cx: 390, first: 1350, second: 780 } : { cx: 1530, first: 610, second: 40 };
}

/** Dotted hops: in from the edge to the first badge, over to the second, and on to the circle. */
function hops(circle: "left" | "right") {
  const { first, second } = stagesLayout(circle);
  const [ax, ay] = badgeCenter(first);
  const [bx, by] = badgeCenter(second);
  const mid = (ax + bx) / 2;
  const endX = circle === "left" ? 700 : 1220 + 20;
  const startX = circle === "left" ? 1960 : 1180;
  const d =
    circle === "left"
      ? `M${startX} 96 Q ${ax + 90} 150 ${ax} ${ay} Q ${mid} ${ay - 250} ${bx} ${by} Q ${(bx + endX) / 2 + 40} ${by - 190} ${endX} 372`
      : `M${ax} ${ay} Q ${mid} ${ay - 250} ${bx} ${by} M${ax} ${ay} Q ${(ax + startX) / 2} ${ay - 170} ${startX + 80} 372`;
  return { d, arrow: [mid, ay - 125, 180] as [number, number, number] };
}

function StagesSlide({
  circle,
  letter,
  part,
  children,
}: {
  circle: "left" | "right";
  letter: string;
  part: string;
  children: React.ReactNode;
}) {
  const { cx } = stagesLayout(circle);
  const { d, arrow } = hops(circle);
  return (
    <Frame>
      <Waves color={C.line2} rows={[972, 1030]} amp={22} len={260} />
      <Route d={d} arrowAt={arrow} />
      <Logo />
      <PartCircle cx={cx} letter={letter} name={part} />
      {children}
    </Frame>
  );
}

/* ---------- slide 6: the five stages in short ---------- */

const SCOPE_W = 300;
const SCOPE_H = 560;
const SCOPE_Y = 252;
// Right to left: stage 01 is the rightmost card.
const SCOPE_X = [1458, 1134, 810, 486, 162];

export function Deck({ plan, clientName }: { plan: Plan | null; clientName?: string }) {
  const p: Plan = plan ?? EMPTY_PLAN;
  const s = p.stages;
  const name = (clientName ?? "") || p.clientName;
  const a = stagesLayout("left");
  const b = stagesLayout("right");
  return (
    <>
      {/* 1 – cover */}
      <Frame tone="mint">
        <Waves color={C.mintWave} rows={[110, 250, 390, 530, 670, 810]} amp={34} len={320} />
        <Logo x={120} y={96} size={92} />
        <div className="cover-title" style={{ left: 760, top: 300, width: 1040 }}>
          תוכנית עבודה
        </div>
        {name && (
          <Box x={760} y={560} w={1040} h={170} size={68} min={34} className="cover-name on-dark" watch={name}>
            <div style={{ width: "100%" }}>
              <span className="for">הוכן עבור</span>
              {RLM + name}
            </div>
          </Box>
        )}
        <div className="cover-ticket" style={{ left: 120, top: 372, width: 560, height: 330 }} aria-hidden="true">
          <i className="notch t" />
          <i className="notch b" />
          <div className="row">
            <span dir="ltr">PRO ALGORITHM</span>
            <span>5 שלבים</span>
          </div>
          <svg width="496" height="170" viewBox="0 0 496 170">
            <path d={smooth(TICKET_STOPS)} fill="none" stroke={C.ink2} strokeWidth="4" strokeDasharray="2 12" strokeLinecap="round" />
            {TICKET_STOPS.map(([cx, cy], i) => (
              <g key={i}>
                <circle cx={cx} cy={cy} r="25" fill={STAGE_COLORS[i].bg} stroke={STAGE_COLORS[i].ring ?? C.paper} strokeWidth="3" />
                <text x={cx} y={cy + 8} textAnchor="middle" fontSize="22" fontWeight="800" fill={STAGE_COLORS[i].ink} direction="ltr">
                  {`0${i + 1}`}
                </text>
              </g>
            ))}
          </svg>
        </div>
        <div className="cover-bar" style={{ left: 0, top: 930, width: 1920, height: 150 }}>
          <span>פרטי ההצעה</span>
          <i />
          <span>שלבי העבודה</span>
          <i />
          <span>היקף ההצעה</span>
        </div>
      </Frame>

      {/* 2 – the request: today's process and the solution */}
      <Frame>
        <div className="mint-band" style={{ left: 1570, top: 0, width: 350, height: 1080 }}>
          <Waves w={350} color={C.mintWave} rows={[90, 230, 370, 510, 650, 790, 930, 1070]} amp={30} len={230} />
        </div>
        <Logo />
        <div className="slide-title" style={{ left: 420, top: 62, width: 1070 }}>
          פרטי ההצעה ובקשת הלקוח
        </div>
        <div className="paper-card ticket" style={{ left: 110, top: 212, width: 1380, height: 820 }}>
          <span className="edge" style={{ background: C.tomato, right: 60, left: "auto", width: 420 }} />
          <i className="notch r" style={{ top: 344 }} />
          <i className="notch l" style={{ top: 344 }} />
          <span className="perf" style={{ top: 358 }} />
        </div>
        <div className="card-label" style={{ left: 170, top: 246, width: 1260 }}>
          התהליך היום
        </div>
        <Box x={170} y={308} w={1260} h={240} size={32} min={16} className="lines" watch={linesKey(p.currentProcess.intro, p.currentProcess.bullets)}>
          <Lines intro={p.currentProcess.intro} bullets={p.currentProcess.bullets} />
        </Box>
        <Box x={170} y={594} w={1260} h={62} size={38} min={22} className="solution-title" watch={p.solution.title}>
          {p.solution.title ? `${RLM}הפתרון: ${p.solution.title}` : <Skel widths={[45]} />}
        </Box>
        <Box x={170} y={668} w={1260} h={338} size={32} min={16} className="lines" watch={linesKey(p.solution.intro, p.solution.bullets, p.solution.result)}>
          <Lines intro={p.solution.intro} bullets={p.solution.bullets} goal={p.solution.result} goalLabel="התוצאה" />
        </Box>
      </Frame>

      {/* 3 – stages 01, 02 */}
      <StagesSlide circle="left" letter="א׳" part={p.parts[0]}>
        <StageCard n={1} stage={s[0]} x={a.first} />
        <StageCard n={2} stage={s[1]} x={a.second} />
      </StagesSlide>

      {/* 4 – stages 03, 04 */}
      <StagesSlide circle="right" letter="ב׳" part={p.parts[1]}>
        <StageCard n={3} stage={s[2]} x={b.first} />
        <StageCard n={4} stage={s[3]} x={b.second} />
      </StagesSlide>

      {/* 5 – stage 05 and what we need from the client */}
      <StagesSlide circle="left" letter="ג׳" part={p.parts[2]}>
        <StageCard n={5} stage={s[4]} x={a.first} />
        <CardShell x={a.second} color={C.tomato} dashed />
        <div className="badge flag" style={{ left: badgeCenter(a.second)[0] - BADGE_D / 2, top: CARD_Y - BADGE_D / 2, width: BADGE_D, height: BADGE_D }} aria-hidden="true">
          <svg width="62" height="62" viewBox="0 0 48 48">
            <path d="M14 42V7" stroke={C.ink} strokeWidth="4" strokeLinecap="round" />
            <path d="M16 9h22l-6 8 6 8H16z" fill={C.tomato} />
          </svg>
        </div>
        <div className="card-title static" style={{ left: a.second + 40, top: CARD_Y + 84, width: CARD_W - 80 }}>
          מה נדרש מכם
        </div>
        <Box
          x={a.second + 40}
          y={CARD_Y + 150}
          w={CARD_W - 80}
          h={CARD_H - 150 - 34}
          size={30}
          min={15}
          className="lines"
          watch={linesKey(p.requirements.intro, p.requirements.bullets)}
        >
          <Lines intro={p.requirements.intro} bullets={p.requirements.bullets} />
        </Box>
      </StagesSlide>

      {/* 6 – scope: the five stages in short, no hours */}
      <Frame tone="dark">
        <Waves color={C.ink3} rows={[60, 200, 880, 960, 1040]} amp={30} len={300} />
        <Logo light />
        <Box x={380} y={34} w={1160} h={94} size={66} min={40} className="scope-title on-dark" watch="title">
          שלבי העבודה – היקף ההצעה
        </Box>
        <Box x={260} y={138} w={1400} h={84} size={32} min={20} className="scope-sub on-dark" watch={p.scopeSubtitle}>
          <div style={{ width: "100%" }}>{p.scopeSubtitle ? RLM + p.scopeSubtitle : <Skel widths={[60]} />}</div>
        </Box>
        {s.map((st, i) => (
          <Fragment key={i}>
            <div className="paper-card" style={{ left: SCOPE_X[i], top: SCOPE_Y, width: SCOPE_W, height: SCOPE_H }}>
              <span className="edge" style={{ background: STAGE_COLORS[i].bg }} />
            </div>
            <Badge n={i + 1} x={SCOPE_X[i] + SCOPE_W - 72} y={SCOPE_Y + 86} d={84} />
            <Box x={SCOPE_X[i] + 28} y={SCOPE_Y + 150} w={SCOPE_W - 56} h={96} size={34} min={20} className="scope-card-title" watch={st.shortTitle}>
              {st.shortTitle ? RLM + st.shortTitle : <Skel widths={[80]} />}
            </Box>
            <Box x={SCOPE_X[i] + 28} y={SCOPE_Y + 262} w={SCOPE_W - 56} h={SCOPE_H - 262 - 28} size={28} min={15} className="scope-card-text" watch={st.summary}>
              {st.summary ? RLM + st.summary : <Skel widths={[90, 80, 85, 60]} />}
            </Box>
          </Fragment>
        ))}
        <div className="pill mint" style={{ left: 250, top: 862, width: 440, height: 124 }} />
        <Box x={262} y={872} w={416} h={104} size={52} min={26} className="pill-text" style={{ color: C.ink }} watch="count">
          <div className="big">5 שלבים</div>
          <div className="small">היקף הפרויקט</div>
        </Box>
        <div className="pill tomato" style={{ left: 1230, top: 862, width: 440, height: 124 }} />
        <Box x={1242} y={872} w={416} h={104} size={46} min={24} className="pill-text on-dark" style={{ color: "#FFFFFF" }} watch={p.checkpoint}>
          <div className="big">{p.checkpoint ? RLM + p.checkpoint : "—"}</div>
          <div className="small">נקודת בקרה</div>
        </Box>
      </Frame>
    </>
  );
}

/** Phone view: the same plan as readable text (the 1920px slides shrink to ~4px text on a phone). */
export function PlanText({ plan }: { plan: Plan | null }) {
  const p = plan ?? EMPTY_PLAN;
  if (!p.currentProcess.bullets.length && !p.solution.title) {
    return (
      <section className="plan-text">
        <p className="muted">התוכנית נבנית תוך כדי השיחה…</p>
      </section>
    );
  }
  return (
    <section className="plan-text">
      <h2>התהליך היום</h2>
      {p.currentProcess.intro && <p>{p.currentProcess.intro}</p>}
      <ul>{p.currentProcess.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>

      <h2>הפתרון{p.solution.title ? `: ${p.solution.title}` : ""}</h2>
      {p.solution.intro && <p>{p.solution.intro}</p>}
      <ul>{p.solution.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
      {p.solution.result && <p className="strong">התוצאה: {p.solution.result}</p>}

      <h2>שלבי העבודה</h2>
      {p.stages.map((s, i) =>
        s.title ? (
          <div className="stage" key={i}>
            <h3>
              <span className="num" style={{ background: STAGE_COLORS[i].small ?? STAGE_COLORS[i].bg, color: STAGE_COLORS[i].ink }}>
                {String(i + 1).padStart(2, "0")}
              </span>{" "}
              {s.title}
            </h3>
            {s.intro && <p>{s.intro}</p>}
            <ul>{s.bullets.map((b, j) => <li key={j}>{b}</li>)}</ul>
            {s.goal && <p className="strong">מטרה: {s.goal}</p>}
          </div>
        ) : null,
      )}

      {p.requirements.bullets.length > 0 && (
        <>
          <h2>מה נדרש מכם</h2>
          {p.requirements.intro && <p>{p.requirements.intro}</p>}
          <ul>{p.requirements.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
        </>
      )}
      {(p.scopeSubtitle || p.checkpoint) && (
        <>
          <h2>היקף ההצעה</h2>
          {p.scopeSubtitle && <p>{p.scopeSubtitle}</p>}
          {p.checkpoint && <p className="strong">נקודת בקרה: {p.checkpoint}</p>}
        </>
      )}
    </section>
  );
}
