// Workshop drawings: a set of sheets to print at true scale and take to the
// bench. Everything comes from the derived design, never the 3D mesh, and
// every number on a sheet is a model number rounded as the cut list rounds
// it, to 0.1 mm, so the sheets and the cut list always agree.
//
// A sheet is a list of marks in millimetres on landscape paper, with the
// origin at the top left and y running down the page. The same sheet becomes
// SVG here and a vector PDF on the server, and tests read its numbers
// without a browser.
//
// The set is a general arrangement (front, plan and left side at one
// standard scale, with overall sizes and chains across the openings), one
// drawing per cut-list row with its machining, then the cut list, a drilling
// list and a hardware list. A panel with more joints than its chains can
// hold gets running sizes from one end and the face edge. The arrangement's views are drawn solid, so
// hidden edges don't show there yet. A part its cuts shape is drawn as its
// true outline, with its holes left open, and its sheet sizes the slopes,
// the ends and the cutouts. A bevel is drawn again at full size, looking
// along its edge, with the sizes to set out and the saw's tilt. A recess is
// drawn grey on the face it's cut from and dashed in the other views, and its
// sheet always carries its notes, which give its size, depth and face.

import { assemblyOrder, type Assembly } from "./assembly.js";
import { runChecks, whyNotReady } from "./checks.js";
import { AXIS_INDEX, DOMINO_MORTISE, type Box, type DeriveResult, type DerivedJoint, type DerivedPart, type Machining, type Vec3 } from "./derive.js";
import { JOINT_LIBRARY } from "./joints.js";
import { cutList, dominoWidth, machiningText, machiningWith, roundCut, sideName, type CutList, type CutRow } from "./cutlist.js";
import { fmt } from "./expr.js";
import { cutLayout, NO_ORDER, ripped, rowBoards, sawSteps, toBuyText, type CutLayout, type SawStep, type StockPiece } from "./layout.js";
import { bevelAngle, bevelledBody, bevelReach, type SolvedBevel } from "./bevel.js";
import { explodeOffsets, explodePiece, hardwareOffset } from "./explode.js";
import { fixingsList, listed, type FixingsList } from "./fixings.js";
import { whatOpens } from "./open.js";
import { slidePositions, type SlidePart, type SlidePlace, type SlidePositions } from "./slidePositions.js";
import { cutOutline, keepsOutline } from "./profile.js";
import type { SolvedRecess } from "./recess.js";
import { groupsOf, isDrilled, noteSentence, workStages } from "./stages.js";
import { pointInLoop, segmentDistance, signedArea, sliceIntervals, type Loop, type Pt } from "./shape.js";
import { AXES, AXIS_FACES, FACE_AXIS, FACE_IS_MAX, type Axis, type Design, type Face } from "./types.js";
import { HARDWARE_MATERIAL, hardwareParts, paintOrder, partFaces, projectPoint, type ViewName } from "./views.js";

export type Paper = "A4" | "A3";
/** Paper sizes, landscape. */
export const PAPER_MM: Record<Paper, { width_mm: number; height_mm: number }> = {
  A4: { width_mm: 297, height_mm: 210 },
  A3: { width_mm: 420, height_mm: 297 },
};
/** Standard scales as the n in 1:n, largest first. 1:50 is only for a piece too big for 1:20. */
export const DRAWING_SCALES = [1, 2, 5, 10, 20, 50] as const;
/** The scales a view can take: the standard ones and steps between, so a view fills its page. Its own scale bar measures it. */
const VIEW_SCALES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50] as const;

export type Mark =
  | { kind: "line"; x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number; stroke_mm: number; dashed?: boolean }
  /** A closed outline, with any holes in it left open by the even-odd rule. A stroke of 0 draws only the fill. */
  | { kind: "shape"; points_mm: [number, number][]; holes_mm?: [number, number][][]; stroke_mm: number; fill?: string; dashed?: boolean }
  | { kind: "circle"; cx_mm: number; cy_mm: number; r_mm: number; stroke_mm: number; fill?: string; dashed?: boolean }
  /** Helvetica. The point is on the baseline. Vertical text reads from the bottom up. */
  | {
      kind: "text";
      x_mm: number;
      y_mm: number;
      size_mm: number;
      text: string;
      anchor?: "start" | "middle" | "end";
      bold?: boolean;
      vertical?: boolean;
      colour?: string;
    };

/** A dimension written on a sheet, kept for tests and for anything that reads the drawings. */
export interface SheetDim {
  /** front, top or left on the arrangement, and face, edge or end on a part. */
  view: string;
  /**
   * A world axis on the arrangement, and length, width or thickness on a
   * part. A part's shape adds its right end, and for a slope the edge or
   * end it's on, such as top edge. A bevel's reach is along the face it
   * comes off, such as back face.
   */
  along: string;
  /**
   * An angle is a slope's, with its run along the part and its rise across
   * it in values_mm. The middle of a part laid out symmetrically is its
   * distance from the left end. A bevel's is how far it reaches over its
   * face, with the wood it leaves and takes across the thickness in the
   * chain beside it. Running sizes are each place's own distance from the
   * left end, or from the face edge. A depth is a cut's width, then how
   * deep it goes. A slide is its distance up from the part's bottom edge and
   * back from its front edge, then its length.
   */
  kind: "overall" | "chain" | "running" | "angle" | "middle" | "bevel" | "depth" | "slide" | "slide holes";
  values_mm: number[];
  /** The gaps between panels in a chain, in order. */
  openings_mm?: number[];
  /** A slope's angle to the edge or end it was cut from, or a bevel's tilt from square. */
  angle_deg?: number;
  /** The n in 1:n, for a detail drawn larger than its sheet. */
  scale?: number;
}

export interface Sheet {
  kind: "arrangement" | "part" | "cut list" | "cutting plan" | "drilling" | "domino" | "hardware" | "before glue" | "assembly" | "slides";
  title: string;
  paper: Paper;
  width_mm: number;
  height_mm: number;
  /** The n in 1:n. Tables have no scale, and their check bar is full size. */
  scale: number | null;
  marks: Mark[];
  dims: SheetDim[];
  /** The cut-list row a part sheet draws. */
  row?: number;
}

/** The parts of the workshop drawings you can print on their own: the cutting plan, the plans with each part's sheet, the lists, and how it goes together with where the drawer slides go. */
export const DRAWING_PARTS = ["plan", "parts", "lists", "assembly"] as const;
export type DrawingPart = (typeof DRAWING_PARTS)[number];

/** What a PDF of these parts of a design's drawings is saved as. */
export function drawingsFileName(slug: string, only: readonly DrawingPart[] = DRAWING_PARTS): string {
  const one = DRAWING_PARTS.filter((p) => only.includes(p));
  const what = one.length === 1 ? { plan: "cutting-plan", parts: "part-drawings", lists: "lists", assembly: "assembly" }[one[0]!] : "drawings";
  return `${slug}-${what}.pdf`;
}

export interface DrawingOptions {
  /** For the title blocks, such as "3 October 2026". Today when left out. */
  date?: string;
  /** The paper for every sheet. A4 when left out, since most home printers take it. */
  paper?: Paper;
  /** Each part sheet's numbered machining notes and their balloons. Left off unless asked, to leave room for the details. */
  notes?: boolean;
  /** Which parts of the set to print. All of it when left out. */
  only?: readonly DrawingPart[];
}

/** One kind of hole in one cut-list row's part. */
export interface DrillRow {
  row: number;
  part: string;
  /** How many of the part to make. */
  qty: number;
  holes: string;
  /** The other part in the joint, or what the holes are for. */
  with: string;
  /** Holes in each part. */
  count: number;
  /** Null when the screw sets it, as for a drawer slide. */
  diameter_mm: number | null;
  depth_mm: number | null;
  /** True when the hole runs right through the part. */
  through: boolean;
  /** The side it's drilled into, as the part sits in the piece, such as "top face" or "left end". */
  face: string;
  /** Each hole's centre on the part drawing, such as "409 along, 132 up". */
  centres: string[];
}

const EPS = 0.01;
const BORDER = 10;
const PAD = 5;
const TB_W = 150;
const TB_H = 26;
const OUTLINE = 0.35;
const THIN = 0.25;
const FINE = 0.18;
/** The smallest text on a sheet, in mm, to read from a bench. */
const TEXT = 3;
/** How far apart lines of it sit. */
const LINE = 4.2;
/** How tall a figure stands, for its size. */
const CAP = 0.72;
const GREY = "#555555";
const CUT_AWAY = "#d4d4d4";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const num = (n: number) => fmt(roundCut(n));

// Helvetica's advance widths in thousandths of the font size, for the
// printable ASCII characters 32 to 126, then the few others the sheets use.
// Every PDF reader has Helvetica, so the server embeds no font.
// Source: Adobe's Core 14 font metrics, Helvetica.afm and Helvetica-Bold.afm.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278,
  584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333,
  584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556,
  333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const HELVETICA_MORE: Record<string, [number, number]> = {
  "×": [584, 584],
  "·": [278, 278],
  "°": [400, 400],
  "±": [584, 584],
  "…": [1000, 1000],
  "–": [556, 556],
  "’": [222, 278],
  Ø: [778, 778],
  ø: [611, 611],
};

/** How wide a line of Helvetica is on paper. */
export function textWidth_mm(text: string, size_mm: number, bold = false): number {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    w += c >= 32 && c <= 126 ? table[c - 32]! : (HELVETICA_MORE[ch]?.[bold ? 1 : 0] ?? 556);
  }
  return (w / 1000) * size_mm;
}

/** Shortens text with an ellipsis until it fits. */
function clip(text: string, width_mm: number, size_mm: number, bold = false): string {
  if (textWidth_mm(text, size_mm, bold) <= width_mm) return text;
  let s = text;
  while (s.length > 1 && textWidth_mm(s + "…", size_mm, bold) > width_mm) s = s.slice(0, -1);
  return s.trimEnd() + "…";
}

/** Breaks text into lines that fit, at spaces where it can. */
function wrap(text: string, width_mm: number, size_mm: number, bold = false): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth_mm(next, size_mm, bold) <= width_mm) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (textWidth_mm(line, size_mm, bold) > width_mm && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && textWidth_mm(line.slice(0, cut), size_mm, bold) > width_mm) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

class Pen {
  marks: Mark[] = [];
  line(x1_mm: number, y1_mm: number, x2_mm: number, y2_mm: number, stroke_mm = THIN, dashed = false) {
    this.marks.push({ kind: "line", x1_mm, y1_mm, x2_mm, y2_mm, stroke_mm, ...(dashed ? { dashed } : {}) });
  }
  shape(points_mm: [number, number][], o: { stroke_mm?: number; fill?: string; dashed?: boolean; holes?: [number, number][][] } = {}) {
    this.marks.push({
      kind: "shape",
      points_mm,
      ...(o.holes?.length ? { holes_mm: o.holes } : {}),
      stroke_mm: o.stroke_mm ?? THIN,
      ...(o.fill ? { fill: o.fill } : {}),
      ...(o.dashed ? { dashed: true } : {}),
    });
  }
  rect(x: number, y: number, w: number, h: number, o: { stroke_mm?: number; fill?: string; dashed?: boolean } = {}) {
    this.shape(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      o,
    );
  }
  circle(cx_mm: number, cy_mm: number, r_mm: number, o: { stroke_mm?: number; fill?: string; dashed?: boolean } = {}) {
    this.marks.push({ kind: "circle", cx_mm, cy_mm, r_mm, stroke_mm: o.stroke_mm ?? THIN, ...(o.fill ? { fill: o.fill } : {}), ...(o.dashed ? { dashed: true } : {}) });
  }
  text(
    x_mm: number,
    y_mm: number,
    text: string,
    o: { size_mm?: number; anchor?: "start" | "middle" | "end"; bold?: boolean; vertical?: boolean; colour?: string } = {},
  ) {
    this.marks.push({
      kind: "text",
      x_mm,
      y_mm,
      size_mm: o.size_mm ?? TEXT,
      text,
      ...(o.anchor && o.anchor !== "start" ? { anchor: o.anchor } : {}),
      ...(o.bold ? { bold: true } : {}),
      ...(o.vertical ? { vertical: true } : {}),
      ...(o.colour ? { colour: o.colour } : {}),
    });
  }
}

function blankSheet(kind: Sheet["kind"], title: string, paper: Paper, scale: number | null): Sheet {
  return { kind, title, paper, ...PAPER_MM[paper], scale, marks: [], dims: [] };
}

/** Where drawings can go: inside the border, above the title block's strip. */
function drawingArea(paper: Paper) {
  const { width_mm, height_mm } = PAPER_MM[paper];
  const x = BORDER + PAD;
  const y = BORDER + PAD;
  return { x, y, w: width_mm - 2 * x, h: height_mm - BORDER - TB_H - PAD - y };
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

type Side = "below" | "above" | "left" | "right";
/** The first row of dimensions sits this far off a view, and each next row this much further. */
const DIM_FIRST = 7.5;
const DIM_STEP = 9;

/** Room a view needs on one side for this many rows of dimensions. */
function dimMargin(rows: number): number {
  return rows ? DIM_FIRST + (rows - 1) * DIM_STEP + 4.5 : 2;
}

/**
 * One row of dimensions: a line along the run, an oblique tick at each
 * point, extension lines back to the view, and each value written above
 * the line, or to its left reading upwards. A value too wide for its gap is
 * lifted clear of its neighbours. A sparse row leaves out the numbers that
 * would print over each other, where another sheet gives them.
 */
function dimRow(pen: Pen, side: Side, edge_mm: number, line_mm: number, at_mm: number[], values_mm: number[], o: { inner?: boolean; sparse?: boolean } = {}) {
  const across = side === "below" || side === "above";
  const away = side === "below" || side === "right" ? 1 : -1;
  const first = at_mm[0]!;
  const last = at_mm[at_mm.length - 1]!;
  if (across) pen.line(first, line_mm, last, line_mm);
  else pen.line(line_mm, first, line_mm, last);
  for (const p of at_mm) {
    const from = edge_mm + away * 1.5;
    const to = line_mm + away * 1.5;
    if (across) {
      pen.line(p, from, p, to, FINE);
      pen.line(p - 1, line_mm + 1, p + 1, line_mm - 1, OUTLINE);
    } else {
      pen.line(from, p, to, p, FINE);
      pen.line(line_mm - 1, p + 1, line_mm + 1, p - 1, OUTLINE);
    }
  }
  const places = numberPlaces(at_mm, values_mm, o.inner);
  values_mm.forEach((v, i) => {
    const text = num(v);
    const { place, crowded } = places[i]!;
    if (o.sparse && crowded) return;
    // A lifted number goes past its row, on the side away from the view.
    const lifted = place === "lift";
    let mid = (at_mm[i]! + at_mm[i + 1]!) / 2;
    if (place === "before" || place === "after") {
      // Written just past the row's end, with the line run out under it.
      const [from, toward] = place === "before" ? [at_mm[0]!, at_mm[1]!] : [at_mm[at_mm.length - 1]!, at_mm[at_mm.length - 2]!];
      const out = from > toward ? 1 : -1;
      const w = textWidth_mm(text, TEXT);
      mid = from + out * (1.8 + w / 2);
      const tip = from + out * (2.3 + w);
      if (across) pen.line(from, line_mm, tip, line_mm);
      else pen.line(line_mm, from, line_mm, tip);
    }
    const base = lifted ? (away > 0 ? line_mm + 2 + TEXT * CAP : line_mm - 2.3 - TEXT * CAP) : line_mm - 1;
    if (across) pen.text(mid, base, text, { anchor: "middle" });
    else pen.text(base, mid, text, { anchor: "middle", vertical: true });
  });
}

/** Numbers in a running row sit at least this far apart. */
const RUN_TEXT = 3.5;
const RUN_PITCH = RUN_TEXT * 1.15;
/** From the view to where a running row's numbers start. */
const RUN_LEAD = 8;

/** The space a piece of writing takes, as left, top, right and bottom. */
function textBox(m: Extract<Mark, { kind: "text" }>): [number, number, number, number] {
  const w = textWidth_mm(m.text, m.size_mm, m.bold);
  const back = m.anchor === "middle" ? w / 2 : m.anchor === "end" ? w : 0;
  const tall = m.size_mm * CAP;
  return m.vertical ? [m.x_mm - tall, m.y_mm - w + back, m.x_mm, m.y_mm + back] : [m.x_mm - back, m.y_mm - tall, m.x_mm - back + w, m.y_mm];
}

/** Moves places apart until each is at least a pitch from the next, each group staying centred on where it was. */
function spread(at: number[], pitch: number): number[] {
  const groups: { sum: number; n: number }[] = [];
  const mid = (g: { sum: number; n: number }) => g.sum / g.n;
  at.forEach((v, i) => {
    groups.push({ sum: v - i * pitch, n: 1 });
    while (groups.length > 1 && mid(groups[groups.length - 2]!) > mid(groups[groups.length - 1]!)) {
      const last = groups.pop()!;
      groups[groups.length - 1]!.sum += last.sum;
      groups[groups.length - 1]!.n += last.n;
    }
  });
  return groups.flatMap((g) => Array<number>(g.n).fill(mid(g))).map((v, i) => v + i * pitch);
}

/** The room a running row takes off a view. */
const runRoom = (values_mm: number[]) => RUN_LEAD + Math.max(...values_mm.map((v) => textWidth_mm(num(v), RUN_TEXT))) + 1;

/** How far a running row's numbers reach past either end of a view this long. */
function runPast(at_mm: number[], long_mm: number): { before: number; after: number } {
  const places = spread([...at_mm].sort((a, b) => a - b), RUN_PITCH);
  return { before: Math.max(0, RUN_PITCH / 2 - places[0]!), after: Math.max(0, places[places.length - 1]! + RUN_PITCH / 2 - long_mm) };
}

/**
 * A row of running sizes: each place's own distance from one end, the way
 * it's marked out with a tape. Each number has a leader to its place, so
 * places close together never print over each other.
 */
function runRow(pen: Pen, side: "above" | "left", edge_mm: number, at_mm: number[], values_mm: number[]) {
  const marks = at_mm.map((at, i) => ({ at, text: num(values_mm[i]!) })).sort((a, b) => a.at - b.at);
  const places = spread(marks.map((m) => m.at), RUN_PITCH);
  marks.forEach(({ at, text }, i) => {
    const to = places[i]!;
    const leg = (out0: number, p0: number, out1: number, p1: number) => (side === "above" ? pen.line(p0, edge_mm - out0, p1, edge_mm - out1, FINE) : pen.line(edge_mm - out0, p0, edge_mm - out1, p1, FINE));
    leg(1, at, 2.5, at);
    leg(2.5, at, 6, to);
    leg(6, to, RUN_LEAD - 0.8, to);
    if (side === "above") pen.text(to + (RUN_TEXT * CAP) / 2, edge_mm - RUN_LEAD, text, { size_mm: RUN_TEXT, vertical: true });
    else pen.text(edge_mm - RUN_LEAD, to + (RUN_TEXT * CAP) / 2, text, { size_mm: RUN_TEXT, anchor: "end" });
  });
}

/** Where a number goes in its row: on the line, lifted clear of its neighbours, or just past either end. */
type NumberPlace = "on" | "lift" | "before" | "after";

/**
 * Where a row of dimensions puts each number. One too wide for its gap is
 * lifted clear of its neighbours, but never two in a row. When the first
 * or last gap is narrow, its number goes past the row's end, clear of the
 * overall size's line. An inner row only does that when the next gap is
 * narrow too, to keep clear of a row round the corner. Two narrow gaps in a
 * row anywhere else are crowded, and their numbers print over each other.
 */
function numberPlaces(at_mm: number[], values_mm: number[], inner = false): { place: NumberPlace; crowded: boolean }[] {
  const n = values_mm.length;
  const narrow = values_mm.map((v, i) => textWidth_mm(num(v), TEXT) > Math.abs(at_mm[i + 1]! - at_mm[i]!) - 1.6);
  const out = values_mm.map(() => ({ place: "on" as NumberPlace, crowded: false }));
  if (n > 1 && narrow[0] && (!inner || narrow[1])) out[0]!.place = "before";
  if (n > 1 && narrow[n - 1] && (!inner || narrow[n - 2])) out[n - 1]!.place = "after";
  let lifted = false;
  for (let i = 0; i < n; i++) {
    if (!narrow[i] || out[i]!.place !== "on") {
      lifted = false;
      continue;
    }
    if (lifted) {
      out[i]!.crowded = out[i - 1]!.crowded = true;
      lifted = false;
    } else {
      out[i]!.place = "lift";
      lifted = true;
    }
  }
  // Three or more narrow gaps side by side are cramped even with their numbers moved clear.
  for (let i = 0; i + 2 < n; i++) if (narrow[i] && narrow[i + 1] && narrow[i + 2]) out[i]!.crowded = out[i + 1]!.crowded = out[i + 2]!.crowded = true;
  return out;
}

/** True when a row of dimensions through these places, drawn at 1:scale, prints a number over another. */
function crowdedRow(at: number[], scale: number): boolean {
  return numberPlaces(at.map((v) => v / scale), gapsBetween(at)).some((p) => p.crowded);
}

/** Rounded points along a run, each once. */
function uniqueSorted(values: number[]): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1]! > 0.05) out.push(v);
  return out;
}

/**
 * The gaps between rounded points. Points round first, from the start of
 * the run, so the gaps add up to the overall size.
 */
function gapsBetween(at: number[], from = 0): number[] {
  return at.slice(1).map((v, k) => roundCut(roundCut(v - from) - roundCut(at[k]! - from)));
}

// ---------------------------------------------------------------------------
// The general arrangement
// ---------------------------------------------------------------------------

interface ViewPlan {
  view: Extract<ViewName, "front" | "top" | "left">;
  label: string;
  /** The axis the camera looks along, and the side it looks from. */
  toward: { axis: Axis; sign: 1 | -1 };
  runs: { axis: Axis; side: Side; overall: boolean }[];
}

// Third-angle projection: the plan sits above the front and the left side
// to its left. Width and height go on the front and depth on the plan, so
// each overall size is written once.
const ARRANGEMENT: ViewPlan[] = [
  {
    view: "front",
    label: "Front",
    toward: { axis: "z", sign: 1 },
    runs: [
      { axis: "x", side: "below", overall: true },
      { axis: "y", side: "right", overall: true },
    ],
  },
  {
    view: "top",
    label: "Plan",
    toward: { axis: "y", sign: 1 },
    runs: [
      { axis: "x", side: "above", overall: false },
      { axis: "z", side: "right", overall: true },
    ],
  },
  {
    view: "left",
    label: "Left side",
    toward: { axis: "x", sign: -1 },
    runs: [
      { axis: "z", side: "below", overall: false },
      { axis: "y", side: "left", overall: false },
    ],
  },
];

interface Chain {
  /** Model positions along the run, from one end of the piece to the other. */
  at: number[];
  values: number[];
  openings: number[];
}

/**
 * The run across a view's panels: each panel facing along the run that
 * shows in this view, and the gaps between them. Panels hidden behind a
 * single part, such as drawer sides behind their fronts, are left out.
 */
function chainAcross(plan: ViewPlan, axis: Axis, drawn: DerivedPart[], lo: number, hi: number): Chain | null {
  const i = AXIS_INDEX[axis];
  const di = AXIS_INDEX[plan.toward.axis];
  const flat = [0, 1, 2].filter((k) => k !== di);
  const hidden = (p: DerivedPart) =>
    drawn.some(
      (q) =>
        q !== p &&
        (plan.toward.sign > 0 ? q.nominal.min[di]! >= p.nominal.max[di]! - EPS : q.nominal.max[di]! <= p.nominal.min[di]! + EPS) &&
        flat.every((k) => q.nominal.min[k]! <= p.nominal.min[k]! + EPS && q.nominal.max[k]! >= p.nominal.max[k]! - EPS),
    );
  const spans = drawn
    .filter((p) => p.material !== HARDWARE_MATERIAL && p.thickness_axis === axis && !hidden(p))
    .map((p) => [p.nominal.min[i]!, p.nominal.max[i]!] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1] + EPS) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const at = [lo];
  const gap: boolean[] = [];
  for (const [a, b] of merged) {
    if (a > at[at.length - 1]! + EPS) {
      at.push(a);
      gap.push(true);
    }
    if (b > at[at.length - 1]! + EPS) {
      at.push(Math.min(b, hi));
      gap.push(false);
    }
  }
  if (hi > at[at.length - 1]! + EPS) {
    at.push(hi);
    gap.push(true);
  }
  if (at.length < 3) return null;
  const values = gapsBetween(at, lo);
  // An opening has a panel on each side. A gap at either end is an overhang.
  const openings = values.filter((_, k) => gap[k] && k > 0 && k < values.length - 1);
  return { at, values, openings };
}

interface PlacedView {
  plan: ViewPlan;
  /** Model extents across and down the paper, in projected coordinates. */
  min: [number, number];
  size: [number, number];
  margin: { top: number; bottom: number; left: number; right: number };
  chains: Map<Axis, Chain | null>;
}

const LABEL = 8;
/** How big a view's name is. */
const VIEW_NAME = 3.2;

