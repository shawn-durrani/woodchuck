// Bevels along a part's edges: how far each one goes, the solid it leaves,
// and the joints it takes wood from.
//
// A bevel is the one cut that doesn't go square through the thickness, so
// it isn't part of the outline. The profile carries it beside the outline,
// and the blank, the cut size and every position stay as they were. Joints
// are placed as if it weren't there, and a joint that loses wood to one
// gets a warning.
//
// Each bevel is a flat plane that cuts the corner off between an edge of
// the blank and a broad face. At a point some way in from the edge, it
// takes `across` less a straight fall to nothing at `down`. Everything here
// comes from that one sum, so the pictures, the areas and the checks agree.
// Where two bevels on one face meet at a corner, each point loses the
// deeper of the two, which is the mitre a saw leaves.

import { fmt } from "./expr.js";
import type { Box, DeriveIssue, DerivedJoint, DerivedPart, Step } from "./derive.js";
import type { ProfileCut, SolvedFace } from "./profile.js";
import { clipHalfPlane, piecesOf, pointInRegion, rectLoop, traceRegion, uncutStretches, type Loop, type Pt } from "./shape.js";
import { AXIS_FACES, FACE_AXIS, FACE_IS_MAX, type Axis, type EdgeBevel, type Face, type Panel } from "./types.js";

export interface SolvedBevel {
  id: string;
  edge: Face;
  /** The broad face it takes wood from. */
  side: Face;
  /** How far it goes into the thickness at the edge. */
  across_mm: number;
  /** How far it reaches over the broad face from the edge. */
  down_mm: number;
  /** The square edge it leaves, by the other broad face. A bevel off that face too takes from the same wood. */
  left_mm: number;
  /** The saw's tilt from square. 45 when across and down match. */
  angle_deg: number;
}

/** The least square edge a bevel may leave, in mm. */
export const MIN_SQUARE_MM = 1;

const EPS = 0.01;
const IDX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
const r1 = (n: number) => fmt(Math.round(n * 10) / 10);
const opposite = (f: Face): Face => AXIS_FACES[FACE_AXIS[f]][FACE_IS_MAX[f] ? 0 : 1];

/** A bevel's angle in words: 45°, or how far off square the saw tilts. */
export const bevelAngle = (b: Pick<SolvedBevel, "angle_deg">) => (Math.abs(b.angle_deg - 45) < 0.05 ? "45°" : `${r1(b.angle_deg)}° off square`);

/** Which way a bevel runs over the broad face from its edge: 12 mm down the back face, or 12 mm in over it. */
export const bevelReach = (b: Pick<SolvedBevel, "edge" | "side">) => `${b.edge === "top" ? "down" : b.edge === "bottom" ? "up" : "in over"} the ${b.side} face`;

// ---------------------------------------------------------------------------
// Working one out

export interface BevelContext {
  panel: Panel;
  nominal: Box;
  u: Axis;
  v: Axis;
  /** The blank's size on u and v. */
  size: Pt;
  /** The outline the other cuts leave. */
  outline: Loop;
  /** The other cuts that took wood, by id, to name one that's in the way. */
  regions: { id: string; kind: "edge" | "cutout"; loop: Loop }[];
  number(src: string): Step;
  problem(severity: DeriveIssue["severity"], code: string, id: string, message: string, trace?: string): void;
  /** An edge of the blank in words: the top edge, or the left end. */
  name(f: Face): string;
}

