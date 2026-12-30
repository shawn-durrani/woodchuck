// A shaped part's solid, for the pictures. The profile in profile.ts is the
// shape on the part's broad face. Here it's carried through the thickness
// in world millimetres, so the 3D view, the plan views and the workshop
// drawings all draw the same solid from the same numbers. Nothing here
// changes the model, and a part with no profile has no solid: the pictures
// draw its box as they always have.

import { AXIS_INDEX, type DerivedPart, type Vec3 } from "./derive.js";
import { bevelledBody, type SolvedBevel } from "./bevel.js";
import { cutOutline, keepsOutline } from "./profile.js";
import { pointInRegion, type Loop, type Pt } from "./shape.js";
import { AXES, AXIS_FACES, type Axis, type Face } from "./types.js";

/** One flat side of the solid around the outline or a hole, carried through the thickness. */
export interface SolidWall {
  /** The face it counts as: the edge's own for the outline, the way it looks for a hole's wall. */
  face: Face;
  /** A unit vector pointing out of the wood. */
  normal: Vec3;
  /** Its corners in world mm, counter-clockwise seen from outside the wood. Four, unless a bevel crosses it, and always convex. */
  corners: Vec3[];
  /** The loop's edge it stands on, on u and v from nominal.min. */
  edge_mm: [Pt, Pt];
}

/** A flat piece of a broad face: the outline with its holes. */
export interface SolidCap {
  face: Face;
  normal: Vec3;
  /** The outline, then each hole, in world mm on the face's plane. */
  loops: Vec3[][];
}

/** A bevel's sloped face. It counts as the face of the edge it runs along, so a bevelled top takes the top's finish. */
export interface SolidFacet extends SolidCap {
  bevel: SolvedBevel;
}

/** The hollow a recess leaves: its opening in a broad face, the wall round it and its floor. The walls count as the faces they look towards, and the floor as the face it's cut from. */
export interface SolidRecess {
  id: string;
  /** A curved wall is many flat sides, and shows no lines between them. */
  round: boolean;
  /** Its edge on the broad face, in world mm. */
  opening: Vec3[];
  floor: SolidCap;
  walls: SolidWall[];
}

export interface Solid {
  /** The face axes, with u × v along t, the thickness axis. */
  u: Axis;
  v: Axis;
  t: Axis;
  /** The outline, then each hole, on u and v from nominal.min. The outline runs counter-clockwise and each hole clockwise. */
  loops: Loop[];
  /** The face each edge of each loop counts as, from point i to point i + 1. */
  faces: Face[][];
  /** Where the broad faces sit on the thickness axis, the lower first. */
  t_mm: [number, number];
  /** The broad faces, the one on the lower side of t first. Bevels can leave one in several pieces. */
  caps: SolidCap[];
  /** The bevels' sloped faces, none on most parts. */
  facets: SolidFacet[];
  walls: SolidWall[];
  /** The hollows cut part way in, none on most parts. The caps are open where they are. */
  recesses: SolidRecess[];
}

type Shaped = Pick<DerivedPart, "nominal" | "profile">;

const unit = (a: Axis, sign: number): Vec3 => {
  const out: Vec3 = [0, 0, 0];
  out[AXIS_INDEX[a]] = sign;
  return out;
};

/** The face an edge of a loop looks out of, with the wood on its left. */
export function wallFace(a: Pt, b: Pt, u: Axis, v: Axis): Face {
  const out: Pt = [b[1] - a[1], a[0] - b[0]];
  return Math.abs(out[0]) >= Math.abs(out[1]) ? AXIS_FACES[u][out[0] > 0 ? 1 : 0] : AXIS_FACES[v][out[1] > 0 ? 1 : 0];
}