function arrangement(design: Design, d: DeriveResult, paper: Paper): Sheet {
  const drawn = [...d.parts.filter((p) => !p.broken), ...hardwareParts(d)];
  if (!drawn.length) {
    const sheet = blankSheet("arrangement", "General arrangement", paper, 1);
    const a = drawingArea(sheet.paper);
    const pen = new Pen();
    pen.text(a.x + a.w / 2, a.y + a.h / 2, "Nothing to draw yet", { size_mm: 5, anchor: "middle", colour: GREY });
    sheet.marks = pen.marks;
    return sheet;
  }
  const lo: Vec3 = [0, 1, 2].map((i) => Math.min(...drawn.map((p) => p.nominal.min[i]!))) as Vec3;
  const hi: Vec3 = [0, 1, 2].map((i) => Math.max(...drawn.map((p) => p.nominal.max[i]!))) as Vec3;

  const views: PlacedView[] = ARRANGEMENT.map((plan) => {
    const pts = drawn.flatMap((p) => corners(p.nominal).map((c) => projectPoint(plan.view, c[0], c[1], c[2])));
    const min: [number, number] = [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1]))];
    const size: [number, number] = [Math.max(...pts.map((q) => q[0])) - min[0], Math.max(...pts.map((q) => q[1])) - min[1]];
    const chains = new Map<Axis, Chain | null>();
    const margin = { top: 2, bottom: 2, left: 2, right: 2 };
    for (const run of plan.runs) {
      const i = AXIS_INDEX[run.axis];
      const c = chainAcross(plan, run.axis, drawn, lo[i], hi[i]);
      chains.set(run.axis, c);
      const rows = (c ? 1 : 0) + (run.overall ? 1 : 0);
      const key = run.side === "below" ? "bottom" : run.side === "above" ? "top" : run.side;
      margin[key] = Math.max(margin[key], dimMargin(rows));
    }
    margin.bottom += LABEL;
    return { plan, min, size, margin, chains };
  });
  const [front, top, left] = views as [PlacedView, PlacedView, PlacedView];
  const GAP = 10;
  const layout = (scale: number) => {
    const s = (v: number) => v / scale;
    const mainLeft = Math.max(front.margin.left, top.margin.left);
    const leftCol = left.margin.left + s(left.size[0]) + left.margin.right;
    const mainCol = mainLeft + s(front.size[0]) + Math.max(front.margin.right, top.margin.right);
    const topRow = top.margin.top + s(top.size[1]) + top.margin.bottom;
    const mainTop = Math.max(front.margin.top, left.margin.top);
    const mainRow = mainTop + s(front.size[1]) + Math.max(front.margin.bottom, left.margin.bottom);
    return { w: leftCol + GAP + mainCol, h: topRow + GAP + mainRow, leftCol, mainLeft, topRow, mainTop };
  };
  const area = drawingArea(paper);
  const scale = pickScale((s) => layout(s).w <= area.w && layout(s).h <= area.h);
  const sheet = blankSheet("arrangement", "General arrangement", paper, scale);
  const l = layout(scale);
  const ox = area.x + Math.max(0, (area.w - l.w) / 2);
  const oy = area.y + Math.max(0, (area.h - l.h) / 2);
  const origin = new Map<PlacedView, [number, number]>([
    [top, [ox + l.leftCol + GAP + l.mainLeft, oy + top.margin.top]],
    [front, [ox + l.leftCol + GAP + l.mainLeft, oy + l.topRow + GAP + l.mainTop]],
    [left, [ox + left.margin.left, oy + l.topRow + GAP + l.mainTop]],
  ]);

  const pen = new Pen();
  for (const v of views) {
    const [x0, y0] = origin.get(v)!;
    const paperOf = (q: [number, number]): [number, number] => [x0 + (q[0] - v.min[0]) / scale, y0 + (q[1] - v.min[1]) / scale];
    for (const p of paintOrder(v.plan.view, drawn)) {
      const hardware = p.material === HARDWARE_MATERIAL;
      for (const f of partFaces(v.plan.view, p)) {
        pen.shape(f.pts.map(paperOf), { stroke_mm: hardware ? THIN : OUTLINE, fill: hardware ? "#e9ecef" : "#ffffff", ...(f.holes ? { holes: f.holes.map((h) => h.map(paperOf)) } : {}) });
      }
    }
    const w = v.size[0] / scale;
    const h = v.size[1] / scale;
    for (const run of v.plan.runs) {
      const i = AXIS_INDEX[run.axis];
      // Where a model position along this axis lands on the paper.
      const unit: Vec3 = [0, 0, 0];
      unit[i] = 1;
      const dir = projectPoint(v.plan.view, ...unit);
      const zero = projectPoint(v.plan.view, 0, 0, 0);
      const comp = Math.abs(dir[0] - zero[0]) > 0.5 ? 0 : 1;
      const toPaper = (m: number) => [x0, y0][comp]! + ((zero[comp]! + (dir[comp]! - zero[comp]!) * m - v.min[comp]!) / scale);
      const edge = run.side === "below" ? y0 + h : run.side === "above" ? y0 : run.side === "right" ? x0 + w : x0;
      const away = run.side === "below" || run.side === "right" ? 1 : -1;
      let line = edge + away * DIM_FIRST;
      const chain = v.chains.get(run.axis);
      if (chain) {
        dimRow(pen, run.side, edge, line, chain.at.map(toPaper), chain.values, { inner: run.side === "below", sparse: true });
        sheet.dims.push({ view: v.plan.view, along: run.axis, kind: "chain", values_mm: chain.values, openings_mm: chain.openings });
        line += away * DIM_STEP;
      }
      if (run.overall) {
        const size = roundCut(hi[i] - lo[i]);
        // With a chain between it and the view, its extension lines start past the chain's numbers.
        dimRow(pen, run.side, chain ? line - away * 4.5 : edge, line, [toPaper(lo[i]), toPaper(hi[i])], [size]);
        sheet.dims.push({ view: v.plan.view, along: run.axis, kind: "overall", values_mm: [size] });
      }
    }
    const below = v.margin.bottom - LABEL;
    pen.text(x0 + w / 2, y0 + h + below + 5, v.plan.label, { size_mm: 3.5, anchor: "middle", bold: true });
  }
  // Drawings of a design that fails its checks are for checking, not cutting.
  const report = runChecks(design, d);
  if (!report.ready_to_cut) {
    const problems = [report.errors && `${report.errors} ${report.errors === 1 ? "error" : "errors"}`, report.warnings && `${report.warnings} ${report.warnings === 1 ? "warning" : "warnings"}`]
      .filter(Boolean)
      .join(" and ");
    // With no errors to count, say what holds it back.
    const why = report.errors ? `the checks find ${problems}` : whyNotReady(report).join(", and ");
    pen.text(area.x, area.y + 4, `Not ready to cut yet${why ? `: ${why}` : ""}. See the Check tab.`, { size_mm: 3.5, bold: true });
  }
  sheet.marks = pen.marks;
  return sheet;
}

function corners(b: Box): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