/** Works out a panel's bevels, in the design's order. One that can't be cut as asked goes on the problems and takes no wood. */
export function solveBevels(ctx: BevelContext): { bevels: SolvedBevel[]; cuts: ProfileCut[] } {
  const { panel, nominal, u, size, name } = ctx;
  const t = IDX[panel.thickness_axis];
  const thickness = nominal.max[t] - nominal.min[t];
  const bevels: SolvedBevel[] = [];
  const cuts: ProfileCut[] = [];
  for (const cut of panel.cuts ?? []) {
    if (cut.kind !== "bevel") continue;
    try {
      const [bevel, solved] = one(cut);
      bevels.push(bevel);
      cuts.push(solved);
    } catch (e) {
      ctx.problem("error", "cut_error", cut.id, (e as Error).message);
    }
  }
  return { bevels, cuts };

  function one(cut: EdgeBevel): [SolvedBevel, ProfileCut] {
    const edgeName = name(cut.edge);
    const i: 0 | 1 = FACE_AXIS[cut.edge] === u ? 0 : 1;
    const across = ctx.number(cut.across);
    const down = ctx.number(cut.down);
    for (const [what, s] of [
      ["across", across],
      ["down", down],
    ] as const) {
      if (s.value <= EPS) throw new Error(`its ${what} works out to ${fmt(s.value)} mm. It needs to be more than nothing`);
    }
    if (across.value > thickness - MIN_SQUARE_MM + 1e-6) {
      throw new Error(`it goes ${fmt(across.value)} mm across the ${fmt(thickness)} mm thickness. Leave at least ${MIN_SQUARE_MM} mm of square edge, so ${fmt(thickness - MIN_SQUARE_MM)} mm or less`);
    }
    if (down.value >= size[i] - EPS) {
      throw new Error(`it reaches ${fmt(down.value)} mm over the ${cut.side} face, and the part is only ${fmt(size[i])} mm there. It has to stop short of the far edge`);
    }
    for (const b of bevels) {
      if (b.side === cut.side) {
        if (b.edge === cut.edge) throw new Error(`bevel ${b.id} already takes the corner between the ${edgeName} and the ${cut.side} face. Change that one, or delete it`);
        if (b.edge === opposite(cut.edge) && b.down_mm + down.value >= size[i] - EPS) {
          throw new Error(`it meets bevel ${b.id} on the ${cut.side} face. They reach ${fmt(b.down_mm)} and ${fmt(down.value)} mm over it from its two edges, and the part is ${fmt(size[i])} mm there`);
        }
      } else if (b.edge !== opposite(cut.edge) && b.across_mm + across.value > thickness - MIN_SQUARE_MM + 1e-6) {
        // Off opposite faces they come closest where both sit at their edges: along the whole edge, or at the corner.
        const where = b.edge === cut.edge ? `the ${edgeName}` : `the corner between the ${name(b.edge)} and the ${edgeName}`;
        throw new Error(
          `it meets bevel ${b.id} at ${where}. Coming from opposite faces they take ${fmt(b.across_mm)} and ${fmt(across.value)} mm of the ${fmt(thickness)} mm thickness, and at least ${MIN_SQUARE_MM} mm has to stay between them`,
        );
      }
    }
    // The bevel runs along the blank's own edge, so some of that edge has to be there.
    const line = FACE_IS_MAX[cut.edge] ? size[i] : 0;
    const length = size[1 - i]!;
    const kept = uncutStretches([ctx.outline], i, line, 0, length).reduce((n, [a, b]) => n + b - a, 0);
    const taken = ctx.regions.filter((r) => uncutStretches([r.loop], i, line, 0, length).length);
    const names = taken.map((r) => r.id).join(" and ");
    if (kept <= EPS) {
      throw new Error(`cut ${names} leaves none of the blank's ${edgeName}, and Woodchuck can't bevel an edge another cut made. Bevel an edge that's still the blank's own, or take the other cut off`);
    }
    const trace = `across ${across.text}; down ${down.text}`;
    const sloped = taken.filter((r) => r.kind === "edge").map((r) => r.id);
    if (sloped.length) {
      ctx.problem(
        "warning",
        "bevel_meets_cut",
        cut.id,
        `cut ${sloped.join(" and ")} takes part of the ${edgeName} away. The bevel runs straight along the blank's own edge and doesn't turn to follow that cut, so check the 3D view shows the shape you mean`,
        trace,
      );
    }
    const bevel: SolvedBevel = {
      id: cut.id,
      edge: cut.edge,
      side: cut.side,
      across_mm: across.value,
      down_mm: down.value,
      left_mm: thickness - across.value,
      angle_deg: (Math.atan(down.value / across.value) * 180) / Math.PI,
    };
    const text =
      `bevel along the ${edgeName}, ${r1(across.value)} mm across the thickness and ${r1(down.value)} mm ${bevelReach(bevel)}, ` +
      `${bevelAngle(bevel)}, leaving ${r1(bevel.left_mm)} mm square at the ${opposite(cut.side)}`;
    return [bevel, { id: cut.id, kind: "bevel", run_mm: length, angle_deg: bevel.angle_deg, text, trace }];
  }
}

// ---------------------------------------------------------------------------
// The solid it leaves

/** What a bevel takes at a point on the face, before it runs out: c + g·p, in mm of thickness. */
interface Fall {
  bevel: SolvedBevel;
  g: Pt;
  c: number;
}

