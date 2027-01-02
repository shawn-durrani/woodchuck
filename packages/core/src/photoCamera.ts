// The camera of a room photo a piece is lined up with, as a window sends it
// to go in the Blender file. Only the window knows it, so the server checks
// every field before it uses one.

import { OpError } from "./ops.js";
import type { Vec3 } from "./derive.js";
import { PHOTO_LENS } from "./viewCommand.js";

export interface PhotoCamera {
  /** The room photo it's lined up with, by the name the design keeps it under. */
  photo: string;
  /** Where the camera stands in the model, and the point it looks at. */
  eye_mm: Vec3;
  target_mm: Vec3;
  /** The lens, as the camera's field of view up and down. */
  lens_degrees: number;
  /** The photo's own size. */
  width_px: number;
  height_px: number;
}

/** As far from the model's corner as a camera can stand. A room photo is taken from a few metres away. */
const FURTHEST_MM = 100_000;
/** The shortest and longest side a photo can have. */
const SIDE_PX = { min: 16, max: 20_000 } as const;

/** Reads a photo's camera, from a window or a link. It keeps the fields above, drops any other, and refuses one that's out of range. */
export function readPhotoCamera(v: unknown): PhotoCamera {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const number = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;
  const point = (key: string): Vec3 => {
    const p = o[key];
    if (!Array.isArray(p) || p.length !== 3 || !p.every((x) => number(x, -FURTHEST_MM, FURTHEST_MM))) throw new OpError(`The photo's camera needs ${key} as three numbers, each within ${FURTHEST_MM} mm`);
    return [p[0], p[1], p[2]] as Vec3;
  };
  const side = (key: string): number => {
    const n = o[key];
    if (!number(n, SIDE_PX.min, SIDE_PX.max) || !Number.isInteger(n)) throw new OpError(`The photo's camera needs ${key} as a whole number from ${SIDE_PX.min} to ${SIDE_PX.max}`);
    return n;
  };
  if (typeof o.photo !== "string" || !o.photo) throw new OpError("The photo's camera needs to say which photo it's for");
  const [eye_mm, target_mm] = [point("eye_mm"), point("target_mm")];
  if (Math.hypot(...eye_mm.map((x, k) => x - target_mm[k]!)) < 1) throw new OpError("The photo's camera has to look at a point away from where it stands");
  if (!number(o.lens_degrees, PHOTO_LENS.min, PHOTO_LENS.max)) throw new OpError(`The photo's camera needs lens_degrees from ${PHOTO_LENS.min} to ${PHOTO_LENS.max}`);
  return { photo: o.photo, eye_mm, target_mm, lens_degrees: o.lens_degrees, width_px: side("width_px"), height_px: side("height_px") };
}
