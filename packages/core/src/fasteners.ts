// Where each screw and dowel goes, and what's wrong with where it ends up.
//
// derive.ts works out every joint's machining first, with each fastener on
// its even line. This runs once all of that is known, so a screw can be
// placed clear of a groove whichever joint was added first. Two broad faces
// get rows near their long edges. A joint into an edge or an end keeps its
// line, and a fastener there only slides along it. Anything that still sits
// badly is named, never hidden. A pocket screw stays on its even line, and
// is named when it meets another joint's cut, screw or dowel.

import type { Box, DeriveIssue, DerivedJoint, DerivedPart, JointFeature, Machining, Vec3 } from "./derive.js";
import { fmt } from "./expr.js";
import { SCREW_STOP_MM } from "./joints.js";
import { faceAxes, type SolvedFace } from "./profile.js";
import { clipHalfPlane, pointInLoop, segmentDistance, type Loop, type Pt } from "./shape.js";
import { AXES, AXIS_FACES, type Axis, type Severity } from "./types.js";

const IDX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
const EPS = 0.01;

/**
 * How far the outer screws sit in from the edges of the patch where two
 * broad faces meet. Drawer fronts are usually screwed 25 to 40 mm in from
 * each corner, near enough to stop the front cupping and far enough not to
 * split it. A patch under 120 mm takes a quarter of its size instead.
 */
export const ROW_INSET_MM = 30;
/** The least that inset scales down to, in screw diameters. A patch with no room for two rows this far in gets one line. */
const INSET_FLOOR_DIA = 2.5;
/** The least distance between two fasteners of one joint, in diameters, when one has to move. */
const SPACING_DIA = 3;
/** The wood a fastener is kept from any other cut, from the side of its hole. Wood thinner than this breaks out, the line every other check uses. */
export const FASTENER_WALL_MM = 6;
/** The least wood between a hole and a part's edge or end, as for a Domino's mortise. */
export const FASTENER_EDGE_MM = 5;
/** A screw head's middle to a part standing off the face it's driven into, so a bit holder gets in beside it. */
export const DRIVER_ROOM_MM = 15;
/** The gap kept between two joints' fasteners. */
const ROD_GAP_MM = 4;

/** One screwed or dowelled joint, as derive.ts hands it over. */
export interface FastenerJoint {
  dj: DerivedJoint;
  host: DerivedPart;
  guest: DerivedPart;
  /** The parts' shapes, when either has cuts. */
  faces: { host: SolvedFace | null; guest: SolvedFace | null } | null;
  /** The wood where the parts meet, in world mm on the two axes across the joint, when either has cuts. */
  contact_loops?: Loop[];
  axis: Axis;
  /** Along the line a joint into an edge or an end spreads over, and across it. */
  lAxis: Axis;
  tAxis: Axis;
  /** Where the parts meet on the joint axis, and which way is into the guest. */
  contact: number;
  intoGuest: 1 | -1;
  /** How far each part runs from there along the fasteners, its housings included. */
  hostDepth: number;
  guestDepth: number;
  patch: Box;
  /** The stretches of the line with wood, and each fastener's even place along it. */
  stretches: [number, number][];
  line: number[];
  across: number;
  /** What to move: one rod per fastener, and the hole entries on the parts. */
  rods: JointFeature[];
  holes: Machining[];
}

/** Something a fastener has to miss, flattened onto the plane across the joint. Every one is convex. */
interface Obstacle {
  min: Pt;
  max: Pt;
  /** Its true outline, when it isn't the rectangle. */
  loop?: Loop;
  /** Closer than this to its middle and the fastener hits it. Below 0, it can't be hit. */
  hit: number;
  /** The distance to keep. */
  need: number;
  /** A part over or beside a screw's head gives way to a cut when there's no room for both. */
  soft?: true;
  what: string;
  /** The fastener stops this far short of it. */
  short?: number;
  /** The part's id, when it's a part beside the head, and whether it lies flat on the face. */
  over?: string;
  flat?: boolean;
}

/** A fastener's axis in the world, for keeping two joints' apart. */
interface Rod {
  joint: string;
  parts: string[];
  noun: string;
  a: Vec3;
  b: Vec3;
  r: number;
}

const HOLE_LABELS = new Set(["screw holes", "dowel holes", "pocket holes"]);
/** Wood left standing, which isn't a cut. */
const STANDING = new Set(["tenon", "tongue"]);
const DOMINO = "domino mortise";

const clean = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
const diameterOf = (f: FastenerJoint) => f.dj.params.diameter ?? 4;
const nounOf = (f: FastenerJoint) => (f.dj.type === "screws" ? "screw" : "dowel");
/** Both parts lie flat against each other. */
const isFlat = (f: FastenerJoint) => f.host.thickness_axis === f.axis && f.guest.thickness_axis === f.axis;

/** The plane's two axes: along the rows, then across them. Flat joints run their rows along the patch's longer side. */
function planeOf(f: FastenerJoint): [Axis, Axis] {
  if (!isFlat(f)) return [f.lAxis, f.tAxis];
  const { min, max } = bounds(f);
  const size = (a: Axis) => max[IDX[a]] - min[IDX[a]];
  return size(f.tAxis) > size(f.lAxis) + EPS ? [f.tAxis, f.lAxis] : [f.lAxis, f.tAxis];
}

