// Recesses: cutouts that stop part way through, such as a hinge cup or a
// pocket for a latch. This works each one out, says what it can't share
// wood with, and tells the checks what fits inside it.
//
// A recess leaves the far face whole, so it isn't part of the outline. The
// profile carries it beside the outline, the way it carries a bevel, and
// the blank, the cut size and every position stay as they were. Joints are
// placed as if it weren't there, and a joint that loses wood to one gets a
// warning.
//
// Each one sits wholly inside its face, clear of the edges, of the cuts
// that go right through and of any other recess on the same face. That
// keeps its solid simple: an opening in the face, a wall round it and a
// flat floor. One that can't is refused with the reason.

import { fmt } from "./expr.js";
import { takenJointIssues, type SolvedBevel } from "./bevel.js";
import type { Box, DeriveIssue, DerivedJoint, DerivedPart, Step } from "./derive.js";
import type { CutRegion, ProfileCut } from "./profile.js";
import { clipRect, insideConvex, outlineDistance, regionsOverlap, segmentDistance, signedArea, type Loop, type Pt } from "./shape.js";
import { AXIS_FACES, FACE_AXIS, FACE_IS_MAX, isRecess, type Axis, type Cutout, type Face, type Panel } from "./types.js";

export interface SolvedRecess {
  id: string;
  /** The broad face it's cut from. */
  side: Face;
  /** How far in from that face its floor is. */
  depth_mm: number;
  /** Its opening on the face, counter-clockwise, from the corner at nominal.min on u and v. Always convex. */
  points_mm: Pt[];
  /** A round one's true centre and size, from its expressions. */
  circle?: { centre_mm: Pt; diameter_mm: number };
  /** What it's for, in the design's own words. */
  note?: string;
  /** It's cut once the glue is dry. */
  after_glue?: boolean;
}

/** Wood thinner than this at a recess's floor or beside its wall gets a warning, in mm. */
export const RECESS_WEB_MM = 3;

