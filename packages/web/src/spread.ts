// Where each part sits now, while the piece is pulled apart or its drawers
// and doors are open. The 3D view moves every part from here once a frame,
// and a click, a pin, a label and a box select read the same place. Pulled
// apart, a part only slides. Opened, a door turns too. Kept free of
// three.js so the tests can hold it.

import { hardwareOffset, placed, placedBox, unplaced, type Box, type Explosion, type Pose, type Vec3 } from "@woodchuck/core";

export interface Spread {
  /** The explosion that's shown, and how far along it is. */
  plan: Explosion | null;
  shown: number;
  offsets: Map<string, Vec3>;
  /** How far open each drawer and door is, by id, and where that puts its parts and hardware. */
  open: Map<string, number>;
  parts: Map<string, Pose>;
  hardware: Map<string, Pose>;
}

export const together = (): Spread => ({ plan: null, shown: 0, offsets: new Map(), open: new Map(), parts: new Map(), hardware: new Map() });

/** Whether every part has got to where it was asked to be: this far apart, or these drawers and doors open this much. */
export function arrived(s: Spread, apart: number, goal: ReadonlyMap<string, number>): boolean {
  if (apart > 0) return s.shown === apart && !s.open.size;
  return s.shown === 0 && s.open.size === goal.size && [...goal].every(([id, k]) => s.open.get(id) === k);
}

/** Where a part sits now, or null when it's in its own place. */
export function placeOf(s: Spread, id: string): Pose | null {
  const o = s.offsets.get(id);
  return s.parts.get(id) ?? (o ? { move_mm: o } : null);
}

/** Where a piece of hardware's model sits. Opened, it's on the cabinet or on what opens. Pulled apart, it hangs between the parts it joins. */
export function hardwarePlace(s: Spread, id: string, connects: readonly string[]): Pose | null {
  return s.hardware.get(id) ?? (s.offsets.size ? { move_mm: hardwareOffset(connects, s.offsets) } : null);
}

/** The spot on a part in its own place that a point on it now is, so a pin means the same wherever its part sits. */
export const ownPoint = (s: Spread, id: string, p: Vec3): Vec3 => {
  const pose = placeOf(s, id);
  return pose ? unplaced(pose, p) : p;
};

/** A part for box select, with its middle where it sits now. */
export function whereNow<P extends { id: string; nominal: Box }>(s: Spread, p: P): Pick<P, "id" | "nominal"> {
  const pose = placeOf(s, p.id);
  if (!pose) return p;
  const middle = placed(pose, p.nominal.min.map((v, k) => (v + p.nominal.max[k]!) / 2) as Vec3);
  return { id: p.id, nominal: { min: middle, max: middle } };
}

/** The boxes round every part that's away from its place, for framing them. */
export const awayBoxes = (parts: readonly { id: string; nominal: Box }[], poses: ReadonlyMap<string, Pose>): Box[] =>
  parts.flatMap((p) => (poses.has(p.id) ? [placedBox(poses.get(p.id)!, p.nominal)] : []));