/** The patch where the parts meet, drawn in to the wood any cuts have left. */
function bounds(f: FastenerJoint): Box {
  const out: Box = { min: [...f.patch.min] as Vec3, max: [...f.patch.max] as Vec3 };
  if (!f.contact_loops?.length) return out;
  const pts = f.contact_loops.flat();
  AXES.filter((a) => a !== f.axis).forEach((a, k) => {
    out.min[IDX[a]] = Math.min(...pts.map((p) => p[k as 0 | 1]));
    out.max[IDX[a]] = Math.max(...pts.map((p) => p[k as 0 | 1]));
  });
  return out;
}

/** How far a fastener's hole runs along the joint axis, low end first. */
function reach(f: FastenerJoint): [number, number] {
  const L = f.dj.params.length ?? 0;
  const [back, on] = f.dj.type === "screws" ? [f.hostDepth, L - f.hostDepth] : [L / 2 + 1, L / 2 + 1];
  const a = f.contact - f.intoGuest * back;
  const b = f.contact + f.intoGuest * on;
  return [Math.min(a, b), Math.max(a, b)];
}

// ---------------------------------------------------------------------------
// What's in the way
// ---------------------------------------------------------------------------

/** Everything a joint's fasteners have to miss, apart from other fasteners. `o` is the corner positions are measured from. */
function obstaclesOf(f: FastenerJoint, parts: readonly DerivedPart[], joints: ReadonlyMap<string, DerivedJoint>, [s, w]: [Axis, Axis], o: Pt): Obstacle[] {
  const out: Obstacle[] = [];
  const r = diameterOf(f) / 2;
  const [z0, z1] = reach(f);
  const ai = IDX[f.axis];
  const rect = (b: Box): { min: Pt; max: Pt } => ({ min: [b.min[IDX[s]] - o[0], b.min[IDX[w]] - o[1]], max: [b.max[IDX[s]] - o[0], b.max[IDX[w]] - o[1]] });
  const put = (shape: { min: Pt; max: Pt; loop?: Loop }, lo: number, hi: number, what: string) => {
    const overlap = Math.min(z1, hi) - Math.max(z0, lo);
    if (overlap > EPS) out.push({ ...shape, hit: r, need: r + FASTENER_WALL_MM, what });
    // One that stops just short of a cut leaves a skin of wood at the bottom of it.
    else if (-overlap < SCREW_STOP_MM - EPS) out.push({ ...shape, hit: -1, need: r, what, short: Math.max(0, -overlap) });
  };
  for (const part of [f.host, f.guest]) {
    for (const m of part.machining) {
      if (m.joint === f.dj.id || HOLE_LABELS.has(m.label) || STANDING.has(m.label)) continue;
      // A housing between these same two parts is full of the part being fixed, so a screw through it is right.
      const j = joints.get(m.joint);
      const same = j && ((j.host === f.dj.host && j.guest === f.dj.guest) || (j.host === f.dj.guest && j.guest === f.dj.host));
      if (same && m.label !== DOMINO) continue;
      put(rect(m.region), m.region.min[ai], m.region.max[ai], `the ${m.label === DOMINO ? "Domino mortise" : m.label} for ${m.with} in ${part.id}, from joint ${m.joint}`);
    }
    const face = part === f.host ? f.faces?.host : f.faces?.guest;
    if (!face) continue;
    const [u, v] = faceAxes(part.thickness_axis);
    const at = (a: Axis) => part.nominal.min[IDX[a]];
    for (const c of face.regions) {
      const what = `cut ${c.id} on ${part.id}`;
      const world = c.loop.map(([p, q]): Pt => [p + at(u), q + at(v)]);
      if (part.thickness_axis === f.axis) {
        const loop = world.map(([p, q]): Pt => (u === s ? [p - o[0], q - o[1]] : [q - o[0], p - o[1]]));
        put({ ...hull(loop), loop }, part.nominal.min[ai], part.nominal.max[ai], what);
        continue;
      }
      // Drilled into an edge, a fastener meets the cut wherever the cut crosses its depth.
      const k: 0 | 1 = u === f.axis ? 0 : 1;
      const n: Pt = k === 0 ? [1, 0] : [0, 1];
      const pad = SCREW_STOP_MM - EPS;
      const near = clipHalfPlane(clipHalfPlane(world, n, z1 + pad), [-n[0], -n[1]], -(z0 - pad));
      if (near.length < 3) continue;
      const side: Axis = k === 0 ? v : u;
      const span = [Math.min(...near.map((p) => p[1 - k]!)), Math.max(...near.map((p) => p[1 - k]!))] as const;
      const b: Box = { min: [...part.nominal.min] as Vec3, max: [...part.nominal.max] as Vec3 };
      b.min[IDX[side]] = span[0];
      b.max[IDX[side]] = span[1];
      put(rect(b), Math.min(...near.map((p) => p[k])), Math.max(...near.map((p) => p[k])), what);
    }
  }
  if (f.dj.type !== "screws") return out;
  // The head and the driver sit on the host's outer face, so a part standing on it there, or beside it, is in the way.
  const entry = f.contact - f.intoGuest * f.hostDepth;
  for (const q of parts) {
    if (q === f.host || q === f.guest || q.decor || q.broken) continue;
    const [lo, hi] = f.intoGuest > 0 ? [-q.box.max[ai], -q.box.min[ai]] : [q.box.min[ai], q.box.max[ai]];
    const e = f.intoGuest > 0 ? -entry : entry;
    if (lo > e + EPS || hi <= e + EPS) continue;
    if (![0, 1, 2].every((i) => Math.min(q.box.max[i]!, f.host.box.max[i]!) - Math.max(q.box.min[i]!, f.host.box.min[i]!) >= -EPS)) continue;
    out.push({ ...rect(q.box), hit: 2 * r + 2, need: DRIVER_ROOM_MM, soft: true, what: q.id, over: q.id, flat: q.thickness_axis === f.axis });
  }
  return out;
}