const EPS = 0.01;
const IDX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
const mm = (n: number) => fmt(Math.round(n * 10) / 10);
const opposite = (f: Face): Face => AXIS_FACES[FACE_AXIS[f]][FACE_IS_MAX[f] ? 0 : 1];
const anded = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]!}` : (xs[0] ?? ""));

/** The gap between two loops' boxes, 0 when they meet. It's never more than the gap between the loops. */
function boxGap(a: Loop, b: Loop): number {
  const gap = (i: 0 | 1) => {
    const [p, q] = [a.map((c) => c[i]), b.map((c) => c[i])];
    return Math.max(0, Math.min(...p) - Math.max(...q), Math.min(...q) - Math.max(...p));
  };
  return Math.hypot(gap(0), gap(1));
}

// ---------------------------------------------------------------------------
// Working one out

/** A cutout's opening on the face, with its words. */
export interface RecessShape {
  loop: Loop;
  circle?: SolvedRecess["circle"];
  /** The cut in workshop words, given how deep it goes and where. */
  recess: (into: string) => string;
  trace: string;
}

export interface RecessContext {
  panel: Panel;
  nominal: Box;
  u: Axis;
  v: Axis;
  /** The blank's size on u and v. */
  size: Pt;
  /** The cuts that go right through. */
  regions: CutRegion[];
  bevels: SolvedBevel[];
  shape(cut: Cutout): RecessShape;
  number(src: string): Step;
  problem(severity: DeriveIssue["severity"], code: string, id: string, message: string, trace?: string): void;
  /** An edge of the blank in words: the top edge, or the left end. */
  name(f: Face): string;
}

/** Works out a panel's recesses, in the design's order. One that can't be cut as asked goes on the problems and takes no wood. */
export function solveRecesses(ctx: RecessContext): { recesses: SolvedRecess[]; cuts: ProfileCut[] } {
  const { panel, nominal, u, v, size, name } = ctx;
  const t = IDX[panel.thickness_axis];
  const thickness = nominal.max[t] - nominal.min[t];
  const recesses: SolvedRecess[] = [];
  const cuts: ProfileCut[] = [];
  for (const cut of panel.cuts ?? []) {
    if (!isRecess(cut)) continue;
    try {
      const made = one(cut);
      if (!made) continue;
      recesses.push(made[0]);
      cuts.push(made[1]);
    } catch (e) {
      ctx.problem("error", "cut_error", cut.id, (e as Error).message);
    }
  }
  return { recesses, cuts };

  function one(cut: Cutout & { depth: string; side: Face }): [SolvedRecess, ProfileCut] | null {
    const shape = ctx.shape(cut);
    const { loop } = shape;
    const far = opposite(cut.side);
    const depth = ctx.number(cut.depth);
    const trace = `${shape.trace}; depth ${depth.text}`;
    if (depth.value <= EPS) throw new Error(`its depth works out to ${fmt(depth.value)} mm. It needs to be more than nothing`);
    if (depth.value >= thickness - EPS) {
      throw new Error(`it goes ${fmt(depth.value)} mm into the ${fmt(thickness)} mm thickness, so it comes out through the ${far} face. Make it shallower, or take its depth and side off to cut right through`);
    }

    const nothing = (why: string) => {
      ctx.problem("warning", "cut_removes_nothing", cut.id, `${why}, so it takes nothing off. Check where it sits`, trace);
      return null;
    };
    const onBlank = clipRect(loop, [0, 0], size);
    if (onBlank.length < 3 || Math.abs(signedArea(onBlank)) <= EPS) return nothing("it misses the wood");
    const inside = (outer: Loop) => onBlank.every((p) => insideConvex(p, outer) >= -EPS);
    const gone = ctx.regions.find((r) => inside(r.loop));
    if (gone) return nothing(`it sits where cut ${gone.id} has taken the wood`);
    const within = recesses.find((r) => r.side === cut.side && r.depth_mm >= depth.value - EPS && inside(r.points_mm));
    if (within) return nothing(`it sits inside recess ${within.id}`);

    // How much wood is left beside it, up to each edge of the blank and each cut that takes wood from the same face.
    const beside: { what: string; mm: number }[] = [];
    const inFrom = (f: Face): number => {
      const i: 0 | 1 = FACE_AXIS[f] === u ? 0 : 1;
      return Math.min(...loop.map((p) => (FACE_IS_MAX[f] ? size[i] - p[i] : p[i])));
    };
    const edges = [u, v].flatMap((a) => AXIS_FACES[a]);
    const off = edges.filter((f) => inFrom(f) <= EPS);
    if (off.length) {
      throw new Error(`it runs out through the ${anded(off.map(name))}. A recess has to stay inside its face, so move it in or make it smaller`);
    }
    for (const f of edges) beside.push({ what: `the ${name(f)}`, mm: inFrom(f) });
    // A row of shelf pin holes is many pairs, and most are far apart, so their boxes settle those.
    const apart = (other: Loop) => {
      const boxes = boxGap(loop, other);
      return boxes >= RECESS_WEB_MM ? boxes : regionsOverlap([loop], [other]) ? 0 : outlineDistance(loop, other);
    };
    for (const r of ctx.regions) {
      const gap = apart(r.loop);
      if (gap <= EPS) throw new Error(`it runs into cut ${r.id}, which goes right through. Woodchuck can't work out a recess that shares its wood with another cut, so move one clear of the other`);
      beside.push({ what: `cut ${r.id}`, mm: gap });
    }
    /** What's under it on the far side, with the wood left between the two. */
    const under: { what: string; mm: number }[] = [{ what: `the ${far} face`, mm: thickness - depth.value }];
    for (const r of recesses) {
      const gap = apart(r.points_mm);
      if (r.side === cut.side) {
        if (gap <= EPS) throw new Error(`it runs into recess ${r.id} on the same face. Woodchuck can't work out two that share their wood, so move one clear of the other`);
        beside.push({ what: `recess ${r.id}`, mm: gap });
      } else if (gap <= EPS) under.push({ what: `recess ${r.id}`, mm: thickness - depth.value - r.depth_mm });
    }
    for (const b of ctx.bevels) {
      const from = inFrom(b.edge);
      if (from >= b.down_mm - EPS) continue;
      if (b.side === cut.side) throw new Error(`it runs into bevel ${b.id}, which has sloped the ${cut.side} face away there. Move one clear of the other`);
      under.push({ what: `bevel ${b.id}`, mm: thickness - depth.value - b.across_mm * (1 - from / b.down_mm) });
    }
    const least = (all: { what: string; mm: number }[]) => all.reduce((a, b) => (b.mm < a.mm ? b : a));
    const floor = least(under);
    if (floor.mm <= EPS) throw new Error(`it breaks through into ${floor.what}, cut from the ${far} face behind it. Make one of them shallower, or move them apart`);

    if (floor.mm < RECESS_WEB_MM - 1e-6) {
      ctx.problem("warning", "cut_thin", cut.id, `it leaves only ${mm(floor.mm)} mm of wood between its floor and ${floor.what}. Under ${RECESS_WEB_MM} mm can break through or show on the other face, so make it shallower if you can`, trace);
    }
    const wall = least(beside);
    if (wall.mm < RECESS_WEB_MM - 1e-6) {
      ctx.problem("warning", "cut_thin", cut.id, `it leaves only ${mm(wall.mm)} mm of wood between its side and ${wall.what}. Under ${RECESS_WEB_MM} mm can break out, so move it over if you can`, trace);
    }
    return [
      { id: cut.id, side: cut.side, depth_mm: depth.value, points_mm: loop, ...(shape.circle ? { circle: shape.circle } : {}), ...(cut.note ? { note: cut.note } : {}), ...(cut.after_glue ? { after_glue: true } : {}) },
      { id: cut.id, kind: "recess", text: shape.recess(`${mm(depth.value)} mm deep in the ${cut.side} face`), trace },
    ];
  }
}