/** A shaped part's solid, from its profile, where its box would be. Null for a part with no profile. */
export function solidOf(p: Shaped): Solid | null {
  const pr = p.profile;
  if (!pr) return null;
  const { u, v } = pr;
  const t = AXES.find((a) => a !== u && a !== v)!;
  const [iu, iv, it] = [AXIS_INDEX[u], AXIS_INDEX[v], AXIS_INDEX[t]];
  const loops: Loop[] = [pr.outline_mm, ...pr.holes.map((h) => h.points_mm)];
  const faces: Face[][] = [pr.edge_faces, ...pr.holes.map((h) => h.points_mm.map((a, i) => wallFace(a, h.points_mm[(i + 1) % h.points_mm.length]!, u, v)))];
  const t_mm: [number, number] = [p.nominal.min[it], p.nominal.max[it]];
  const at = (q: Pt, w: number): Vec3 => {
    const out: Vec3 = [0, 0, 0];
    out[iu] = p.nominal.min[iu] + q[0];
    out[iv] = p.nominal.min[iv] + q[1];
    out[it] = w;
    return out;
  };
  const size: Pt = [p.nominal.max[iu] - p.nominal.min[iu], p.nominal.max[iv] - p.nominal.min[iv]];
  const thick = t_mm[1] - t_mm[0];
  const body = bevelledBody(loops, pr.bevels ?? [], u, size, thick);
  // Each recess opens the piece of its broad face it sits in. It runs clockwise there, as a hole does.
  const openings = (pr.recesses ?? []).map((r) => ({ r, k: r.side === AXIS_FACES[t][1] ? 1 : 0, loop: [...r.points_mm].reverse() }));
  const caps = ([0, 1] as const).flatMap((k) =>
    body.caps[k].map((piece) => [...piece, ...openings.filter((o) => o.k === k && pointInRegion(o.loop[0]!, piece)).map((o) => o.loop)]).map((ls): SolidCap => ({ face: AXIS_FACES[t][k], normal: unit(t, k ? 1 : -1), loops: ls.map((l) => l.map((q) => at(q, t_mm[k]))) })),
  );
  const facets = body.facets.map((f): SolidFacet => {
    const normal: Vec3 = [0, 0, 0];
    [normal[iu], normal[iv], normal[it]] = f.normal;
    const height = (q: Pt) => (f.normal[2] > 0 ? t_mm[1] - f.depth(q) : t_mm[0] + f.depth(q));
    return { face: f.bevel.edge, normal, loops: f.loops.map((l) => l.map((q) => at(q, height(q)))), bevel: f.bevel };
  });
  const walls: SolidWall[] = [];
  const outOf = (a: Pt, b: Pt): Vec3 | null => {
    const d: Pt = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(d[0], d[1]);
    if (l <= 1e-9) return null;
    const normal: Vec3 = [0, 0, 0];
    normal[iu] = d[1] / l;
    normal[iv] = -d[0] / l;
    return normal;
  };
  loops.forEach((loop, li) => {
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length]!;
      const d: Pt = [b[0] - a[0], b[1] - a[1]];
      const normal = outOf(a, b);
      if (!normal) return;
      walls.push({ face: faces[li]![i]!, normal, corners: body.wall(a, b).map(([s, h]) => at(s === 0 ? a : s === 1 ? b : [a[0] + d[0] * s, a[1] + d[1] * s], h === 0 ? t_mm[0] : h === thick ? t_mm[1] : t_mm[0] + h)), edge_mm: [a, b] });
    });
  });
  const recesses = openings.map(({ r, k, loop }): SolidRecess => {
    const floor = k ? t_mm[1] - r.depth_mm : t_mm[0] + r.depth_mm;
    const [low, high] = k ? [floor, t_mm[1]] : [t_mm[0], floor];
    return {
      id: r.id,
      round: !!r.circle,
      opening: loop.map((q) => at(q, t_mm[k as 0 | 1])),
      floor: { face: r.side, normal: unit(t, k ? 1 : -1), loops: [r.points_mm.map((q) => at(q, floor))] },
      walls: loop.flatMap((a, i): SolidWall[] => {
        const b = loop[(i + 1) % loop.length]!;
        const normal = outOf(a, b);
        return normal ? [{ face: wallFace(a, b, u, v), normal, corners: [at(a, low), at(b, low), at(b, high), at(a, high)], edge_mm: [a, b] }] : [];
      }),
    };
  });
  return { u, v, t, loops, faces, t_mm, caps, facets, walls, recesses };
}

/**
 * The shape you cut, on the blank: the outline with its tongues, and its
 * holes, in mm along the part's length and across its width from the
 * corner of its cut box. The cutting layout draws it inside the blank. A
 * part with only bevels and recesses is its whole blank there, so it has none.
 */
export function outlineOnBlank(p: Pick<DerivedPart, "profile" | "nominal" | "box" | "grain_axis" | "thickness_axis">): { outline: Loop; holes: Loop[] } | null {
  const pr = p.profile;
  const cut = cutOutline(p);
  if (!pr || !cut || keepsOutline(p)) return null;
  const off: Pt = [p.nominal.min[AXIS_INDEX[pr.u]] - p.box.min[AXIS_INDEX[pr.u]], p.nominal.min[AXIS_INDEX[pr.v]] - p.box.min[AXIS_INDEX[pr.v]]];
  const swap = pr.u !== p.grain_axis;
  const map = (l: Loop): Loop =>
    l.map(([a, b]) => {
      const x = a + off[0];
      const y = b + off[1];
      return swap ? [y, x] : [x, y];
    });
  return { outline: map(cut.outline), holes: cut.holes.map(map) };
}

/** A key that changes whenever a part's shape on its face does, and "" for a part with none. */
export function shapeSig(p: Pick<DerivedPart, "profile">): string {
  const pr = p.profile;
  if (!pr) return "";
  const bevels = pr.bevels?.map((b) => [b.edge, b.side, b.across_mm, b.down_mm]);
  const recesses = pr.recesses?.map((r) => [r.side, r.depth_mm, r.points_mm]);
  return JSON.stringify([pr.u, pr.v, pr.outline_mm, pr.holes.map((h) => h.points_mm), ...(bevels ? [bevels] : []), ...(recesses ? [{ recesses }] : [])]);
}