const fallAt = (f: Fall, p: Pt) => f.c + f.g[0] * p[0] + f.g[1] * p[1];

function fallOf(b: SolvedBevel, u: Axis, size: Pt): Fall {
  const i: 0 | 1 = FACE_AXIS[b.edge] === u ? 0 : 1;
  const slope = b.across_mm / b.down_mm;
  const g: Pt = [0, 0];
  g[i] = FACE_IS_MAX[b.edge] ? slope : -slope;
  return { bevel: b, g, c: FACE_IS_MAX[b.edge] ? b.across_mm - slope * size[i] : b.across_mm };
}

/** One flat piece of a bevelled part's broad side: an outline, then its holes, on u and v. */
export interface BevelFacet {
  bevel: SolvedBevel;
  loops: Loop[];
  /** Pointing out of the wood, on u, v and the thickness axis. */
  normal: [number, number, number];
  /** How far in from the broad face the facet sits at a point. */
  depth(p: Pt): number;
}

export interface BevelledBody {
  /** What's left flat of each broad face, the lower on the thickness axis first, in pieces. */
  caps: [Loop[][], Loop[][]];
  facets: BevelFacet[];
  /**
   * The side of the solid that stands on an edge of a loop, from a to b.
   * Each corner is how far along it sits, from 0 to 1, and how high from
   * the lower broad face. They run the same way round as a square edge's.
   */
  wall(a: Pt, b: Pt): [along: number, height_mm: number][];
}

/** A part's solid once its bevels are cut. `loops` is its outline, then its holes. */
export function bevelledBody(loops: Loop[], bevels: SolvedBevel[], u: Axis, size: Pt, thickness_mm: number): BevelledBody {
  const falls = ([false, true] as const).map((max) => bevels.filter((b) => FACE_IS_MAX[b.side] === max).map((b) => fallOf(b, u, size)));
  // Room round the blank, so an edge of the outline never lies on a strip's own end.
  const wide = 10 + Math.max(size[0], size[1]);
  const around = rectLoop([-wide, -wide], [size[0] + wide, size[1] + wide]);
  const pieces = (region: Loop, inside: (p: Pt) => boolean) =>
    region.length < 3 ? [] : piecesOf(traceRegion([...loops, region], (p) => inside(p) && pointInRegion(p, loops))).map((x) => [x.outline, ...x.holes]);

  const caps = falls.map((side) => {
    if (!side.length) return [loops];
    let flat = around;
    for (const f of side) if (flat.length >= 3) flat = clipHalfPlane(flat, f.g, -f.c);
    return pieces(flat, (p) => side.every((f) => fallAt(f, p) < 0));
  }) as [Loop[][], Loop[][]];

  const facets = falls.flatMap((side, k) =>
    side.flatMap((f) => {
      // Where this bevel takes wood, and takes more than any other on the same face.
      let strip = clipHalfPlane(around, [-f.g[0], -f.g[1]], f.c);
      const others = side.filter((o) => o !== f);
      for (const o of others) if (strip.length >= 3) strip = clipHalfPlane(strip, [o.g[0] - f.g[0], o.g[1] - f.g[1]], f.c - o.c);
      const l = Math.hypot(f.g[0], f.g[1], 1);
      const normal: BevelFacet["normal"] = [f.g[0] / l, f.g[1] / l, (k ? 1 : -1) / l];
      return pieces(strip, (p) => fallAt(f, p) > 0 && others.every((o) => fallAt(o, p) < fallAt(f, p))).map(
        (at): BevelFacet => ({ bevel: f.bevel, loops: at, normal, depth: (p) => fallAt(f, p) }),
      );
    }),
  );

  const wall = (a: Pt, b: Pt): [number, number][] => {
    const chain = (side: Fall[], height: (taken: number) => number): [number, number][] => {
      const ends = side.map((f) => [fallAt(f, a), fallAt(f, b)] as const);
      const at = (s: number) => Math.max(0, ...ends.map(([x, y]) => x + (y - x) * s));
      const breaks = new Set([0, 1]);
      const lines = [[0, 0] as const, ...ends];
      lines.forEach((p, i) =>
        lines.slice(i + 1).forEach((q) => {
          const [d0, d1] = [p[0] - q[0], p[1] - q[1]];
          if (d0 * d1 < 0) breaks.add(d0 / (d0 - d1));
        }),
      );
      const all = [...breaks].sort((x, y) => x - y).map((s): [number, number] => [s, at(s)]);
      // Only the places where the edge of the wood turns.
      return all.filter(([s, y], n) => {
        if (n === 0 || n === all.length - 1) return true;
        const [s0, y0] = all[n - 1]!;
        const [s1, y1] = all[n + 1]!;
        return Math.abs(y0 + ((y1 - y0) * (s - s0)) / (s1 - s0) - y) > 1e-9;
      }).map(([s, y]) => [s, height(y)]);
    };
    return [...chain(falls[0]!, (y) => y), ...chain(falls[1]!, (y) => thickness_mm - y).reverse()];
  };
  return { caps, facets, wall };
}