// ---------------------------------------------------------------------------
// What a recess takes

type Recessed = Pick<DerivedPart, "nominal" | "profile">;

/** A box on a part, as a recess sees it: its rectangle on u and v, and how far in from the recess's face it starts and ends. */
function seenFrom(p: Recessed, r: SolvedRecess, box: Box) {
  const { u, v } = p.profile!;
  const t = IDX[FACE_AXIS[r.side]];
  const at = (b: Box["min"]): Pt => [b[IDX[u]] - p.nominal.min[IDX[u]], b[IDX[v]] - p.nominal.min[IDX[v]]];
  const [near, far] = FACE_IS_MAX[r.side] ? [p.nominal.max[t] - box.max[t], p.nominal.max[t] - box.min[t]] : [box.min[t] - p.nominal.min[t], box.max[t] - p.nominal.min[t]];
  return { lo: at(box.min), hi: at(box.max), near, far };
}

/** Whether a rectangle on the face lies inside a recess's opening. With `round`, a circle counts as the square around it. */
function opens(r: SolvedRecess, lo: Pt, hi: Pt, round: boolean): boolean {
  if (round && r.circle) {
    const { centre_mm: c, diameter_mm: d } = r.circle;
    return ([0, 1] as const).every((i) => lo[i] >= c[i] - d / 2 - EPS && hi[i] <= c[i] + d / 2 + EPS);
  }
  return ([lo, [hi[0], lo[1]], hi, [lo[0], hi[1]]] as Pt[]).every((q) => insideConvex(q, r.points_mm) >= -EPS);
}

/** Whether a box in or against a part is all in the open space of one of its recesses, clear of the floor. */
export function recessedAway(p: Recessed, box: Box): boolean {
  return !!p.profile?.recesses?.some((r) => {
    const s = seenFrom(p, r, box);
    return s.far < r.depth_mm - EPS && opens(r, s.lo, s.hi, false);
  });
}

/**
 * The recess a hardware box sits in, from its overlap with the part. It may
 * go in past the floor. A library's cup is a square box, so in a round
 * recess it counts as in when the circle's own square holds it.
 */
export const recessHolding = (p: Recessed, overlap: Box): SolvedRecess | undefined =>
  p.profile?.recesses?.find((r) => {
    const s = seenFrom(p, r, overlap);
    return s.near < r.depth_mm && opens(r, s.lo, s.hi, true);
  });

