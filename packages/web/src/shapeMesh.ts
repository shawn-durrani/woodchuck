// A shaped part's solid as a three.js geometry, for the 3D view. A part with
// no cuts stays a box geometry. A shaped one is its outline carried through
// its thickness, with its holes open, from the same solid the plan views
// draw (outline.ts in core), cut into triangles by mesh.ts there. It sits where the box would, centred on the
// part's box like a box geometry, so the wood's grain lines up the same.
//
// Every triangle says which face it counts as, in the aFace attribute: the
// broad faces for the two caps, and the face each edge counts as for the
// walls, so a sloped top still takes the top's finish. A hole's walls count
// as the faces they look towards. A bevel's slope counts as its edge's face,
// and lights as the slope it is. A recess's floor counts as the face it's
// cut from, and its walls as a hole's do. Kept free of React so the tests can hold
// its winding, its volume and its faces.

import * as THREE from "three";
import { FACES, solidTriangles, type DerivedPart, type Face, type Pt, type Vec3 } from "@woodchuck/core";

/** The attribute that names each vertex's face, as its place in FACES. */
export const FACE_ATTRIBUTE = "aFace";

/** What the geometry needs: the box it fills and the shape cut on its face. */
export type Shaped = Pick<DerivedPart, "nominal" | "profile">;

interface Arrays {
  position: number[];
  normal: number[];
  face: number[];
}

const centreOf = (p: Shaped): Vec3 => p.nominal.min.map((v, i) => (v + p.nominal.max[i]!) / 2) as Vec3;

/** Every triangle of the solid, three vertices each, around the box's centre. Null for a part with no shape. */
function solidArrays(p: Shaped): Arrays | null {
  const triangles = solidTriangles(p, (outline, holes) => {
    const flat = (l: Pt[]) => l.map((q) => new THREE.Vector2(q[0], q[1]));
    return THREE.ShapeUtils.triangulateShape(flat(outline), holes.map(flat));
  });
  if (!triangles) return null;
  const c = centreOf(p);
  const out: Arrays = { position: [], normal: [], face: [] };
  for (const t of triangles) {
    for (const q of t.corners) {
      out.position.push(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
      out.normal.push(...t.normal);
      out.face.push(FACES.indexOf(t.face));
    }
  }
  return out;
}

function geometryOf(a: Arrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(a.position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(a.normal, 3));
  g.setAttribute(FACE_ATTRIBUTE, new THREE.Float32BufferAttribute(a.face, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** A shaped part's solid, around the centre of its box. Null for a part with no shape, which draws as its box. */
export function shapeGeometry(p: Shaped): THREE.BufferGeometry | null {
  const a = solidArrays(p);
  return a ? geometryOf(a) : null;
}

/**
 * A thin sheet over one face of a shaped part, lifted off it by `lift` mm,
 * to show the face is picked. It covers every triangle that counts as the
 * face, so a sloped top's sheet lies on the slope.
 */
export function faceSheetGeometry(p: Shaped, face: Face, lift = 0.4): THREE.BufferGeometry | null {
  const a = solidArrays(p);
  if (!a) return null;
  const want = FACES.indexOf(face);
  const out: Arrays = { position: [], normal: [], face: [] };
  for (let v = 0; v < a.face.length; v++) {
    if (a.face[v] !== want) continue;
    const n = a.normal.slice(v * 3, v * 3 + 3);
    for (let k = 0; k < 3; k++) out.position.push(a.position[v * 3 + k]! + n[k]! * lift);
    out.normal.push(...n);
    out.face.push(want);
  }
  return out.face.length ? geometryOf(out) : null;
}

/** The face a ray hit on a shaped part's geometry, from the face its triangle counts as. */
export function faceOfHit(g: THREE.BufferGeometry, hit: { face?: { a: number } | null }): Face | null {
  const attr = g.getAttribute(FACE_ATTRIBUTE);
  if (!attr || !hit.face) return null;
  return FACES[Math.round(attr.getX(hit.face.a))] ?? null;
}