const hull = (loop: Loop): { min: Pt; max: Pt } => ({
  min: [Math.min(...loop.map((p) => p[0])), Math.min(...loop.map((p) => p[1]))],
  max: [Math.max(...loop.map((p) => p[0])), Math.max(...loop.map((p) => p[1]))],
});

/** Another joint's rod as something to miss, or null when it's clear of this joint's depth. */
function rodObstacle(f: FastenerJoint, rod: Rod, [s, w]: [Axis, Axis], o: Pt): Obstacle | null {
  if (!rod.parts.includes(f.dj.host) && !rod.parts.includes(f.dj.guest)) return null;
  const [z0, z1] = reach(f);
  const ai = IDX[f.axis];
  const lo = Math.min(rod.a[ai], rod.b[ai]);
  const hi = Math.max(rod.a[ai], rod.b[ai]);
  if (Math.min(z1, hi) - Math.max(z0, lo) < -rod.r) return null;
  const on = (a: Axis, i: 0 | 1): [number, number] => [Math.min(rod.a[IDX[a]], rod.b[IDX[a]]) - o[i], Math.max(rod.a[IDX[a]], rod.b[IDX[a]]) - o[i]];
  const [s0, s1] = on(s, 0);
  const [w0, w1] = on(w, 1);
  const hit = diameterOf(f) / 2 + rod.r;
  return { min: [s0, w0], max: [s1, w1], hit, need: hit + ROD_GAP_MM, what: rod.joint };
}

/** How far a point is from an obstacle, and 0 inside it. Past the distance it needs, it may read low, since that's clear either way. */
function distance(ob: Obstacle, p: Pt): number {
  const box = Math.hypot(Math.max(ob.min[0] - p[0], 0, p[0] - ob.max[0]), Math.max(ob.min[1] - p[1], 0, p[1] - ob.max[1]));
  if (!ob.loop || box >= ob.need) return box;
  if (pointInLoop(p, ob.loop)) return 0;
  return Math.min(...ob.loop.map((a, i) => segmentDistance(a, ob.loop![(i + 1) % ob.loop!.length]!, p, p)));
}

const isClear = (p: Pt, obs: Obstacle[]) => obs.every((ob) => distance(ob, p) >= ob.need - 1e-6);

/**
 * The places along a line that are too near an obstacle. The line runs along
 * coordinate `i`, with the other held at `at`. Obstacles are convex, so it's
 * one stretch at most.
 */
function blocked(ob: Obstacle, i: 0 | 1, at: number): [number, number] | null {
  const j = (1 - i) as 0 | 1;
  const off = Math.max(ob.min[j] - at, 0, at - ob.max[j]);
  if (off >= ob.need) return null;
  const half = Math.sqrt(ob.need ** 2 - off ** 2);
  const outer: [number, number] = [ob.min[i] - half, ob.max[i] + half];
  if (!ob.loop) return outer;
  // The outline grown by that distance is a circle round each corner and a line beside each edge. The stretch runs between the furthest of them.
  let [lo, hi] = [Infinity, -Infinity];
  const add = (x: number) => {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  };
  ob.loop.forEach((a, k) => {
    const b = ob.loop![(k + 1) % ob.loop!.length]!;
    const reach = ob.need ** 2 - (at - a[j]) ** 2;
    if (reach >= 0) for (const side of [-1, 1]) add(a[i] + side * Math.sqrt(reach));
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9 || Math.abs(b[j] - a[j]) < 1e-9) return;
    for (const side of [-ob.need, ob.need]) {
      const n: Pt = [((b[1] - a[1]) / len) * side, ((a[0] - b[0]) / len) * side];
      const t = (at - a[j] - n[j]) / (b[j] - a[j]);
      if (t >= 0 && t <= 1) add(a[i] + n[i] + t * (b[i] - a[i]));
    }
  });
  return hi > lo ? [lo, hi] : null;
}