/** What's left of an overlap once a recess has made room for it: only the slice past the floor, or null when it all fits. */
export function pastFloor(p: Recessed, r: SolvedRecess, overlap: Box): Box | null {
  if (seenFrom(p, r, overlap).far <= r.depth_mm + EPS) return null;
  const box: Box = { min: [...overlap.min], max: [...overlap.max] };
  const t = IDX[FACE_AXIS[r.side]];
  if (FACE_IS_MAX[r.side]) box.max[t] = p.nominal.max[t] - r.depth_mm;
  else box.min[t] = p.nominal.min[t] + r.depth_mm;
  return box;
}

/** Whether a recess takes any wood from a box in a part, or from under a flat patch on its face. */
function reaches(p: Recessed, r: SolvedRecess, box: Box): boolean {
  const s = seenFrom(p, r, box);
  const deep = s.far - s.near < EPS ? s.near < r.depth_mm - EPS : Math.min(s.far, r.depth_mm) - Math.max(s.near, 0) > EPS;
  if (!deep) return false;
  const taken = clipRect(r.points_mm, s.lo, s.hi);
  return taken.length >= 3 && Math.abs(signedArea(taken)) > EPS;
}

/** Whether a recess cuts into a fastener's hole through a part. */
function reachesHole(p: Recessed, r: SolvedRecess, from: number[], to: number[], diameter_mm: number): boolean {
  const { u, v } = p.profile!;
  const t = IDX[FACE_AXIS[r.side]];
  const radius = diameter_mm / 2;
  const length = Math.hypot(...from.map((a, i) => to[i]! - a));
  if (length < 1e-9) return false;
  const inAt = (q: number[]) => (FACE_IS_MAX[r.side] ? p.nominal.max[t] - q[t]! : q[t]! - p.nominal.min[t]);
  const [a, b] = [inAt(from), inAt(to)];
  // A hole that runs along the face reaches its radius towards it, and one that goes straight in ends flat.
  const lean = radius * Math.sqrt(Math.max(0, 1 - ((b - a) / length) ** 2));
  let [s0, s1] = [0, 1];
  const [lo, hi] = [-lean, r.depth_mm + lean - EPS];
  if (Math.abs(b - a) < 1e-9) {
    if (a <= lo || a >= hi) return false;
  } else {
    const [x, y] = [(lo - a) / (b - a), (hi - a) / (b - a)];
    s0 = Math.max(0, Math.min(x, y));
    s1 = Math.min(1, Math.max(x, y));
    if (s1 - s0 <= 1e-9) return false;
  }
  const flat = (s: number): Pt => {
    const q = from.map((c, i) => c + (to[i]! - c) * s);
    return [q[IDX[u]]! - p.nominal.min[IDX[u]], q[IDX[v]]! - p.nominal.min[IDX[v]]];
  };
  const [q0, q1] = [flat(s0), flat(s1)];
  if (insideConvex(q0, r.points_mm) > 0 || insideConvex(q1, r.points_mm) > 0) return true;
  return r.points_mm.some((c, i) => segmentDistance(q0, q1, c, r.points_mm[(i + 1) % r.points_mm.length]!) < radius - EPS);
}

/** The same warnings a bevel gives, for each recess that takes wood from where two parts meet, from a joint's cuts or from round its fasteners. */
export function recessJointIssues(joints: DerivedJoint[], byId: Map<string, DerivedPart>, issues: DeriveIssue[]): void {
  takenJointIssues(joints, byId, issues, "recess", (p) =>
    // One cut after the glue goes through a finished joint on purpose, though it still can't meet a screw.
    (p.profile?.recesses ?? []).map((r) => ({
      id: r.id,
      reaches: (box) => !r.after_glue && reaches(p, r, box),
      takesAll: (box) => !r.after_glue && recessedAway(p, box),
      reachesHole: (from, to, diameter_mm) => reachesHole(p, r, from, to, diameter_mm),
    })),
  );
}
