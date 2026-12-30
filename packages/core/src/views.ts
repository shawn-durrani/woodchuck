// Draws a design from fixed cameras as SVG: front, back, top, left, right
// and an isometric view. Claude gets these as pictures to check its work,
// and the app shows them as 2D views. Each part can carry its id.
//
// Parts are drawn as their visible boxes, and a part its cuts shape is drawn
// as its true solid, with its holes left open. Joinery tongues sit inside
// their hosts, so they'd never show, and leaving them out keeps the drawing
// order exact.
//
// The plain look gives each material a flat colour of its own. The finished
// look gives each face the colour the Finished look's timber and finish
// average out to, from finishes.ts, so Claude can see the colours too.

import { AXIS_INDEX, type Box, type DeriveResult, type DerivedPart, type Vec3 } from "./derive.js";
import { fmt } from "./expr.js";
import { fadeBand, fadeColour, fadeSpan, finishedFaceColour, finishOn, grainColours, parseFade, parseGrain, pieceBox } from "./finishes.js";
import { speciesOf } from "./species.js";
import { solidOf, type Solid, type SolidCap, type SolidRecess, type SolidWall } from "./outline.js";
import { clipHalfPlane, signedArea, sliceIntervals, type Pt } from "./shape.js";
import { recessHolding } from "./recess.js";
import { FACE_AXIS, FACE_IS_MAX, type Design, type Face } from "./types.js";

export type ViewName = "front" | "back" | "top" | "left" | "right" | "iso";
export const VIEW_NAMES: readonly ViewName[] = ["front", "back", "top", "left", "right", "iso"];

/**
 * The colours of the sheet a drawing is made on. The default is white paper
 * with dark ink. The app passes its own theme's, so the 2D views suit a dark
 * theme. The parts keep their own colours.
 */
export interface PaperColours {
  background: string;
  /** The thin line round each view on a sheet. */
  rule: string;
  /** Titles and sizes. */
  ink: string;
  /** Size lines and notes. */
  mid: string;
  /** The outline of a part in a see-through drawing, where there's no fill to hold it. */
  edge: string;
  /** A part's name in a see-through drawing. */
  label: string;
}

export const WHITE_PAPER: PaperColours = { background: "#ffffff", rule: "#dddddd", ink: "#333333", mid: "#555555", edge: "#3b2f25", label: "#1d1712" };

/** Six hex digits with a hash, which is all a paper colour may be: it goes straight into the drawing. */
export function isPaperColour(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}

const PAPER_KEYS = Object.keys(WHITE_PAPER) as (keyof PaperColours)[];

/** A paper as address parameters, such as paper-ink=f4f4f5, for the picture of a view. */
export function paperParams(paper: Partial<PaperColours>): string {
  return PAPER_KEYS.filter((k) => isPaperColour(paper[k]))
    .map((k) => `paper-${k}=${paper[k]!.slice(1).toLowerCase()}`)
    .join("&");
}

/** The paper those parameters ask for. Anything that isn't six hex digits is ignored. */
export function paperFromParams(params: URLSearchParams): Partial<PaperColours> {
  const out: Partial<PaperColours> = {};
  for (const k of PAPER_KEYS) {
    const v = `#${params.get(`paper-${k}`) ?? ""}`;
    if (isPaperColour(v)) out[k] = v;
  }
  return out;
}

export interface ViewOptions {
  labels?: boolean;
  highlight?: string[];
  /** Only these parts are drawn. */
  isolate?: string[];
  width?: number;
  height?: number;
  dims?: boolean;
  /** See-through: faint parts, with tongues, cut-outs and fixings drawn on top. */
  xray?: boolean;
  /** The sheet's colours, where they differ from white paper. */
  paper?: Partial<PaperColours>;
  /**
   * The finished look, from this design's materials and finishes: each face
   * in its timber's average colour with its finish on it. Without it, the
   * plain look.
   */
  finished?: Pick<Design, "materials" | "finishes">;
}

/** The sheet to draw on: white paper, with any colours asked for that are safe to draw. */
function colourOf(opts: ViewOptions): PaperColours {
  const out = { ...WHITE_PAPER };
  for (const k of PAPER_KEYS) {
    const v = opts.paper?.[k];
    if (isPaperColour(v)) out[k] = v;
  }
  return out;
}

type P2 = [number, number];