/** The largest scale that fits, or the smallest when none does. */
function pickScale(fits: (scale: number) => boolean): number {
  return VIEW_SCALES.find(fits) ?? VIEW_SCALES[VIEW_SCALES.length - 1]!;
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/** Machining this close on paper is one spot, drawn in one detail. */
const DETAIL_JOIN_MM = 8;
/** The wood a detail shows past its machining, on paper. */
const DETAIL_PAD_MM = 6;

/** A piece of machining on a part's face view, in mm along and up the part. */
interface DetailItem {
  lo: number;
  hi: number;
  ylo: number;
  yhi: number;
  /** The places its chains give: its two edges, or a Domino mortise's centre. */
  along: number[];
  up: number[];
  /** It's cut into the face the view shows, rather than out of sight. */
  shows: boolean;
  /** It runs the part's whole length, so it crosses every detail. */
  full: boolean;
  /** What's cut, as the lines of the detail's caption. */
  what: string[];
  /** It's always drawn larger, as a Domino mortise is, so its machine setup is on the sheet. */
  zoom: boolean;
}

/**
 * A spot on a part whose sizes are too small to read at the sheet's scale,
 * drawn again larger. Spots drawn the same share one detail.
 */
interface Detail {
  letter: string;
  lo: number;
  hi: number;
  /** It runs to the part's left or right end, which the detail then shows. */
  left: boolean;
  right: boolean;
  /** The places along the part and up its width that the detail's chains give. */
  along: number[];
  up: number[];
  /** Where each spot drawn this way starts along the part. */
  starts: number[];
  /** What's cut there, each once, as caption lines. */
  what: string[][];
  key: string;
}

/**
 * Which spots a part sheet draws again as details at scale 1:s, and the
 * chains its main view keeps, or null when every number reads where it is.
 * A crowded width chain sends every spot to a detail, and the main view
 * keeps the overall width. A crowded length chain sends the spots it
 * touches. The main view keeps where each of those starts.
 */
function planDetails(L: number, W: number, s: number, items: DetailItem[], chainX: number[] | null, chainY: number[] | null) {
  const crowded = (at: number[] | null) => (at ? numberPlaces(at.map((v) => v / s), gapsBetween(at)).map((p) => p.crowded) : []);
  const cx = crowded(chainX);
  const cy = crowded(chainY);
  if (!cx.includes(true) && !cy.includes(true) && !items.some((i) => i.zoom)) return null;
  const join = DETAIL_JOIN_MM * s;
  const runs: { lo: number; hi: number; items: DetailItem[] }[] = [];
  for (const it of items.filter((i) => !i.full).sort((a, b) => a.lo - b.lo)) {
    const last = runs[runs.length - 1];
    if (last && it.lo - last.hi < join) {
      last.hi = Math.max(last.hi, it.hi);
      last.items.push(it);
    } else runs.push({ lo: it.lo, hi: it.hi, items: [it] });
  }
  const full = items.filter((i) => i.full);
  if (!runs.length && full.length) runs.push({ lo: 0, hi: 0, items: [] });
  const spots = runs.map((r) => {
    const left = r.lo < join;
    const right = L - r.hi < join;
    const along = uniqueSorted([...(left ? [0] : []), ...r.items.flatMap((i) => i.along), ...(right ? [L] : [])].map(roundCut));
    const up = uniqueSorted([0, W, ...[...r.items, ...full].flatMap((i) => i.up)].filter((v) => v >= -EPS && v <= W + EPS).map(roundCut));
    const shape = r.items.map((i) => [roundCut(i.lo - r.lo), roundCut(i.hi - r.lo), roundCut(i.ylo), roundCut(i.yhi), i.shows]);
    const key = JSON.stringify([left ? roundCut(r.lo) : null, right ? roundCut(L - r.hi) : null, shape]);
    const what = [...new Map(r.items.map((i) => [i.what.join("\n"), i.what])).values()];
    return { lo: r.lo, hi: r.hi, left, right, along, up, what, key, zoom: r.items.some((i) => i.zoom) };
  });
  const touches = (sp: (typeof spots)[number], p: number) => (p >= sp.lo - EPS && p <= sp.hi + EPS) || (p <= EPS && sp.left) || (p >= L - EPS && sp.right);
  const picked = cy.includes(true) ? spots : spots.filter((sp) => sp.zoom || cx.some((c, i) => c && (touches(sp, chainX![i]!) || touches(sp, chainX![i + 1]!))));
  if (!picked.length) return null;
  const details: Detail[] = [];
  for (const sp of picked) {
    const same = details.find((x) => x.key === sp.key);
    if (same) same.starts.push(sp.lo);
    else details.push({ ...sp, letter: String.fromCharCode(65 + details.length), starts: [sp.lo] });
  }
  // The main view keeps the first place each spot gives, and its detail the rest.
  const later = new Set(picked.flatMap((sp) => sp.along.filter((p) => p > EPS && p < L - EPS).slice(1)));
  const mainX = chainX?.filter((p) => !later.has(p)) ?? null;
  return { mainX: mainX && mainX.length > 2 ? mainX : null, mainY: cy.includes(true) ? null : chainY, details };
}

/** A detail's caption, under its label. */
const CAPTION = 3;
const CAPTION_LINE = 3.9;

/** What a detail's label says. */
const detailLabel = (dt: Detail, ds: number) => `Detail ${dt.letter}, 1:${ds}${dt.starts.length > 1 ? `, ${dt.starts.length} places` : ""}`;

/** Where a detail runs along the part at 1:ds, and the room it takes on paper. */
function detailBox(dt: Detail, ds: number, L: number, W: number) {
  const pad = DETAIL_PAD_MM * ds;
  const w0 = dt.left ? 0 : Math.max(0, dt.lo - pad);
  const w1 = dt.right ? L : Math.min(L, dt.hi + pad);
  const top = dt.along.length > 1 ? dimMargin(1) : 2;
  const left = dimMargin(1);
  const face = (w1 - w0) / ds;
  // The label starts at the detail's left edge, clear of its width chain, with what's cut there under it.
  const room = Math.max(face, 56);
  const caption = dt.what.flat().flatMap((line) => wrap(line, room, CAPTION));
  const captionW = Math.max(0, ...caption.map((l) => textWidth_mm(l, CAPTION)));
  const w = left + Math.max(face, textWidth_mm(detailLabel(dt, ds), 3, true), captionW) + 4;
  return { w0, w1, top, left, face, w, caption, h: top + W / ds + LABEL + caption.length * CAPTION_LINE };
}

/**
 * The scale for a sheet's row of details: the largest, drawn bigger than
 * the sheet, at which every number in them reads and the row fits the room
 * left. One that fits with a crowded number is the fallback, and null means
 * no scale fits.
 */
function detailRow(details: Detail[], s: number, L: number, W: number, room_w: number, room_h: number) {
  let fallback: ReturnType<typeof rowAt> | null = null;
  function rowAt(ds: number) {
    const boxes = details.map((dt) => detailBox(dt, ds, L, W));
    return { ds, boxes, w: boxes.reduce((t, b) => t + b.w, 0) + 10 * (boxes.length - 1), h: Math.max(...boxes.map((b) => b.h)) };
  }
  for (const ds of DRAWING_SCALES.filter((x) => x < s)) {
    const r = rowAt(ds);
    if (r.w > room_w || r.h > room_h) continue;
    const reads = details.every((dt) => !crowdedRow(dt.along, ds) && !crowdedRow(dt.up, ds));
    if (reads) return r;
    fallback ??= r;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/**
 * A part laid flat on the bench. X runs along its length from the left end,
 * Y up its width from the bottom edge, and Z up through its thickness from
 * the face underneath. The face you look down on is the one with the most
 * machining, so a part is rolled over along its length when its work is
 * underneath. That swaps which edge is nearest you, so the sheet names each
 * side by where it sits in the piece.
 */
interface Frame {
  part: DerivedPart;
  L: Axis;
  W: Axis;
  T: Axis;
  size: { L: number; W: number; T: number };
  flip: boolean;
  /**
   * True when the width runs down the face view. The length always runs to
   * the right, so the width has to go the way that leaves the face toward
   * you, or the sheet would be a mirror image of the part.
   */
  turn: boolean;
  /** The face side and face edge, which every size across and through the part is measured from. */
  ref: { side: Face; edge: Face };
}

/**
 * A part's face side and face edge, the two it's marked out and measured
 * from. They come from its front, which faces someone standing in front of
 * the piece. A part whose front is a broad face has that as its face side,
 * and its top edge, or its left edge when it stands upright, as its face
 * edge. A part whose front is an edge has that as its face edge, and its top
 * face, or its outside face when it stands upright, as its face side. A part
 * whose front is an end, such as a drawer side, takes its top edge and its
 * outside face. A face edge has to be straight, so an edge a slope cuts
 * gives way to the edge opposite it. A bevelled edge does too, unless the
 * one opposite is cut as well, since a square stands better on a whole edge.
 */
export function referenceFaces(part: Pick<DerivedPart, "thickness_axis" | "width_axis" | "nominal" | "profile">, middleX: number): { side: Face; edge: Face } {
  const outside: Face = (part.nominal.min[0]! + part.nominal.max[0]!) / 2 > middleX + EPS ? "right" : "left";
  const pick = (axis: Axis, broad: boolean): Face => (axis === "z" ? "front" : axis === "y" ? "top" : broad ? outside : "left");
  let edge = pick(part.width_axis, false);
  const pr = part.profile;
  const sloped = (f: Face) =>
    !!pr?.outline_mm.some((q, i) => {
      const b = pr.outline_mm[(i + 1) % pr.outline_mm.length]!;
      return pr.edge_faces[i] === f && Math.abs(b[0] - q[0]) > EPS && Math.abs(b[1] - q[1]) > EPS;
    });
  const bevelled = (f: Face) => !!pr?.bevels?.some((b) => b.edge === f);
  const other = AXIS_FACES[part.width_axis][FACE_IS_MAX[edge] ? 0 : 1];
  if (sloped(edge) || (bevelled(edge) && !sloped(other) && !bevelled(other))) edge = other;
  return { side: pick(part.thickness_axis, true), edge };
}

/** The middle of the piece from left to right, which says which side of an upright part is its outside. */
function pieceMiddleX(d: DeriveResult): number {
  const solid = d.parts.filter((p) => !p.broken && !p.decor);
  if (!solid.length) return 0;
  return (Math.min(...solid.map((p) => p.nominal.min[0]!)) + Math.max(...solid.map((p) => p.nominal.max[0]!))) / 2;
}

/** True when a part's length, width and thickness, in that order, make a left-handed set. */
function mirrored(part: Pick<DerivedPart, "grain_axis" | "width_axis" | "thickness_axis">): boolean {
  return !["xyz", "yzx", "zxy"].includes(part.grain_axis + part.width_axis + part.thickness_axis);
}

function frameOf(part: DerivedPart, d: DeriveResult): Frame {
  const T = part.thickness_axis;
  let below = 0;
  let above = 0;
  for (const m of part.machining) {
    if (FACE_AXIS[m.face] !== T) continue;
    if (FACE_IS_MAX[m.face]) above++;
    else below++;
  }
  for (const r of part.profile?.recesses ?? []) {
    if (FACE_IS_MAX[r.side]) above++;
    else below++;
  }
  return {
    part,
    L: part.grain_axis,
    W: part.width_axis,
    T,
    size: { L: part.cut.length, W: part.cut.width, T: part.cut.thickness },
    flip: below > above,
    turn: below > above !== mirrored(part),
    ref: referenceFaces(part, pieceMiddleX(d)),
  };
}

/** How far a place across the drawn part, up its face view, is from the face edge. */
function fromEdge(f: Frame, y: number): number {
  return frameFace(f, 1, false) === f.ref.edge ? y : f.size.W - y;
}

/** How far a place through the drawn part is from the face side. */
function fromSide(f: Frame, z: number): number {
  return frameFace(f, 2, true) === f.ref.side ? f.size.T - z : z;
}

/** Two places' distances from a face, nearer first, as "a to b". */
const span2 = (a: number, b: number) => `${num(Math.min(a, b))} to ${num(Math.max(a, b))}`;

/** A world point in the part's frame: [along, up, through]. */
function inFrame(f: Frame, p: Vec3): Vec3 {
  const at = (a: Axis) => p[AXIS_INDEX[a]]! - f.part.box.min[AXIS_INDEX[a]]!;
  const v = at(f.W);
  const w = at(f.T);
  return [at(f.L), f.turn ? f.size.W - v : v, f.flip ? f.size.T - w : w];
}

function boxInFrame(f: Frame, b: Box): { min: Vec3; max: Vec3 } {
  const a = inFrame(f, b.min);
  const c = inFrame(f, b.max);
  return { min: [0, 1, 2].map((i) => Math.min(a[i]!, c[i]!)) as Vec3, max: [0, 1, 2].map((i) => Math.max(a[i]!, c[i]!)) as Vec3 };
}

/** Which of the frame's axes a world axis is: 0 along, 1 up, 2 through. */
function frameAxis(f: Frame, a: Axis): 0 | 1 | 2 {
  return a === f.L ? 0 : a === f.W ? 1 : 2;
}

/** The face of the piece at one side of the drawn part: the low or high side of its length (0), width (1) or thickness (2). */
function frameFace(f: Frame, k: 0 | 1 | 2, high: boolean): Face {
  const axis = [f.L, f.W, f.T][k]!;
  return AXIS_FACES[axis][(k === 0 ? high : high !== (k === 1 ? f.turn : f.flip)) ? 1 : 0];
}

/** Each view's side of the piece, named as it sits there: the face view's face, the edge view's edge and the end view's end. */
function viewSides(f: Frame) {
  return {
    face: frameFace(f, 2, true),
    edge: frameFace(f, 1, false),
    end: frameFace(f, 0, true),
  };
}

/** Where a part sheet measures from: its left end on the drawing, then its face edge and its face side. */
function positionsText(f: Frame): string {
  return `Along is from the ${sideName(f.part, frameFace(f, 0, false))}. Across is from the face edge and through is from the face side.`;
}

/** The face side and face edge to mark on the part, named as it sits in the piece. */
function referenceText(f: Frame): string {
  return `Face side: the ${sideName(f.part, f.ref.side)}. Face edge: the ${sideName(f.part, f.ref.edge)}.`;
}

const FASTENER_LABELS = new Set(["screw holes", "dowel holes", "pocket holes"]);
/** A Domino mortise is set out by its centre, which the joiner lines up with a pencil mark. */
const centred = (m: Machining) => m.label === DOMINO_MORTISE;

/** What's cut, in a few words for a detail's caption. */
function shortWhat(m: Machining): string {
  if (FASTENER_LABELS.has(m.label)) return `${m.label}, Ø${num(m.diameter_mm ?? 4)}`;
  return `${m.label} ${num(m.width_mm)} wide, ${num(m.depth_mm)} deep`;
}

/** The Domino tenon a mortise takes, thickness by length as Festool names it, such as "5 × 30". */
function dominoTenon(m: Machining, d: DeriveResult): string {
  const p = d.joints.find((j) => j.id === m.joint)?.params;
  return p?.thickness !== undefined && p.length !== undefined ? `${num(p.thickness)} × ${num(p.length)}` : `${num(m.width_mm)} mm`;
}

/**
 * How a Domino is set up for a mortise, on the drawn part. The fence sits on
 * a face across the cutter, and the height dialled in is the distance from
 * that face to the mortise's centre. It's the nearer of the two, the face
 * side or face edge when they're as near, since the fence only reaches so
 * far. The centre line, marked in pencil, is across the mortise's length.
 */
function dominoSetup(f: Frame, m: Machining, b: { min: Vec3; max: Vec3 }) {
  const plunge = frameAxis(f, FACE_AXIS[m.face]);
  const across = ([0, 1, 2] as const).filter((i) => i !== plunge);
  const span = (i: 0 | 1 | 2) => b.max[i]! - b.min[i]!;
  const [h, l] = span(across[0]!) <= span(across[1]!) ? [across[0]!, across[1]!] : [across[1]!, across[0]!];
  const size = [f.size.L, f.size.W, f.size.T][h]!;
  const c = (i: 0 | 1 | 2) => (b.min[i]! + b.max[i]!) / 2;
  const [low, high] = [frameFace(f, h, false), frameFace(f, h, true)];
  const fromLow = c(h);
  const fromHigh = size - c(h);
  const ref = h === 1 ? f.ref.edge : h === 2 ? f.ref.side : null;
  const useLow = Math.abs(fromLow - fromHigh) <= 0.05 ? ref !== high : fromLow < fromHigh;
  const line = l === 0 ? `${num(c(0))} along` : l === 1 ? `${num(fromEdge(f, c(1)))} from the face edge` : `${num(fromSide(f, c(2)))} from the face side`;
  return { fence: sideName(f.part, useLow ? low : high), height: useLow ? fromLow : fromHigh, line, lineAlong: l === 0 };
}

/**
 * A part's machining as its sheet numbers it. Domino mortises for one joint,
 * cut at one setting of the joiner, share a number, since you set the
 * machine once and plunge at each mark. Everything else has its own.
 */
function numbered(f: Frame, d: DeriveResult): Machining[][] {
  const groups = new Map<string, Machining[]>();
  f.part.machining.forEach((m, i) => {
    const set = centred(m) ? dominoSetup(f, m, boxInFrame(f, m.region)) : null;
    const key = set ? JSON.stringify([m.joint, m.face, set.fence, roundCut(set.height), roundCut(m.depth_mm), m.play_mm ?? null, dominoTenon(m, d), lineFrom(set.line)]) : String(i);
    const g = groups.get(key);
    if (g) g.push(m);
    else groups.set(key, [m]);
  });
  return [...groups.values()];
}

/** What a centre line is measured from, in its own words, such as "from the face edge". */
const lineFrom = (line: string) => line.slice(line.indexOf(" ") + 1);

/** Centre lines measured from one place, in order, such as "100, 300, 500 from the face edge". */
function centreLines(lines: string[]): string {
  const at = lines.map((l) => parseFloat(l)).sort((a, b) => a - b);
  return `${[...new Set(at)].map(num).join(", ")} ${lineFrom(lines[0]!)}`;
}

/**
 * A Domino mortise's caption under its detail, one setting a line in
 * Festool's words: the tenon, then the depth stop and the width dial, then
 * the fence's face and height. The centre line goes in too when it's
 * across the part, since a detail can stand for spots at several places along.
 */
function dominoCaption(f: Frame, m: Machining, b: { min: Vec3; max: Vec3 }, d: DeriveResult): string[] {
  const set = dominoSetup(f, m, b);
  return [
    `Domino ${dominoTenon(m, d)}`,
    `Depth ${num(m.depth_mm)}, width ${dominoWidth(m.play_mm)}`,
    `Fence on the ${set.fence} at ${num(set.height)}`,
    ...(set.lineAlong ? [] : [`Centre line at ${set.line}`]),
  ];
}

/** The face edge's mark, a V outside the edge's line with its point on it, the way it's marked on the wood. */
function faceEdgeMark(pen: Pen, x: number, line: number, out: 1 | -1) {
  pen.line(x - 1.1, line + out * 2, x, line + out * 0.4, THIN);
  pen.line(x, line + out * 0.4, x + 1.1, line + out * 2, THIN);
}
const LEFT_STANDING = new Set(["tenon", "tongue"]);

/** Hole centres on the part drawing, in order along, then out from the face edge and the face side. */
function centresInFrame(f: Frame, m: Machining): Vec3[] {
  return (m.centres ?? [])
    .map((c) => inFrame(f, c))
    .sort((a, b) => a[0] - b[0] || fromEdge(f, a[1]) - fromEdge(f, b[1]) || fromSide(f, a[2]) - fromSide(f, b[2]));
}

/** A hole's centre in words, on the face it's drilled into. */
function centreText(f: Frame, drill: 0 | 1 | 2, c: Vec3): string {
  const edge = `${num(fromEdge(f, c[1]))} from the face edge`;
  const side = `${num(fromSide(f, c[2]))} from the face side`;
  if (drill === 2) return `${num(c[0])} along, ${edge}`;
  if (drill === 1) return `${num(c[0])} along, ${side}`;
  return `${edge}, ${side}`;
}


// ---------------------------------------------------------------------------
// A part's shape, on its sheet
// ---------------------------------------------------------------------------

type P = [number, number];

interface FrameHole {
  /** Clockwise on the face view, with the wood on the left of each edge. */
  pts: P[];
  circle?: { centre: P; diameter_mm: number };
  /** Cutouts that overlap make one hole, which has no plain size. */
  joined: boolean;
}

interface FrameSlope {
  /** Its two ends, the one nearer the left end first. */
  a: P;
  b: P;
  /** The edge or end it was cut from, in the drawing's words, such as "top edge". */
  side: string;
  /** Its angle to that edge or end. */
  angle_deg: number;
  /** Along that edge or end, and across it. */
  run_mm: number;
  rise_mm: number;
  /** A unit vector out of the wood, on the face view. */
  out: P;
}

/** A shaped part on its face view: along and up from the corner of its cut box, as the machining is. */
interface FrameShape {
  /** Counter-clockwise, with the wood on the left: the shape you cut, tongues and all. */
  outline: P[];
  holes: FrameHole[];
  loops: Loop[];
  /** The outline's points worth a size: where straight edges meet, leaving out the steps along a curve. */
  corners: P[];
  slopes: FrameSlope[];
}

/** An edge shorter than this may be one step of a curve, which takes no size of its own. */
const CURVE_STEP_MM = 3;
/** Edges that turn this much where they meet make a corner, even beside a curve. */
const SHARP_DEG = 15;

const extent = (pts: P[], k: 0 | 1): [number, number] => [Math.min(...pts.map((q) => q[k])), Math.max(...pts.map((q) => q[k]))];
const degrees = (n: number) => `${Math.round(n * 10) / 10}°`;

/** The points of a loop that take a size: corners between straight edges, and the ends of a curve where it meets one sharply. */
function cornersOf(loop: P[]): P[] {
  const n = loop.length;
  return loop.filter((q, i) => {
    const a = loop[(i + n - 1) % n]!;
    const b = loop[(i + 1) % n]!;
    const d1: P = [q[0] - a[0], q[1] - a[1]];
    const d2: P = [b[0] - q[0], b[1] - q[1]];
    const before = Math.hypot(...d1) >= CURVE_STEP_MM;
    const after = Math.hypot(...d2) >= CURVE_STEP_MM;
    const turn = (Math.abs(Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1])) * 180) / Math.PI;
    return (before && after) || ((before || after) && turn >= SHARP_DEG);
  });
}

/** A bevel on its part's sheet: the side of the drawing it runs along, and the side it comes off. */
interface FrameBevel {
  bevel: SolvedBevel;
  /** The edge's axis on the drawing, 0 along and 1 up, and whether it's the high side of it. */
  k: 0 | 1;
  high: boolean;
  /** Whether it comes off the face you look down on. */
  shows: boolean;
}

/** One part's bevels on its sheet, and the lines they make on the face view. */
interface FrameBevels {
  all: FrameBevel[];
  /** Where each bevel starts on its face, and the mitres where two meet. */
  lines: { a: P; b: P; shows: boolean }[];
}

function bevelsInFrame(f: Frame): FrameBevels | null {
  const p = f.part;
  const pr = p.profile;
  const cut = cutOutline(p);
  if (!pr?.bevels || !cut) return null;
  const size = (a: Axis) => p.nominal.max[AXIS_INDEX[a]] - p.nominal.min[AXIS_INDEX[a]];
  const all = pr.bevels.map((bevel): FrameBevel => {
    const k = FACE_AXIS[bevel.edge] === f.L ? 0 : 1;
    return { bevel, k, high: frameFace(f, k, true) === bevel.edge, shows: frameFace(f, 2, true) === bevel.side };
  });
  const loops = [cut.outline, ...cut.holes];
  const edges = loops.flatMap((l) => l.map((a, i) => [a, l[(i + 1) % l.length]!] as const));
  const seen = new Set<string>();
  const lines: FrameBevels["lines"] = [];
  for (const facet of bevelledBody(loops, pr.bevels, pr.u, [size(pr.u), size(pr.v)], size(f.T)).facets) {
    for (const l of facet.loops) {
      l.forEach((a, i) => {
        const b = l[(i + 1) % l.length]!;
        const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        // The part's own edges are drawn already.
        if (edges.some(([x, y]) => segmentDistance(m, m, x, y) < EPS)) return;
        const key = [facet.bevel.side, ...m.map((v) => v.toFixed(2))].join();
        if (seen.has(key)) return;
        seen.add(key);
        lines.push({ a: onFace(f, a), b: onFace(f, b), shows: frameFace(f, 2, true) === facet.bevel.side });
      });
    }
  }
  return { all, lines };
}

/** The sides a part shows end on, as the drawing sees it: the edge view along its length, or the end view across its width. Between lo and hi, with the bevels on its two far sides cut off. */
function bevelledSide(f: Frame, bevels: FrameBevel[], k: 0 | 1, lo: number, hi: number): P[] {
  const at = (high: boolean, shows: boolean) => bevels.find((b) => b.k === k && b.high === high && b.shows === shows)?.bevel;
  const T = f.size.T;
  const corner = (high: boolean, top: boolean): P[] => {
    const b = at(high, top);
    const q = high ? hi : lo;
    const z = top ? T : 0;
    if (!b) return [[q, z]];
    const square: P = [q, top ? T - b.across_mm : b.across_mm];
    const start: P = [high ? hi - b.down_mm : lo + b.down_mm, z];
    // Round the side the same way: low then high underneath, high then low on top.
    return high === top ? [square, start] : [start, square];
  };
  return [...corner(false, false), ...corner(true, false), ...corner(true, true), ...corner(false, true)];
}

/** Where a bevel starts through the thickness on the drawing. */
const squareAt = (f: Frame, b: FrameBevel) => (b.shows ? f.size.T - b.bevel.across_mm : b.bevel.across_mm);

/** What to cut for each bevel, in the drawing's words, with where its balloon points. */
function bevelNotes(f: Frame, bevels: FrameBevel[]): { text: string; at: P }[] {
  return bevels.map(({ bevel: b, k, high }) => {
    const where = sideName(f.part, b.edge);
    const full = k === 0 ? f.size.L : f.size.W;
    const half = b.down_mm / 2;
    const q = high ? full - half : half;
    // A third of the way along its edge, clear of what sits in the middle.
    const at: P = k === 0 ? [q, f.size.W / 3] : [f.size.L / 3, q];
    const keeps = frameFace(f, 2, frameFace(f, 2, true) !== b.side);
    return {
      text: `${where[0]!.toUpperCase()}${where.slice(1)} bevelled ${num(b.across_mm)} across the thickness and ${num(b.down_mm)} ${bevelReach(b)}, ${bevelAngle(b)}, leaving ${num(b.left_mm)} square at the ${keeps}.`,
      at,
    };
  });
}

/** One edge's bevels drawn larger, looking along the edge: its true shape, with the sizes to set out and the saw's tilt. */
interface BevelSection {
  edge: Face;
  bevels: FrameBevel[];
  /** How far in from the edge it draws. */
  depth_mm: number;
  caption: string[];
}

function bevelSections(f: Frame, bevels: FrameBevel[]): BevelSection[] {
  return [...new Set(bevels.map((b) => b.bevel.edge))].map((edge) => {
    const own = bevels.filter((b) => b.bevel.edge === edge);
    const reach = Math.max(...own.map((b) => b.bevel.down_mm));
    const full = own[0]!.k === 0 ? f.size.L : f.size.W;
    const left = f.size.T - own.reduce((s, b) => s + b.bevel.across_mm, 0);
    const keeps = own.length > 1 ? "in the middle" : `at the ${frameFace(f, 2, !own[0]!.shows)}`;
    return {
      edge,
      bevels: own,
      depth_mm: Math.min(full, reach + Math.max(6, reach / 2)),
      caption: [...own.map((b) => `Off the ${b.bevel.side} face, ${bevelAngle(b.bevel)}`), `${num(left)} left square ${keeps}`],
    };
  });
}

const sectionLabel = (f: Frame, s: BevelSection, scale: number) => `Bevel on the ${sideName(f.part, s.edge)}, 1:${scale}`;

/** The room a row of bevel sections takes at 1:scale: each one's left edge for its wood, and the row's size. */
function bevelRow(f: Frame, sections: BevelSection[], scale: number) {
  const side = dimMargin(1);
  const wood = f.size.T / scale;
  const boxes = sections.map((s) => {
    const words = Math.max(textWidth_mm(sectionLabel(f, s, scale), 3, true), ...s.caption.map((l) => textWidth_mm(l, CAPTION)));
    return { w: Math.max(side * 2 + wood, words + 4), h: dimMargin(1) + s.depth_mm / scale + LABEL + s.caption.length * CAPTION_LINE };
  });
  return { scale, boxes, side, w: boxes.reduce((t, b) => t + b.w, 0) + 10 * (boxes.length - 1), h: Math.max(...boxes.map((b) => b.h)) };
}

/** A place on the part's face, from its corner at nominal.min, on the face view. */
function onFace(f: Frame, q: Pt): P {
  const p = f.part;
  const w: Vec3 = [...p.nominal.min];
  w[AXIS_INDEX[p.profile!.u]] += q[0];
  w[AXIS_INDEX[p.profile!.v]] += q[1];
  const c = inFrame(f, w);
  return [c[0], c[1]];
}

/** A shaped part's outline, holes and slopes on its face view, or null for a part that keeps its blank's outline. */
function shapeInFrame(f: Frame): FrameShape | null {
  const p = f.part;
  const pr = p.profile;
  const cut = cutOutline(p);
  if (!pr || !cut || keepsOutline(p)) return null;
  const flat = (q: Pt) => onFace(f, q);
  let outline = cut.outline.map(flat);
  let holes: FrameHole[] = pr.holes.map((h) => ({
    pts: h.points_mm.map(flat),
    joined: h.id.includes("+"),
    ...(h.circle ? { circle: { centre: flat(h.circle.centre_mm), diameter_mm: h.circle.diameter_mm } } : {}),
  }));
  // Seen from the other side, each loop runs the other way round.
  const turned = signedArea(outline) < 0;
  if (turned) {
    outline = [...outline].reverse();
    holes = holes.map((h) => ({ ...h, pts: [...h.pts].reverse() }));
  }
  // Slopes are the outline's slanting edges. Tongues only go on uncut stretches, so they never touch one.
  const slopes: FrameSlope[] = [];
  pr.outline_mm.forEach((q, i) => {
    const a = flat(q);
    const b = flat(pr.outline_mm[(i + 1) % pr.outline_mm.length]!);
    const dx = Math.abs(b[0] - a[0]);
    const dy = Math.abs(b[1] - a[1]);
    if (dx <= EPS || dy <= EPS || Math.hypot(dx, dy) < CURVE_STEP_MM) return;
    const face = pr.edge_faces[i]!;
    const onEnd = FACE_AXIS[face] === f.L;
    const [run, rise] = onEnd ? [dy, dx] : [dx, dy];
    const l = Math.hypot(dx, dy);
    const [from, to] = turned ? [b, a] : [a, b];
    const out: P = [(to[1] - from[1]) / l, (from[0] - to[0]) / l];
    const [left, right] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
    slopes.push({ a: left, b: right, side: sideName(p, face), angle_deg: (Math.atan(rise / run) * 180) / Math.PI, run_mm: run, rise_mm: rise, out });
  });
  return { outline, holes, loops: [outline, ...holes.map((h) => h.pts)], corners: cornersOf(outline), slopes };
}

/** A recess on its part's sheet: its opening on the face view, and where it runs through the thickness. */
interface FrameRecess extends FrameHole {
  recess: SolvedRecess;
  z: [number, number];
  /** Whether it's cut into the face you look down on. */
  shows: boolean;
}

function recessesInFrame(f: Frame): FrameRecess[] {
  return (f.part.profile?.recesses ?? []).map((recess) => {
    const shows = frameFace(f, 2, true) === recess.side;
    return {
      recess,
      pts: recess.points_mm.map((q) => onFace(f, q)),
      ...(recess.circle ? { circle: { centre: onFace(f, recess.circle.centre_mm), diameter_mm: recess.circle.diameter_mm } } : {}),
      joined: false,
      z: shows ? [f.size.T - recess.depth_mm, f.size.T] : [0, recess.depth_mm],
      shows,
    };
  });
}

/** One note on a part's shape, and each place its number points to. */
interface ShapeNote {
  text: string;
  at: P;
  /** The other places the same note is for. */
  more?: P[];
}

/** What's left to say of a recess: what it's for, and whether it waits. */
const recessWhy = (r: SolvedRecess) => [noteSentence(r.note), r.after_glue ? "Drill it once the glue is dry." : ""].filter(Boolean).map((t) => ` ${t}`).join("");

/** What to cut for each recess, in the drawing's words, with where its balloon points. Drilled holes that are the same but for their places share a note. */
function recessNotes(f: Frame, recesses: FrameRecess[]): ShapeNote[] {
  const sets = groupsOf(recesses, (h) => (isDrilled(h.recess) ? JSON.stringify([h.recess.side, roundCut(h.recess.depth_mm), roundCut(h.circle!.diameter_mm), recessWhy(h.recess)]) : h.recess.id));
  return sets.map((set) => {
    const h = set[0]!;
    const into = `${num(h.recess.depth_mm)} deep in the ${sideName(f.part, h.recess.side)}`;
    if (isDrilled(h.recess)) {
      const at = set.map((x) => x.circle!.centre).sort((a, b) => a[0] - b[0] || fromEdge(f, a[1]) - fromEdge(f, b[1]));
      const many = at.length > 1;
      const why = many ? recessWhy(h.recess).replace("Drill it once", "Drill them once") : recessWhy(h.recess);
      return { text: `${many ? `${at.length} × ` : ""}Ø${num(h.circle!.diameter_mm)} hole, ${into}, ${many ? "centres" : "centre"} ${gridText(f, at)}.${why}`, at: at[0]!, ...(many ? { more: at.slice(1) } : {}) };
    }
    if (h.circle) {
      const [x, y] = h.circle.centre;
      return { text: `Ø${num(h.circle.diameter_mm)} recess, ${into}, centre ${num(x)} along, ${num(fromEdge(f, y))} from the face edge.${recessWhy(h.recess)}`, at: [x, y] };
    }
    const [x0, x1] = extent(h.pts, 0);
    const [y0, y1] = extent(h.pts, 1);
    const r = cornerRadius(h);
    const corners = r > 0.05 ? `, corners rounded to ${num(r)}` : "";
    return {
      text: `${num(x1 - x0)} × ${num(y1 - y0)} recess, ${into}${corners}, at ${span2(x0, x1)} along, ${span2(fromEdge(f, y0), fromEdge(f, y1))} from the face edge, centre ${num((x0 + x1) / 2)} along, ${num(fromEdge(f, (y0 + y1) / 2))} from it.${recessWhy(h.recess)}`,
      at: [(x0 + x1) / 2, (y0 + y1) / 2],
    };
  });
}

/** Centres in words, each place along once with every place across it: "55 and 87 along, 20 from the face edge". */
function gridText(f: Frame, at: P[]): string {
  const across = groupsOf(at, (q) => num(q[0]));
  const lines = groupsOf(across.map((qs) => ({ x: num(qs[0]![0]), ys: listed([...new Set(qs.map((q) => roundCut(fromEdge(f, q[1]))))].sort((a, b) => a - b).map(num)) })), (r) => r.ys);
  return lines.map((rows) => `${listed(rows.map((r) => r.x))} along, ${rows[0]!.ys} from the face edge`).join("; ");
}

/** The screw holes of the drawer slides on a part, where the maker's figures give them. */
interface SlideScrews {
  /** One for each slide. */
  slides: { slide: string; face: Face; holes: P[]; more: P[]; when: string }[];
  notes: ShapeNote[];
  /** On this part only, or not drawn because the row's other parts have theirs elsewhere. */
  drawn: boolean;
}

const slidesOf = new WeakMap<DeriveResult, SlidePositions | null>();

function slideHoles(f: Frame, d: DeriveResult): SlideScrews["slides"] {
  if (!slidesOf.has(d)) slidesOf.set(d, slidePositions(d));
  const b = f.part.box;
  return (slidesOf.get(d)?.parts ?? [])
    .filter((p) => p.part === f.part.id)
    .flatMap((p) =>
      p.places.flatMap((s) => {
        if (!s.holes) return [];
        const along = FACE_AXIS[p.front];
        const spot = (back: number): P => {
          const q: Vec3 = [...b.min];
          q[1] = b.min[1] + s.holes!.up_mm;
          q[AXIS_INDEX[along]] = FACE_IS_MAX[p.front] ? b.max[AXIS_INDEX[along]] - back : b.min[AXIS_INDEX[along]] + back;
          const [x, y] = inFrame(f, q);
          return [x, y];
        };
        return [{ slide: s.slide, face: p.face, holes: s.holes.back_mm.map(spot), more: (s.holes.more?.back_mm ?? []).map(spot), when: s.holes.more?.when ?? "" }];
      }),
    );
}

/** Words measured from a part's own face edge, naming that edge and the end it's along from, for a part whose row draws another that stands differently. */
function ownEdges(f: Frame, words: string): string {
  return words.replaceAll("from the face edge", `from its ${sideName(f.part, f.ref.edge)}`).replaceAll(" along", ` along from its ${sideName(f.part, frameFace(f, 0, false))}`);
}
/** Whether a part is measured from the same edge and end as the one its row's sheet draws. */
const measuredAlike = (a: Frame, b: Frame) => a.ref.edge === b.ref.edge && a.L === b.L;

/** A row's slide screw holes. Two sides on one row are cut alike, yet carry their slides on opposite faces, so those are told apart by name. */
function slideScrews(row: CutRow, d: DeriveResult): SlideScrews {
  const notesFor = (id: string): { slides: SlideScrews["slides"]; notes: ShapeNote[] } => {
    const f = frameOf(d.byId.get(id)!, d);
    const same = measuredAlike(f, frameOf(d.byId.get(row.parts[0]!)!, d));
    const slides = slideHoles(f, d);
    const notes = groupsOf(slides, (s) => JSON.stringify([s.face, s.slide.replace(/,? (left|right)\b/gi, "").split(", ").slice(0, 2), s.when, !!s.more.length])).map((set): ShapeNote => {
      const all = set.flatMap((s) => s.holes);
      const more = set.flatMap((s) => s.more);
      const names = [...new Set(set.map((s) => s.slide))];
      const what = names.length > 1 ? `the ${set.length} drawer slides here` : names[0]!;
      const text = (t: string) => (same ? t : ownEdges(f, t));
      return {
        text: text(`${all.length} screw holes in the ${sideName(f.part, set[0]!.face)} for ${what}, centres ${gridText(f, all)}.${more.length ? ` ${set[0]!.when[0]!.toUpperCase()}${set[0]!.when.slice(1)}, ${more.length} more at ${gridText(f, more)}.` : ""} The maker's screw sets their size.`),
        at: set[0]!.holes[0]!,
        more: set.slice(1).map((s) => s.holes[0]!),
      };
    });
    return { slides, notes };
  };
  const all = row.parts.map((id) => ({ id, ...notesFor(id) }));
  const sets = groupsOf(all, (x) => JSON.stringify(x.notes.map((n) => n.text)));
  if (sets.length <= 1) return { slides: all[0]?.slides ?? [], notes: all[0]?.notes ?? [], drawn: true };
  const names = (set: typeof all) => listed(set.map((x) => x.id));
  return { slides: [], drawn: false, notes: sets.flatMap((set) => set[0]!.notes.map((n) => ({ ...n, more: [], text: `On ${names(set)} only: ${n.text} They're drawn on the slide positions sheet.` }))) };
}

/** A rectangular hole's corner radius, from the straight run along its longer side. */
function cornerRadius(h: FrameHole): number {
  const [x0, x1] = extent(h.pts, 0);
  const [y0, y1] = extent(h.pts, 1);
  const long: 0 | 1 = x1 - x0 >= y1 - y0 ? 0 : 1;
  const size = long === 0 ? x1 - x0 : y1 - y0;
  const short = long === 0 ? y1 - y0 : x1 - x0;
  const across: 0 | 1 = long === 0 ? 1 : 0;
  // The longest straight edge along the long side: the side less a radius at each end.
  const run = Math.max(
    0,
    ...h.pts.map((q, i) => {
      const b = h.pts[(i + 1) % h.pts.length]!;
      return Math.abs(q[across] - b[across]) <= EPS ? Math.abs(b[long] - q[long]) : 0;
    }),
  );
  return run > EPS ? (size - run) / 2 : short / 2;
}

/** What to cut for the shape, in the drawing's words, each with where its balloon points. */
function shapeNotes(f: Frame, s: FrameShape): { text: string; at: P }[] {
  const out: { text: string; at: P }[] = [];
  for (const { a, b, side: where, angle_deg } of s.slopes) {
    const side = where[0]!.toUpperCase() + where.slice(1);
    // The balloon points a third of the way along, clear of the angle written past the middle.
    out.push({
      text: `${side} cut on a slope from ${num(a[0])} along, ${num(fromEdge(f, a[1]))} from the face edge, to ${num(b[0])} along, ${num(fromEdge(f, b[1]))} from it, ${degrees(angle_deg)}.`,
      at: [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3],
    });
  }
  for (const h of s.holes) {
    if (h.circle) {
      const [x, y] = h.circle.centre;
      out.push({ text: `Ø${num(h.circle.diameter_mm)} hole right through, centre ${num(x)} along, ${num(fromEdge(f, y))} from the face edge.`, at: [x, y] });
      continue;
    }
    const [x0, x1] = extent(h.pts, 0);
    const [y0, y1] = extent(h.pts, 1);
    const r = h.joined ? 0 : cornerRadius(h);
    const corners = r > 0.05 ? `, corners rounded to ${num(r)}` : "";
    const what = h.joined ? `Cutout right through, ${num(x1 - x0)} × ${num(y1 - y0)} overall` : `${num(x1 - x0)} × ${num(y1 - y0)} cutout right through${corners}`;
    out.push({ text: `${what}, at ${span2(x0, x1)} along, ${span2(fromEdge(f, y0), fromEdge(f, y1))} from the face edge.`, at: [(x0 + x1) / 2, (y0 + y1) / 2] });
  }
  return out;
}

/**
 * The edges a side view of a shaped part sees, as places across it: the
 * corners at each end of an edge that faces the view, unless more wood
 * stands in front of it. look is 0 for the edge view, which looks up at the
 * bottom edge, and 1 for the end view, which looks at the right end.
 */
function seenLines(s: FrameShape, look: 0 | 1): number[] {
  const [lo, hi] = extent(s.outline, look);
  const corner = new Set(s.corners);
  const out: number[] = [];
  s.outline.forEach((a, i) => {
    const b = s.outline[(i + 1) % s.outline.length]!;
    const n: P = [b[1] - a[1], a[0] - b[0]];
    const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (look === 0) {
      if (n[1] >= -EPS) return;
      if (sliceIntervals(s.loops, 0, m[0]).some(([, top]) => top < m[1] - EPS)) return;
    } else {
      if (n[0] <= EPS) return;
      if (sliceIntervals(s.loops, 1, m[1]).some(([start]) => start > m[0] + EPS)) return;
    }
    for (const q of [a, b]) if (corner.has(q) && q[look] > lo + 0.05 && q[look] < hi - 0.05) out.push(q[look]);
  });
  return uniqueSorted(out);
}

/** What to cut, in the cut list's words, and where it runs on this drawing, from one side to the other on each axis. */
function noteText(f: Frame, group: Machining[], d: DeriveResult): string {
  const m = group[0]!;
  const what = machiningText({ ...m, with: machiningWith(m) }, f.part, { at: false });
  if (FASTENER_LABELS.has(m.label)) {
    const drill = frameAxis(f, FACE_AXIS[m.face]);
    const centres = centresInFrame(f, m).map((c) => centreText(f, drill, c));
    return `${what}. Centres ${centres.join("; ")}.`;
  }
  const b = boxInFrame(f, m.region);
  if (centred(m)) {
    // How to set the joiner up for them: the fence's face and height, then each pencil centre line.
    const sets = group.map((g) => dominoSetup(f, g, boxInFrame(f, g.region)));
    const many = group.length > 1;
    return `${many ? `${group.length} × ` : ""}${what}. Fence on the ${sets[0]!.fence} at ${num(sets[0]!.height)}, centre ${many ? "lines" : "line"} at ${centreLines(sets.map((x) => x.line))}.`;
  }
  // A cut into a broad face says which in its words. Any other says how far through it sits.
  const onFace = b.max[2] >= f.size.T - EPS || b.min[2] <= EPS;
  const depth = onFace ? "" : `, ${span2(fromSide(f, b.min[2]), fromSide(f, b.max[2]))} from the face side`;
  return `${what}. At ${span2(b.min[0], b.max[0])} along, ${span2(fromEdge(f, b.min[1]), fromEdge(f, b.max[1]))} from the face edge${depth}.`;
}

/** A part's sheet in words, for a reader with no drawing to look at. */
export interface PartSheetText {
  /** The sheet's number in the workshop drawings. */
  sheet: number;
  row: number;
  name: string;
  qty: number;
  parts: string[];
  /** Such as "Cut to 400 long × 520 wide × 30 thick". */
  cut: string;
  material: string;
  /** The side of the piece each view shows, such as "bottom face", "front edge" and "right end". */
  views: { face: string; edge: string; end: string };
  /** One line per piece of machining, with mortises cut at one setting together, then one for each slope, hole, recess and bevel, numbered as on the sheet. */
  notes: string[];
  /** The face side and face edge to mark on the part. */
  reference: string;
  /** Which end along is measured from, and that across and through are from the face edge and face side. */
  positions: string;
}

/** The words on a part's sheet: its cut size, the side each view shows, its notes and where they're measured from. */
function sheetWords(row: CutRow, d: DeriveResult, sheet: number): PartSheetText {
  const part = d.byId.get(row.parts[0]!)!;
  const f = frameOf(part, d);
  const shape = shapeInFrame(f);
  const bevels = bevelsInFrame(f);
  const looks = viewSides(f);
  return {
    sheet,
    row: row.row,
    name: row.name,
    qty: row.qty,
    parts: row.parts,
    cut: `Cut to ${fmt(row.length_mm)} long × ${fmt(row.width_mm)} wide × ${fmt(row.thickness_mm)} thick`,
    material: `${row.material_name}${row.grain ? ", grain along the length" : ""}`,
    views: { face: sideName(part, looks.face), edge: sideName(part, looks.edge), end: sideName(part, looks.end) },
    notes: [...numbered(f, d).map((g) => noteText(f, g, d)), ...(shape ? shapeNotes(f, shape).map((x) => x.text) : []), ...recessNotes(f, recessesInFrame(f)).map((x) => x.text), ...slideScrews(row, d).notes.map((x) => x.text), ...(bevels ? bevelNotes(f, bevels.all).map((x) => x.text) : [])],
    reference: referenceText(f),
    positions: positionsText(f),
  };
}

/**
 * Each part sheet of the workshop drawings in words, in sheet order, so a
 * chat with no drawing can read what each sheet says.
 */
export function partSheetTexts(design: Design, d: DeriveResult, list: CutList = cutList(design, d)): PartSheetText[] {
  const sheetOf = sheetNumbers(list);
  return list.rows.map((row) => sheetWords(row, d, sheetOf.get(row.row)!));
}

/** The sheet each row's drawing is on, after the general arrangement: the same on either paper, with the notes or without. */
const sheetNumbers = (list: CutList) => new Map(list.rows.map((row, i) => [row.row, i + 2]));

/** Every row's drawing, in the cut list's order, then any notes that took a sheet of their own. */
function partSet(list: CutList, d: DeriveResult, paper: Paper, withNotes: boolean): { parts: Sheet[]; sheetOf: Map<number, number> } {
  const sheetOf = sheetNumbers(list);
  const sheets = list.rows.map((row) => partSheets(row, d, paper, withNotes, sheetOf.get(row.row)!));
  return { parts: [...sheets.map(([drawing]) => drawing!), ...sheets.flatMap(([, ...notes]) => notes)], sheetOf };
}

/**
 * Where a part sheet's numbered notes go: nowhere, under its views, in a
 * column beside them, or on a sheet of their own, which leaves the whole
 * page to the drawing.
 */
type NotesAt = "off" | "under" | "beside" | "apart";
/** How wide a column of notes beside the views is, and how far off them. */
const NOTES_W = 96;
const NOTES_TEXT = 3.3;
const NOTES_LINE = 4.5;
const NOTES_GAP = 8;

interface DrawnPart {
  sheet: Sheet;
  notes: NotesAt;
  /** The views or the notes run past the room they have. */
  over: boolean;
}

/** A cut-list row's sheets: its drawing, and its notes apart when sharing a page would shrink the views. */
function partSheets(row: CutRow, d: DeriveResult, paper: Paper, withNotes: boolean, sheet: number): Sheet[] {
  const first = partSheet(row, d, paper, withNotes ? "under" : "off");
  if (first.notes === "off") return [first.sheet];
  // The place for the notes that leaves the views largest. A page of their own has to make the views far bigger to be worth turning to.
  const size = (x: DrawnPart) => (x.over ? Infinity : x.sheet.scale! * (x.notes === "apart" ? 1.7 : 1));
  const best = (["beside", "apart"] as const).map((at) => partSheet(row, d, paper, at)).reduce((a, b) => (size(b) < size(a) ? b : a), first);
  return best.notes === "apart" ? [best.sheet, ...notesSheets(row, d, paper, sheet)] : [best.sheet];
}

/** A part's notes on their own, which follow the last part's drawing. */
function notesSheets(row: CutRow, d: DeriveResult, paper: Paper, sheet: number): Sheet[] {
  const words = sheetWords(row, d, sheet);
  const area = drawingArea(paper);
  const size = 3.6;
  const sheets: Sheet[] = [];
  let pen = new Pen();
  let y = 0;
  const start = () => {
    const sheet = blankSheet("part", `Part ${row.row}: ${row.name}, notes`, paper, null);
    sheet.row = row.row;
    sheets.push(sheet);
    pen = new Pen();
    sheet.marks = pen.marks;
    y = area.y + 5;
    pen.text(area.x, y, clip(`${row.row}. ${row.name}, notes`, area.w, 5, true), { size_mm: 5, bold: true });
    y += 6.5;
    for (const line of wrap(`The numbers are on this part's drawing, sheet ${words.sheet}. ${words.reference} ${words.positions}`, area.w, TEXT)) {
      pen.text(area.x, y, line);
      y += LINE;
    }
    y += 5;
  };
  start();
  words.notes.forEach((note, k) => {
    const lines = wrap(note, area.w - 10, size);
    if (y + lines.length * 5 > area.y + area.h) start();
    balloon(pen, area.x + 2.6, y - 1.2, k + 1);
    for (const line of lines) {
      pen.text(area.x + 9, y, line, { size_mm: size });
      y += 5;
    }
    y += 2.5;
  });
  return sheets;
}

/** How big a numbered balloon is. */
const BALLOON = 2.5;
function balloon(pen: Pen, x: number, y: number, n: number) {
  pen.circle(x, y, BALLOON, { stroke_mm: THIN, fill: "#ffffff" });
  pen.text(x, y + (TEXT * CAP) / 2, String(n), { anchor: "middle", bold: true });
}

// ---------------------------------------------------------------------------
// Each cut's width and depth, on a sheet with no notes
// ---------------------------------------------------------------------------

type Rect = readonly [x: number, y: number, w: number, h: number];

/** A cut's width and depth in the fewest words, such as "18 × 6 deep". Null for work with no depth to set. */
function cutSize(m: Machining): string | null {
  if (m.label === "notch" || m.label === "screw holes" || m.label === "dowel holes" || centred(m)) return null;
  if (m.label === "pocket holes") return "pockets, set by jig";
  if (LEFT_STANDING.has(m.label)) return `${num(m.width_mm)} thick, ${num(m.depth_mm)} long`;
  if (m.label === "through slot" || m.label === "open slot") return `${num(m.width_mm)} wide, right through`;
  return `${num(m.width_mm)} × ${num(m.depth_mm)} deep`;
}

/** A cut's width and depth with its name, for a sheet that has no room to write them beside the cuts. */
function cutSizeLine(m: Machining): string {
  const size = cutSize(m)!;
  return m.label === "pocket holes" ? size : `${m.label} for ${machiningWith(m)} ${size}`;
}

/** The straight lines in a mark, to keep writing off them. A circle counts as its twelve sides. */
function segmentsOf(m: Mark): [Pt, Pt][] {
  const round = (pts: Pt[]) => pts.map((q, i): [Pt, Pt] => [q, pts[(i + 1) % pts.length]!]);
  if (m.kind === "line") return [[[m.x1_mm, m.y1_mm], [m.x2_mm, m.y2_mm]]];
  if (m.kind === "circle") return round(Array.from({ length: 12 }, (_, k): Pt => [m.cx_mm + m.r_mm * Math.cos((k * Math.PI) / 6), m.cy_mm + m.r_mm * Math.sin((k * Math.PI) / 6)]));
  return m.kind === "shape" && m.stroke_mm > 0 ? [m.points_mm, ...(m.holes_mm ?? [])].flatMap(round) : [];
}

type TextBox = [number, number, number, number];
const boxesMeet = (a: TextBox, b: TextBox, pad = 0) => a[0] - pad < b[2] && a[2] + pad > b[0] && a[1] - pad < b[3] && a[3] + pad > b[1];

/** Whether a straight line passes through a box. */
function crossesBox([a, b]: [Pt, Pt], [x0, y0, x1, y1]: TextBox): boolean {
  let [lo, hi] = [0, 1];
  for (const [p, v, min, max] of [
    [a[0], b[0] - a[0], x0, x1],
    [a[1], b[1] - a[1], y0, y1],
  ] as const) {
    if (Math.abs(v) < 1e-9) {
      if (p <= min || p >= max) return false;
      continue;
    }
    const [t0, t1] = [(min - p) / v, (max - p) / v];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  return hi - lo > 1e-9;
}

/** To a thousandth of a millimetre, since computers differ in the last digit of a sine and a sheet should be the same from any of them. */
const fine = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Writes each cut's size inside it or beside it with a leader, clear of
 * everything written already. It keeps off every line where it can. Where
 * it can't, the writing gets a white ground, so the line stops at it.
 * False when one finds no room.
 */
function writeCutSizes(pen: Pen, cuts: { at: Rect; text: string }[], within: TextBox): boolean {
  const written = pen.marks.flatMap((m) => (m.kind === "text" ? [textBox(m)] : []));
  const lines = pen.marks.flatMap(segmentsOf);
  const tall = TEXT * CAP;
  for (const { at: [x, y, w, h], text } of cuts) {
    const long = textWidth_mm(text, TEXT);
    const spots = [0.5, 0.25, 0.75, 0.1, 0.9].map((k): Pt => (w >= h ? [x + w * k, y + h / 2] : [x + w / 2, y + h * k]));
    const places = [0, 5, 8, 11, 15, 20, 26, 34].flatMap((r) => (r ? Array.from({ length: 16 }, (_, k): Pt => [fine(r * Math.cos((k * Math.PI) / 8)), fine(r * Math.sin((k * Math.PI) / 8))]) : [[0, 0] as Pt]));
    let best: { cost: number; box: TextBox; middle: Pt; vertical: boolean; from: Pt | null; ground: boolean } | null = null;
    for (const vertical of [false, true]) {
      const [bw, bh] = vertical ? [tall, long] : [long, tall];
      for (const [dx, dy] of places) {
        for (const [sx, sy] of spots) {
          const middle: Pt = [sx + dx, sy + dy];
          const box: TextBox = [middle[0] - bw / 2, middle[1] - bh / 2, middle[0] + bw / 2, middle[1] + bh / 2];
          const inside = box[0] > x + 0.3 && box[2] < x + w - 0.3 && box[1] > y + 0.3 && box[3] < y + h - 0.3;
          // The leader runs from the writing to the nearest part of its cut.
          const to: Pt = [Math.min(Math.max(middle[0], x), x + w), Math.min(Math.max(middle[1], y), y + h)];
          const from: Pt = [Math.min(Math.max(to[0], box[0] - 0.6), box[2] + 0.6), Math.min(Math.max(to[1], box[1] - 0.6), box[3] + 0.6)];
          let cost = (vertical ? 3 : 0) + (inside ? 0 : 6 + Math.hypot(to[0] - from[0], to[1] - from[1]));
          if (best && cost >= best.cost) continue;
          if (box[0] < within[0] || box[2] > within[2] || box[1] < within[1] || box[3] > within[3]) continue;
          if (written.some((b) => boxesMeet(box, b, 0.7)) || (!inside && written.some((b) => crossesBox([from, to], b)))) continue;
          const crossed = lines.filter((l) => crossesBox(l, [box[0] - 0.4, box[1] - 0.4, box[2] + 0.4, box[3] + 0.4])).length;
          cost += crossed * 14;
          if (best && cost >= best.cost) continue;
          best = { cost, box, middle, vertical, from: inside ? null : from, ground: crossed > 0 };
        }
      }
    }
    if (!best) return false;
    const { box, middle, vertical, from } = best;
    if (best.ground) pen.rect(box[0] - 0.4, box[1] - 0.4, box[2] - box[0] + 0.8, box[3] - box[1] + 0.8, { stroke_mm: 0, fill: "#ffffff" });
    if (from) {
      const to: Pt = [Math.min(Math.max(middle[0], x), x + w), Math.min(Math.max(middle[1], y), y + h)];
      pen.line(...from, ...to, FINE);
      pen.circle(...to, 0.45, { stroke_mm: FINE, fill: "#000000" });
      lines.push([from, to]);
    }
    if (vertical) pen.text(box[2], middle[1], text, { anchor: "middle", vertical: true });
    else pen.text(middle[0], box[3], text, { anchor: "middle" });
    written.push(box);
  }
  return true;
}

/** sizes says where a sheet with no notes gives each cut's width and depth: beside the cut, or in a line under the views when one has no room there. */
function partSheet(row: CutRow, d: DeriveResult, paper: Paper, notesAt: NotesAt = "off", sizes: "drawn" | "listed" = "drawn"): DrawnPart {
  const withNotes = notesAt !== "off";
  const part = d.byId.get(row.parts[0]!)!;
  const f = frameOf(part, d);
  const words = sheetWords(row, d, 0);
  const { L, W, T } = f.size;
  const area = drawingArea(paper);
  const sheet = blankSheet("part", `Part ${row.row}: ${row.name}`, paper, 1);
  sheet.row = row.row;
  const pen = new Pen();

  // The header: what it is, how many, and its cut size.
  const hx = area.x;
  let hy = area.y + 5;
  pen.text(hx, hy, clip(`${row.row}. ${row.name}`, area.w - 40, 5, true), { size_mm: 5, bold: true });
  pen.text(area.x + area.w, hy, `Make ${row.qty}`, { size_mm: 5, bold: true, anchor: "end" });
  hy += 7;
  // The cut list's own numbers, so the two can't disagree, beside the two faces to mark on the wood, which every size across and through it is measured from.
  pen.text(hx, hy, words.cut, { size_mm: 3.8, bold: true });
  pen.text(area.x + area.w, hy, words.reference, { size_mm: 3.2, bold: true, anchor: "end" });
  hy += 5;
  const materialW = Math.min(area.w * 0.6, textWidth_mm(words.material, TEXT));
  pen.text(hx, hy, clip(words.material, materialW + 1, TEXT));
  pen.text(area.x + area.w, hy, clip(`Parts: ${row.parts.join(", ")}`, area.w - materialW - 8, TEXT), { colour: GREY, anchor: "end" });
  const top = hy + 3;

  // The notes: one numbered line per piece of machining, then one for each
  // slope, hole, recess and bevel the part's cuts make, under the views.
  const shape = shapeInFrame(f);
  const recesses = recessesInFrame(f);
  // No view shows how deep a recess goes in figures, so its sheet always has its notes.
  const screws = slideScrews(row, d);
  if ((recesses.length || screws.notes.length) && !withNotes) return partSheet(row, d, paper, "under");
  const bevels = bevelsInFrame(f);
  const shaped = [...(shape ? shapeNotes(f, shape) : []), ...recessNotes(f, recesses), ...screws.notes, ...(bevels ? bevelNotes(f, bevels.all) : [])] as ShapeNote[];
  // They're left off unless asked, which leaves their room to the details. A part with nothing to cut still says so.
  const notes = notesAt === "under" || notesAt === "beside" ? words.notes : [];
  const plain = !words.notes.length;
  const beside = notesAt === "beside";
  const noteLines = notes.map((n) => wrap(n, (beside ? NOTES_W : area.w) - 8, NOTES_TEXT));
  const listH = notes.length ? 5.5 + noteLines.reduce((t, l) => t + l.length * NOTES_LINE + 1.6, 0) : 0;
  const standing = part.machining.some((m) => LEFT_STANDING.has(m.label)) ? " An outline at an end is a tenon or tongue." : "";
  const sized = withNotes ? [] : part.machining.filter((m) => cutSize(m));
  const listed = sizes === "listed" && sized.length ? ` Cut sizes, width × depth: ${[...new Set(sized.map(cutSizeLine))].join("; ")}.` : "";
  const reads = sized.some((m) => cutSize(m)!.endsWith("deep")) && !listed ? " Cut sizes are width × depth." : "";
  const legend = wrap(`Grey is cut away and dashed is out of sight.${standing}${reads}${listed} ${words.positions} A V marks the face edge.${notesAt === "apart" ? " The numbered notes are on a sheet of their own, after the last part." : ""}`, area.w, TEXT);
  const notesH = (beside ? 0 : listH) + (plain ? 5 : 0) + legend.length * LINE + 2;
  const bottom = area.y + area.h - notesH;
  // The views have the page's width, less a column of notes beside them.
  const room = { x: area.x, w: area.w - (beside ? NOTES_W + NOTES_GAP : 0) };

  // Chains of machining along the length and up the width, on the face view.
  const regions = part.machining.filter((m) => !FASTENER_LABELS.has(m.label)).map((m) => ({ m, b: boxInFrame(f, m.region) }));
  const holes = part.machining
    .filter((m) => FASTENER_LABELS.has(m.label))
    .map((m) => ({ m, drill: frameAxis(f, FACE_AXIS[m.face]), at: centresInFrame(f, m) }));
  // A shape's corners and holes join the chains: every place along goes
  // above, and each place up goes beside the nearer end, so the right end's
  // height has a chain of its own.
  const shapeAt = (k: 0 | 1, keep: (q: P) => boolean = () => true): number[] => {
    if (!shape && !recesses.length) return [];
    const holeAt = [...(shape?.holes ?? []), ...recesses].flatMap((h) => {
      const centre: P = h.circle?.centre ?? [(extent(h.pts, 0)[0] + extent(h.pts, 0)[1]) / 2, (extent(h.pts, 1)[0] + extent(h.pts, 1)[1]) / 2];
      if (!keep(centre)) return [];
      return h.circle ? [centre[k]] : extent(h.pts, k);
    });
    return [...(shape?.corners ?? []).filter(keep).map((q) => q[k]), ...holeAt];
  };
  // Where each rounded place really is, so a size from the other edge rounds as its note does.
  const exact: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
  const chainOf = (k: 0 | 1, full: number, more: number[] = [], of: "all" | "cuts" | "holes" = "all") => {
    const pts = [0, full, ...more];
    for (const { m, b } of of === "holes" ? [] : regions) {
      if (centred(m)) {
        if (frameAxis(f, FACE_AXIS[m.face]) !== k) pts.push((b.min[k] + b.max[k]) / 2);
      } else if (b.max[k] - b.min[k] < full - EPS) pts.push(b.min[k], b.max[k]);
    }
    for (const h of of === "cuts" ? [] : holes) if (h.drill === 2) for (const c of h.at) pts.push(c[k]);
    const at = uniqueSorted(pts.filter((v) => v >= -EPS && v <= full + EPS).map(roundCut));
    for (const v of pts) if (!exact[k].has(roundCut(v))) exact[k].set(roundCut(v), v);
    return at.length > 2 ? at : null;
  };
  const firstX = chainOf(0, L, shapeAt(0));
  // A layout spread symmetrically along the part is set out from its
  // middle, so the sheet gives the end to the middle and the chain runs
  // through it. Work only at the ends is set out from the ends.
  const inner = (firstX ?? []).filter((p) => p > EPS && p < L - EPS);
  const spread = inner.some((p) => p > L / 4 && p < (3 * L) / 4);
  const middle = inner.length > 1 && spread && inner.every((p) => inner.some((q) => Math.abs(p + q - L) <= 0.1)) ? roundCut(L / 2) : null;
  const chainX = firstX;
  // The chain runs through the middle when it's a place already, or when both halves of the gap it splits read at 1:s.
  const throughMiddle = (at: number[] | null, s: number) => {
    if (middle === null) return at;
    const pts = at ?? [0, L];
    if (pts.some((p) => Math.abs(p - middle) <= 0.05)) return pts;
    const before = Math.max(...pts.filter((p) => p < middle));
    const after = Math.min(...pts.filter((p) => p > middle));
    const reads = (gap: number) => textWidth_mm(num(roundCut(gap)), TEXT) <= gap / s - 1;
    return reads(middle - before) && reads(after - middle) ? uniqueSorted([...pts, middle]) : at;
  };
  const chainY = chainOf(1, W, shapeAt(1, (q) => !shape || q[0] <= L / 2));
  const rightEnd = shape ? uniqueSorted([0, W, ...shapeAt(1, (q) => q[0] > L / 2)].filter((v) => v >= -EPS && v <= W + EPS).map(roundCut)) : [];
  const chainRight = rightEnd.length > 2 ? rightEnd : null;

  const GAP = 10;
  const looks = viewSides(f);
  // Each view is named for the side of the piece it shows, so a part rolled over can't be read the wrong way round.
  const viewName = (side: Face) => {
    const text = sideName(part, side) + (side === f.ref.side ? ", face side" : side === f.ref.edge ? ", face edge" : "");
    return text[0]!.toUpperCase() + text.slice(1);
  };
  const nameW = (side: Face) => textWidth_mm(viewName(side), VIEW_NAME, true);
  // The right end's chain sits between the face view and the end view, and their names stay clear of each other under them.
  const gapAt = (s: number) => Math.max(chainRight ? dimMargin(1) + 3 : GAP, (nameW(looks.face) + nameW(looks.end)) / 2 + 4 - (L + T) / s / 2);
  // Machining on the face view, for the details of spots too small to read.
  const items: DetailItem[] = [
    ...regions.map(({ m, b }) => {
      const plunge = frameAxis(f, FACE_AXIS[m.face]);
      const mid = (k: 0 | 1) => (plunge === k ? [] : [(b.min[k] + b.max[k]) / 2]);
      return {
        lo: b.min[0],
        hi: b.max[0],
        ylo: b.min[1],
        yhi: b.max[1],
        along: centred(m) ? mid(0) : [b.min[0], b.max[0]],
        up: centred(m) ? mid(1) : [b.min[1], b.max[1]],
        shows: b.max[2] >= T - EPS,
        full: b.max[0] - b.min[0] >= L - EPS,
        what: centred(m) ? dominoCaption(f, m, b, d) : [shortWhat(m)],
        zoom: centred(m),
      };
    }),
    ...holes
      .filter((h) => h.drill === 2)
      .flatMap((h) => h.at.map((c) => ({ lo: c[0], hi: c[0], ylo: c[1], yhi: c[1], along: [c[0]], up: [c[1]], shows: true, full: false, what: [shortWhat(h.m)], zoom: false }))),
  ];
  // Holes near a groove can crowd its sizes, so with no room for a detail they take a row of their own.
  const ownRow = (s: number) => {
    const reads = (at: number[] | null) => !at || !numberPlaces(at.map((v) => v / s), gapsBetween(at)).some((p) => p.crowded);
    if (shape || recesses.length || reads(chainY)) return null;
    const cuts = chainOf(1, W, [], "cuts");
    const drilled = chainOf(1, W, [], "holes");
    return cuts && drilled && reads(cuts) && reads(drilled) ? { cuts, drilled } : null;
  };
  // Where sizes would print over each other, or a Domino's setup is only in the notes, each place is given from one end instead.
  const fromLeft = (chainX ?? []).filter((v) => v > EPS && v < L - EPS);
  const upFace = (chainY ?? []).filter((v) => v > EPS && v < W - EPS);
  const layoutAt = (s: number, details: boolean, mid: boolean, split = false, running = false) => {
    const plan = details && !shape && !recesses.length ? planDetails(L, W, s, items, chainX, chainY) : null;
    const cX = mid ? throughMiddle(plan ? plan.mainX : chainX, s) : plan ? plan.mainX : chainX;
    const runX = running && fromLeft.length > 0;
    const runY = running && upFace.length > 0;
    // Running sizes have the holes' places in them already.
    const own = split && !runY ? ownRow(s) : null;
    const pastX = runX ? runPast(fromLeft.map((v) => v / s), L / s) : { before: 0, after: 0 };
    const pastY = runY ? runPast(upFace.map((v) => (W - v) / s), W / s) : { before: 0, after: 0 };
    const cY = own ? own.cuts : plan ? plan.mainY : chainY;
    const marginTop = Math.max(pastY.before, runX ? runRoom(fromLeft) + 8 : dimMargin((cX ? 1 : 0) + (mid ? 1 : 0) + 1));
    // Numbers that reach past the bottom of the face view stay clear of the thickness.
    const gapDown = Math.max(GAP, pastY.after + 3);
    const marginLeft = runY ? runRoom(upFace.map((v) => fromEdge(f, v))) + 8 : Math.max(dimMargin((cY ? 1 : 0) + (own ? 1 : 0) + 1), dimMargin(1));
    const gapRight = gapAt(s);
    // A name wider than its view takes its room too.
    const left = Math.max(marginLeft, pastX.before, (Math.max(nameW(looks.face), nameW(looks.edge)) - L / s) / 2);
    const right = Math.max(T / s + 2, (T / s + nameW(looks.end)) / 2, pastX.after - gapRight);
    return { s, plan, mid, runX, runY, holesY: own?.drilled ?? null, chainX: cX, chainY: cY, marginTop, marginLeft: left, gapRight, gapDown, w: left + L / s + gapRight + right, h: marginTop + W / s + gapDown + T / s + LABEL };
  };
  // Each bevel is drawn larger under the views, full size where there's room, since a sheet's own scale hides it.
  // It shares its row with any details of spots too small to read.
  const sections = bevels ? bevelSections(f, bevels.all) : [];
  const scaleIn = (w: number, h: number) => VIEW_SCALES.find((x) => ((z) => z.w <= w && z.h <= h)(layoutAt(x, false, false)));
  // It goes under the views or beside them, whichever leaves them larger.
  const placeProfile = (place: "under" | "side") => {
    const row = DRAWING_SCALES.map((x) => bevelRow(f, sections, x)).find((r) => (place === "under" ? r.w <= room.w && r.h <= (bottom - top) * 0.45 : r.w <= room.w * 0.5 && r.h <= bottom - top));
    const scale = row && (place === "under" ? scaleIn(room.w, bottom - top - GAP - row.h) : scaleIn(room.w - GAP - row.w, bottom - top));
    return row && scale ? { ...row, place, views: scale } : null;
  };
  const placed = sections.length ? [placeProfile("under"), placeProfile("side")].filter((x) => x !== null).sort((a, b) => a.views - b.views)[0] ?? null : null;
  // A sheet with a recess always carries its notes, so there the bevel's drawing goes when it would halve the views. The notes have its sizes.
  const profiles = placed && (!recesses.length || placed.views <= 2 * (scaleIn(room.w, bottom - top) ?? 0)) ? placed : null;
  const below = profiles?.place === "under" ? profiles : null;
  const sideW = profiles?.place === "side" ? GAP + profiles.w : 0;
  const under = below ? GAP + below.h : 0;
  const fits = (z: { w: number; h: number }) => z.w <= room.w - sideW && z.h <= bottom - top - under;
  // The largest scale that fits, with a row of details under the views
  // where numbers would print over each other, at the largest scale that
  // leaves room for them.
  const crowded = (scale: number) => [chainX, chainY].some((at) => at && crowdedRow(at, scale));
  let chosen: ReturnType<typeof layoutAt> | undefined;
  let shelf: ReturnType<typeof detailRow> = null;
  // The main view keeps the scale it would have, or goes down to half of it to make room.
  const natural = VIEW_SCALES.find((scale) => fits(layoutAt(scale, false, false)));
  // The middle's row is drawn only where it fits without making the sheet smaller.
  const mid = middle !== null && natural !== undefined && fits(layoutAt(natural, false, true));
  for (const scale of natural === undefined ? [] : VIEW_SCALES.filter((x) => x >= natural && x <= natural * 2)) {
    const z = layoutAt(scale, true, mid);
    // A part with a cutout, a slope or a recess has no details, so a crowded one gets running sizes.
    if (!fits(z) || (!z.plan && (shape || recesses.length) && crowded(scale))) continue;
    if (!z.plan) {
      chosen = z;
      break;
    }
    shelf = detailRow(z.plan.details, scale, L, W, room.w - sideW - (below ? below.w + GAP : 0), bottom - top - z.h - GAP);
    if (shelf) {
      chosen = z;
      break;
    }
  }
  // With no room for that, each crowded place is given from one end, in a row that never prints over itself.
  const lastly = (scale: number) => layoutAt(scale, false, false, true, items.some((i) => i.zoom) || (!ownRow(scale) && crowded(scale)));
  chosen ??= lastly(pickScale((scale) => fits(lastly(scale))));
  // A Domino's setup is in its detail's caption, so a sheet with no room for its details keeps its notes.
  if (!withNotes && !shelf && items.some((i) => i.zoom)) return partSheet(row, d, paper, "under");
  // So does one with no room for its bevels, whose sizes are in the notes too.
  if (!withNotes && sections.length && !profiles) return partSheet(row, d, paper, "under");
  const over = !fits(chosen) || (beside && listH > bottom - top);
  const { s, marginTop, marginLeft, gapRight } = chosen;
  const mainX = chosen.chainX;
  const mainY = chosen.chainY;
  sheet.scale = s;
  const groupH = chosen.h + (shelf || below ? GAP + Math.max(shelf?.h ?? 0, below?.h ?? 0) : 0);
  const rowW = (shelf?.w ?? 0) + (below?.w ?? 0) + (shelf && below ? GAP : 0);
  const fx = room.x + marginLeft + Math.max(0, (room.w - sideW - chosen.w) / 2);
  const fy = top + marginTop + Math.max(0, (bottom - top - groupH) / 2);
  const ex = fx;
  const ey = fy + W / s + chosen.gapDown;
  const nx = fx + L / s + gapRight;
  const ny = fy;

  // Paper positions for each view. The face view is X across and Y up. The
  // edge view looks at the face view's bottom edge, with the face at the
  // top. The end view looks at the right end, with the face on the left.
  const face = (x: number, y: number): [number, number] => [fx + x / s, fy + (W - y) / s];
  const edge = (x: number, zz: number): [number, number] => [ex + x / s, ey + (T - zz) / s];
  const end = (zz: number, y: number): [number, number] => [nx + (T - zz) / s, ny + (W - y) / s];
  const rectOf = (a: [number, number], b: [number, number]) => {
    const x = Math.min(a[0], b[0]);
    const y = Math.min(a[1], b[1]);
    return [x, y, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])] as const;
  };

  // The edge and end views' own outlines. A bevel along one of their far sides shows its true slope there.
  const sideView = (k: 0 | 1, lo: number, hi: number) => {
    const at = (q: P) => (k === 0 ? edge(q[0], q[1]) : end(q[1], q[0]));
    if (bevels?.all.some((b) => b.k === k)) pen.shape(bevelledSide(f, bevels.all, k, lo, hi).map(at), { stroke_mm: OUTLINE, fill: "#ffffff" });
    else pen.rect(...rectOf(at([lo, 0]), at([hi, T])), { stroke_mm: OUTLINE, fill: "#ffffff" });
  };
  if (shape) {
    // The shape you cut on the face view, with its holes open. The edge and
    // end views are the outline seen from below and from the right, with a
    // line where each edge they see meets the next, and the holes dashed.
    const [x0, x1] = extent(shape.outline, 0);
    const [y0, y1] = extent(shape.outline, 1);
    pen.shape(
      shape.outline.map(([x, y]) => face(x, y)),
      { stroke_mm: OUTLINE, fill: "#ffffff", holes: shape.holes.map((h) => h.pts.map(([x, y]) => face(x, y))) },
    );
    sideView(0, x0, x1);
    sideView(1, y0, y1);
    for (const x of seenLines(shape, 0)) pen.line(...edge(x, 0), ...edge(x, T), OUTLINE);
    for (const y of seenLines(shape, 1)) pen.line(...end(0, y), ...end(T, y), OUTLINE);
    for (const h of shape.holes) {
      for (const x of extent(h.pts, 0)) pen.line(...edge(x, 0), ...edge(x, T), FINE, true);
      for (const y of extent(h.pts, 1)) pen.line(...end(0, y), ...end(T, y), FINE, true);
    }
  } else {
    pen.rect(...rectOf(face(0, 0), face(L, W)), { stroke_mm: OUTLINE, fill: "#ffffff" });
    sideView(0, 0, L);
    sideView(1, 0, W);
  }
  if (bevels) {
    // Where each bevel starts on its face, and where it meets the square edge on the view that looks at that edge.
    for (const l of bevels.lines) pen.line(...face(...l.a), ...face(...l.b), l.shows ? OUTLINE : FINE, !l.shows);
    const spans = [shape ? extent(shape.outline, 0) : [0, L], shape ? extent(shape.outline, 1) : [0, W]] as const;
    for (const b of bevels.all) {
      const z = squareAt(f, b);
      const across: 0 | 1 = b.k === 0 ? 1 : 0;
      // The edge view looks at the low edge and the end view at the high end, so the opposite one is out of sight.
      const seen = b.k === 1 ? !b.high : b.high;
      for (const [q0, q1] of sliceIntervals([bevelledSide(f, bevels.all, across, ...(spans[across] as [number, number]))], 1, z)) {
        const at = (q: number) => (across === 0 ? edge(q, z) : end(z, q));
        pen.line(...at(q0), ...at(q1), seen ? OUTLINE : FINE, !seen);
      }
    }
  }

  // Machining: hidden first, so what shows is drawn over it.
  const views = [
    { at: (b: { min: Vec3; max: Vec3 }) => rectOf(face(b.min[0], b.min[1]), face(b.max[0], b.max[1])), shows: (b: { min: Vec3; max: Vec3 }) => b.max[2] >= T - EPS },
    { at: (b: { min: Vec3; max: Vec3 }) => rectOf(edge(b.min[0], b.min[2]), edge(b.max[0], b.max[2])), shows: (b: { min: Vec3; max: Vec3 }) => b.min[1] <= EPS },
    { at: (b: { min: Vec3; max: Vec3 }) => rectOf(end(b.min[2], b.min[1]), end(b.max[2], b.max[1])), shows: (b: { min: Vec3; max: Vec3 }) => b.max[0] >= L - EPS },
  ];
  for (const pass of [false, true]) {
    for (const v of views) {
      for (const { m, b } of regions) {
        if (v.shows(b) !== pass) continue;
        const r = v.at(b);
        if (r[2] < 0.05 && r[3] < 0.05) continue;
        const standing = LEFT_STANDING.has(m.label);
        pen.rect(...r, pass ? { stroke_mm: standing ? OUTLINE : THIN, ...(standing ? {} : { fill: CUT_AWAY }) } : { stroke_mm: FINE, dashed: true });
      }
    }
  }
  // Recesses go the same way. The edge and end views look at the part's sides, which a recess never reaches.
  for (const h of [...recesses].sort((a, b) => Number(a.shows) - Number(b.shows))) {
    const o = h.shows ? { stroke_mm: THIN, fill: CUT_AWAY } : { stroke_mm: FINE, dashed: true };
    if (h.circle) {
      const [x, y] = face(...h.circle.centre);
      const r = h.circle.diameter_mm / 2 / s;
      pen.circle(x, y, r, o);
      pen.line(x - r - 0.6, y, x + r + 0.6, y, FINE);
      pen.line(x, y - r - 0.6, x, y + r + 0.6, FINE);
    } else pen.shape(h.pts.map(([x, y]) => face(x, y)), o);
    const [[x0, x1], [y0, y1]] = [extent(h.pts, 0), extent(h.pts, 1)];
    pen.rect(...rectOf(edge(x0, h.z[0]), edge(x1, h.z[1])), { stroke_mm: FINE, dashed: true });
    pen.rect(...rectOf(end(h.z[0], y0), end(h.z[1], y1)), { stroke_mm: FINE, dashed: true });
  }
  // A slide's screw holes, a cross through a dot, or an open one for its extras. Dashed when they're in the far face.
  for (const sl of screws.slides) {
    const shows = sl.face === looks.face;
    for (const [q, extra] of [...sl.holes.map((q) => [q, false] as const), ...sl.more.map((q) => [q, true] as const)]) {
      const [x, y] = face(q[0], q[1]);
      pen.circle(x, y, 0.6, shows ? { stroke_mm: THIN, fill: extra ? "#ffffff" : "#000000" } : { stroke_mm: FINE, dashed: true });
      if (!extra) {
        pen.line(x - 1.3, y, x + 1.3, y, FINE);
        pen.line(x, y - 1.3, x, y + 1.3, FINE);
      }
    }
  }
  for (const h of holes) {
    const r = Math.max(0.6, h.m.diameter_mm ?? 4) / 2 / s;
    const shows = h.m.face === (h.drill === 2 ? looks.face : h.drill === 1 ? looks.edge : looks.end);
    for (const c of h.at) {
      const [x, y] = h.drill === 2 ? face(c[0], c[1]) : h.drill === 1 ? edge(c[0], c[2]) : end(c[2], c[1]);
      pen.circle(x, y, Math.max(r, 0.4), shows ? { stroke_mm: THIN, fill: "#ffffff" } : { stroke_mm: FINE, dashed: true });
      if (shows) {
        pen.line(x - r - 0.6, y, x + r + 0.6, y, FINE);
        pen.line(x, y - r - 0.6, x, y + r + 0.6, FINE);
      }
    }
  }

  // A slope's angle, written just outside it, two thirds of the way along.
  for (const sl of shape?.slopes ?? []) {
    const [mx, my] = face(sl.a[0] + ((sl.b[0] - sl.a[0]) * 2) / 3, sl.a[1] + ((sl.b[1] - sl.a[1]) * 2) / 3);
    pen.text(mx + sl.out[0] * 3, my - sl.out[1] * 3 + 1, degrees(sl.angle_deg), { anchor: "middle" });
    sheet.dims.push({ view: "face", along: sl.side, kind: "angle", values_mm: [roundCut(sl.run_mm), roundCut(sl.rise_mm)], angle_deg: Math.round(sl.angle_deg * 10) / 10 });
  }

  // Balloons tie each piece of machining, and each slope, hole and recess, on the face view to its note. Mortises that share a note each have its number.
  const groups = numbered(f, d);
  const centreOnFace = (b: { min: Vec3; max: Vec3 }): P => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  const anchors = [
    ...groups.flatMap((g, k) =>
      g.map((m) => {
        const first = holes.find((x) => x.m === m)?.at[0];
        return { n: k + 1, at: face(...(first ? ([first[0], first[1]] as P) : centreOnFace(boxInFrame(f, m.region)))) };
      }),
    ),
    // A note for holes on the row's other parts points nowhere on this drawing.
    ...shaped.flatMap((x, k) => (!screws.drawn && screws.notes.includes(x) ? [] : [x.at, ...(x.more ?? [])].map((q) => ({ n: groups.length + k + 1, at: face(q[0], q[1]) })))),
  ];

  // Overall sizes, then the machining chains nearer the views.
  const rowAt = (edgeMm: number, side: Side, n: number) => edgeMm + (side === "below" || side === "right" ? 1 : -1) * (DIM_FIRST + n * DIM_STEP);
  const faceTop = fy;
  const faceLeft = fx;
  let n = 0;
  // The overall size goes past the running sizes.
  const pastRun = (edgeMm: number, margin: number) => edgeMm - margin + 4.5;
  const runAbove = chosen.runX ? runRoom(fromLeft) + 8 : 0;
  // Its extension lines stop short of them, so they never strike a number out.
  const shortOf = (line: number) => line + 3.5;
  if (chosen.runX) {
    runRow(pen, "above", faceTop, fromLeft.map((x) => face(x, W)[0]), fromLeft);
    sheet.dims.push({ view: "face", along: "length", kind: "running", values_mm: fromLeft.map(roundCut) });
  } else if (mainX) {
    const values = gapsBetween(mainX);
    dimRow(pen, "above", faceTop, rowAt(faceTop, "above", n++), mainX.map((x) => face(x, W)[0]), values);
    sheet.dims.push({ view: "face", along: "length", kind: "chain", values_mm: values });
  }
  if (chosen.mid && middle !== null) {
    // The middle, given from the left end and marked across the face view, to set out from.
    dimRow(pen, "above", faceTop, rowAt(faceTop, "above", n++), [face(0, W)[0], face(middle, W)[0]], [middle]);
    sheet.dims.push({ view: "face", along: "length", kind: "middle", values_mm: [middle] });
    const [mx] = face(middle, W);
    pen.line(mx, fy - 1.5, mx, fy + W / s + 1.5, FINE, true);
  }
  dimRow(pen, "above", chosen.runX ? shortOf(pastRun(faceTop, runAbove)) : faceTop, chosen.runX ? pastRun(faceTop, runAbove) : rowAt(faceTop, "above", n), [face(0, W)[0], face(L, W)[0]], [row.length_mm]);
  sheet.dims.push({ view: "face", along: "length", kind: "overall", values_mm: [row.length_mm] });
  n = 0;
  const up = upFace.map((y) => ({ y, from: fromEdge(f, exact[1].get(y) ?? y) })).sort((a, b) => a.from - b.from);
  const runLeft = chosen.runY ? runRoom(up.map((x) => x.from)) + 8 : 0;
  if (chosen.runY) {
    runRow(pen, "left", faceLeft, up.map((x) => face(0, x.y)[1]), up.map((x) => x.from));
    sheet.dims.push({ view: "face", along: "width", kind: "running", values_mm: up.map((x) => roundCut(x.from)) });
  } else if (mainY) {
    const values = gapsBetween(mainY);
    dimRow(pen, "left", faceLeft, rowAt(faceLeft, "left", n++), mainY.map((y) => face(0, y)[1]), values);
    sheet.dims.push({ view: "face", along: "width", kind: "chain", values_mm: values });
  }
  if (chosen.holesY) {
    const values = gapsBetween(chosen.holesY);
    dimRow(pen, "left", faceLeft, rowAt(faceLeft, "left", n++), chosen.holesY.map((y) => face(0, y)[1]), values);
    sheet.dims.push({ view: "face", along: "width", kind: "chain", values_mm: values });
  }
  dimRow(pen, "left", chosen.runY ? shortOf(pastRun(faceLeft, runLeft)) : faceLeft, chosen.runY ? pastRun(faceLeft, runLeft) : rowAt(faceLeft, "left", n), [face(0, 0)[1], face(0, W)[1]], [row.width_mm]);
  sheet.dims.push({ view: "face", along: "width", kind: "overall", values_mm: [row.width_mm] });
  if (chainRight) {
    const faceRight = fx + L / s;
    const values = gapsBetween(chainRight);
    dimRow(pen, "right", faceRight, rowAt(faceRight, "right", 0), chainRight.map((y) => face(L, y)[1]), values);
    sheet.dims.push({ view: "face", along: "right end", kind: "chain", values_mm: values });
  }
  dimRow(pen, "left", ex, rowAt(ex, "left", 0), [edge(0, 0)[1], edge(0, T)[1]], [row.thickness_mm]);
  sheet.dims.push({ view: "edge", along: "thickness", kind: "overall", values_mm: [row.thickness_mm] });

  const label = (x: number, y: number, side: Face) => pen.text(x, y, viewName(side), { size_mm: VIEW_NAME, anchor: "middle", bold: true });
  label(fx + L / s / 2, fy + W / s + 5.5, looks.face);
  label(ex + L / s / 2, ey + T / s + 5.5, looks.edge);
  label(nx + T / s / 2, ny + W / s + 5.5, looks.end);

  // Each goes beside its own machining, clear of the others, their leaders and the cuts, and inside the wood where it can. None covers a size, a name or the details.
  const written = pen.marks.flatMap((m) => (m.kind === "text" ? [textBox(m)] : []));
  const rowsEnd = shelf || below ? fy - marginTop + chosen.h : bottom;
  const spots: [number, number][] = [];
  const leaders: [[number, number], [number, number]][] = [];
  if (withNotes)
    for (const { n, at } of anchors) {
      const cost = ([x, y]: [number, number]) => {
        const near = (q: [number, number], far: number) => Math.max(0, far - Math.hypot(q[0] - x, q[1] - y));
        const outside = x - BALLOON < fx || x + BALLOON > fx + L / s || y - BALLOON < fy || y + BALLOON > fy + W / s;
        return (
          spots.reduce((t, q) => t + near(q, 2 * BALLOON + 0.6) * 20, 0) +
          anchors.reduce((t, q) => t + near(q.at, BALLOON + 1.2) * 8, 0) +
          leaders.reduce((t, [p, q]) => t + (segmentDistance([x, y], [x, y], p, q) < BALLOON + 0.3 || segmentDistance(at, [x, y], p, q) < 0.3 ? 15 : 0), 0) +
          spots.reduce((t, q) => t + (segmentDistance(q, q, at, [x, y]) < BALLOON + 0.3 ? 15 : 0), 0) +
          (outside ? 30 : 0) +
          (x - BALLOON < room.x || x + BALLOON > room.x + room.w || y - BALLOON < top || y + BALLOON > rowsEnd ? 200 : 0) +
          (written.some(([x0, y0, x1, y1]) => x + BALLOON + 0.3 > x0 && x - BALLOON - 0.3 < x1 && y + BALLOON + 0.3 > y0 && y - BALLOON - 0.3 < y1) ? 200 : 0) +
          Math.hypot(x - at[0], y - at[1]) * 0.3
        );
      };
      const tries = [6, 8, 11, 15, 20].flatMap((r) => Array.from({ length: 16 }, (_, k): [number, number] => [at[0] + r * Math.cos((k * Math.PI) / 8 - Math.PI / 4), at[1] + r * Math.sin((k * Math.PI) / 8 - Math.PI / 4)]));
      const spot = tries.reduce((a, b) => (cost(b) < cost(a) - 1e-6 ? b : a));
      spots.push(spot);
      leaders.push([at, spot]);
    }
  leaders.forEach(([p, q]) => pen.line(...p, ...q, FINE));

  // Each detail: the spot drawn larger in a row under the views, with all
  // its sizes, and a dashed circle and its letter round each place on the
  // face view it shows.
  if (chosen.plan && shelf) {
    const ds = shelf.ds;
    let x = room.x + Math.max(0, (room.w - sideW - rowW) / 2);
    const rowTop = fy - marginTop + chosen.h + GAP;
    chosen.plan.details.forEach((dt, i) => {
      const box = shelf!.boxes[i]!;
      const dx = x + box.left;
      const dy = rowTop + box.top;
      const at = (xx: number, yy: number): [number, number] => [dx + (xx - box.w0) / ds, dy + (W - yy) / ds];
      const [x0, y0] = at(box.w0, W);
      const [x1, y1] = at(box.w1, 0);
      pen.line(x0, y0, x1, y0, OUTLINE);
      pen.line(x0, y1, x1, y1, OUTLINE);
      const side = (xx: number, whole: boolean) => {
        if (whole) return pen.line(xx, y0, xx, y1, OUTLINE);
        // A break line where the detail cuts the part off.
        const m = (y0 + y1) / 2;
        const a = Math.min(1.5, (y1 - y0) / 4);
        pen.line(xx, y0 - 1, xx, m - a, THIN);
        pen.line(xx, m - a, xx + 1.2, m - a / 3, THIN);
        pen.line(xx + 1.2, m - a / 3, xx - 1.2, m + a / 3, THIN);
        pen.line(xx - 1.2, m + a / 3, xx, m + a, THIN);
        pen.line(xx, m + a, xx, y1 + 1, THIN);
      };
      side(x0, box.w0 <= EPS);
      side(x1, box.w1 >= L - EPS);
      for (const pass of [false, true]) {
        for (const { m, b } of regions) {
          if ((b.max[2] >= T - EPS) !== pass) continue;
          const lo = Math.max(b.min[0], box.w0);
          const hi = Math.min(b.max[0], box.w1);
          if (hi - lo < EPS) continue;
          const standing = LEFT_STANDING.has(m.label);
          pen.rect(...rectOf(at(lo, b.min[1]), at(hi, b.max[1])), pass ? { stroke_mm: standing ? OUTLINE : THIN, ...(standing ? {} : { fill: CUT_AWAY }) } : { stroke_mm: FINE, dashed: true });
        }
      }
      for (const h of holes) {
        if (h.drill !== 2) continue;
        const shows = h.m.face === looks.face;
        for (const c of h.at) {
          if (c[0] < box.w0 - EPS || c[0] > box.w1 + EPS) continue;
          const [cx, cy] = at(c[0], c[1]);
          pen.circle(cx, cy, Math.max(0.4, Math.max(0.6, h.m.diameter_mm ?? 4) / 2 / ds), shows ? { stroke_mm: THIN, fill: "#ffffff" } : { stroke_mm: FINE, dashed: true });
        }
      }
      if (dt.along.length > 1) {
        const values = gapsBetween(dt.along);
        dimRow(pen, "above", y0, y0 - DIM_FIRST, dt.along.map((v) => at(v, W)[0]), values);
        sheet.dims.push({ view: `detail ${dt.letter}`, along: "length", kind: "chain", values_mm: values, scale: ds });
      }
      const ups = gapsBetween(dt.up);
      dimRow(pen, "left", x0, x0 - DIM_FIRST, dt.up.map((v) => at(box.w0, v)[1]), ups);
      sheet.dims.push({ view: `detail ${dt.letter}`, along: "width", kind: "chain", values_mm: ups, scale: ds });
      pen.text(x0, y1 + 5.5, detailLabel(dt, ds), { size_mm: 3, bold: true });
      // The settings to dial in, in full ink.
      box.caption.forEach((line, k) => pen.text(x0, y1 + 9.5 + k * CAPTION_LINE, line, { size_mm: CAPTION }));
      // The face edge's V, so the detail's numbers can be read from it.
      const edgeLow = frameFace(f, 1, false) === f.ref.edge;
      faceEdgeMark(pen, x0 + Math.min(4, box.face / 3), edgeLow ? y1 : y0, edgeLow ? 1 : -1);
      for (const st of dt.starts) {
        const a0 = dt.left ? 0 : st;
        const a1 = dt.right ? L : st + dt.hi - dt.lo;
        const [cx, cy] = face((a0 + a1) / 2, W / 2);
        const r = Math.max(3, Math.hypot((a1 - a0) / s, W / s) / 2 + 1.5);
        pen.circle(cx, cy, r, { stroke_mm: FINE, dashed: true });
        // Its letter goes beside it, on whichever side is clear of the balloons.
        const letterAt = [0, 180, 90, 270, 45, 135, 225, 315].map((a): [number, number] => [cx + (r + 2) * Math.cos((a * Math.PI) / 180), cy + (r + 2) * Math.sin((a * Math.PI) / 180)]);
        const clear = (q: [number, number]) => Math.min(BALLOON + 2, ...spots.map((b) => Math.hypot(b[0] - q[0], b[1] - q[1])));
        const [tx, ty] = letterAt.reduce((a, b) => (clear(b) > clear(a) + 0.01 ? b : a));
        pen.text(tx, ty + 1, dt.letter, { size_mm: 3, bold: true, anchor: "middle" });
      }
      x += box.w + GAP;
    });
  }
  // Over the details' circles, so none runs through a number.
  spots.forEach((q, i) => balloon(pen, ...q, anchors[i]!.n));

  // Each bevel at its own scale, looking along its edge with the edge at the top.
  if (profiles) {
    const { scale: bs, side } = profiles;
    let x = below ? room.x + Math.max(0, (room.w - rowW) / 2) + (shelf ? shelf.w + GAP : 0) : fx - marginLeft + chosen.w + GAP;
    const rowTop = below ? fy - marginTop + chosen.h + GAP : top + (bottom - top - profiles.h) / 2;
    sections.forEach((sec, i) => {
      const box = profiles.boxes[i]!;
      const x0 = x + Math.max(side, (box.w - T / bs) / 2);
      const y0 = rowTop + dimMargin(1);
      // The face you look down on goes on the left, as on the end view.
      const at = (zz: number, down: number): [number, number] => [x0 + (T - zz) / bs, y0 + down / bs];
      const left = sec.bevels.find((b) => b.shows)?.bevel;
      const right = sec.bevels.find((b) => !b.shows)?.bevel;
      const [a0, a1] = [left?.across_mm ?? 0, right?.across_mm ?? 0];
      const foot = sec.depth_mm;
      const wood: [number, number][] = [
        ...(left ? [at(T, left.down_mm), at(T - a0, 0)] : [at(T, 0)]),
        ...(right ? [at(a1, 0), at(0, right.down_mm)] : [at(0, 0)]),
        at(0, foot),
        at(T, foot),
      ];
      // The outline, open at the foot, where a break line cuts the part off.
      wood.slice(0, -1).forEach((q, n) => n < wood.length - 2 && pen.line(...q, ...wood[n + 1]!, OUTLINE));
      pen.line(...wood[wood.length - 1]!, ...wood[0]!, OUTLINE);
      const [bx, by] = at(T, foot);
      const mid = bx + T / bs / 2;
      const step = Math.min(1.2, T / bs / 6);
      const zig: [number, number][] = [[bx - 1, by], [mid - step, by], [mid - step / 3, by - 1.2], [mid + step / 3, by + 1.2], [mid + step, by], [bx + T / bs + 1, by]];
      zig.slice(1).forEach((q, n) => pen.line(...zig[n]!, ...q, THIN));

      const marks = uniqueSorted([0, a0, T - a1, T]);
      const values = gapsBetween(marks.map(roundCut));
      dimRow(pen, "above", y0, y0 - DIM_FIRST, marks.map((v) => x0 + v / bs), values);
      const view = `bevel on the ${sideName(part, sec.edge)}`;
      sheet.dims.push({ view, along: "thickness", kind: "chain", values_mm: values, scale: bs });
      for (const [b, where] of [[left, "left"], [right, "right"]] as const) {
        if (!b) continue;
        const wall = where === "left" ? x0 : x0 + T / bs;
        dimRow(pen, where, wall, wall + (where === "left" ? -1 : 1) * DIM_FIRST, [y0 + b.down_mm / bs, y0], [roundCut(b.down_mm)]);
        sheet.dims.push({ view, along: `${b.side} face`, kind: "bevel", values_mm: [roundCut(b.down_mm)], angle_deg: Math.round(b.angle_deg * 10) / 10, scale: bs });
      }
      const words = y0 + foot / bs;
      pen.text(x + box.w / 2, words + 5.5, sectionLabel(f, sec, bs), { size_mm: 3, bold: true, anchor: "middle" });
      sec.caption.forEach((line, n) => pen.text(x + box.w / 2, words + 9.5 + n * CAPTION_LINE, line, { size_mm: CAPTION, anchor: "middle" }));
      x += box.w + 10;
    });
  }

  // The face edge's V on the face view, the way it's marked on the wood.
  const edgeLow = frameFace(f, 1, false) === f.ref.edge;
    // Clear of the running sizes' leaders, when they share its side.
  const markAt = chosen.runX && !edgeLow ? [...Array(40).keys()].map((k) => 4 + (k / 39) * (L / s - 8)).reduce((a, b) => ((gap) => (gap(b) > gap(a) + 0.01 && gap(a) < 5 ? b : a))((x: number) => Math.min(...fromLeft.map((v) => Math.abs(v / s - x))))) : Math.min(6, L / s / 4);
  faceEdgeMark(pen, fx + markAt, edgeLow ? fy + W / s : fy, edgeLow ? 1 : -1);

  // Notes and the legend.
  let y = bottom + 4;
  if (notes.length) {
    const nx0 = beside ? area.x + area.w - NOTES_W : area.x;
    let ny0 = beside ? top + 4 + Math.max(0, (bottom - top - listH) / 2) : y;
    const heading = !shaped.length ? "Machining" : part.machining.length ? "Machining and shape" : "Shape";
    pen.text(nx0, ny0, heading, { size_mm: 3.5, bold: true });
    ny0 += 5.5;
    noteLines.forEach((lines, k) => {
      balloon(pen, nx0 + BALLOON, ny0 - 1, k + 1);
      for (const line of lines) {
        pen.text(nx0 + 7, ny0, line, { size_mm: NOTES_TEXT });
        ny0 += NOTES_LINE;
      }
      ny0 += 1.6;
    });
    if (!beside) y = ny0;
  } else if (plain) {
    pen.text(area.x, y, "No machining. Cut it to size.", { size_mm: 3.5 });
    y += 5;
  }
  for (const line of legend) {
    pen.text(area.x, y, line, { colour: GREY });
    y += LINE;
  }

  if (sized.length) {
    // A cut drawn again in a detail has its size in the caption there.
    const inDetail = (m: Machining) => {
      if (!chosen.plan || !shelf) return false;
      const b = boxInFrame(f, m.region);
      return b.max[0] - b.min[0] < L - EPS && chosen.plan.details.some((dt) => dt.starts.some((st) => b.min[0] >= st - EPS && b.max[0] <= st + dt.hi - dt.lo + EPS) && dt.what.flat().includes(shortWhat(m)));
    };
    const cuts = sized
      .filter((m) => !inDetail(m))
      .map((m): { at: Rect; text: string } => {
        const first = m.label === "pocket holes" ? holes.find((h) => h.m === m)?.at[0] : undefined;
        if (first) return { at: [...face(first[0], first[1]), 0, 0], text: cutSize(m)! };
        const b = boxInFrame(f, m.region);
        return { at: (views.find((v) => v.shows(b)) ?? views[0]!).at(b), text: cutSize(m)! };
      });
    const once = [...new Map(cuts.map((c) => [JSON.stringify([c.text, c.at.map(roundCut)]), c])).values()];
    for (const m of sized) if (m.label !== "pocket holes") sheet.dims.push({ view: "face", along: m.label, kind: "depth", values_mm: [roundCut(m.width_mm), roundCut(m.depth_mm)] });
    if (sizes === "drawn" && !writeCutSizes(pen, once, [room.x, top, room.x + room.w, bottom])) return partSheet(row, d, paper, "off", "listed");
  }

  sheet.marks = pen.marks;
  return { sheet, notes: notesAt, over };
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

interface Column {
  head: string;
  /** A share of the table's width. */
  weight: number;
  align?: "start" | "end";
}

const ROW_LINE = LINE;

/** The fewest rows a table set out evenly leaves on its last page, and the room round each row when they're set closer, in mm. */
const LAST_ROWS = 3;
const CLOSE_ROWS = 1.3;

/** A table across as many sheets as it needs, its header on each. */
function tableSheets(kind: Sheet["kind"], title: string, intro: string[], allCols: Column[], allRows: string[][], paper: Paper, even = false): Sheet[] {
  // A Sheet column is left empty when the part sheets aren't printed, so it goes.
  const drop = allRows.length ? allCols.findIndex((c, i) => c.head === "Sheet" && allRows.every((r) => !r[i])) : -1;
  const cols = allCols.filter((_, i) => i !== drop);
  const rows = allRows.map((r) => r.filter((_, i) => i !== drop));
  const area = drawingArea(paper);
  const total = cols.reduce((s, c) => s + c.weight, 0);
  const widths = cols.map((c) => (c.weight / total) * area.w);
  const sheets: Sheet[] = [];
  let pen = new Pen();
  let y = 0;
  const start = () => {
    const sheet = blankSheet(kind, sheets.length ? `${title} (continued)` : title, paper, null);
    sheets.push(sheet);
    pen = new Pen();
    sheet.marks = pen.marks;
    y = area.y + 5;
    pen.text(area.x, y, sheet.title, { size_mm: 5, bold: true });
    y += 6;
    if (sheets.length === 1) {
      for (const line of intro.flatMap((t) => wrap(t, area.w, 3))) {
        pen.text(area.x, y, line, { size_mm: 3 });
        y += 4.5;
      }
    }
    y += 2;
    pen.rect(area.x, y, area.w, 6, { stroke_mm: 0, fill: "#eeeeee" });
    let x = area.x;
    cols.forEach((c, i) => {
      const w = widths[i]!;
      const text = clip(c.head, w - 2, TEXT, true);
      if (c.align === "end") pen.text(x + w - 3, y + 4.2, text, { bold: true, anchor: "end" });
      else pen.text(x + 1, y + 4.2, text, { bold: true });
      x += w;
    });
    y += 6;
    pen.line(area.x, y, area.x + area.w, y, THIN);
  };
  start();
  const bottom = area.y + area.h;
  const room = bottom - y;
  const most = Math.floor((room - 2.4) / ROW_LINE);
  // A row too tall for a page goes on over as many as it needs, so nothing runs into the title block.
  const cells = rows.flatMap((row) => {
    const all = row.map((cell, i) => wrap(cell, widths[i]! - (cols[i]!.align === "end" ? 4 : 2), TEXT));
    const tall = Math.max(...all.map((c) => c.length));
    return Array.from({ length: Math.max(1, Math.ceil(tall / most)) }, (_, k) => all.map((c) => c.slice(k * most, (k + 1) * most)));
  });
  const heightOf = (row: string[][], pad: number) => Math.max(...row.map((c) => c.length)) * ROW_LINE + pad;
  const next = bottom - (area.y + 5 + 6 + 2 + 6);
  /** The rows on each page. */
  const paged = (pad: number) => {
    const pages: number[] = [0];
    let used = 0;
    for (const row of cells) {
      const h = heightOf(row, pad);
      if (used + h > (pages.length === 1 ? room : next)) {
        pages.push(0);
        used = 0;
      }
      pages[pages.length - 1]!++;
      used += h;
    }
    return pages;
  };
  let pad = 2.4;
  let pages = paged(pad);
  if (even && pages.length > 1 && pages[pages.length - 1]! < LAST_ROWS) {
    // A row or two alone on the last page: set the rows closer, and failing that take some over from the page before.
    const close = paged(CLOSE_ROWS);
    if (close.length < pages.length) [pad, pages] = [CLOSE_ROWS, close];
    else {
      while (pages[pages.length - 1]! < LAST_ROWS && pages[pages.length - 2]! > LAST_ROWS) {
        const take = pages[pages.length - 1]! + 1;
        if (cells.slice(-take).reduce((h, row) => h + heightOf(row, pad), 0) > next) break;
        pages[pages.length - 2]!--;
        pages[pages.length - 1]!++;
      }
    }
  }
  let at = 0;
  pages.forEach((n, page) => {
    if (page) start();
    for (const row of cells.slice(at, at + n)) {
      const h = heightOf(row, pad);
      let x = area.x;
      row.forEach((lines, i) => {
        const w = widths[i]!;
        lines.forEach((line, k) => {
          const ly = y + 1.4 - (2.4 - pad) / 2 + 2.6 + k * ROW_LINE;
          if (cols[i]!.align === "end") pen.text(x + w - 3, ly, line, { anchor: "end" });
          else pen.text(x + 1, ly, line);
        });
        x += w;
      });
      y += h;
      pen.line(area.x, y, area.x + area.w, y, FINE);
    }
    at += n;
  });
  return sheets;
}

function cutListSheets(list: CutList, d: DeriveResult, paper: Paper, sheetOf: Map<number, number>, layout: CutLayout): Sheet[] {
  // The kinds of machining, counted. The row's own sheet has the detail.
  const summary = (r: CutRow) => {
    const counts = new Map<string, number>();
    const part = d.byId.get(r.parts[0]!);
    for (const m of part?.machining ?? []) counts.set(m.label, (counts.get(m.label) ?? 0) + 1);
    for (const _ of part?.profile?.bevels ?? []) counts.set("bevel", (counts.get("bevel") ?? 0) + 1);
    for (const c of part?.profile?.recesses ?? []) ((k) => counts.set(k, (counts.get(k) ?? 0) + 1))(isDrilled(c) ? "drilled hole" : "recess");
    return [...counts].map(([label, n]) => (n > 1 ? `${label} ×${n}` : label)).join(", ");
  };
  const parts = list.rows.reduce((s, r) => s + r.qty, 0);
  const intro = [
    "Cut sizes include joinery, and lengths run along the grain. Sizes are in mm, to 0.1 mm as in the app.",
    `${parts} ${parts === 1 ? "part" : "parts"} in ${list.rows.length} ${list.rows.length === 1 ? "row" : "rows"}.${sheetOf.size || !list.rows.length ? " Each row has its own sheet with its machining." : ""}`,
  ];
  if (list.excluded.length) intro.push(`Left off: ${list.excluded.map((e) => `${e.id} (${e.reason})`).join(", ")}.`);
  intro.push(...(list.notes ?? []));
  if (!list.rows.length) intro.push("Nothing to cut yet.");
  return tableSheets(
    "cut list",
    "Cut list",
    intro,
    [
      { head: "#", weight: 5, align: "end" },
      { head: "Part", weight: 30 },
      { head: "Qty", weight: 6, align: "end" },
      { head: "Length", weight: 10, align: "end" },
      { head: "Width", weight: 10, align: "end" },
      { head: "Thick", weight: 8, align: "end" },
      { head: "Material", weight: 32 },
      { head: "Grain", weight: 9 },
      { head: "Machining", weight: 28 },
      { head: "Board", weight: 9 },
      { head: "Sheet", weight: 7, align: "end" },
    ],
    list.rows.map((r) => [
      String(r.row),
      r.name,
      String(r.qty),
      num(r.length_mm),
      num(r.width_mm),
      num(r.thickness_mm),
      r.material_name,
      r.grain ? "along L" : "",
      summary(r),
      rowBoards(layout, r.row).join("; "),
      String(sheetOf.get(r.row) ?? ""),
    ]),
    paper,
  );
}

/**
 * Every screw, dowel and pocket hole, one line per kind of hole in each
 * cut-list row's part, with centres measured on that part's drawing.
 */
export function drillingList(design: Design, d: DeriveResult, list: CutList = cutList(design, d)): DrillRow[] {
  const out: DrillRow[] = [];
  for (const row of list.rows) {
    const part = d.byId.get(row.parts[0]!);
    if (!part) continue;
    const f = frameOf(part, d);
    const byKind = new Map<string, DrillRow>();
    for (const m of part.machining) {
      if (!FASTENER_LABELS.has(m.label)) continue;
      const drillAxis = FACE_AXIS[m.face];
      const drill = frameAxis(f, drillAxis);
      const extent = [f.size.L, f.size.W, f.size.T][drill]!;
      const face = sideName(part, m.face);
      const other = machiningWith(m);
      const diameter_mm = roundCut(m.diameter_mm ?? 4);
      const depth_mm = roundCut(m.depth_mm);
      const key = [m.label, other, diameter_mm, depth_mm, face].join("|");
      const centres = centresInFrame(f, m).map((c) => centreText(f, drill, c));
      const n = Math.max(1, m.count ?? 1);
      const hit = byKind.get(key);
      if (hit) {
        hit.count += n;
        hit.centres.push(...centres);
        continue;
      }
      const r: DrillRow = {
        row: row.row,
        part: row.name,
        qty: row.qty,
        holes: m.label,
        with: other,
        count: n,
        diameter_mm,
        depth_mm,
        through: m.label === "screw holes" && m.depth_mm >= extent - EPS,
        face,
        centres,
      };
      byKind.set(key, r);
      out.push(r);
    }
    for (const set of groupsOf(
      recessesInFrame(f).filter((h) => isDrilled(h.recess)),
      (h) => JSON.stringify([h.recess.side, roundCut(h.recess.depth_mm), roundCut(h.circle!.diameter_mm), h.recess.note ?? "", !!h.recess.after_glue]),
    )) {
      const r = set[0]!.recess;
      out.push({
        row: row.row,
        part: row.name,
        qty: row.qty,
        holes: r.after_glue ? "holes, once the glue is dry" : "holes",
        with: noteSentence(r.note).replace(/\.$/, ""),
        count: set.length,
        diameter_mm: roundCut(set[0]!.circle!.diameter_mm),
        depth_mm: roundCut(r.depth_mm),
        through: false,
        face: sideName(part, r.side),
        centres: set.map((h) => h.circle!.centre).sort((a, b) => a[0] - b[0] || fromEdge(f, a[1]) - fromEdge(f, b[1])).map((c) => centreText(f, 2, [c[0], c[1], 0])),
      });
    }
    // Sides cut alike share a row but not their slides, so each part that differs has its own line.
    const screws = groupsOf(
      row.parts.map((id) => ({ id, f: frameOf(d.byId.get(id)!, d) })).map((x) => ({ ...x, slides: slideHoles(x.f, d) })).filter((x) => x.slides.length),
      (x) => JSON.stringify([x.slides, x.f.ref.edge, x.f.L]),
    );
    for (const same of screws) {
      const { f: on, slides } = same[0]!;
      const alike = measuredAlike(on, f);
      for (const bySlide of groupsOf(slides, (s) => JSON.stringify([s.slide, s.face]))) {
        const push = (at: P[], holes: string) =>
          at.length &&
          out.push({ row: row.row, part: same.length < row.parts.length ? `${row.name} (${same.map((x) => x.id).join(", ")})` : row.name, qty: same.length, holes, with: bySlide[0]!.slide, count: at.length, diameter_mm: null, depth_mm: null, through: false, face: sideName(on.part, bySlide[0]!.face), centres: at.map((c) => centreText(on, 2, [c[0], c[1], 0])).map((t) => (alike ? t : ownEdges(on, t))) });
        push(bySlide.flatMap((s) => s.holes), "slide screw holes");
        push(bySlide.flatMap((s) => s.more), `extra slide screw holes, ${bySlide[0]!.when}`);
      }
    }
  }
  return out;
}

/** One group of Domino mortises in one cut-list row's part, all cut with the joiner set the same way. */
export interface DominoRow {
  row: number;
  part: string;
  /** How many of the part to make. */
  qty: number;
  /** Mortises in each part. */
  count: number;
  /** The tenon, thickness by length, such as "5 × 30". */
  tenon: string;
  /** The depth stop. */
  depth_mm: number;
  /** The width dial, in Festool's words: tight, middle or widest. */
  width: string;
  /** The face the fence sits on, such as "back edge", and the height dialled in. */
  fence: string;
  height_mm: number;
  /** Where each pencil centre line goes, measured as on the part's sheet. */
  centres: string;
}

/**
 * Every Domino mortise, grouped by part and by how the joiner is set for
 * it, for a sheet to keep beside the machine.
 */
export function dominoList(design: Design, d: DeriveResult, list: CutList = cutList(design, d)): DominoRow[] {
  const out: DominoRow[] = [];
  for (const row of list.rows) {
    const part = d.byId.get(row.parts[0]!);
    if (!part) continue;
    const f = frameOf(part, d);
    const groups = new Map<string, DominoRow & { at: string[] }>();
    for (const m of part.machining) {
      if (m.label !== DOMINO_MORTISE) continue;
      const set = dominoSetup(f, m, boxInFrame(f, m.region));
      const base = { tenon: dominoTenon(m, d), depth_mm: roundCut(m.depth_mm), width: dominoWidth(m.play_mm), fence: set.fence, height_mm: roundCut(set.height) };
      const key = JSON.stringify([base, lineFrom(set.line)]);
      const g = groups.get(key);
      if (g) {
        g.count++;
        g.at.push(set.line);
      } else groups.set(key, { row: row.row, part: row.name, qty: row.qty, count: 1, ...base, centres: "", at: [set.line] });
    }
    for (const { at, ...g } of groups.values()) {
      out.push({ ...g, centres: centreLines(at) });
    }
  }
  return out;
}

function dominoSheets(rows: DominoRow[], paper: Paper, sheetOf: Map<number, number>): Sheet[] {
  if (!rows.length) return [];
  return tableSheets(
    "domino",
    "Domino settings",
    [
      "Every Domino mortise, grouped by how the joiner is set for it. Depth is the depth stop. Width is the width dial: tight is as wide as the tenon, middle 6 mm wider and widest 10 mm wider.",
      `Height is the fence height, from the face the fence sits on. Centre lines are pencil marks across each mortise${sheetOf.size ? ", measured as on the part's sheet." : ". The part drawings show which end along is from."}`,
    ],
    [
      { head: "Part", weight: 24 },
      { head: "Sheet", weight: 7, align: "end" },
      { head: "Make", weight: 7, align: "end" },
      { head: "Each", weight: 7, align: "end" },
      { head: "Total", weight: 7, align: "end" },
      { head: "Tenon", weight: 10 },
      { head: "Depth", weight: 8, align: "end" },
      { head: "Width", weight: 9 },
      { head: "Fence on", weight: 16 },
      { head: "Height", weight: 8, align: "end" },
      { head: "Centre lines", weight: 40 },
    ],
    rows.map((r) => [
      `${r.row}. ${r.part}`,
      String(sheetOf.get(r.row) ?? ""),
      String(r.qty),
      String(r.count),
      String(r.count * r.qty),
      r.tenon,
      num(r.depth_mm),
      r.width,
      r.fence,
      num(r.height_mm),
      r.centres,
    ]),
    paper,
  );
}

function drillingSheets(rows: DrillRow[], paper: Paper, sheetOf: Map<number, number>): Sheet[] {
  if (!rows.length) return [];
  const depth = (r: DrillRow) => (r.through ? "through" : r.holes === "pocket holes" ? "set by jig" : r.depth_mm === null ? "to suit screw" : num(r.depth_mm));
  return tableSheets(
    "drilling",
    "Drilling list",
    [
      "Every blind hole up to 15 mm across, and every screw, dowel and pocket hole. A Domino's mortises are on a list of their own. Sizes are in mm, to 0.1 mm as in the cut list.",
      sheetOf.size ? "Centres are measured as on each part's sheet: along from the end it names, and from its face edge and face side." : "Centres are measured along, and from each part's face edge and face side. The part drawings show which end along is from.",
    ],
    [
      { head: "Part", weight: 24 },
      { head: "Sheet", weight: 7, align: "end" },
      { head: "Make", weight: 7, align: "end" },
      { head: "Holes", weight: 15 },
      { head: "For", weight: 18 },
      { head: "Each", weight: 7, align: "end" },
      { head: "Total", weight: 7, align: "end" },
      { head: "Ø", weight: 6, align: "end" },
      { head: "Depth", weight: 11, align: "end" },
      { head: "Face", weight: 12 },
      { head: "Centres", weight: 56 },
    ],
    rows.map((r) => [
      `${r.row}. ${r.part}`,
      String(sheetOf.get(r.row) ?? ""),
      String(r.qty),
      r.holes,
      r.with,
      String(r.count),
      String(r.count * r.qty),
      r.diameter_mm === null ? "" : num(r.diameter_mm),
      depth(r),
      r.face,
      r.centres.join("; "),
    ]),
    paper,
  );
}

function hardwareSheets(list: CutList, fixings: FixingsList, paper: Paper): Sheet[] {
  if (!list.hardware.length && !fixings.rows.length && !fixings.notes.length) return [];
  return tableSheets(
    "hardware",
    "Hardware list",
    ["Everything to buy that isn't cut from timber. Spec sizes are as the design gives them. Screws and dowels are counted from the holes its joints drill.", ...fixings.notes],
    [
      { head: "Item", weight: 40 },
      { head: "Kind", weight: 18 },
      { head: "Qty", weight: 7, align: "end" },
      { head: "Spec", weight: 84 },
      { head: "Library part", weight: 20 },
    ],
    [
      ...list.hardware.map((h) => [h.name, h.kind.replace(/_/g, " "), String(h.qty), [h.note, h.spec].filter(Boolean).join(". "), h.library_part ?? ""]),
      ...fixings.rows.map((f) => [f.name, f.kind, String(f.qty), `diameter_mm ${fmt(f.diameter_mm)}, length_mm ${fmt(f.length_mm)}`, ""]),
    ],
    paper,
  );
}

// ---------------------------------------------------------------------------
// Putting it together
// ---------------------------------------------------------------------------

/** How big a part's name is beside the exploded view, and how far apart names sit. */
const NAME_TEXT = 3.3;
const NAME_PITCH = 4.8;

/** A point of each drawn part that nothing nearer covers, with how much of it shows. Faces go back to front. */
function seenPoint(own: number[], faces: { pts: Pt[]; holes?: Pt[][] }[]): { at: Pt; shows: number } | null {
  const on = (q: Pt, k: number) => pointInLoop(q, faces[k]!.pts) && !faces[k]!.holes?.some((h) => pointInLoop(q, h));
  const seen: Pt[] = [];
  const look = (over: number[], steps: number) => {
    const pts = over.flatMap((k) => faces[k]!.pts);
    const [[x0, x1], [y0, y1]] = [extent(pts, 0), extent(pts, 1)];
    for (let i = 1; i < steps; i++) {
      for (let j = 1; j < steps; j++) {
        const q: Pt = [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * j) / steps];
        const top = over.findLast((k) => on(q, k));
        if (top !== undefined && !faces.some((_, n) => n > top && on(q, n))) seen.push(q);
      }
    }
    return Math.abs((x1 - x0) * (y1 - y0)) / (steps - 1) ** 2;
  };
  if (!own.length) return null;
  let each = look(own, 18);
  // A part too thin for that grid gets one on each of its faces.
  if (!seen.length) for (const k of own) each = look([k], 10);
  if (!seen.length) return null;
  const mean: Pt = [seen.reduce((s, q) => s + q[0], 0) / seen.length, seen.reduce((s, q) => s + q[1], 0) / seen.length];
  // Well inside what shows, so its dot can't be read as on the part in front.
  const reach = Math.sqrt(own.reduce((s, k) => s + Math.abs(signedArea(faces[k]!.pts)), 0)) / 5;
  const near = (q: Pt) => seen.filter((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < reach).length;
  const off = (q: Pt) => Math.hypot(q[0] - mean[0], q[1] - mean[1]) / Math.max(reach, 0.1) - near(q);
  return { at: seen.reduce((a, b) => (off(b) < off(a) ? b : a)), shows: seen.length * each };
}

/** The exploded view the app shows, fully apart, with each part named and the step it goes in at. */
function explodedSheet(design: Design, d: DeriveResult, order: Assembly, paper: Paper): Sheet {
  const sheet = blankSheet("assembly", "Exploded view", paper, null);
  const area = drawingArea(paper);
  const pen = new Pen();
  const live = d.parts.filter((p) => !p.broken && !p.decor);
  const offsets = explodeOffsets(explodePiece(live, d.joints, d.hardware), 1);
  const moved = <T extends DerivedPart>(p: T, by: Vec3): T => {
    const to = (b: Box): Box => ({ min: b.min.map((v, k) => v + by[k]!) as Vec3, max: b.max.map((v, k) => v + by[k]!) as Vec3 });
    return { ...p, nominal: to(p.nominal), box: to(p.box) };
  };
  const drawn = [
    ...live.map((p) => moved(p, offsets.get(p.id) ?? [0, 0, 0])),
    ...d.hardware.flatMap((h) => hardwareParts({ ...d, hardware: [h] }).map((p) => moved(p, hardwareOffset(h.connects, offsets)))),
  ];
  const faces = paintOrder("iso", drawn).flatMap((p) => partFaces("iso", p).map((f) => ({ id: p.id, hardware: p.material === HARDWARE_MATERIAL, pts: f.pts as Pt[], holes: f.holes as Pt[][] | undefined })));
  const all = faces.flatMap((f) => f.pts);
  const [[x0, x1], [y0, y1]] = [extent(all, 0), extent(all, 1)];

  // One name for each part and its copies, with the step it goes in at.
  const stepOf = new Map<string, number>();
  for (const b of order.builds) for (const s of b.steps) for (const id of s.parts) if (!stepOf.has(id)) stepOf.set(id, s.n);
  const names = [...new Set(live.map((p) => p.source))].map((source) => {
    const copies = live.filter((p) => p.source === source);
    const step = stepOf.get(copies[0]!.id);
    const [name, tail] = [d.byId.get(source)?.name ?? copies[0]!.name, `${copies.length > 1 ? ` × ${copies.length}` : ""}${step ? `, step ${step}` : ""}`];
    return { copies, name, tail, text: name + tail };
  });
  const column = Math.min(area.w * 0.24, Math.max(...names.map((n) => textWidth_mm(n.text, NAME_TEXT))) + 1);
  const top = area.y + 15;
  const room = { x: area.x + column + 6, y: top, w: area.w - 2 * column - 12, h: area.y + area.h - top };
  const k = Math.min(room.w / Math.max(x1 - x0, 1), room.h / Math.max(y1 - y0, 1));
  const at = (q: Pt): Pt => [fine(room.x + room.w / 2 + (q[0] - (x0 + x1) / 2) * k), fine(room.y + room.h / 2 + (q[1] - (y0 + y1) / 2) * k)];
  const onPaper = faces.map((f) => ({ ...f, pts: f.pts.map(at), ...(f.holes ? { holes: f.holes.map((h) => h.map(at)) } : {}) }));
  for (const f of onPaper) pen.shape(f.pts, { stroke_mm: f.hardware ? FINE : THIN, fill: f.hardware ? "#dfe3e6" : "#ffffff", ...(f.holes ? { holes: f.holes } : {}) });

  const spots = names.map((n) => ({
    ...n,
    seen: n.copies
      .map((p) => seenPoint(onPaper.flatMap((f, i) => (f.id === p.id ? [i] : [])), onPaper))
      .filter((x) => x !== null)
      .reduce<{ at: Pt; shows: number } | null>((a, b) => (!a || b.shows > a.shows ? b : a), null),
  }));
  const shown = spots.flatMap((s) => (s.seen ? [{ name: s.name, tail: s.tail, at: s.seen.at }] : [])).sort((a, b) => a.at[0] - b.at[0]);
  // Half the names go each side, so a leader rarely has to cross the picture.
  const holds = Math.floor(room.h / NAME_PITCH);
  const named = shown.length > 2 * holds ? [...shown.slice(0, holds), ...shown.slice(-holds)] : shown;
  const half = Math.ceil(named.length / 2);
  for (const [side, list] of [["left", named.slice(0, half)], ["right", named.slice(half)]] as const) {
    const sorted = [...list].sort((a, b) => a.at[1] - b.at[1]);
    const ys = spread(sorted.map((s) => s.at[1]), NAME_PITCH);
    // Kept on the page, pushing its neighbours along.
    for (let i = ys.length - 1, max = room.y + room.h - 1; i >= 0; i--, max -= NAME_PITCH) ys[i] = Math.min(ys[i]!, max);
    for (let i = 0, min = room.y + 2; i < ys.length; i++, min += NAME_PITCH) ys[i] = Math.max(ys[i]!, min);
    sorted.forEach((s, i) => {
      // A long name is cut short before its step is.
      const text = clip(s.name, column - textWidth_mm(s.tail, NAME_TEXT), NAME_TEXT) + s.tail;
      const x = side === "left" ? area.x : area.x + area.w;
      const from = side === "left" ? x + textWidth_mm(text, NAME_TEXT) + 1 : x - textWidth_mm(text, NAME_TEXT) - 1;
      pen.line(from, ys[i]!, ...s.at, FINE);
      pen.circle(...s.at, 0.5, { stroke_mm: FINE, fill: "#000000" });
      pen.text(x, ys[i]! + (NAME_TEXT * CAP) / 2, text, { size_mm: NAME_TEXT, ...(side === "right" ? { anchor: "end" as const } : {}) });
    });
  }
  const unnamed = spots.length - named.length;
  pen.text(area.x, area.y + 5, `${design.name}, pulled apart`, { size_mm: 5, bold: true });
  pen.text(area.x, area.y + 10.5, `Each part as it slides off its joints. The steps are on the next sheet.${unnamed ? ` ${unnamed} more ${unnamed === 1 ? "part is" : "parts are"} out of sight or had no room for a name.` : ""}`);
  sheet.marks = pen.marks;
  return sheet;
}

/** The exploded view, then the order to put the piece together, a step a row. */
function assemblySheets(design: Design, d: DeriveResult, paper: Paper, alone: boolean): Sheet[] {
  const order = assemblyOrder(design, d);
  if (!order) return alone ? tableSheets("assembly", "Order to put it together", ["There's nothing to put together yet. It takes at least two parts."], [{ head: "Step", weight: 1 }], [], paper) : [];
  const known = order.builds.filter((b) => b.steps.length);
  const intro = [
    known.length
      ? "Worked out from the joints, so no part goes in after one that blocks it. What's built on its own comes first. Put each build together dry before you glue it."
      : "No safe order was found for this piece.",
    ...(order.left_out.length ? [`Left out, since their sizes don't work out: ${order.left_out.join(", ")}.`] : []),
  ];
  return [
    explodedSheet(design, d, order, paper),
    ...tableSheets(
      "assembly",
      "Order to put it together",
      intro,
      [
        { head: "Step", weight: 7, align: "end" },
        { head: "Build", weight: 30 },
        { head: "Do this", weight: 50 },
        { head: "Glue, screws and what stays loose", weight: 90 },
      ],
      order.builds.flatMap((b) => {
        const name = `${b.name}${b.make > 1 ? `, make ${b.make}` : ""}`;
        return b.problem ? [["", name, "No safe order.", b.problem]] : b.steps.map((s, i) => [String(s.n), i ? "" : name, s.text, s.how.join(" ")]);
      }),
      paper,
      true,
    ),
  ];
}

/** What to cut and drill while the parts are flat, and what waits for the dry fit or for the glue. */
function stageSheets(d: DeriveResult, list: CutList, paper: Paper, sheetOf: Map<number, number>): Sheet[] {
  const all = workStages(d, list);
  if (!all) return [];
  const rows = (when: string, set: typeof all.flat) => set.map((r, i) => [i ? "" : when, `${r.row}. ${r.name}${r.qty > 1 ? ` × ${r.qty}` : ""}`, String(sheetOf.get(r.row) ?? ""), r.jobs.length ? `${r.jobs.join(". ")}${/[.!?…]$/.test(r.jobs.at(-1)!) ? "" : "."}` : "Cut to size. Nothing to machine."]);
  return tableSheets(
    "before glue",
    "Before you glue",
    [
      `Do the work in this order. ${sheetOf.size ? "Each part's own sheet has the sizes." : "The part drawings have the sizes."}`,
      "Measure each material's real thickness first. If it isn't what the design says, change it there and print again, since sizes and slots follow from it.",
    ],
    [
      { head: "When", weight: 30 },
      { head: "Part", weight: 38 },
      { head: "Sheet", weight: 7, align: "end" },
      { head: "Cut and drill", weight: 100 },
    ],
    [
      ...rows("1. While they're flat", all.flat),
      ["2. Together, dry", "All of those", "", `Put them together with no glue, and check it's square.${all.measured.length ? " Measure each opening. If one isn't the size in the design, change the design before you cut the parts that go in it." : ""}`],
      ...rows("3. Once you've measured", all.measured),
      ...(all.glued.length ? rows(`${all.measured.length ? 4 : 3}. Once the glue is dry`, all.glued) : []),
    ],
    paper,
    true,
  );
}

/** What's said of each slide, once for all those it's the same for, with their names. */
function alike<T extends { slide: string }>(rows: readonly T[], says: (row: T) => string): [string[], string][] {
  const out = new Map<string, Set<string>>();
  for (const r of rows) out.set(says(r), (out.get(says(r)) ?? new Set()).add(r.slide));
  return [...out].map(([text, names]) => [[...names], text]);
}

/** Which way is right when you look at an upright part's face: along an axis, towards its high side or its low one. */
const RIGHT_OF: Partial<Record<Face, Face>> = { right: "back", left: "front", front: "right", back: "left" };

/**
 * Where each drawer slide goes, one picture for each part and face it's
 * fixed to, with its sizes in a table under it. Parts with the same slides
 * in the same places share one.
 */
function slideSheets(d: DeriveResult, paper: Paper): Sheet[] {
  const all = slidePositions(d);
  if (!all) return [];
  const nameOf = (id: string) => ((p) => d.byId.get(p?.source ?? id)?.name ?? id)(d.byId.get(id));
  const same = new Map<string, { part: SlidePart; ids: string[] }>();
  for (const p of all.parts) {
    const key = JSON.stringify([d.byId.get(p.part)!.source, p.face, p.front, p.deep_mm, p.high_mm, p.places.map((x) => [x.slide, x.up_mm, x.back_mm, x.length_mm, x.height_mm, x.holes])]);
    const had = same.get(key);
    if (had) had.ids.push(p.part);
    else same.set(key, { part: p, ids: [p.part] });
  }
  const cells = [...same.values()];
  const inDrawer = new Set(whatOpens(d).flatMap((o) => (o.kind === "drawer" ? o.parts : [])));
  const onCabinet = all.parts.filter((p) => !inDrawer.has(p.part)).flatMap((p) => p.places);
  const holed = onCabinet.filter((s) => s.holes);
  const area = drawingArea(paper);
  const cols = paper === "A3" ? 4 : 3;
  const GAP = 9;
  const cw = (area.w - GAP * (cols - 1)) / cols;
  const letterOf = (k: number) => String.fromCharCode(65 + (k % 26));
  /** What goes under a table: how far back the holes are, said once for all the slides it's true of. */
  const holeRows = ({ places }: SlidePart): string[] =>
    alike(
      places.flatMap((s, k) => (s.holes ? [{ slide: letterOf(k), o: s.holes }] : [])),
      ({ o }) => `holes back ${listed(o.back_mm.map(num))}${o.more ? `. ${o.more.when[0]!.toUpperCase()}${o.more.when.slice(1)}, also back ${listed(o.more.back_mm.map(num))}` : ""}.`,
    ).flatMap(([letters, says]) => wrap(`${listed(letters)}: ${says}`, cw - 2, TEXT));
  const slideNames = new Set([...all.parts.flatMap((p) => p.places.map((s) => s.slide)), ...all.unset.map((u) => u.slide)]).size;
  const noModel = all.unset.filter((u) => u.why === "no model");
  const apart = all.unset.filter((u) => u.why === "apart");
  // A part with no slide against it at all is named once. One that has another slide is named with the slide it's missing.
  const some = new Set(all.parts.map((p) => p.part));
  const bare = [...new Set(apart.flatMap((u) => u.parts.filter((id) => !some.has(id)).map(nameOf)))];
  const loose = apart.flatMap((u) => (u.parts.length && u.parts.every((id) => !some.has(id)) ? [] : [{ ...u, parts: u.parts.filter((id) => some.has(id)) }]));
  const intro = [
    ...(cells.length
      ? [
          "Up is from the part's bottom edge to the slide's underside. Back is from its front edge, the one the drawer comes out at, to the slide's front end. Both are measured on the part as it's cut.",
        ]
      : []),
    // Said once for all the slides it's true of.
    ...(bare.length ? [`No slide's model is against ${bare.length > 1 ? "these parts" : "this part"}, so follow the maker's sheet there: ${listed(bare)}.`] : []),
    ...alike([...noModel, ...loose], (u) => {
      if (u.why === "no model") return "position isn't set in the design, on the drawer or on the cabinet. Follow the maker's sheet.";
      const where = listed([...new Set(u.parts.map(nameOf))]);
      return `position isn't set in the design${where ? ` on ${where}` : ""}, since ${where ? "it has no model against it" : "its model doesn't sit against a side"}. Follow the maker's sheet there.`;
    }).map(([names, says]) => `${listed(names)}: ${names.length > 1 ? `their ${says.replace("position isn't", "positions aren't")}` : `its ${says}`}`),
    ...alike(all.maker, (m) => `the maker's figures: ${m.figures.join(", ")}.`).map(([names, says]) => `${names.length > 1 && names.length === slideNames ? "Every slide" : listed(names)}, ${says}`),
    ...(holed.length
      ? [
          `The dots are the slide's screw holes, from the maker's figures.${holed.some((s) => s.holes!.more) ? " The open dots are the extra ones for some screws." : ""} Mark out from them, not from the end of the metal, which can start a little further back than the outline.`,
          ...(holed.length < onCabinet.length ? ["Where no holes are given, take them from the maker's sheet."] : []),
        ]
      : ["Screw holes aren't in the design. Take them from the maker's sheet."]),
    ...(cells.some((c) => c.part.shaped) ? ["A part marked * has cuts. Its sizes are from the edges of its blank, so mark it out before you cut its shape."] : []),
  ];
  const TABLE = 4.6;
  const heightOf = (c: (typeof cells)[number], s: number) => 9 + c.part.high_mm / s + 6 + (c.part.places.length + 1 + holeRows(c.part).length) * TABLE + 5;
  const rows = Array.from({ length: Math.ceil(cells.length / cols) }, (_, i) => cells.slice(i * cols, (i + 1) * cols));
  const words = intro.flatMap((t) => wrap(t, area.w, 3.2));
  /** The sheets it takes with every picture at 1:s. */
  const pages = (s: number) => {
    let n = 1;
    let y = 15 + words.length * 4.7;
    for (const row of rows) {
      const tall = Math.max(...row.map((c) => heightOf(c, s)));
      if (y + tall > area.h && y > 15) {
        n++;
        y = 15;
      }
      y += tall;
    }
    return n;
  };
  // One scale for every picture: the largest that doesn't cost another sheet.
  const fit = VIEW_SCALES.filter((s) => cells.every(({ part: p }) => p.deep_mm / s <= cw - 14 && heightOf({ part: p, ids: [] }, s) <= area.h - 15 && p.high_mm / s >= 8));
  // Holes drawn into one another can't be told apart, so that comes before saving a sheet.
  const gap = Math.min(...holed.map(({ holes: o }) => [...o!.back_mm, ...(o!.more?.back_mm ?? [])].sort((a, b) => a - b).reduce((least, x, i, l) => (i ? Math.min(least, x - l[i - 1]!) : least), Infinity)));
  const clear = fit.filter((s) => gap / s >= 1.1);
  const open = clear.length ? clear : fit;
  const few = Math.min(...open.map(pages));
  const scale = cells.length ? (open.find((s) => pages(s) === few) ?? pickScale((s) => cells.every(({ part: p }) => p.deep_mm / s <= cw - 14 && p.high_mm / s <= 42))) : null;
  const sheets: Sheet[] = [];
  let pen = new Pen();
  let y = 0;
  const start = () => {
    const sheet = blankSheet("slides", sheets.length ? "Slide positions (continued)" : "Slide positions", paper, scale);
    sheets.push(sheet);
    pen = new Pen();
    sheet.marks = pen.marks;
    y = area.y + 5;
    pen.text(area.x, y, sheet.title, { size_mm: 5, bold: true });
    y += 6;
    if (sheets.length === 1)
      for (const line of words) {
        pen.text(area.x, y, line, { size_mm: 3.2 });
        y += 4.7;
      }
    y += 4;
  };
  start();
  for (const row of rows) {
    const tall = Math.max(...row.map((c) => heightOf(c, scale!)));
    if (y + tall > area.y + area.h && y > area.y + 15) start();
    row.forEach(({ part: p, ids }, n) => {
      const x = area.x + n * (cw + GAP);
      const part = d.byId.get(p.part)!;
      pen.text(x, y + 3, clip(`${nameOf(p.part)}, ${sideName(part, p.face)}${ids.length > 1 ? `, ${ids.length} the same` : ""}${p.shaped ? " *" : ""}`, cw, 3.4, true), { size_mm: 3.4, bold: true });
      pen.text(x, y + 7, clip(ids.join(", "), cw, TEXT), { colour: GREY });
      const [w, h] = [p.deep_mm / scale!, p.high_mm / scale!];
      // Drawn as you look at the face, so the front edge is on the side it really is.
      const frontRight = RIGHT_OF[p.face] === p.front;
      const px = x + (frontRight ? 2 : 6);
      const py = y + 9;
      pen.rect(px, py, w, h, { stroke_mm: OUTLINE, fill: "#ffffff" });
      pen.text(frontRight ? px + w + 3.2 : px - 1.2, py + h / 2, p.front, { anchor: "middle", vertical: true });
      pen.text(px + w / 2, py + h + 3.4, "bottom", { anchor: "middle" });
      const letters = p.places.map((s, k) => {
        const sw = s.length_mm / scale!;
        const from = s.back_mm / scale!;
        const sx = frontRight ? px + w - from - sw : px + from;
        const sh = s.height_mm / scale!;
        const sy = py + h - s.up_mm / scale! - sh;
        pen.rect(sx, sy, sw, sh, { stroke_mm: THIN, fill: CUT_AWAY });
        const dots = s.holes ? [...s.holes.back_mm, ...(s.holes.more?.back_mm ?? [])] : [];
        for (const at of dots) pen.circle(frontRight ? px + w - at / scale! : px + at / scale!, py + h - s.holes!.up_mm / scale!, 0.45, { stroke_mm: FINE, fill: s.holes!.back_mm.includes(at) ? "#000000" : "#ffffff" });
        // The letter goes where it's clearest of the holes.
        const at = (f: number) => sx + sw * f;
        const clear = (f: number) => Math.min(...dots.map((b) => Math.abs((frontRight ? px + w - b / scale! : px + b / scale!) - at(f))));
        const along = dots.length ? [0.85, 0.15, 0.75, 0.25, 0.65, 0.35, 0.5].reduce((a, f) => (clear(f) > clear(a) + 0.01 ? f : a)) : ((k % 3) + 1) / 4;
        return { letter: letterOf(k), x: at(along), y: sy + sh / 2 };
      });
      for (const l of letters) {
        pen.circle(l.x, l.y, 2.1, { stroke_mm: FINE, fill: "#ffffff" });
        pen.text(l.x, l.y + (TEXT * CAP) / 2, l.letter, { anchor: "middle", bold: true });
      }
      const withHoles = p.places.some((s) => s.holes);
      const ends = (withHoles ? [0.22, 0.42, 0.58, 0.74, 1] : [0.38, 0.6, 0.8, 1]).map((k) => x + (cw - 2) * k);
      let ty = py + h + 6 + TABLE;
      ["Up", "Back", "Long", "High", ...(withHoles ? ["Holes up"] : [])].forEach((t, k) => pen.text(ends[k]!, ty, t, { bold: true, anchor: "end" }));
      pen.line(x, ty + 1.2, x + cw - 2, ty + 1.2, FINE);
      p.places.forEach((s, k) => {
        ty += TABLE;
        pen.text(x, ty, letters[k]!.letter, { bold: true });
        const back = s.back_mm < 0 ? `${num(-s.back_mm)} past` : num(s.back_mm);
        [num(s.up_mm), back, num(s.length_mm), num(s.height_mm), ...(s.holes ? [num(s.holes.up_mm)] : [])].forEach((t, c) => pen.text(ends[c]!, ty, t, { anchor: "end" }));
        sheets[sheets.length - 1]!.dims.push({ view: `${p.part} ${p.face}`, along: letters[k]!.letter, kind: "slide", values_mm: [s.up_mm, s.back_mm, s.length_mm] });
        if (s.holes) sheets[sheets.length - 1]!.dims.push({ view: `${p.part} ${p.face}`, along: letters[k]!.letter, kind: "slide holes", values_mm: [s.holes.up_mm, ...s.holes.back_mm, ...(s.holes.more?.back_mm ?? [])] });
      });
      for (const line of holeRows(p)) {
        ty += TABLE;
        pen.text(x, ty, line);
      }
    });
    y += tall;
  }
  return sheets;
}

// ---------------------------------------------------------------------------
// The frame on every sheet
// ---------------------------------------------------------------------------

/** A scale bar: about 50 mm on paper, in round model millimetres. */
function scaleBar(scale: number): { length_mm: number; parts: number } {
  const bars: Record<number, { length_mm: number; parts: number }> = {
    1: { length_mm: 50, parts: 5 },
    2: { length_mm: 100, parts: 5 },
    5: { length_mm: 200, parts: 4 },
    3: { length_mm: 150, parts: 3 },
    4: { length_mm: 200, parts: 4 },
    6: { length_mm: 300, parts: 3 },
    8: { length_mm: 400, parts: 4 },
    10: { length_mm: 500, parts: 5 },
    12: { length_mm: 600, parts: 3 },
    15: { length_mm: 750, parts: 3 },
    20: { length_mm: 1000, parts: 5 },
    30: { length_mm: 1500, parts: 5 },
    40: { length_mm: 2000, parts: 4 },
    25: { length_mm: 1000, parts: 4 },
    50: { length_mm: 2000, parts: 4 },
  };
  return bars[scale] ?? { length_mm: 50 * scale, parts: 5 };
}

function frame(sheet: Sheet, name: string, date: string, n: number, total: number) {
  const pen = new Pen();
  const W = sheet.width_mm;
  const H = sheet.height_mm;
  pen.rect(BORDER, BORDER, W - 2 * BORDER, H - 2 * BORDER, { stroke_mm: 0.5 });

  // The title block.
  const x0 = W - BORDER - TB_W;
  const y0 = H - BORDER - TB_H;
  pen.rect(x0, y0, TB_W, TB_H, { stroke_mm: OUTLINE, fill: "#ffffff" });
  pen.line(x0, y0 + 10, x0 + TB_W, y0 + 10);
  pen.line(x0, y0 + 17, x0 + TB_W, y0 + 17);
  pen.text(x0 + 3, y0 + 7, clip(name, TB_W - 30, 4.5, true), { size_mm: 4.5, bold: true });
  pen.text(x0 + TB_W - 3, y0 + 4.5, "Woodchuck", { size_mm: 2.8, colour: GREY, anchor: "end" });
  pen.text(x0 + 3, y0 + 14.8, clip(sheet.title, TB_W - 6, 3.2), { size_mm: 3.2 });
  const cells: [number, string][] = [
    [32, sheet.scale ? `Scale 1:${sheet.scale}` : "Not to scale"],
    [16, sheet.paper],
    [52, date],
    [50, `Sheet ${n} of ${total}`],
  ];
  let cx = x0;
  cells.forEach(([w, text], i) => {
    if (i) pen.line(cx, y0 + 17, cx, y0 + TB_H);
    pen.text(cx + 2.5, y0 + 23, clip(text, w - 4, 3), { size_mm: 3, bold: i === 3 });
    cx += w;
  });

  // The scale bar and the note to print at full size, left of the title block.
  const scale = sheet.scale ?? 1;
  const bar = scaleBar(scale);
  const bx = BORDER + PAD;
  const by = y0 + 7;
  const len = bar.length_mm / scale;
  pen.text(bx, y0 + 4, sheet.scale ? `Scale 1:${sheet.scale}` : "Print check, full size", { size_mm: 2.8, bold: true });
  for (let k = 0; k < bar.parts; k++) {
    const w = len / bar.parts;
    pen.rect(bx + k * w, by, w, 2, { stroke_mm: FINE, fill: k % 2 ? "#ffffff" : "#000000" });
  }
  pen.text(bx, by + 5.5, "0", { size_mm: 2.8, anchor: "middle" });
  pen.text(bx + len, by + 5.5, `${fmt(bar.length_mm)} mm`, { size_mm: 2.8, anchor: "middle" });
  pen.text(bx, y0 + 19, "Print at 100%, actual size, not fit to page.", { size_mm: TEXT, bold: true });
  pen.text(bx, y0 + 23.5, "Measure the scale bar before you cut. Sizes are in mm.", { size_mm: TEXT });
  sheet.marks.push(...pen.marks);
}

function longDate(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}


// ---------------------------------------------------------------------------
// The cutting plan
// ---------------------------------------------------------------------------

/** Room on the left of each board for its letter and size. */
const PLAN_KEY = 22;
/**
 * How deep boards and sheets are drawn, from roomiest to tightest: a board
 * at least so deep that its labels can be read, and a sheet at most so
 * deep. The roomiest that fits one page is used, unless that leaves a part
 * on a sheet without its name and size. Then the sheets are drawn at one of
 * PLAN_ROOMY's depths, each material's at a scale of its own: the one that
 * names the most parts, on the fewest pages.
 */
const PLAN_DEPTHS: { board: [number, number]; sheet: number; own?: boolean }[] = [
  { board: [9, 16], sheet: 46 },
  { board: [9, 12], sheet: 34 },
  { board: [8, 10], sheet: 26 },
  { board: [7, 8], sheet: 20 },
  { board: [6, 6], sheet: 15 },
];
const PLAN_ROOMY = [112, 92, 76, 62].map((sheet) => ({ board: [9, 16] as [number, number], sheet, own: true }));

/** A label inside a part on the cutting plan: one or two lines, along it or up it. */
interface PlanLabel {
  lines: string[];
  vertical: boolean;
  whole: boolean;
}

/** A sheet part's label: its name over its row and size, or the most of that which fits. */
function sheetLabel(p: StockPiece["parts"][number], w: number, h: number): PlanLabel {
  const size = `#${p.row} · ${num(p.length_mm)} × ${num(p.width_mm)}`;
  // One line needs only its figures' height.
  const fit = (lines: string[], along: number, up: number) => (lines.length > 1 ? lines.length * LINE <= up + 0.8 : TEXT * CAP + 0.4 <= up) && lines.every((t, i) => textWidth_mm(t, TEXT, lines.length > 1 && i < lines.length - 1) <= along - 2);
  const one = `#${p.row} ${p.name} · ${num(p.length_mm)} × ${num(p.width_mm)}`;
  // Its whole name, over two lines when it's long, turned up the part when that's the way it fits.
  const named = (along: number) => [[p.name, size], [one], [...wrap(p.name, along - 2, TEXT, true), size]];
  for (const vertical of [false, true]) {
    const [along, up] = vertical ? [h, w] : [w, h];
    const lines = named(along).find((l) => l.length <= 4 && fit(l, along, up));
    if (lines) return { lines, vertical, whole: true };
  }
  for (const vertical of [false, true]) if (fit([size], vertical ? h : w, vertical ? w : h)) return { lines: [size], vertical, whole: false };
  return { lines: fit([`#${p.row}`], w, h) ? [`#${p.row}`] : [], vertical: false, whole: false };
}

/** Writes a label in the middle of a part. */
function writeLabel(pen: Pen, label: PlanLabel, x: number, y: number, colour?: string) {
  label.lines.forEach((text, i) => {
    const off = (i - (label.lines.length - 1) / 2) * LINE + (TEXT * CAP) / 2;
    const o = { anchor: "middle" as const, ...(colour ? { colour } : {}), ...(i < label.lines.length - 1 ? { bold: true } : {}) };
    if (label.vertical) pen.text(x + off, y, text, { ...o, vertical: true });
    else pen.text(x, y + off, text, o);
  });
}

/**
 * A placed part's label, the longest of these that fits inside it, and
 * whether it says everything: the row, the length, and a sheet part's
 * width or a board part's rip.
 */
function partLabel(piece: StockPiece, p: StockPiece["parts"][number], kind: "sheet" | "solid", room_mm: number, depth_mm: number): { text: string; whole: boolean } {
  const glued = p.board ? ` · board ${p.board[0]} of ${p.board[1]}` : "";
  const rip = kind === "sheet" ? ` × ${num(p.width_mm)}` : ripped(piece, p, kind) ? ` · rip ${num(p.width_mm)}` : "";
  const whole = [`#${p.row} · ${num(p.length_mm)}${rip}${glued}`, `#${p.row} · ${num(p.length_mm)}${rip}`];
  const text = depth_mm < 2.6 ? "" : ([...whole, `#${p.row} · ${num(p.length_mm)}`, `#${p.row}`].find((t) => textWidth_mm(t, TEXT) <= room_mm) ?? "");
  return { text, whole: whole.includes(text) };
}

/** What to set the saw to for each cut in a step, such as "600, 600" or "4 × 150". */
function setsOf(step: SawStep): string {
  const runs: { size: number; n: number }[] = [];
  for (const { size_mm } of step.cuts) {
    const last = runs[runs.length - 1];
    if (last?.size === size_mm) last.n++;
    else runs.push({ size: size_mm, n: 1 });
  }
  return runs.map((q) => (q.n > 1 ? `${num(q.size)} (${q.n} times)` : num(q.size))).join(", ");
}

/**
 * Draws each cut across its piece with its step's number on it. A number with
 * no room on its cut, clear of the writing, goes beside it with a leader to a
 * dot on the cut. Returns the steps that got no number anywhere. Only marks
 * from `from` on, the piece's own, are kept clear of.
 */
function numberCuts(pen: Pen, steps: SawStep[], at: (x: number, y: number) => [number, number], kerf_mm: number, from: number, piece: [number, number, number, number]): number[] {
  const R = 1.9;
  const CLEAR = R + 0.2;
  const taken = pen.marks.slice(from).flatMap((m) => {
    if (m.kind !== "text") return [];
    const w = textWidth_mm(m.text, m.size_mm, m.bold);
    const x = m.anchor === "middle" ? -w / 2 : 0;
    return [m.vertical ? [m.x_mm - m.size_mm * CAP, m.y_mm - w - x, m.x_mm, m.y_mm - x] : [m.x_mm + x, m.y_mm - m.size_mm * CAP, m.x_mm + x + w, m.y_mm]];
  });
  const free = (b: number[]) => !taken.some((t) => b[0]! < t[2]! && t[0]! < b[2]! && b[1]! < t[3]! && t[1]! < b[3]!);
  const disc = (x: number, y: number) => [x - CLEAR, y - CLEAR, x + CLEAR, y + CLEAR];
  const inside = (b: number[]) => b[0]! >= piece[0] && b[1]! >= piece[1] && b[2]! <= piece[2] && b[3]! <= piece[3];
  const lines = steps.flatMap((step, i) =>
    step.cuts.map((c) => {
      const half = kerf_mm / 2;
      const [[x1, y1], [x2, y2]] = step.way === "rip" ? [at(c.x1_mm, c.y1_mm + half), at(c.x2_mm, c.y2_mm + half)] : [at(c.x1_mm + half, c.y1_mm), at(c.x2_mm + half, c.y2_mm)];
      return { i, x1, y1, x2, y2, long: Math.hypot(x2 - x1, y2 - y1) };
    }),
  );
  // Every line first, so none runs through a number.
  for (const l of lines) pen.line(l.x1, l.y1, l.x2, l.y2);
  const numbered = new Set<number>();
  const write = (i: number, x: number, y: number) => {
    taken.push(disc(x, y));
    numbered.add(i);
    pen.circle(x, y, R, { stroke_mm: FINE, fill: "#ffffff" });
    pen.text(x, y + (TEXT * CAP) / 2, String(i + 1), { anchor: "middle", bold: true });
  };
  const left = lines.filter((l) => {
    const [ux, uy] = [(l.x2 - l.x1) / l.long, (l.y2 - l.y1) / l.long];
    for (let d = R + 0.6; d <= l.long - R - 0.3; d += R) {
      const [x, y] = [l.x1 + ux * d, l.y1 + uy * d];
      if (!free(disc(x, y))) continue;
      write(l.i, x, y);
      return false;
    }
    return true;
  });
  for (const l of left) {
    // A step already numbered on another of its cuts needs no leader.
    if (numbered.has(l.i)) continue;
    const [ux, uy] = [(l.x2 - l.x1) / l.long, (l.y2 - l.y1) / l.long];
    search: for (let off = R + 1; off <= 30; off += 1) {
      for (let d = Math.min(1, l.long / 2); d <= l.long; d += 1) {
        for (const side of [1, -1]) {
          const [px, py] = [l.x1 + ux * d, l.y1 + uy * d];
          const [x, y] = [px - uy * off * side, py + ux * off * side];
          const [ex, ey] = [x + uy * R * side, y - ux * R * side];
          const leader = [Math.min(px, ex) - 0.4, Math.min(py, ey) - 0.4, Math.max(px, ex) + 0.4, Math.max(py, ey) + 0.4];
          if (!inside(disc(x, y)) || !free(disc(x, y)) || !free(leader)) continue;
          taken.push(leader);
          pen.line(px, py, ex, ey, FINE);
          pen.circle(px, py, 0.45, { stroke_mm: FINE, fill: "#000000" });
          write(l.i, x, y);
          break search;
        }
      }
    }
  }
  return steps.flatMap((_, i) => (numbered.has(i) ? [] : [i]));
}

/** The cut-list rows of the parts a step's cuts run beside, such as "#8, #9". */
function rowsBeside(piece: StockPiece, step: SawStep, kerf_mm: number): string {
  const rip = step.way === "rip";
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.1;
  const on = piece.parts.filter((p) => {
    const [w, h] = p.rotated ? [p.width_mm, p.length_mm] : [p.length_mm, p.width_mm];
    return step.cuts.some((c) => {
      const [line, lo, hi] = rip ? [c.y1_mm, c.x1_mm, c.x2_mm] : [c.x1_mm, c.y1_mm, c.y2_mm];
      const [a, b, s, t] = rip ? [p.y_mm, p.y_mm + h, p.x_mm, p.x_mm + w] : [p.x_mm, p.x_mm + w, p.y_mm, p.y_mm + h];
      return (near(b, line) || near(a, line + kerf_mm)) && s >= lo - 0.1 && t <= hi + 0.1;
    });
  });
  return [...new Set(on.map((p) => `#${p.row}`))].join(", ");
}

/** A part in words, for the line under its board when its label doesn't say it all. */
const partWords = (piece: StockPiece, p: StockPiece["parts"][number], kind: "sheet" | "solid") =>
  `#${p.row} ${p.name} ${num(p.length_mm)}${kind === "sheet" ? ` × ${num(p.width_mm)}` : ripped(piece, p, kind) ? `, rip to ${num(p.width_mm)}` : ""}`;

/**
 * One page, when it fits, of every board and sheet to cut: yours first,
 * then what's bought, each drawn with its parts in the order they come
 * off it. Lengths share one scale across the page, and a narrow board is
 * drawn deeper than true so its labels can be read.
 */
function cuttingPlanSheets(layout: CutLayout, paper: Paper): Sheet[] {
  const drawn = [...PLAN_ROOMY, ...PLAN_DEPTHS].map((depth) => drawCuttingPlan(layout, paper, depth));
  const onePage = drawn.find((x) => x.sheets.length === 1);
  if (onePage?.unnamed === 0) return onePage.sheets;
  if (layout.materials.some((m) => m.kind === "sheet" && m.stock.length)) {
    const roomy = PLAN_ROOMY.map((depth) => drawCuttingPlan(layout, paper, depth));
    return roomy.reduce((a, b) => (b.unnamed < a.unnamed || (b.unnamed === a.unnamed && b.sheets.length < a.sheets.length) ? b : a)).sheets;
  }
  return (onePage ?? drawn[drawn.length - 1]!).sheets;
}

function drawCuttingPlan(layout: CutLayout, paper: Paper, depth: (typeof PLAN_DEPTHS)[number]): { sheets: Sheet[]; unnamed: number } {
  const area = drawingArea(paper);
  const pieces = layout.materials.flatMap((m) => m.stock);
  const longest = Math.max(1, ...pieces.map((s) => s.length_mm));
  const barW = area.w - PLAN_KEY;
  // Sheets are drawn in proportion, all at one scale or each material at its own, the largest the page's width and their depth allow.
  const ply = layout.materials.filter((m) => m.kind === "sheet").flatMap((m) => m.stock);
  const scaleOf = (on: StockPiece[]) => Math.min(barW / Math.max(1, ...on.map((x) => x.length_mm)), depth.sheet / Math.max(1, ...on.map((x) => x.width_mm)));
  /** How many parts on sheets have no name in them. */
  let unnamed = 0;
  const sheets: Sheet[] = [];
  let pen = new Pen();
  let y = 0;
  const bottom = area.y + area.h;
  const start = () => {
    const sheet = blankSheet("cutting plan", sheets.length ? "Cutting plan (continued)" : "Cutting plan", paper, null);
    sheets.push(sheet);
    pen = new Pen();
    sheet.marks = pen.marks;
    y = area.y + 5;
    pen.text(area.x, y, sheet.title, { size_mm: 5, bold: true });
    y += 6;
  };
  const say = (text: string, o: { bold?: boolean; size?: number } = {}) => {
    const size = o.size ?? 3;
    for (const line of wrap(text, area.w, size, o.bold)) {
      if (y + size * 1.5 > bottom) start();
      pen.text(area.x, y, line, { size_mm: size, ...(o.bold ? { bold: true } : {}) });
      y += size * 1.5;
    }
  };
  start();
  say(
    `Each part is marked with its cut-list row and size. Make the cuts in the order they're numbered, each right across the piece it's in. The sizes beside a number are what to leave, measured from the edge before each cut. A board with no numbers is cut to length from the left. Grey is waste, and a dashed outline is an offcut worth keeping. Saw kerf ${num(layout.kerf_mm)} mm. Sheets lose ${num(layout.trim_mm)} mm trim at every edge first, and your own pieces lose none.`,
  );
  if (layout.from_stock.length) say(`From your stock: ${layout.from_stock.map((b) => b.text).join(", ")}.`);
  say(toBuyText(layout));
  for (const m of layout.materials) for (const n of m.notes) say(`${n}.`);
  if (!layout.materials.length) say("Nothing to cut yet.");
  for (const m of layout.materials) {
    if (!m.stock.length && !m.unplaced.length) continue;
    // A lone sheet gives up a little of its size to start on the page it's on, rather than leave most of that page empty.
    const room = bottom - y - 6 - 3 * LINE - 5;
    const shrink = depth.own && m.stock.length === 1 && room < depth.sheet && room > depth.sheet * 0.8 ? room / m.stock[0]!.width_mm : Infinity;
    const sx = m.kind === "sheet" ? Math.min(shrink, scaleOf(depth.own ? m.stock : ply)) : barW / longest;
    /** Draws a board or sheet with its parts, offcuts and cuts, and returns the steps with no number on it. */
    const drawPiece = (pen: Pen, x0: number, y: number, { piece, h, sy, labels, offcuts, steps }: { piece: StockPiece; h: number; sy: number; labels: PlanLabel[]; offcuts: (PlanLabel | null)[]; steps: SawStep[] }) => {
      const from = pen.marks.length;
      pen.rect(x0, y, piece.length_mm * sx, h, { stroke_mm: OUTLINE, fill: CUT_AWAY });
      piece.offcuts.forEach((o, i) => {
        const [ox, oy, ow, oh] = [x0 + o.x_mm * sx, y + o.y_mm * sy, o.length_mm * sx, o.width_mm * sy];
        pen.rect(ox, oy, ow, oh, { stroke_mm: FINE, fill: "#ffffff", dashed: true });
        if (offcuts[i]) writeLabel(pen, offcuts[i]!, ox + ow / 2, oy + oh / 2, GREY);
      });
      piece.parts.forEach((p, i) => {
        const w = (p.rotated ? p.width_mm : p.length_mm) * sx;
        const ph = (p.rotated ? p.length_mm : p.width_mm) * sy;
        const px = x0 + p.x_mm * sx;
        const py = y + p.y_mm * sy;
        pen.rect(px, py, w, ph, { stroke_mm: THIN, fill: "#ffffff" });
        writeLabel(pen, labels[i]!, px + w / 2, py + ph / 2);
      });
      return numberCuts(pen, steps, (x, v) => [x0 + x * sx, y + v * sy], layout.kerf_mm, from, [x0, y, x0 + piece.length_mm * sx, y + h]);
    };
    const drawn = m.stock.map((piece) => {
      const h = m.kind === "sheet" ? piece.width_mm * sx : Math.max(depth.board[0], Math.min(depth.board[1], piece.width_mm * sx));
      const sy = h / piece.width_mm;
      const labels = piece.parts.map((p): PlanLabel => {
        const [w, ph] = [(p.rotated ? p.width_mm : p.length_mm) * sx, (p.rotated ? p.length_mm : p.width_mm) * sy];
        if (m.kind === "sheet") return sheetLabel(p, w, ph);
        const { text, whole } = partLabel(piece, p, m.kind, w - 1, ph);
        return { lines: text ? [text] : [], vertical: false, whole };
      });
      if (m.kind === "sheet") unnamed += labels.filter((l) => !l.whole).length;
      const offcuts = piece.offcuts.map((o): PlanLabel | null => {
        const size = `${num(o.length_mm)} × ${num(o.width_mm)}`;
        const [w, oh] = [o.length_mm * sx - 1, o.width_mm * sy];
        const fits = (lines: string[], along: number, up: number) => lines.length * LINE <= up + 0.8 && lines.every((t) => textWidth_mm(t, TEXT) <= along);
        for (const lines of [[`offcut ${size}`], ["offcut", size]]) for (const vertical of [false, true]) if (fits(lines, vertical ? oh : w, vertical ? w : oh)) return { lines, vertical, whole: true };
        return null;
      });
      // Anything the drawing can't say in full is said in a line under it.
      const said = [...new Set([
        ...piece.parts.flatMap((p, i) => (labels[i]!.whole ? [] : [partWords(piece, p, m.kind)])),
        ...piece.offcuts.flatMap((o, i) => (offcuts[i] ? [] : [`offcut ${num(o.length_mm)} × ${num(o.width_mm)}`])),
      ])];
      const words = said.length ? wrap(said.join("; "), barW, TEXT) : [];
      // A plain board is only cut to length, which its parts say. Anything else gets its cuts numbered.
      const all = sawSteps(piece, m.kind, layout.kerf_mm, layout.trim_mm);
      const steps = !all || (m.kind === "solid" && all.length === 1 && all[0]!.way === "crosscut") ? [] : all;
      const place = { piece, h, sy, labels, offcuts, steps };
      // Drawn once to see which numbers find no room. Their steps name the parts they run beside.
      const unmarked = new Set(drawPiece(new Pen(), 0, 0, place));
      const inWords = steps.map((st, i) => `${i + 1} ${st.way} ${setsOf(st)}${unmarked.has(i) ? ` beside ${rowsBeside(piece, st, layout.kerf_mm)}` : ""}`);
      const cuts = !all ? wrap(`Stop: ${NO_ORDER}.`, barW, TEXT, true) : steps.length ? wrap(inWords.join(";  "), barW, TEXT) : [];
      return { ...place, words, cuts, need: Math.max(h, 12) + (words.length + cuts.length) * LINE + 5 };
    });
    // The material's name stays with its first board.
    if (y + 1.5 + 4.5 + (drawn[0]?.need ?? 0) > bottom) start();
    y += 1.5;
    say(m.name, { bold: true });
    for (const { words, cuts, need, ...place } of drawn) {
      const { piece, h } = place;
      if (y + need > bottom) {
        start();
        say(`${m.name}, continued`, { bold: true });
      }
      const x0 = area.x + PLAN_KEY;
      pen.text(area.x, y + 4.5, piece.label, { size_mm: 5, bold: true });
      pen.text(area.x + 9, y + 2.8, `${num(piece.length_mm)} ×`);
      pen.text(area.x + 9, y + 7, num(piece.width_mm));
      pen.text(area.x, y + 11.5, piece.owned ? "yours" : "to buy", { bold: !!piece.owned });
      drawPiece(pen, x0, y, place);
      y += Math.max(h, 12) + 1.5;
      for (const line of cuts) {
        y += LINE;
        pen.text(x0, y, line);
      }
      for (const line of words) {
        y += LINE;
        pen.text(x0, y, line, { colour: GREY });
      }
      y += 3;
    }
    if (m.unplaced.length) say(`Not on any board: ${m.unplaced.map((u) => `#${u.row} ${u.name}, ${u.reason}`).join("; ")}.`);
  }
  return { sheets, unnamed };
}

/** The cutting plan alone, framed, to print and take to the saw. */
export function cuttingPlan(design: Design, d: DeriveResult, opts: DrawingOptions = {}): Sheet[] {
  const sheets = cuttingPlanSheets(cutLayout(design, cutList(design, d)), opts.paper ?? "A4");
  const date = opts.date ?? longDate(new Date());
  sheets.forEach((s, i) => frame(s, design.name, date, i + 1, sheets.length));
  return sheets;
}

/**
 * The workshop drawings for a design: the general arrangement, a sheet for
 * each cut-list row, then the cut list, the cutting plan, the drilling list
 * and the hardware list, and last how it goes together and where the drawer
 * slides go.
 * `only` prints some of those parts, in the same order, numbered as printed.
 * Every sheet is on the same paper, so the set prints in one go, and each
 * drawing takes the largest standard scale that fits it.
 */
export function workshopDrawings(design: Design, d: DeriveResult, opts: DrawingOptions = {}): Sheet[] {
  const list = cutList(design, d);
  const date = opts.date ?? longDate(new Date());
  const paper = opts.paper ?? "A4";
  const has = (part: DrawingPart) => !opts.only || opts.only.includes(part);
  // Without the part drawings, no list names a part's sheet.
  const { parts, sheetOf } = has("parts") ? partSet(list, d, paper, opts.notes === true) : { parts: [], sheetOf: new Map<number, number>() };
  const drawings = has("parts") ? [arrangement(design, d, paper), ...parts] : [];
  const layout = cutLayout(design, list);
  // With nothing to lay out, the plan still gets its page when it's all that was asked for.
  const plan = has("plan") && (layout.materials.length || (!has("parts") && !has("lists") && !has("assembly"))) ? cuttingPlanSheets(layout, paper) : [];
  const lists = has("lists");
  const sheets = [
    ...drawings,
    ...(lists ? cutListSheets(list, d, paper, sheetOf, layout) : []),
    ...plan,
    ...(lists ? [...drillingSheets(drillingList(design, d, list), paper, sheetOf), ...dominoSheets(dominoList(design, d, list), paper, sheetOf), ...hardwareSheets(list, fixingsList(design, d), paper)] : []),
    ...(has("assembly") ? [...stageSheets(d, list, paper, sheetOf), ...assemblySheets(design, d, paper, !has("parts") && !lists && !plan.length), ...slideSheets(d, paper)] : []),
  ];
  sheets.forEach((s, i) => frame(s, design.name, date, i + 1, sheets.length));
  return sheets;
}

// ---------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------

const n2 = (v: number) => String(Math.round(v * 100) / 100);

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A dashed line's dash and gap, in mm. A small outline gets short ones, so its corners still show. */
export function dashOf(m: Mark): [number, number] {
  const across = m.kind === "shape" ? Math.max(...[0, 1].map((k) => Math.max(...m.points_mm.map((q) => q[k]!)) - Math.min(...m.points_mm.map((q) => q[k]!)))) : Infinity;
  return across < 6 ? [0.7, 0.5] : [2, 1];
}

/** One sheet as SVG at true size, in millimetres. */
export function sheetSvg(sheet: Sheet): string {
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet.width_mm}mm" height="${sheet.height_mm}mm" viewBox="0 0 ${sheet.width_mm} ${sheet.height_mm}" font-family="Helvetica, Arial, sans-serif">`,
    `<rect width="${sheet.width_mm}" height="${sheet.height_mm}" fill="#ffffff"/>`,
  ];
  const stroke = (m: Exclude<Mark, { kind: "text" }>) =>
    m.stroke_mm > 0 ? ` stroke="#000000" stroke-width="${n2(m.stroke_mm)}" stroke-linecap="round" stroke-linejoin="round"${m.dashed ? ` stroke-dasharray="${dashOf(m).join(" ")}"` : ""}` : "";
  for (const m of sheet.marks) {
    switch (m.kind) {
      case "line":
        out.push(`<line x1="${n2(m.x1_mm)}" y1="${n2(m.y1_mm)}" x2="${n2(m.x2_mm)}" y2="${n2(m.y2_mm)}"${stroke(m)}/>`);
        break;
      case "shape":
        if (m.holes_mm?.length) {
          // Each hole is a loop of its own, left open by the even-odd rule.
          const d = [m.points_mm, ...m.holes_mm].map((l) => `M${l.map((p) => `${n2(p[0])},${n2(p[1])}`).join("L")}Z`).join("");
          out.push(`<path d="${d}" fill-rule="evenodd" fill="${m.fill ?? "none"}"${stroke(m)}/>`);
          break;
        }
        out.push(`<polygon points="${m.points_mm.map((p) => `${n2(p[0])},${n2(p[1])}`).join(" ")}" fill="${m.fill ?? "none"}"${stroke(m)}/>`);
        break;
      case "circle":
        out.push(`<circle cx="${n2(m.cx_mm)}" cy="${n2(m.cy_mm)}" r="${n2(m.r_mm)}" fill="${m.fill ?? "none"}"${stroke(m)}/>`);
        break;
      case "text": {
        const anchor = m.anchor && m.anchor !== "start" ? ` text-anchor="${m.anchor}"` : "";
        const weight = m.bold ? ' font-weight="bold"' : "";
        const turn = m.vertical ? ` transform="rotate(-90 ${n2(m.x_mm)} ${n2(m.y_mm)})"` : "";
        out.push(`<text x="${n2(m.x_mm)}" y="${n2(m.y_mm)}" font-size="${n2(m.size_mm)}" fill="${m.colour ?? "#000000"}"${anchor}${weight}${turn}>${esc(m.text)}</text>`);
        break;
      }
    }
  }
  out.push("</svg>");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// A joint in section
//
// Two cuts through one joint, one above the other, each at a standard
// scale of its own, for the drawer beside the model. A tongue joint is cut through its thickness and
// through its width, a half lap along each of its parts, and a box joint
// through its fingers and across its corner. Each part's cut face is
// hatched its own way, wood cut away is left white, and fixings that cross
// the cut are drawn solid. Every edge that's a real face gets a size, in a
// chain along the bottom and up the side. Where the drawing stops short of
// a part's end, the edge is dashed.

/** One joint drawn in section, two views one above the other. */
export interface JointSection {
  title: string;
  /** Each view's n in 1:n, in order. */
  scales: number[];
  width_mm: number;
  height_mm: number;
  marks: Mark[];
  /** Each view's sizes, along its two world axes. The views are named as their titles are. */
  dims: SheetDim[];
}

type SectionPart = Pick<DerivedPart, "id" | "box" | "nominal" | "broken" | "thickness_axis" | "width_axis">;
type SectionJoint = Pick<DerivedJoint, "id" | "type" | "family" | "host" | "guest" | "axis" | "features">;

/** One cut: the axes across and up the view, the axis it cuts along, and where. */
interface Cut {
  name: string;
  across: Axis;
  up: Axis;
  normal: Axis;
  at: number;
}

/** Room for one view on the drawing, before scaling. */
const SECTION_VIEW = { w: 110, h: 90 };
/** A part no thicker than this along a view's axis is drawn whole that way. */
const THIN_ENOUGH = 100;
/** Hatching: its spacing on paper. */
const HATCH = 1.2;
/** Fixings crossing a cut are drawn this grey. */
const FIXING = "#555555";

const ax = (a: Axis) => AXIS_INDEX[a];
const lo = (b: Box, a: Axis) => b.min[ax(a)]!;
const hi = (b: Box, a: Axis) => b.max[ax(a)]!;
const spanOf = (b: Box, a: Axis) => hi(b, a) - lo(b, a);
const midOf = (b: Box, a: Axis) => (lo(b, a) + hi(b, a)) / 2;

function boxHull(boxes: Box[]): Box {
  return {
    min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Vec3,
  };
}

/** The box a fixing's rod fills. */
function rodBox(from: Vec3, to: Vec3, d: number): Box {
  return { min: from.map((v, k) => Math.min(v, to[k]!) - (from[k] === to[k] ? d / 2 : 0)) as Vec3, max: from.map((v, k) => Math.max(v, to[k]!) + (from[k] === to[k] ? d / 2 : 0)) as Vec3 };
}

/** The two cuts through a joint, or none when it isn't placed. */
function sectionCuts(j: SectionJoint, host: SectionPart, guest: SectionPart, region: Box): Cut[] {
  const other = (a: Axis, b: Axis) => AXES.find((x) => x !== a && x !== b)!;
  const rods = j.features.filter((f) => f.from && f.to);
  if (j.family === "interlock") {
    const o: Box = {
      min: [0, 1, 2].map((k) => Math.max(guest.nominal.min[k]!, host.nominal.min[k]!)) as Vec3,
      max: [0, 1, 2].map((k) => Math.min(guest.nominal.max[k]!, host.nominal.max[k]!)) as Vec3,
    };
    if (j.type === "half_lap") {
      const s = AXES.find((a) => Math.abs(spanOf(o, a) - spanOf(host.nominal, a)) < EPS && Math.abs(spanOf(o, a) - spanOf(guest.nominal, a)) < EPS);
      if (!s) return [];
      // Each part runs along the axis it's longest on.
      const along = (p: SectionPart) => AXES.filter((a) => a !== s).reduce((a, b) => (spanOf(p.nominal, b) > spanOf(p.nominal, a) ? b : a));
      const h = along(host);
      const g = h === along(guest) ? other(s, h) : along(guest);
      return [
        { name: `Along ${host.id}`, across: h, up: s, normal: g, at: midOf(o, g) },
        { name: `Along ${guest.id}`, across: g, up: s, normal: h, at: midOf(o, h) },
      ];
    }
    if (host.thickness_axis === guest.thickness_axis) return [];
    const f = other(host.thickness_axis, guest.thickness_axis);
    const first = j.features.find((x) => x.box)?.box ?? o;
    return [
      { name: "Through the fingers", across: f, up: guest.thickness_axis, normal: host.thickness_axis, at: midOf(o, host.thickness_axis) },
      { name: "Across the corner", across: host.thickness_axis, up: guest.thickness_axis, normal: f, at: midOf(first, f) },
    ];
  }
  if (!j.axis) return [];
  const a = j.axis;
  const t = guest.thickness_axis === a ? guest.width_axis : guest.thickness_axis;
  const l = other(a, t);
  // A fixing is cut through its middle, so it shows its whole length.
  const rod = rods[0];
  const rodAt = (k: Axis) => (rod ? (rod.from![ax(k)]! + rod.to![ax(k)]!) / 2 : undefined);
  return [
    { name: "Through the thickness", across: a, up: t, normal: l, at: rodAt(l) ?? midOf(region, l) },
    { name: "Through the width", across: a, up: l, normal: t, at: rodAt(t) ?? midOf(region, t) },
  ];
}

/** Which way a view's axes run on paper: up is up for height, and the front is at the bottom for a plan. */
function orient(c: Cut): Cut {
  if (c.across === "y") return { ...c, across: c.up, up: "y" };
  if (c.up !== "y" && c.across === "z") return { ...c, across: c.up, up: "z" };
  return c;
}

/** Draws one joint in section, or null for a joint that isn't there or isn't placed. */
export function jointSection(d: { parts: readonly SectionPart[]; joints: readonly SectionJoint[] }, id: string): JointSection | null {
  const j = d.joints.find((x) => x.id === id);
  const host = j && d.parts.find((p) => p.id === j.host && !p.broken);
  const guest = j && d.parts.find((p) => p.id === j.guest && !p.broken);
  if (!j || !host || !guest) return null;
  const bits = j.features.flatMap((f): Box[] => (f.box ? [f.box] : f.from && f.to ? [rodBox(f.from, f.to, f.diameter_mm ?? 4)] : []));
  const meet: Box = {
    min: [0, 1, 2].map((k) => Math.max(guest.box.min[k]!, host.box.min[k]!)) as Vec3,
    max: [0, 1, 2].map((k) => Math.min(guest.box.max[k]!, host.box.max[k]!)) as Vec3,
  };
  const region = bits.length ? boxHull(bits) : meet;
  const cuts = sectionCuts(j, host, guest, region).map(orient);
  if (!cuts.length) return null;
  const both = boxHull([host.box, guest.box]);
  const pen = new Pen();
  const dims: SheetDim[] = [];
  const scales: number[] = [];
  const left = PAD + dimMargin(1) + 4;
  let y = 12;
  let right = left;
  for (const c of cuts) {
    // A little of each part round the joint, as the view sees it, never past the parts themselves.
    const margin = Math.min(60, Math.max(15, 0.6 * Math.max(spanOf(region, c.across), spanOf(region, c.up))));
    const frame: Box = {
      min: [0, 1, 2].map((k) => Math.max(region.min[k]! - margin, both.min[k]!)) as Vec3,
      max: [0, 1, 2].map((k) => Math.min(region.max[k]! + margin, both.max[k]!)) as Vec3,
    };
    // A part that's thin this way, such as a leg's width or a rail's thickness, shows whole, so the wood either side of the joint gets its size.
    for (const p of [host, guest]) {
      for (const a of [c.across, c.up]) {
        if (spanOf(p.box, a) > THIN_ENOUGH) continue;
        frame.min[ax(a)] = Math.min(frame.min[ax(a)]!, lo(p.box, a));
        frame.max[ax(a)] = Math.max(frame.max[ax(a)]!, hi(p.box, a));
      }
    }
    const need = Math.max(spanOf(frame, c.across) / SECTION_VIEW.w, spanOf(frame, c.up) / SECTION_VIEW.h);
    const scale = DRAWING_SCALES.find((n) => need <= n) ?? DRAWING_SCALES[DRAWING_SCALES.length - 1]!;
    scales.push(scale);
    const name = `${c.name}, 1:${scale}`;
    pen.text(left, y + 4, name, { bold: true });
    drawCut(pen, dims, c, j, host, guest, frame, scale, left, y + 8);
    right = Math.max(right, left + spanOf(frame, c.across) / scale, left + textWidth_mm(name, TEXT, true));
    y += 8 + spanOf(frame, c.up) / scale + dimMargin(1) + 6;
  }
  const title = `${JOINT_LIBRARY[j.type].name}: ${guest.id} into ${host.id}`;
  pen.text(PAD, 6, title, { size_mm: 3, bold: true });
  // A narrow gap at the end of a row has its number past the view.
  const rows = Math.max(...pen.marks.flatMap((m) => (m.kind === "line" ? [m.x1_mm, m.x2_mm] : [])));
  const width = Math.max(right, rows, PAD + textWidth_mm(title, 3, true)) + PAD;
  return { title, scales, width_mm: Math.ceil(width), height_mm: Math.ceil(y - 6 + PAD), marks: pen.marks, dims };
}

/** One view of a joint in section, with its top left corner at x, y on paper. */
function drawCut(pen: Pen, dims: SheetDim[], c: Cut, j: SectionJoint, host: SectionPart, guest: SectionPart, frame: Box, scale: number, x0: number, y0: number) {
  const inCut = (b: Box) => lo(b, c.normal) - EPS <= c.at && c.at <= hi(b, c.normal) + EPS;
  const flat = (b: Box) => ({ a0: lo(b, c.across), a1: hi(b, c.across), u0: lo(b, c.up), u1: hi(b, c.up) });
  const clip = (r: ReturnType<typeof flat>) => ({
    a0: Math.max(r.a0, lo(frame, c.across)),
    a1: Math.min(r.a1, hi(frame, c.across)),
    u0: Math.max(r.u0, lo(frame, c.up)),
    u1: Math.min(r.u1, hi(frame, c.up)),
  });
  const rects = (boxes: Box[]) => boxes.filter(inCut).map((b) => clip(flat(b))).filter((r) => r.a1 - r.a0 > EPS && r.u1 - r.u0 > EPS);
  const mine = (p: SectionPart, kind: "tongue" | "removed") => j.features.filter((f) => f.part === p.id && f.kind === kind && f.box).map((f) => f.box!);
  const solid = { host: rects([host.nominal, ...mine(host, "tongue")]), guest: rects([guest.nominal, ...mine(guest, "tongue")]) };
  const gone = { host: rects(mine(host, "removed")), guest: rects(mine(guest, "removed")) };
  // A grid on every edge, so each cell is wholly one part's or neither's.
  const cutsAt = (key: "a" | "u") => {
    const all = [...solid.host, ...solid.guest, ...gone.host, ...gone.guest].flatMap((r) => (key === "a" ? [r.a0, r.a1] : [r.u0, r.u1]));
    return uniqueSorted(all);
  };
  const as = cutsAt("a");
  const us = cutsAt("u");
  const inside = (r: { a0: number; a1: number; u0: number; u1: number }, a: number, u: number) => a > r.a0 && a < r.a1 && u > r.u0 && u < r.u1;
  const owner = (a: number, u: number): 0 | 1 | 2 => {
    if (solid.guest.some((r) => inside(r, a, u)) && !gone.guest.some((r) => inside(r, a, u))) return 2;
    if (solid.host.some((r) => inside(r, a, u)) && !gone.host.some((r) => inside(r, a, u))) return 1;
    return 0;
  };
  const cells = as.slice(1).map((a1, i) => us.slice(1).map((u1, k) => owner((as[i]! + a1) / 2, (us[k]! + u1) / 2)));
  // World to paper: across runs right, and up runs up the page, except a plan's front, which is at the bottom.
  const down = c.up === "z";
  const px = (a: number) => x0 + (a - lo(frame, c.across)) / scale;
  const py = (u: number) => (down ? y0 + (u - lo(frame, c.up)) / scale : y0 + (hi(frame, c.up) - u) / scale);
  // Hatching, the host's one way and the guest's the other, lined up across cells.
  for (let i = 0; i < cells.length; i++) {
    for (let k = 0; k < cells[i]!.length; k++) {
      const who = cells[i]![k]!;
      if (!who) continue;
      const xa = px(as[i]!);
      const xb = px(as[i + 1]!);
      const ya = Math.min(py(us[k]!), py(us[k + 1]!));
      const yb = Math.max(py(us[k]!), py(us[k + 1]!));
      hatch(pen, xa, ya, xb, yb, who === 1 ? 1 : -1);
    }
  }
  // Outlines where one part meets air or the other part. Where the drawing stops short of a part that carries on, the edge is dashed.
  const partOf = (who: number) => (who === 1 ? host : guest);
  const carriesOn = (who: number, axis: Axis, v: number) => {
    const b = partOf(who).box;
    return (Math.abs(v - lo(frame, axis)) < EPS && lo(b, axis) < v - EPS) || (Math.abs(v - hi(frame, axis)) < EPS && hi(b, axis) > v + EPS);
  };
  const at = (i: number, k: number) => (i < 0 || k < 0 || i >= cells.length || k >= cells[0]!.length ? 0 : cells[i]![k]!);
  const realA = new Set<number>();
  const realU = new Set<number>();
  for (let i = 0; i <= cells.length; i++) {
    for (let k = 0; k < (cells[0]?.length ?? 0); k++) {
      if (at(i - 1, k) === at(i, k)) continue;
      const a = as[i]!;
      const cutOff = carriesOn(at(i - 1, k) || at(i, k), c.across, a);
      pen.line(px(a), py(us[k]!), px(a), py(us[k + 1]!), cutOff ? THIN : OUTLINE, cutOff);
      if (!cutOff) realA.add(Math.round(a * 100) / 100);
    }
  }
  for (let k = 0; k <= (cells[0]?.length ?? 0); k++) {
    for (let i = 0; i < cells.length; i++) {
      if (at(i, k - 1) === at(i, k)) continue;
      const u = us[k]!;
      const cutOff = carriesOn(at(i, k - 1) || at(i, k), c.up, u);
      pen.line(px(as[i]!), py(u), px(as[i + 1]!), py(u), cutOff ? THIN : OUTLINE, cutOff);
      if (!cutOff) realU.add(Math.round(u * 100) / 100);
    }
  }
  // Fixings that cross the cut, drawn solid: a rod lying in the cut as its length, one crossing it as its end.
  for (const f of j.features) {
    if (!f.from || !f.to) continue;
    const dia = f.diameter_mm ?? 4;
    const n = ax(c.normal);
    if (Math.abs(f.from[n]! - f.to[n]!) < EPS) {
      if (Math.abs(f.from[n]! - c.at) > dia / 2) continue;
      const r = clip(flat(rodBox(f.from, f.to, dia)));
      if (r.a1 - r.a0 <= EPS || r.u1 - r.u0 <= EPS) continue;
      pen.rect(px(r.a0), Math.min(py(r.u0), py(r.u1)), (r.a1 - r.a0) / scale, Math.abs(py(r.u1) - py(r.u0)), { stroke_mm: THIN, fill: FIXING });
    } else if (Math.min(f.from[n]!, f.to[n]!) <= c.at && c.at <= Math.max(f.from[n]!, f.to[n]!)) {
      pen.circle(px(f.from[ax(c.across)]!), py(f.from[ax(c.up)]!), dia / 2 / scale, { stroke_mm: THIN, fill: FIXING });
    }
  }
  // Each part's name, in the middle of its biggest cell.
  for (const [who, p] of [
    [1, host],
    [2, guest],
  ] as const) {
    let best: { i: number; k: number; area: number } | null = null;
    cells.forEach((col, i) =>
      col.forEach((v, k) => {
        const area = (as[i + 1]! - as[i]!) * (us[k + 1]! - us[k]!);
        if (v === who && (!best || area > best.area)) best = { i, k, area };
      }),
    );
    if (!best) continue;
    const { i, k } = best as { i: number; k: number };
    const cx = (px(as[i]!) + px(as[i + 1]!)) / 2;
    const cy = (py(us[k]!) + py(us[k + 1]!)) / 2;
    const label = p.id;
    const wpx = textWidth_mm(label, TEXT);
    pen.rect(cx - wpx / 2 - 0.8, cy - TEXT + 0.2, wpx + 1.6, TEXT + 1, { stroke_mm: 0, fill: "#ffffff" });
    pen.text(cx, cy, label, { anchor: "middle" });
  }
  // Sizes: a chain of every real edge, along the bottom and up the left.
  const along = [...realA].sort((p, q) => p - q);
  const upward = [...realU].sort((p, q) => p - q);
  const bottom = Math.max(py(lo(frame, c.up)), py(hi(frame, c.up)));
  const leftEdge = px(lo(frame, c.across));
  if (along.length >= 2) {
    dimRow(pen, "below", bottom, bottom + DIM_FIRST, along.map(px), gapsBetween(along, along[0]!));
    dims.push({ view: c.name, along: c.across, kind: "chain", values_mm: gapsBetween(along, along[0]!) });
  }
  if (upward.length >= 2) {
    // Paper runs down the page, so the points go in that order.
    const order = [...upward].sort((p, q) => py(p) - py(q));
    dimRow(pen, "left", leftEdge, leftEdge - DIM_FIRST, order.map(py), gapsBetween(upward, upward[0]!)[down ? "slice" : "reverse"]());
    dims.push({ view: c.name, along: c.up, kind: "chain", values_mm: gapsBetween(upward, upward[0]!) });
  }
}

/** Hatches a box on paper with lines at 45°, one way or the other, lined up with every other box's. */
function hatch(pen: Pen, x0: number, y0: number, x1: number, y1: number, way: 1 | -1) {
  // Lines y = way * x + k, at even steps of k measured across the page.
  const step = HATCH * Math.SQRT2;
  const ks = way > 0 ? [y0 - x1, y1 - x0] : [y0 + x0, y1 + x1];
  for (let k = Math.ceil(ks[0]! / step) * step; k <= ks[1]!; k += step) {
    const pts: [number, number][] = [];
    for (const x of [x0, x1]) {
      const y = way * x + k;
      if (y >= y0 - 1e-6 && y <= y1 + 1e-6) pts.push([x, y]);
    }
    for (const y of [y0, y1]) {
      const x = way * (y - k);
      if (x >= x0 - 1e-6 && x <= x1 + 1e-6) pts.push([x, y]);
    }
    if (pts.length < 2) continue;
    pts.sort((p, q) => p[0] - q[0]);
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.05) pen.line(a[0], a[1], b[0], b[1], FINE);
  }
}
