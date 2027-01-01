// A shaped part's solid as triangles, for the 3D view and the Blender file,
// so both show the same wood. Cutting a flat shape with holes into triangles
// is the caller's job, which keeps this free of three.js.

import { AXIS_INDEX, type DerivedPart, type Vec3 } from "./derive.js";
import { solidOf } from "./outline.js";
import type { Pt } from "./shape.js";
import type { Face } from "./types.js";

/** Cuts an outline with holes into triangles, as places in the outline's points followed by each hole's. */
export type Triangulate = (outline: Pt[], holes: Pt[][]) => number[][];

/** One triangle in world mm, counter-clockwise seen from outside the wood. */
export interface Triangle {
  corners: [Vec3, Vec3, Vec3];
  /** A unit vector pointing out of the wood. */
  normal: Vec3;
  /** The face it counts as, whose finish it takes. */
  face: Face;
}

/** Every triangle of a shaped part. Null for a part with no shape, which is its box. */
export function solidTriangles(p: Pick<DerivedPart, "nominal" | "profile">, triangulate: Triangulate): Triangle[] | null {
  const solid = solidOf(p);
  if (!solid) return null;
  const out: Triangle[] = [];
  // The flat pieces of the broad faces, the bevels' slopes and the recesses' floors, cut into
  // triangles as they lie on u and v. u × v points along the thickness, so a
  // triangle that runs counter-clockwise there faces out of the upper side,
  // and a piece on the lower side takes it the other way round.
  const [iu, iv, it] = [AXIS_INDEX[solid.u], AXIS_INDEX[solid.v], AXIS_INDEX[solid.t]];
  for (const piece of [...solid.caps, ...solid.facets, ...solid.recesses.map((r) => r.floor)]) {
    const pts = piece.loops.flat();
    const [outline, ...holes] = piece.loops.map((l) => l.map((q): Pt => [q[iu], q[iv]]));
    for (const tri of triangulate(outline!, holes)) {
      const [a, b, d] = tri.map((n) => pts[n]!) as [Vec3, Vec3, Vec3];
      const turn = (b[iu] - a[iu]) * (d[iv] - a[iv]) - (b[iv] - a[iv]) * (d[iu] - a[iu]);
      if (Math.abs(turn) < 1e-12) continue;
      out.push({ corners: turn > 0 === piece.normal[it] > 0 ? [a, b, d] : [a, d, b], normal: piece.normal, face: piece.face });
    }
  }
  // The walls, each a convex shape whose corners run counter-clockwise seen from outside. A square edge is a quad.
  for (const w of [...solid.walls, ...solid.recesses.flatMap((r) => r.walls)]) {
    const [first, ...rest] = w.corners;
    for (let i = 0; i + 1 < rest.length; i++) out.push({ corners: [first!, rest[i]!, rest[i + 1]!], normal: w.normal, face: w.face });
  }
  return out;
}