// ---------------------------------------------------------------------------
// What a bevel takes

type Bevelled = Pick<DerivedPart, "nominal" | "profile">;

/** How far a place on the part sits out from the bevel, as a share: under 1 the bevel takes it, and over 1 the wood stays. */
function share(p: Bevelled, b: SolvedBevel, box: Box, corner: "near" | "far"): number {
  const inFrom = (f: Face) => {
    const i = IDX[FACE_AXIS[f]];
    const at = [p.nominal.max[i] - box.max[i], p.nominal.max[i] - box.min[i], box.min[i] - p.nominal.min[i], box.max[i] - p.nominal.min[i]] as const;
    const [near, far] = FACE_IS_MAX[f] ? [at[0], at[1]] : [at[2], at[3]];
    return Math.max(0, corner === "near" ? near : far);
  };
  return inFrom(b.edge) / b.down_mm + inFrom(b.side) / b.across_mm;
}

/** Whether a box inside a part's blank is all gone to one of its bevels. */
export function bevelledAway(p: Bevelled, box: Box): boolean {
  return !!p.profile?.bevels?.some((b) => share(p, b, box, "far") <= 1 + 1e-6);
}

const reaches = (p: Bevelled, b: SolvedBevel, box: Box) => share(p, b, box, "near") < 1 - 1e-3;

/**
 * A part's face without the bevels on an edge that goes into a housing. The
 * wood past that edge fills the housing, and a bevel through it isn't
 * worked out, so it's refused rather than drawn wrong. Null when no cuts
 * are left.
 */
export function unhoused(face: SolvedFace, p: Pick<DerivedPart, "id" | "extensions">, issues: DeriveIssue[]): SolvedFace | null {
  const housed = (b: SolvedBevel) => p.extensions.find((e) => e.axis === FACE_AXIS[b.edge] && (e.side === "end") === FACE_IS_MAX[b.edge]);
  const gone = face.bevels.filter(housed);
  if (!gone.length) return face;
  for (const b of gone) {
    const e = housed(b)!;
    issues.push({
      severity: "error",
      code: "cut_error",
      message: `Cut ${b.id} on ${p.id}: its ${b.edge} edge goes into ${e.host} in joint ${e.joint}, and Woodchuck can't bevel an edge that sits in a housing. Bevel another edge, or change the joint`,
      parts: [p.id],
    });
  }
  const cuts = face.cuts.filter((c) => !gone.some((b) => b.id === c.id));
  return cuts.length ? { ...face, cuts, bevels: face.bevels.filter((b) => !gone.includes(b)) } : null;
}

/** Whether a bevel cuts into a fastener's hole through a part. */
function reachesHole(p: Bevelled, b: SolvedBevel, from: number[], to: number[], diameter_mm: number): boolean {
  // The stretch of the hole inside the part.
  let [s0, s1] = [0, 1];
  for (const i of [0, 1, 2] as const) {
    const d = to[i]! - from[i]!;
    const [lo, hi] = [p.nominal.min[i], p.nominal.max[i]];
    if (Math.abs(d) < 1e-9) {
      if (from[i]! < lo - EPS || from[i]! > hi + EPS) return false;
      continue;
    }
    const [a, c] = [(lo - from[i]!) / d, (hi - from[i]!) / d];
    s0 = Math.max(s0, Math.min(a, c));
    s1 = Math.min(s1, Math.max(a, c));
  }
  if (s1 - s0 <= 1e-9) return false;
  // How much of the bevel's share the hole's radius covers.
  const radius = (diameter_mm / 2) * Math.hypot(1 / b.down_mm, 1 / b.across_mm);
  return [s0, s1].some((s) => {
    const q = from.map((v, i) => v + (to[i]! - v) * s) as Box["min"];
    return share(p, b, { min: q, max: q }, "near") - radius < 1 - 1e-3;
  });
}