const WOOD = ["#d9b98c", "#c89f6d", "#e3c9a0", "#b98b5a", "#d2ab7c", "#e8d3b0", "#a87d4f", "#cfa774"];

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  const r = ch((n >> 16) & 255);
  const g = ch((n >> 8) & 255);
  const b = ch(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

const HARDWARE = "__hardware";

/** Hardware models are drawn and sorted like parts, in grey. */
export function hardwareParts(d: DeriveResult, isolate?: Set<string>): DerivedPart[] {
  const out: DerivedPart[] = [];
  for (const h of d.hardware) {
    if (isolate && !isolate.has(h.id) && !isolate.has(h.source) && !h.connects.some((c) => isolate.has(c))) continue;
    h.boxes.forEach((b, i) => {
      out.push({
        id: h.boxes.length > 1 ? `${h.id}:${i + 1}` : h.id,
        source: h.source,
        copy: 1,
        name: h.name,
        material: HARDWARE,
        thickness_axis: "z",
        grain_axis: "x",
        width_axis: "y",
        tags: ["hardware"],
        decor: false,
        unverified: false,
        broken: false,
        nominal: b,
        box: b,
        axes: {} as DerivedPart["axes"],
        extensions: [],
        machining: [],
        finished: { length: 0, width: 0, thickness: 0 },
        cut: { length: 0, width: 0, thickness: 0 },
      });
    });
  }
  return out;
}

function colourFor(p: DerivedPart): string {
  if (p.material === HARDWARE) return "#adb5bd";
  if (p.unverified) return "#f0a24a";
  if (p.decor) return "#c9c9c9";
  return WOOD[hash(p.material) % WOOD.length]!;
}

/**
 * A face's colour before its light. In the finished look a part of timber
 * takes its face's finish, while hardware, decor and stand-ins keep their
 * plain colours, as they do in the 3D view.
 */
function faceBase(p: DerivedPart, face: Face, finished: ViewOptions["finished"], piece?: Box, at?: Vec3): string {
  if (!finished || p.material === HARDWARE || p.decor || p.unverified) return colourFor(p);
  return finishedFaceColour(finished, p, face, piece, at);
}

/** A line round a finished face that shows on it: darker on a light colour, lighter on a dark one. */
function edgeOn(fill: string): string {
  const n = parseInt(fill.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const light = 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
  if (light >= 64) return shade(fill, 0.6);
  return `#${rgb.map((c) => Math.round(c + (255 - c) * 0.45).toString(16).padStart(2, "0")).join("")}`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function polyArea(ps: P2[]): number {
  let a = 0;
  for (let i = 0; i < ps.length; i++) {
    const [x1, y1] = ps[i]!;
    const [x2, y2] = ps[(i + 1) % ps.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

function inPoly(pt: P2, ps: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
    const [xi, yi] = ps[i]!;
    const [xj, yj] = ps[j]!;
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const S2 = Math.SQRT2;
const S6 = Math.sqrt(6);
const S3 = Math.sqrt(3);

function project(view: ViewName, x: number, y: number, z: number): P2 {
  switch (view) {
    case "front":
      return [x, -y];
    case "back":
      return [-x, -y];
    case "top":
      return [x, z];
    case "left":
      return [z, -y];
    case "right":
      return [-z, -y];
    case "iso":
      return [(x - z) / S2, -(-x + 2 * y - z) / S6];
  }
}

function depthOf(view: ViewName, x: number, y: number, z: number): number {
  switch (view) {
    case "front":
      return z;
    case "back":
      return -z;
    case "top":
      return y;
    case "left":
      return -x;
    case "right":
      return x;
    case "iso":
      return (x + y + z) / S3;
  }
}

/** The direction the camera looks from, as a sign per axis. 0 means side-on. */
const VIEWER: Record<ViewName, [number, number, number]> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  top: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  iso: [1, 1, 1],
};

function corners(b: Box): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

/** A face as the drawing sees it: its outline, any holes through it, and how much light it catches. */
export interface ViewFace {
  pts: P2[];
  /** Holes in the face, drawn open with the even-odd rule. Only a shaped part's broad face has them. */
  holes?: P2[][];
  light: number;
  /** The part's face it counts as, for its finish. */
  face: Face;
  /** The way it points and a point on it, in mm, so a fade can run across it. */
  plane?: { normal: Vec3; at: Vec3 };
}

/** Visible faces of a box as polygons, nearest-facing first. */
function faces(view: ViewName, b: Box): ViewFace[] {
  const v = VIEWER[view];
  const out: ViewFace[] = [];
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const quad = (pts: [number, number, number][], light: number, face: Face) => {
    const normal: Vec3 = [0, 0, 0];
    normal[AXIS_INDEX[FACE_AXIS[face]]] = FACE_IS_MAX[face] ? 1 : -1;
    out.push({ pts: pts.map(([x, y, z]) => project(view, x, y, z)), light, face, plane: { normal, at: pts[0]! } });
  };
  if (v[0] > 0) quad([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], 0.82, "right");
  if (v[0] < 0) quad([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], 0.9, "left");
  if (v[1] > 0) quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], 1.08, "top");
  if (v[2] > 0) quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 1, "front");
  if (v[2] < 0) quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], 0.95, "back");
  return out;
}

/** How much light a face catches, by the way it points: the box's faces' values, mixed for a slope. */
const LIGHT: [[number, number], [number, number], [number, number]] = [
  [0.9, 0.82],
  [0.75, 1.08],
  [0.95, 1],
];

function lightOf(n: Vec3): number {
  return n.reduce((s, c, i) => s + c * c * LIGHT[i]![c > 0 ? 1 : 0]!, 0);
}

/**
 * The faces of a part that the view sees, back to front. A part with no
 * cuts is its box. A shaped part shows the walls round its outline and its
 * holes that face the camera, farthest first, then the broad face towards
 * the camera with its holes open. Nothing on the far side of the broad face
 * can hide it, so it always goes last, after any bevels on the same side.
 * A recess shows through its opening in that face, and never from the other.
 */
export function partFaces(view: ViewName, p: Pick<DerivedPart, "nominal" | "profile">): ViewFace[] {
  const solid = solidOf(p);
  if (!solid) return faces(view, p.nominal);
  const v = VIEWER[view];
  const facing = (n: Vec3) => n[0] * v[0] + n[1] * v[1] + n[2] * v[2] > 1e-9;
  const flat = (q: Vec3) => project(view, q[0], q[1], q[2]);
  const depth = (qs: Vec3[]) => qs.reduce((s, q) => s + depthOf(view, q[0], q[1], q[2]), 0) / qs.length;
  const hidden = behindWood(solid, v);
  const walls = solid.walls
    .filter((w) => facing(w.normal) && !hidden(w))
    .map((w) => ({ at: depth(w.corners), face: { pts: w.corners.map(flat), light: lightOf(w.normal), face: w.face, plane: { normal: w.normal, at: w.corners[0]! } } }))
    .sort((a, b) => a.at - b.at)
    .map((w) => w.face);
  const open = (c: SolidCap): ViewFace => {
    const [outline, ...holes] = c.loops.map((l) => l.map(flat));
    return { pts: outline!, ...(holes.length ? { holes } : {}), light: lightOf(c.normal), face: c.face, plane: { normal: c.normal, at: c.loops[0]![0]! } };
  };
  const caps = solid.caps.filter((c) => facing(c.normal));
  // A bevel on the far side shows only past the walls, and one on the near side sits in front of them.
  const near = new Set(caps.map((c) => c.face));
  const facets = solid.facets.filter((f) => facing(f.normal));
  const hollows = solid.recesses.filter((r) => facing(r.floor.normal)).flatMap((r) => hollow(r, facing, flat));
  return [...facets.filter((f) => !near.has(f.bevel.side)).map(open), ...walls, ...facets.filter((f) => near.has(f.bevel.side)).map(open), ...hollows, ...caps.map(open)];
}

/** How much darker a recess's floor is than its face, so it shows from straight on. */
const FLOOR_SHADE = 0.88;

/**
 * What you see of a recess through its opening: the walls that face the
 * camera, then the floor. The opening is convex, so nothing in there hides
 * anything else, and cutting each piece to the opening is exact. A curved
 * wall is one piece with no lines between its flat sides.
 */
function hollow(r: SolidRecess, facing: (n: Vec3) => boolean, flat: (q: Vec3) => P2): ViewFace[] {
  const opening = r.opening.map(flat);
  const seen = (pts: P2[]): P2[] => {
    const turn = Math.sign(signedArea(opening)) || 1;
    let out: Pt[] = pts;
    opening.forEach((a, i) => {
      const b = opening[(i + 1) % opening.length]!;
      const n: Pt = [turn * (b[1] - a[1]), turn * (a[0] - b[0])];
      if (out.length >= 3) out = clipHalfPlane(out, n, n[0] * a[0] + n[1] * a[1]);
    });
    return out.length < 3 ? [] : out;
  };
  const walls = r.walls.filter((w) => facing(w.normal));
  const out: ViewFace[] = [];
  if (walls.length) {
    // All the wall there is to see, under the straight sides drawn one by one.
    const middle = walls[Math.floor(walls.length / 2)]!;
    out.push({ pts: opening, light: walls.reduce((s, w) => s + lightOf(w.normal), 0) / walls.length, face: middle.face, plane: { normal: middle.normal, at: middle.corners[0]! } });
    if (!r.round) for (const w of walls) if (w.normal.some((c) => Math.abs(c) === 1)) out.push({ pts: seen(w.corners.map(flat)), light: lightOf(w.normal), face: w.face, plane: { normal: w.normal, at: w.corners[0]! } });
  }
  out.push({ pts: seen(r.floor.loops[0]!.map(flat)), light: lightOf(r.floor.normal) * FLOOR_SHADE, face: r.floor.face, plane: { normal: r.floor.normal, at: r.floor.loops[0]![0]! } });
  return out.filter((f) => f.pts.length >= 3);
}

/**
 * In a view that looks along the broad face, the walls can hide one
 * another. A wall is left out when wood stands between the camera and it,
 * at its middle and near each end, so a wall that's only partly hidden
 * still draws, under the wood in front of it.
 */
function behindWood(solid: Solid, v: [number, number, number]): (w: SolidWall) => boolean {
  const d: Pt = [v[AXIS_INDEX[solid.u]], v[AXIS_INDEX[solid.v]]];
  // Wood thinned by a bevel hides only some of what's behind it, so there every wall draws and what's in front covers it.
  if (solid.facets.length || v[AXIS_INDEX[solid.t]] !== 0 || (d[0] !== 0 && d[1] !== 0)) return () => false;
  const k: 0 | 1 = d[0] !== 0 ? 0 : 1;
  const sign = d[k];
  const blocked = (q: Pt) =>
    sliceIntervals(solid.loops, k === 0 ? 1 : 0, q[1 - k]!).some(([lo, hi]) => (sign > 0 ? lo > q[k] + 1e-6 : hi < q[k] - 1e-6));
  return (w) => {
    const [a, b] = w.edge_mm;
    return [0.02, 0.5, 0.98].every((s) => blocked([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
  };
}

/** An SVG path for a face with holes, filled by the even-odd rule so the holes stay open. */
export function evenOddPath(loops: P2[][]): string {
  return loops.map((l) => `M${l.map((q) => q.map((c) => c.toFixed(1)).join(",")).join("L")}Z`).join("");
}

/** Back-to-front order. Boxes separated along a viewed axis sort exactly. */
export function paintOrder(view: ViewName, parts: DerivedPart[]): DerivedPart[] {
  const v = VIEWER[view];
  const n = parts.length;
  const centreDepth = (p: DerivedPart) =>
    depthOf(view, (p.nominal.min[0] + p.nominal.max[0]) / 2, (p.nominal.min[1] + p.nominal.max[1]) / 2, (p.nominal.min[2] + p.nominal.max[2]) / 2);
  // True when a is behind b. Boxes split along a viewed axis sort exactly.
  // When two axes disagree the boxes can't overlap on screen, so there's no
  // order between them ("skip"). Boxes that interpenetrate, as at a joint,
  // fall back to comparing their centres.
  const behind = (a: Box, b: Box): boolean | null | "skip" => {
    const votes = new Set<boolean>();
    for (let i = 0; i < 3; i++) {
      if (v[i] === 0) continue;
      const aFirst = v[i]! > 0 ? a.max[i]! <= b.min[i]! + 1e-6 : a.min[i]! >= b.max[i]! - 1e-6;
      const bFirst = v[i]! > 0 ? b.max[i]! <= a.min[i]! + 1e-6 : b.min[i]! >= a.max[i]! - 1e-6;
      if (aFirst) votes.add(true);
      if (bFirst) votes.add(false);
    }
    if (votes.size === 2) return "skip";
    if (votes.size === 1) return [...votes][0]!;
    return null;
  };
  // A hinge cup in a door's recess is in front of the door from the side the recess opens on, and behind it from the other.
  const inRecess = (a: DerivedPart, b: DerivedPart): boolean | null => {
    const holds = (p: DerivedPart, q: DerivedPart): boolean | null => {
      if (!p.profile?.recesses) return null;
      const shared: Box = { min: p.nominal.min.map((c, i) => Math.max(c, q.nominal.min[i]!)) as Vec3, max: p.nominal.max.map((c, i) => Math.min(c, q.nominal.max[i]!)) as Vec3 };
      const side = recessHolding(p, shared)?.side;
      const towards = side ? v[AXIS_INDEX[FACE_AXIS[side]]]! * (FACE_IS_MAX[side] ? 1 : -1) : 0;
      return towards === 0 ? null : towards > 0;
    };
    const first = holds(a, b);
    if (first !== null) return first;
    const second = holds(b, a);
    return second === null ? null : !second;
  };
  const after: number[][] = parts.map(() => []);
  const indeg = new Array<number>(n).fill(0);
  const rects = parts.map((p) => {
    const ps = corners(p.nominal).map(([x, y, z]) => project(view, x, y, z));
    return [Math.min(...ps.map((q) => q[0])), Math.min(...ps.map((q) => q[1])), Math.max(...ps.map((q) => q[0])), Math.max(...ps.map((q) => q[1]))];
  });
  const screenOverlap = (i: number, j: number) => {
    const a = rects[i]!;
    const b = rects[j]!;
    return a[0]! < b[2]! - 1e-6 && b[0]! < a[2]! - 1e-6 && a[1]! < b[3]! - 1e-6 && b[1]! < a[3]! - 1e-6;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!screenOverlap(i, j)) continue;
      let r = behind(parts[i]!.nominal, parts[j]!.nominal);
      if (r === "skip") continue;
      r ??= inRecess(parts[i]!, parts[j]!) ?? centreDepth(parts[i]!) <= centreDepth(parts[j]!);
      if (r) {
        after[i]!.push(j);
        indeg[j]!++;
      } else {
        after[j]!.push(i);
        indeg[i]!++;
      }
    }
  }
  const ready = parts.map((_, i) => i).filter((i) => indeg[i] === 0);
  const out: DerivedPart[] = [];
  const done = new Set<number>();
  while (out.length < n) {
    if (!ready.length) {
      // A cycle from overlapping parts: take the farthest remaining.
      const rest = parts.map((_, i) => i).filter((i) => !done.has(i));
      rest.sort((a, b) => centreDepth(parts[a]!) - centreDepth(parts[b]!));
      ready.push(rest[0]!);
      indeg[rest[0]!] = 0;
    }
    ready.sort((a, b) => centreDepth(parts[a]!) - centreDepth(parts[b]!));
    const i = ready.shift()!;
    if (done.has(i)) continue;
    done.add(i);
    out.push(parts[i]!);
    for (const j of after[i]!) {
      indeg[j]!--;
      if (indeg[j] === 0 && !done.has(j)) ready.push(j);
    }
  }
  return out;
}

export interface RenderedView {
  svg: string;
  width: number;
  height: number;
}

function viewBody(view: ViewName, d: DeriveResult, opts: ViewOptions, w: number, h: number): string {
  const paper = colourOf(opts);
  const highlight = new Set(opts.highlight ?? []);
  let parts = d.parts.filter((p) => !p.broken);
  const keep = opts.isolate?.length ? new Set(opts.isolate) : undefined;
  if (keep) parts = parts.filter((p) => keep.has(p.id) || keep.has(p.source));
  parts = [...parts, ...hardwareParts(d, keep)];
  if (!parts.length) {
    return `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="14" fill="${paper.mid}">Nothing to draw yet</text>`;
  }
  const pts = parts.flatMap((p) => corners(p.nominal).map(([x, y, z]) => project(view, x, y, z)));
  const minX = Math.min(...pts.map((p) => p[0]));
  const maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const maxY = Math.max(...pts.map((p) => p[1]));
  const pad = opts.dims === false || view === "iso" ? 24 : 56;
  const scale = Math.min((w - 2 * pad) / Math.max(maxX - minX, 1), (h - 2 * pad - 20) / Math.max(maxY - minY, 1));
  const ox = pad + (w - 2 * pad - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = pad + 20 + (h - 2 * pad - 20 - (maxY - minY) * scale) / 2 - minY * scale;
  const tx = (p: P2): P2 => [ox + p[0] * scale, oy + p[1] * scale];

  const out: string[] = [];
  const defs: string[] = [];
  // A fade over the whole piece runs the same however few of its parts are drawn.
  const piece = opts.finished ? pieceBox(d.parts) : undefined;
  const order = paintOrder(view, parts);
  const drawn = order.map((p) => ({
    p,
    faces: partFaces(view, p).map((f): ViewFace => ({ ...f, pts: f.pts.map(tx), ...(f.holes ? { holes: f.holes.map((h) => h.map(tx)) } : {}) })),
  }));
  for (const { p, faces: fs } of drawn) {
    const hl = highlight.has(p.id) || highlight.has(p.source);
    // A solid part's outline sits on its own colour. A see-through one has only the outline to show it.
    const stroke = hl ? "#d6336c" : opts.xray ? paper.edge : "#3b2f25";
    const sw = hl ? 2.2 : 0.8;
    const opacity = opts.xray ? ' fill-opacity="0.12"' : "";
    for (const f of fs) {
      const flat = p.unverified ? "url(#unverified)" : shade(faceBase(p, f.face, opts.finished, piece, f.plane?.at), f.light);
      const id = `finish-${view}-${defs.length}`;
      const paint = opts.finished && (fadeGradient(id, view, p, f, opts.finished, piece, tx) ?? grainPattern(id, view, p, f, opts.finished, scale));
      if (paint) defs.push(paint.svg);
      const fill = paint ? `url(#${paint.id})` : flat;
      // A finished face is outlined in a shade of its own colour, so the line shows on a dark oil too.
      const edge = opts.finished && !hl && !opts.xray && !p.unverified ? edgeOn(flat) : stroke;
      if (f.holes) {
        out.push(`<path d="${evenOddPath([f.pts, ...f.holes])}" fill-rule="evenodd" fill="${fill}"${opacity} stroke="${edge}" stroke-width="${sw}" stroke-linejoin="round"/>`);
        continue;
      }
      const pts = f.pts.map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ");
      out.push(`<polygon points="${pts}" fill="${fill}"${opacity} stroke="${edge}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    }
  }
  if (opts.xray) {
    const shown = new Set(parts.map((p) => p.id));
    const feats = d.joints.flatMap((j) => j.features.filter((f) => shown.has(f.part)));
    const poly = (b: Box) =>
      faces(view, b).map((f) => f.pts.map((q) => tx(q).map((v) => v.toFixed(1)).join(",")).join(" "));
    for (const f of feats.filter((x) => x.kind === "removed" && x.box)) {
      for (const pts of poly(f.box!)) out.push(`<polygon points="${pts}" fill="#e03131" fill-opacity="0.28" stroke="#c92a2a" stroke-width="0.9"/>`);
    }
    for (const f of feats.filter((x) => x.kind === "tongue" && x.box)) {
      const owner = d.byId.get(f.part);
      const fill = owner ? colourFor(owner) : "#d2ab7c";
      for (const pts of poly(f.box!)) out.push(`<polygon points="${pts}" fill="${fill}" stroke="#7a3e00" stroke-width="1.4"/>`);
    }
    for (const f of feats.filter((x) => x.kind === "fastener" && x.from && x.to)) {
      const [x1, y1] = tx(project(view, ...f.from!));
      const [x2, y2] = tx(project(view, ...f.to!));
      const w = Math.max(1.6, (f.diameter_mm ?? 4) * scale);
      out.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#343a40" stroke-width="${w.toFixed(1)}" stroke-linecap="round"/>`);
    }
  }
  // See-through drawings get busy, so they're labelled only for a few parts.
  if (opts.labels !== false && !(opts.xray && parts.length > 14)) {
    // Label a part only where it can be seen: at the middle of its largest
    // face, if nothing drawn later covers that spot.
    drawn.forEach(({ p, faces: fs }, k) => {
      const face = fs.reduce((a, b) => (polyArea(b.pts) > polyArea(a.pts) ? b : a), fs[0]!);
      if (!face) return;
      const cx = face.pts.reduce((s, q) => s + q[0], 0) / face.pts.length;
      const cy = face.pts.reduce((s, q) => s + q[1], 0) / face.pts.length;
      const covered = !opts.xray && drawn.slice(k + 1).some((later) => later.faces.some((f) => inPoly([cx, cy], f.pts)));
      if (covered) return;
      const xs = face.pts.map((q) => q[0]);
      const ys = face.pts.map((q) => q[1]);
      const bw = Math.max(...xs) - Math.min(...xs);
      const bh = Math.max(...ys) - Math.min(...ys);
      const size = Math.min(11, Math.max(bw, bh) / Math.max(p.id.length * 0.62, 1));
      if (size < 6.5) return;
      const vertical = bh > bw * 1.6 && bw < p.id.length * size * 0.62;
      const rot = vertical ? ` transform="rotate(-90 ${cx.toFixed(1)} ${cy.toFixed(1)})"` : "";
      out.push(
        `<text x="${cx.toFixed(1)}" y="${(cy + size / 3).toFixed(1)}" text-anchor="middle" font-size="${size.toFixed(1)}" fill="${opts.xray ? paper.label : "#1d1712"}" stroke="${opts.xray ? paper.background : "#fff"}" stroke-width="2.4" paint-order="stroke"${rot}>${esc(p.id)}</text>`,
      );
    });
  }
  if (view !== "iso" && opts.dims !== false) {
    const [x0, y0] = tx([minX, minY]);
    const [x1, y1] = tx([maxX, maxY]);
    const across = (maxX - minX).toFixed(1);
    const up = (maxY - minY).toFixed(1);
    const dimY = y1 + 22;
    const dimX = x0 - 22;
    out.push(
      `<g stroke="${paper.mid}" stroke-width="0.8" fill="none"><line x1="${x0}" y1="${dimY}" x2="${x1}" y2="${dimY}"/><line x1="${x0}" y1="${dimY - 5}" x2="${x0}" y2="${dimY + 5}"/><line x1="${x1}" y1="${dimY - 5}" x2="${x1}" y2="${dimY + 5}"/>` +
        `<line x1="${dimX}" y1="${y0}" x2="${dimX}" y2="${y1}"/><line x1="${dimX - 5}" y1="${y0}" x2="${dimX + 5}" y2="${y0}"/><line x1="${dimX - 5}" y1="${y1}" x2="${dimX + 5}" y2="${y1}"/></g>`,
    );
    out.push(`<text x="${((x0 + x1) / 2).toFixed(1)}" y="${dimY + 14}" text-anchor="middle" font-size="11" fill="${paper.ink}">${fmt(Number(across))}</text>`);
    out.push(
      `<text x="${dimX - 6}" y="${((y0 + y1) / 2).toFixed(1)}" text-anchor="middle" font-size="11" fill="${paper.ink}" transform="rotate(-90 ${dimX - 6} ${((y0 + y1) / 2).toFixed(1)})">${fmt(Number(up))}</text>`,
    );
  }
  return (defs.length ? `<defs>${defs.join("")}</defs>` : "") + out.join("\n");
}

/** Colours a fade is drawn with. Between them the picture runs straight from one to the next. */
const FADE_STOPS = 16;

/**
 * A fade across one face as an SVG gradient, or null when the face takes a
 * single colour. The view is flat, so how far along the fade a point is
 * changes evenly across the drawn face. The gradient has to run square to
 * the lines where it stays the same, which on a slanted face isn't the way
 * the fade itself points.
 */
function fadeGradient(id: string, view: ViewName, p: DerivedPart, f: ViewFace, finished: NonNullable<ViewOptions["finished"]>, piece: Box | undefined, tx: (q: P2) => P2): { id: string; svg: string } | null {
  if (p.material === HARDWARE || p.decor || p.unverified || !f.plane) return null;
  const fade = parseFade(finishOn(finished, p, f.face));
  if (!fade) return null;
  const { axis, from, to } = fadeSpan(fade, p, piece);
  const n = f.plane.normal;
  if (Math.abs(to - from) < 1e-9 || Math.abs(n[axis]) > 0.999) return null;
  // On the face, `up` climbs the fade fastest and `level` stays at the same place along it.
  const a: Vec3 = [0, 0, 0];
  a[axis] = 1;
  const up = a.map((c, i) => c - n[axis] * n[i]!) as Vec3;
  const level: Vec3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  const start = tx(project(view, ...f.plane.at));
  const drawn = (dir: Vec3): P2 => {
    const q = tx(project(view, f.plane!.at[0] + dir[0], f.plane!.at[1] + dir[1], f.plane!.at[2] + dir[2]));
    return [q[0] - start[0], q[1] - start[1]];
  };
  const flat = drawn(level);
  const long = Math.hypot(...flat);
  if (long < 1e-9) return null;
  const across: P2 = [-flat[1] / long, flat[0] / long];
  const climb = drawn(up);
  // Drawn distance for each millimetre along the fade's axis.
  const k = (climb[0] * across[0] + climb[1] * across[1]) / up[axis];
  if (Math.abs(k) < 1e-9) return null;
  const point = (c: number): P2 => [start[0] + across[0] * k * (c - f.plane!.at[axis]), start[1] + across[1] * k * (c - f.plane!.at[axis])];
  const [p0, p1] = [point(from), point(to)];
  const s = speciesOf(finished.materials.find((m) => m.id === p.material));
  const [lo, hi] = fadeBand(fade);
  // Two stops at one place make the hard line of a fade with no softness.
  const places = fade.soft_pct === 0 ? [[lo, lo - 1], [lo, lo + 1]] : Array.from({ length: FADE_STOPS + 1 }, (_, i) => lo + ((hi - lo) * i) / FADE_STOPS).filter((t) => t > 0 && t < 1).concat(0, 1).sort((x, y) => x - y).map((t) => [t, t]);
  const stops = places.map(([at, t]) => `<stop offset="${at!.toFixed(4)}" stop-color="${shade(fadeColour(s, fade, t!), f.light)}"/>`).join("");
  const xy = (q: P2, i: number) => `x${i}="${q[0].toFixed(2)}" y${i}="${q[1].toFixed(2)}"`;
  return { id, svg: `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${xy(p0, 1)} ${xy(p1, 2)}>${stops}</linearGradient>` };
}

/** Where the lines fall in one repeat of the grain, as a start and a width out of 10. They cover the share of the wood that LATE_SHARE says. */
const GRAIN_LINES: [number, number][] = [[0.3, 0.9], [2.1, 0.5], [3.6, 1], [6.2, 0.35], [8.1, 0.25]];

/**
 * Two colours in the grain across one face, as stripes that run along the
 * grain. Null when the face takes something else, or shows end grain, which
 * takes the average. Real lines are finer than a small picture can show, so
 * these are drawn wider.
 */
function grainPattern(id: string, view: ViewName, p: DerivedPart, f: ViewFace, finished: NonNullable<ViewOptions["finished"]>, scale: number): { id: string; svg: string } | null {
  if (p.material === HARDWARE || p.decor || p.unverified) return null;
  const grain = parseGrain(finishOn(finished, p, f.face));
  const s = speciesOf(finished.materials.find((m) => m.id === p.material));
  if (!grain || s.grain_hold === 0 || FACE_AXIS[f.face] === p.grain_axis) return null;
  const along: Vec3 = [0, 0, 0];
  const g = AXIS_INDEX[p.grain_axis];
  along[g] = 1;
  // On a sloped face the lines run down the slope.
  const n = f.plane?.normal;
  const [dx, dy] = project(view, ...(n ? (along.map((c, i) => c - n[g] * n[i]!) as Vec3) : along));
  if (Math.hypot(dx, dy) < 1e-9) return null;
  const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
  const repeat = Math.max(s.ring_mm * 8 * scale, 14);
  const { lines, between } = grainColours(s, grain);
  const bars = GRAIN_LINES.map(([at, wide]) => `<rect y="${((at * repeat) / 10).toFixed(2)}" width="${repeat.toFixed(2)}" height="${((wide * repeat) / 10).toFixed(2)}" fill="${shade(lines, f.light)}"/>`).join("");
  return {
    id,
    svg: `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${repeat.toFixed(2)}" height="${repeat.toFixed(2)}" patternTransform="rotate(${turn.toFixed(2)})"><rect width="${repeat.toFixed(2)}" height="${repeat.toFixed(2)}" fill="${shade(between, f.light)}"/>${bars}</pattern>`,
  };
}

const DEFS = `<defs><pattern id="unverified" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#f6c27f"/><rect width="4" height="8" fill="#e8892c"/></pattern></defs>`;

const XRAY_NOTE = "See-through: red is cut away, outlined blocks are tongues and tenons, dark rods are screws and dowels";

const TITLES: Record<ViewName, string> = {
  front: "Front",
  back: "Back",
  top: "Top (plan)",
  left: "Left side",
  right: "Right side",
  iso: "Isometric",
};

/** A view's title, naming see-through and the finished look when they're on, such as "Front, finished". */
function titleOf(view: ViewName, opts: ViewOptions): string {
  return `${TITLES[view]}${opts.xray ? " (see-through)" : ""}${opts.finished ? ", finished" : ""}`;
}

export function renderView(view: ViewName, d: DeriveResult, opts: ViewOptions = {}): RenderedView {
  const w = opts.width ?? 640;
  const h = opts.height ?? 480;
  const paper = colourOf(opts);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Helvetica, Arial, sans-serif">` +
    DEFS +
    `<rect width="${w}" height="${h}" fill="${paper.background}"/>` +
    `<text x="12" y="20" font-size="13" font-weight="bold" fill="${paper.ink}">${titleOf(view, opts)}</text>` +
    viewBody(view, d, opts, w, h) +
    `</svg>`;
  return { svg, width: w, height: h };
}

/** Several views on one sheet, two to a row. */
export function renderSheet(views: ViewName[], d: DeriveResult, opts: ViewOptions = {}): RenderedView {
  const cw = opts.width ?? 560;
  const ch = opts.height ?? 420;
  const cols = views.length === 1 ? 1 : 2;
  const rows = Math.ceil(views.length / cols);
  const paper = colourOf(opts);
  const w = cw * cols;
  const h = ch * rows;
  const cells = views.map((v, i) => {
    const x = (i % cols) * cw;
    const y = Math.floor(i / cols) * ch;
    return (
      `<g transform="translate(${x} ${y})"><rect width="${cw}" height="${ch}" fill="${paper.background}" stroke="${paper.rule}"/>` +
      `<text x="12" y="20" font-size="13" font-weight="bold" fill="${paper.ink}">${titleOf(v, opts)}</text>` +
      viewBody(v, d, opts, cw, ch) +
      `</g>`
    );
  });
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Helvetica, Arial, sans-serif">` +
    DEFS +
    `<rect width="${w}" height="${h}" fill="${paper.background}"/>` +
    cells.join("") +
    (opts.xray ? `<text x="12" y="${h - 8}" font-size="11" fill="${paper.mid}">${XRAY_NOTE}</text>` : "") +
    `</svg>`;
  return { svg, width: w, height: h };
}

export { AXIS_INDEX };

/** For the workshop drawings, which draw the same views at a true scale. */
export { faces as visibleFaces, project as projectPoint, HARDWARE as HARDWARE_MATERIAL };

/** A small drawing of a library part's model, for its card. */
export function renderPartPreview(
  part: { id: string; name: string; kind: string; shape: { name: string; min_mm: [number, number, number]; max_mm: [number, number, number] }[] },
  width = 360,
  height = 220,
  paper?: Partial<PaperColours>,
): string {
  const boxes = part.shape.map((b) => ({ min: [...b.min_mm] as Vec3, max: [...b.max_mm] as Vec3 }));
  const d = {
    params: {},
    parts: [],
    joints: [],
    hardware: [{ id: part.id, source: part.id, kind: part.kind, name: part.name, connects: [], qty: 1, spec: {}, boxes }],
    issues: [],
    byId: new Map(),
    evaluate: () => {
      throw new Error("no design");
    },
  } as unknown as DeriveResult;
  return renderSheet(["iso", "front"], d, { labels: false, width: width / 2, height, ...(paper ? { paper } : {}) }).svg;
}