/** The clear place nearest `base` within the ranges, and towards `middle` when two are as near. */
function nearest(base: number, stops: [number, number][], ranges: [number, number][], middle: number): number | undefined {
  let best: number | undefined;
  const better = (x: number) => {
    if (best === undefined) return true;
    const gain = Math.abs(best - base) - Math.abs(x - base);
    return gain > 1e-6 || (gain > -1e-6 && Math.abs(x - middle) < Math.abs(best - middle) - 1e-6);
  };
  for (const [lo, hi] of ranges) {
    if (hi < lo - 1e-6) continue;
    for (const x of [Math.min(Math.max(base, lo), hi), ...stops.flat()]) {
      if (x < lo - 1e-6 || x > hi + 1e-6 || stops.some(([a, b]) => x > a + 1e-6 && x < b - 1e-6)) continue;
      if (better(x)) best = x;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Laying out
// ---------------------------------------------------------------------------

/** A row's place across the patch, and how many it holds. */
interface Row {
  w: number;
  n: number;
}

/** How far in from each end of a run the outer fasteners sit. */
function insetFor(size: number, dia: number): number {
  return Math.max(Math.min(ROW_INSET_MM, size / 4), Math.min(INSET_FLOOR_DIA * dia, size / 2));
}

/** One fastener's place along a row whose ends are `inset` in. One on its own sits in the middle. */
const alongRow = (k: number, n: number, inset: number, S: number) => (n === 1 ? S / 2 : inset + (k / (n - 1)) * (S - 2 * inset));

/**
 * The rows for `n` fasteners on an S × W patch. One goes in the middle and
 * two at the ends of the middle line. Three or more go in two rows, with
 * the odd one in the upper row, since a drawer's groove is in the lower. A
 * narrow patch gets one line.
 */
export function fastenerRows(n: number, W: number, dia: number): Row[] {
  if (n <= 2 || W < 4 * INSET_FLOOR_DIA * dia - EPS) return [{ w: W / 2, n }];
  const inset = insetFor(W, dia);
  return [
    { w: inset, n: Math.floor(n / 2) },
    { w: W - inset, n: Math.ceil(n / 2) },
  ];
}

const spots = (rows: Row[], inset: number, S: number): Pt[] => rows.flatMap((r) => Array.from({ length: r.n }, (_, k): Pt => [alongRow(k, r.n, inset, S), r.w]));

/**
 * Moves whole rows until every fastener is clear: each row across the
 * patch, and both ends of every row in by the same amount. It returns the
 * layout that moves them least, or nothing when none is clear.
 */
function moveRows(rows: Row[], S: number, W: number, dia: number, obs: Obstacle[]): Pt[] | undefined {
  const base = insetFor(S, dia);
  const start = spots(rows, base, S);
  if (start.every((p) => isClear(p, obs))) return start;
  const most = Math.max(...rows.map((r) => r.n));
  const gap = SPACING_DIA * dia;
  const floor = Math.min(INSET_FLOOR_DIA * dia, base);
  const insets = new Set([base]);
  for (const r of rows) {
    for (let k = 0; k < r.n; k++) {
      const c = r.n === 1 ? 0 : 1 - (2 * k) / (r.n - 1);
      if (Math.abs(c) < 1e-9) continue;
      for (const ob of obs) {
        for (const x of blocked(ob, 0, r.w) ?? []) {
          const e = clean((x - (k / (r.n - 1)) * S) / c);
          if (e >= floor && (S - 2 * e) / (most - 1) >= gap) insets.add(e);
        }
      }
    }
  }
  const edge = Math.min(INSET_FLOOR_DIA * dia, W / 2);
  let best: { cost: number; pts: Pt[] } | undefined;
  for (const e of [...insets].sort((a, b) => Math.abs(a - base) - Math.abs(b - base) || a - b)) {
    const moved: Row[] = [];
    for (const r of rows) {
      const stops = obs.flatMap((ob) => Array.from({ length: r.n }, (_, k) => blocked(ob, 1, alongRow(k, r.n, e, S))).filter((x): x is [number, number] => !!x));
      const w = nearest(r.w, stops, [[edge, W - edge]], W / 2);
      if (w === undefined || (moved.length && w - moved[0]!.w < gap - 1e-6)) break;
      moved.push({ w, n: r.n });
    }
    if (moved.length < rows.length) continue;
    const pts = spots(moved, e, S);
    if (!pts.every((p) => isClear(p, obs))) continue;
    const cost = pts.reduce((sum, p, k) => sum + Math.hypot(p[0] - start[k]![0], p[1] - start[k]![1]), 0);
    if (!best || cost < best.cost - 1e-6) best = { cost, pts };
  }
  return best?.pts;
}

/** Places worth trying for a fastener on its own: its own lines, the sides of everything in the way, and halfway between those. */
function tries(i: 0 | 1, base: Pt, size: number, edge: number, obs: Obstacle[]): number[] {
  const sides = [edge, size - edge, base[i]];
  for (const ob of obs) sides.push(ob.min[i] - ob.need, ob.max[i] + ob.need, ...(blocked(ob, i, base[(1 - i) as 0 | 1]) ?? []));
  const inside = [...new Set(sides.map(clean))].filter((x) => x >= edge - 1e-6 && x <= size - edge + 1e-6).sort((a, b) => a - b);
  return inside.flatMap((x, k) => (k ? [(inside[k - 1]! + x) / 2, x] : [x]));
}

/**
 * Moves each fastener on its own. With `best`, one that has no clear place
 * takes the one with the most room, and without it the whole try fails.
 */
function moveEach(start: Pt[], S: number, W: number, dia: number, obs: Obstacle[], best: boolean): Pt[] | undefined {
  const edge = (size: number) => Math.min(INSET_FLOOR_DIA * dia, size / 2);
  const out: Pt[] = [];
  /** How much of the distance it needs a place has, up to all of it. */
  const room = (p: Pt) => Math.min(1, ...obs.map((ob) => distance(ob, p) / ob.need));
  for (const p of start) {
    if (isClear(p, obs)) {
      out.push(p);
      continue;
    }
    let pick: { p: Pt; room: number; far: number } | undefined = best ? { p, room: room(p), far: 0 } : undefined;
    const ss = tries(0, p, S, edge(S), obs);
    const ws = tries(1, p, W, edge(W), obs);
    for (const s of ss) {
      for (const w of ws) {
        const q: Pt = [s, w];
        const far = Math.hypot(s - p[0], w - p[1]);
        if (pick && pick.room >= 1 - 1e-6 && far >= pick.far) continue;
        const others = [...out, ...start.slice(out.length + 1)];
        if (others.some((x) => Math.hypot(x[0] - s, x[1] - w) < SPACING_DIA * dia - 1e-6)) continue;
        const has = room(q);
        if (!best && has < 1 - 1e-6) continue;
        if (!pick || has > pick.room + 1e-6 || (has > pick.room - 1e-6 && far < pick.far - 1e-6)) pick = { p: q, room: has, far };
      }
    }
    if (!pick) return undefined;
    out.push(pick.p);
  }
  return out;
}

/** The fasteners of a joint between two broad faces, in rows and clear of what they can be. */
function layFlat(n: number, S: number, W: number, dia: number, obs: Obstacle[]): Pt[] {
  const rows = fastenerRows(n, W, dia);
  const start = spots(rows, insetFor(S, dia), S);
  const cuts = obs.filter((ob) => !ob.soft);
  return (
    moveRows(rows, S, W, dia, obs) ??
    moveEach(start, S, W, dia, obs, false) ??
    moveRows(rows, S, W, dia, cuts) ??
    moveEach(start, S, W, dia, cuts, false) ??
    moveEach(start, S, W, dia, cuts, true)!
  );
}

/** Slides each fastener of a line along it to the nearest clear place. One with nowhere to go takes the place with the most room. */
function slide(line: number[], across: number, stretches: [number, number][], dia: number, obs: Obstacle[]): number[] {
  const pad = dia / 2 + FASTENER_EDGE_MM;
  const run = (which: Obstacle[], best: boolean): number[] | undefined => {
    const stops = which.map((ob) => blocked(ob, 0, across)).filter((x): x is [number, number] => !!x);
    const out: number[] = [];
    for (let k = 0; k < line.length; k++) {
      const x = line[k]!;
      const before = k ? out[k - 1]! + Math.min(SPACING_DIA * dia, x - line[k - 1]!) : -Infinity;
      const after = k < line.length - 1 ? line[k + 1]! - Math.min(SPACING_DIA * dia, line[k + 1]! - x) : Infinity;
      const ranges = stretches.map(([a, b]): [number, number] => {
        const p = Math.min(pad, (b - a) / 2, ...(x >= a && x <= b ? [x - a, b - x] : []));
        return [Math.max(a + p, before), Math.min(b - p, after)];
      });
      const to = nearest(x, stops, ranges, x);
      if (to !== undefined) {
        out.push(Math.abs(to - x) < 1e-6 ? x : clean(to));
        continue;
      }
      if (!best) return undefined;
      const room = (s: number) => Math.min(1, ...which.map((ob) => distance(ob, [s, across]) / ob.need));
      const places = [x, ...ranges.flatMap(([a, b]) => (b < a ? [] : [a, b, ...sidesIn(stops, a, b)]))];
      out.push(places.reduce((p, q) => (room(q) > room(p) + 1e-6 || (room(q) > room(p) - 1e-6 && Math.abs(q - x) < Math.abs(p - x) - 1e-6) ? q : p)));
    }
    return out;
  };
  const cuts = obs.filter((ob) => !ob.soft);
  return run(obs, false) ?? run(cuts, false) ?? run(cuts, true)!;
}

/** The sides of the blocked stretches inside a range, and halfway between each pair. */
function sidesIn(stops: [number, number][], a: number, b: number): number[] {
  const xs = [a, ...stops.flat().filter((x) => x > a && x < b), b].sort((p, q) => p - q);
  return xs.flatMap((x, k) => (k ? [(xs[k - 1]! + x) / 2, x] : [x]));
}

/** The shape of a joint's patch, its line and its fasteners, whatever copy it's on. Copies that match are placed as one. */
function patternOf(f: FastenerJoint, o: Pt): string {
  const [s, w] = planeOf(f);
  const { min, max } = bounds(f);
  const n = (v: number) => Math.round(v * 1000) / 1000;
  const base = AXES.filter((a) => a !== f.axis).map((a) => min[IDX[a]]);
  return JSON.stringify([
    f.dj.source,
    f.axis,
    f.intoGuest,
    s,
    n(max[IDX[s]] - o[0]),
    n(max[IDX[w]] - o[1]),
    f.dj.params,
    n(f.hostDepth),
    n(f.guestDepth),
    f.line.map((x) => n(x - o[0])),
    (f.contact_loops ?? []).map((l) => l.map((p) => [n(p[0] - base[0]!), n(p[1] - base[1]!)])),
  ]);
}

/**
 * Places every screw and dowel, then names the ones that still sit badly.
 * Joints into an edge or an end go first, since they can only slide, then
 * the flat ones, each in order of id. The order they're in the design never
 * matters. The copies of a joint are placed as one, clear of what's in the
 * way of any of them, so every copy is drilled the same.
 */
export function placeFasteners(all: FastenerJoint[], parts: readonly DerivedPart[], joints: readonly DerivedJoint[], issues: DeriveIssue[]) {
  if (!all.length) return;
  const byJoint = new Map(joints.map((j) => [j.id, j]));
  const corner = (f: FastenerJoint): Pt => {
    const [s, w] = planeOf(f);
    const { min } = bounds(f);
    return [min[IDX[s]], min[IDX[w]]];
  };
  const groups = new Map<string, FastenerJoint[]>();
  for (const f of all) {
    const key = patternOf(f, corner(f));
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const order = [...groups.values()].sort(([a], [b]) => Number(isFlat(a!)) - Number(isFlat(b!)) || compare(a!.dj.source, b!.dj.source) || a!.dj.id.length - b!.dj.id.length || compare(a!.dj.id, b!.dj.id));
  const rods: Rod[] = [];
  for (const group of order) {
    const f = group[0]!;
    const plane = planeOf(f);
    const [s, w] = plane;
    const dia = diameterOf(f);
    const { max } = bounds(f);
    const o = corner(f);
    const obs = group.flatMap((g) => [
      ...obstaclesOf(g, parts, byJoint, plane, corner(g)),
      ...rods.map((r) => rodObstacle(g, r, plane, corner(g))).filter((x): x is Obstacle => !!x),
    ]);
    let pts: Pt[] | null = null;
    if (isFlat(f)) {
      pts = layFlat(f.line.length, max[IDX[s]] - o[0], max[IDX[w]] - o[1], dia, obs)
        .map(([a, b]): Pt => [clean(a), clean(b)])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    } else {
      const line = f.line.map((x) => x - o[0]);
      const moved = slide(line, f.across - o[1], f.stretches.map(([a, b]) => [a - o[0], b - o[0]]), dia, obs);
      if (moved.some((x, k) => x !== line[k])) pts = moved.map((x) => [x, f.across - o[1]]);
    }
    for (const g of group) {
      if (pts) put(g, plane, corner(g), pts);
      for (const rod of g.rods) rods.push(rodOf(g, rod));
    }
  }
  for (const f of all) checkOne(f, parts, byJoint, issues);
  checkRods(all, issues);
}

/** Moves a joint's rods and holes to where they've been placed. */
function put(f: FastenerJoint, [s, w]: [Axis, Axis], o: Pt, pts: Pt[]) {
  pts.forEach(([a, b], k) => {
    for (const v of [f.rods[k]!.from!, f.rods[k]!.to!, ...f.holes.map((m) => m.centres![k]!)]) {
      v[IDX[s]] = clean(a + o[0]);
      v[IDX[w]] = clean(b + o[1]);
    }
  });
}

/** A fastener's hole as a rod, a dowel's with the 1 mm of glue room at each end. */
function rodOf(f: FastenerJoint, rod: JointFeature): Rod {
  const [z0, z1] = reach(f);
  const at = (z: number): Vec3 => {
    const v = [...rod.from!] as Vec3;
    v[IDX[f.axis]] = z;
    return v;
  };
  return { joint: f.dj.id, parts: [f.dj.host, f.dj.guest], noun: nounOf(f), a: at(z0), b: at(z1), r: diameterOf(f) / 2 };
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** Tenths of a millimetre, the cut list's precision. */
const mm = (n: number) => fmt(Math.round(n * 10) / 10);

/** Checks one joint's fasteners where they've ended up. */
function checkOne(f: FastenerJoint, parts: readonly DerivedPart[], joints: ReadonlyMap<string, DerivedJoint>, issues: DeriveIssue[]) {
  const noun = nounOf(f);
  const n = f.rods.length;
  const dia = diameterOf(f);
  const r = dia / 2;
  const L = f.dj.params.length ?? 0;
  const say = (severity: Severity, message: string) => issues.push({ severity, code: "fastener_place", message: `Joint ${f.dj.id}: ${message}`, parts: [f.dj.host, f.dj.guest] });
  /** Which of them, with the verb to match: "2 of its 4 screws run", "its screw runs". */
  const some = (k: number, one: string, many: string) => (n === 1 ? `its ${noun} ${one}` : k === n ? `${n === 2 ? "both" : `all ${n}`} ${noun}s ${many}` : `${k} of its ${n} ${noun}s ${k === 1 ? one : many}`);
  /** All of them at their size, with the verb to match: "the 35 mm screws come", "the 35 mm screw comes". */
  const each = (what: string, one: string, many: string) => (n === 1 ? `the ${what} ${one}` : `the ${what}s ${many}`);
  const [low, high] = AXIS_FACES[f.axis];
  const guestFar = f.intoGuest > 0 ? high : low;
  const hostFar = f.intoGuest > 0 ? low : high;

  // Through the far face, or nearly.
  if (f.dj.type === "screws") {
    const left = f.hostDepth + f.guestDepth - L;
    const longest = Math.floor((f.hostDepth + f.guestDepth - SCREW_STOP_MM) * 2 + 1e-6) / 2;
    const sizes = `${f.host.id} is ${mm(f.hostDepth)} mm there and ${f.guest.id} ${mm(f.guestDepth)} mm, so use screws of ${mm(longest)} mm or less`;
    if (left <= EPS) say("error", `${each(`${mm(L)} mm screw`, "comes", "come")} out through ${f.guest.id}'s ${guestFar} face${left < -0.05 ? ` by ${mm(-left)} mm` : ""}. ${sizes}`);
    else if (left < SCREW_STOP_MM - EPS) say("warning", `${each(`${mm(L)} mm screw`, "stops", "stop")} ${mm(left)} mm short of ${f.guest.id}'s ${guestFar} face, and ${n === 1 ? "its point" : "the points"} can show through. ${sizes}`);
  } else {
    const hole = L / 2 + 1;
    for (const [part, depth, face] of [
      [f.host, f.hostDepth, hostFar],
      [f.guest, f.guestDepth, guestFar],
    ] as const) {
      const fix = `Use dowels of ${mm(Math.max(0, Math.floor(2 * (depth - SCREW_STOP_MM))))} mm or less`;
      // The dowel itself keeps the same distance a screw does. Its hole goes 1 mm deeper for glue.
      if (depth - hole <= EPS) say("error", `${each(`${mm(hole)} mm deep dowel hole`, "comes", "come")} out through ${part.id}'s ${face} face, since it's ${mm(depth)} mm there. ${fix}`);
      else if (depth - L / 2 < SCREW_STOP_MM - EPS) say("warning", `${each(`${mm(hole)} mm deep dowel hole`, "leaves", "leave")} ${mm(depth - hole)} mm of ${part.id} at its ${face} face, and the drill can break through. ${fix}`);
    }
  }

  // Into another cut, or too near one.
  const plane = planeOf(f);
  const [s, w] = plane;
  const at = f.rods.map((x): Pt => [x.from![IDX[s]], x.from![IDX[w]]]);
  const hits = new Set<string>();
  const heads: Obstacle[] = [];
  for (const ob of obstaclesOf(f, parts, joints, plane, [0, 0])) {
    if (ob.over !== undefined) {
      heads.push(ob);
      continue;
    }
    const d = at.map((p) => distance(ob, p));
    const hit = d.filter((x) => x < ob.hit - EPS).length;
    const near = d.filter((x) => x < ob.need - EPS);
    if (hit) {
      hits.add(ob.what);
      say("error", `${some(hit, "runs", "run")} into ${ob.what}. Keep ${FASTENER_WALL_MM} mm of wood between them: move the cut or the parts, or change how many ${noun}s there are`);
    } else if (near.length && ob.short !== undefined) {
      say("warning", `${some(near.length, "stops", "stop")} ${mm(ob.short)} mm short of ${ob.what}, and can break into it. Leave at least ${SCREW_STOP_MM} mm, with shorter ${noun}s`);
    } else if (near.length) {
      hits.add(ob.what);
      say("warning", `${some(near.length, "sits", "sit")} ${mm(Math.min(...near) - r)} mm from ${ob.what}, and wood that thin breaks out. Leave at least ${FASTENER_WALL_MM} mm: move the cut or the parts, or change how many ${noun}s there are`);
    }
  }
  // A head under the end or edge of another part can't be driven. A panel lying flat over them goes on after, so it hides them and that's fine.
  for (const ob of heads) {
    if (ob.flat || [...hits].some((x) => x.includes(` for ${ob.over} in `))) continue;
    const under = at.filter((p) => distance(ob, p) < ob.hit - EPS).length;
    if (under) say("warning", `${some(under, "has", "have")} no room for ${under === 1 ? "its head" : "their heads"} on ${f.host.id}'s ${hostFar} face, because ${ob.what} is in the way. Keep them ${DRIVER_ROOM_MM} mm from it, or drive them before ${ob.what} goes on`);
  }

  // Near an edge or an end. A hole in the middle of an edge is as far from its faces as it can be.
  for (const part of [f.host, f.guest]) {
    let worst: { d: number; need: number; face: string; count: number } | undefined;
    for (const [i, a] of plane.entries()) {
      const k = IDX[a];
      const extent = Math.min(...[f.host, f.guest].map((p) => p.box.max[k] - p.box.min[k]));
      const need = Math.max(Math.min(r + FASTENER_EDGE_MM, extent / 2), noun === "screw" ? r + 2 : 0);
      for (const [side, d] of [
        [0, at.map((p) => p[i]! - part.box.min[k])],
        [1, at.map((p) => part.box.max[k] - p[i]!)],
      ] as const) {
        const near = d.filter((x) => x < need - EPS);
        if (!near.length) continue;
        const min = Math.min(...near);
        const word = a === part.grain_axis ? "end" : a === part.width_axis ? "edge" : "face";
        if (!worst || min < worst.d - 1e-6) worst = { d: min, need, face: `${AXIS_FACES[a][side]} ${word}`, count: near.length };
      }
    }
    if (worst) say("warning", `${some(worst.count, "sits", "sit")} ${mm(worst.d)} mm from ${part.id}'s ${worst.face}, and can split it. Keep the middle of each ${mm(worst.need)} mm or more in, with fewer or thinner ${noun}s or a bigger part`);
  }
}

/** Two fasteners that run into each other, in one joint or in two. Each pair of joints is named once. */
function checkRods(all: FastenerJoint[], issues: DeriveIssue[]) {
  const rods = all.flatMap((f) => f.rods.map((x) => rodOf(f, x)));
  const named = new Set<string>();
  for (let i = 0; i < rods.length; i++) {
    for (let j = i + 1; j < rods.length; j++) {
      const [a, b] = [rods[i]!, rods[j]!].sort((x, y) => (x.joint < y.joint ? -1 : x.joint > y.joint ? 1 : 0)) as [Rod, Rod];
      const shared = a.parts.find((p) => b.parts.includes(p));
      const key = `${a.joint}|${b.joint}`;
      if (!shared || named.has(key)) continue;
      const gap = Math.hypot(...[0, 1, 2].map((k) => Math.max(0, Math.max(Math.min(a.a[k]!, a.b[k]!), Math.min(b.a[k]!, b.b[k]!)) - Math.min(Math.max(a.a[k]!, a.b[k]!), Math.max(b.a[k]!, b.b[k]!)))));
      if (gap >= a.r + b.r - EPS) continue;
      named.add(key);
      const message =
        a.joint === b.joint
          ? `Joint ${a.joint}: its ${a.noun}s run into each other, with ${mm(gap)} mm between their middles and ${mm(2 * a.r)} mm holes. Use fewer`
          : `Joint ${a.joint}: a ${a.noun} runs into a ${b.noun} from joint ${b.joint} in ${shared}, with ${mm(gap)} mm between their middles. They need ${mm(a.r + b.r)} mm or more, so change how many one of the joints has, or move a part`;
      issues.push({ severity: "error", code: "fastener_place", message, parts: [...new Set([...a.parts, ...b.parts])] });
    }
  }
}

/** How far a straight line between two points passes from a box, and 0 when it goes in. The distance is convex along the line, so narrowing in on it finds the least. */
function lineToBox(a: Vec3, b: Vec3, box: Box): number {
  const at = (t: number) => Math.hypot(...[0, 1, 2].map((k) => {
    const v = a[k]! + (b[k]! - a[k]!) * t;
    return Math.max(box.min[k]! - v, v - box.max[k]!, 0);
  }));
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 60; i++) {
    const [m, n] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3];
    if (at(m) <= at(n)) hi = n;
    else lo = m;
  }
  return Math.min(at(0), at(1), at((lo + hi) / 2));
}

/**
 * Names each pocket screw that runs into another joint's cut, screw or
 * dowel, or passes too near one. It runs once screws and dowels are placed.
 * These are warnings, since the jig sets the real angle and the path here
 * is an estimate. Pocket screws aren't held against each other for the same
 * reason.
 */
export function checkPocketScrews(parts: readonly DerivedPart[], joints: readonly DerivedJoint[], issues: DeriveIssue[]) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const byJoint = new Map(joints.map((j) => [j.id, j]));
  for (const dj of joints) {
    if (dj.type !== "pocket_screws") continue;
    const screws = dj.features.filter((x) => x.kind === "fastener" && x.from && x.to);
    if (!screws.length) continue;
    const mine = [byId.get(dj.host), byId.get(dj.guest)].filter((p): p is DerivedPart => !!p);
    const pair = new Set([dj.host, dj.guest]);
    // Every box to miss, by what to call it, so a joint with several cuts is named once.
    const cuts = new Map<string, Box[]>();
    const rods = new Set<string>();
    const add = (what: string, box: Box) => cuts.set(what, [...(cuts.get(what) ?? []), box]);
    for (const part of mine) {
      for (const m of part.machining) {
        if (m.joint === dj.id || HOLE_LABELS.has(m.label) || STANDING.has(m.label)) continue;
        // A housing between these same two parts is full of the part being fixed, so a screw through it is right.
        const j = byJoint.get(m.joint);
        if (j && m.label !== DOMINO && pair.has(j.host) && pair.has(j.guest)) continue;
        add(`the ${m.label === DOMINO ? "Domino mortise" : m.label} for ${m.with} in ${part.id}, from joint ${m.joint}`, m.region);
      }
    }
    for (const j of joints) {
      if ((j.type !== "screws" && j.type !== "dowels") || (!pair.has(j.host) && !pair.has(j.guest))) continue;
      for (const x of j.features) {
        if (x.kind !== "fastener" || !x.from || !x.to) continue;
        const [a, b] = [x.from, x.to];
        // As thick as it is all round, and no longer than it is.
        const r = (x.diameter_mm ?? 4) / 2;
        const round = (k: number) => (Math.abs(a[k]! - b[k]!) < EPS ? r : 0);
        const box: Box = { min: a.map((v, k) => Math.min(v, b[k]!) - round(k)) as Vec3, max: a.map((v, k) => Math.max(v, b[k]!) + round(k)) as Vec3 };
        const what = `a ${j.type === "screws" ? "screw" : "dowel"} from joint ${j.id}`;
        rods.add(what);
        add(what, box);
      }
    }
    const n = screws.length;
    for (const [what, boxes] of cuts) {
      const gaps = screws.map((x) => Math.min(...boxes.map((c) => lineToBox(x.from!, x.to!, c))) - (x.diameter_mm ?? 4) / 2);
      const hit = gaps.filter((g) => g < -EPS).length;
      const near = gaps.filter((g) => g < SCREW_STOP_MM - EPS).length;
      if (!near) continue;
      const k = hit || near;
      const who = n === 1 ? "its pocket screw" : k === n ? `${n === 2 ? "both" : `all ${n}`} pocket screws` : `${k} of its ${n} pocket screws`;
      const does = hit ? (k === 1 ? "runs into" : "run into") : `${k === 1 ? "passes" : "pass"} ${mm(Math.max(0, Math.min(...gaps)))} mm from`;
      issues.push({
        severity: "warning",
        code: "fastener_place",
        message: `Joint ${dj.id}: ${who} ${does} ${what}. Leave at least ${SCREW_STOP_MM} mm: ${rods.has(what) ? "use shorter ones, or change how many either joint has" : "make that cut shallower, use shorter screws, or change how many there are"}`,
        parts: [dj.host, dj.guest],
      });
    }
  }
}