/** One cut that joints are placed without, and what it takes from its part. */
export interface Taker {
  id: string;
  /** Whether it takes any wood from a box, or from a flat patch where another part meets this one. */
  reaches(box: Box): boolean;
  /** Whether it takes all of it. */
  takesAll(box: Box): boolean;
  reachesHole(from: number[], to: number[], diameter_mm: number): boolean;
}

/**
 * Joints are placed on the blank, as if no bevel or recess were cut. This
 * says where that isn't so: a cut that takes wood from where two parts
 * meet, from a joint's own cuts, or from round a screw or a dowel. One that
 * takes all the wood where they meet is an error.
 */
export function takenJointIssues(joints: DerivedJoint[], byId: Map<string, DerivedPart>, issues: DeriveIssue[], word: "bevel" | "recess", takersOf: (p: DerivedPart) => Taker[]): void {
  for (const dj of joints) {
    const host = byId.get(dj.host);
    const guest = byId.get(dj.guest);
    if (!host || !guest) continue;
    for (const p of [host, guest]) {
      for (const b of takersOf(p)) {
        const other = p === host ? guest : host;
        const lost: string[] = [];
        let all = false;
        if (dj.axis && dj.side) {
          const i = IDX[dj.axis];
          const patch: Box = {
            min: host.nominal.min.map((v, k) => Math.max(v, guest.nominal.min[k]!)) as Box["min"],
            max: host.nominal.max.map((v, k) => Math.min(v, guest.nominal.max[k]!)) as Box["max"],
          };
          patch.min[i] = patch.max[i] = dj.side === "end" ? host.nominal.min[i] : host.nominal.max[i];
          all = b.takesAll(patch);
          if (b.reaches(patch)) lost.push(`where ${other.id} meets it`);
        }
        // A row of holes is judged hole by hole, below, since its region covers the wood between them too.
        const cuts = p.machining.filter((m) => m.joint === dj.id && !m.label.endsWith(" holes") && b.reaches(m.region));
        const own = dj.allowed && !dj.side && b.reaches(clip(dj.allowed, p.nominal));
        if (cuts.length) lost.push(`the ${[...new Set(cuts.map((m) => m.label))].join(" and ")}`);
        else if (own) lost.push(`where ${other.id} goes through it`);
        const holes = dj.features.filter((f) => f.kind === "fastener" && f.from && f.to);
        const hit = holes.filter((f) => b.reachesHole(f.from!, f.to!, f.diameter_mm ?? 0)).length;
        if (hit) lost.push(`${hit} of its ${holes.length} fasteners`);
        if (!lost.length) continue;
        const words = lost.length > 1 ? `${lost.slice(0, -1).join(", ")} and ${lost[lost.length - 1]!}` : lost[0]!;
        issues.push({
          severity: all ? "error" : "warning",
          code: `${word}_joint`,
          message: all
            ? `Cut ${b.id} on ${p.id}: the ${word} takes all the wood where ${other.id} meets it, so joint ${dj.id} has nothing to hold there. Move the joint clear of it, or make the ${word} smaller`
            : `Cut ${b.id} on ${p.id}: the ${word} takes wood from joint ${dj.id}: ${words}. The joint is worked out and drawn as if the ${word} weren't there, so move it clear or make the ${word} smaller if it needs that wood`,
          parts: [p.id, other.id],
        });
      }
    }
  }
}

export function bevelJointIssues(joints: DerivedJoint[], byId: Map<string, DerivedPart>, issues: DeriveIssue[]): void {
  takenJointIssues(joints, byId, issues, "bevel", (p) =>
    (p.profile?.bevels ?? []).map((b) => ({
      id: b.id,
      reaches: (box) => reaches(p, b, box),
      takesAll: (box) => bevelledAway(p, box),
      reachesHole: (from, to, diameter_mm) => reachesHole(p, b, from, to, diameter_mm),
    })),
  );
}

const clip = (a: Box, b: Box): Box => ({
  min: a.min.map((v, i) => Math.max(v, b.min[i]!)) as Box["min"],
  max: a.max.map((v, i) => Math.min(v, b.max[i]!)) as Box["max"],
});
