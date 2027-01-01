// The Compare row: other sets of the piece stood beside the one you're
// working on, to look at together. The one you're on stays where it always
// is in the model, so picking, pins and Claude's pictures need know nothing
// about the row, and the others are placed around it. Kept free of React so
// the tests can hold it.

import type { Box, Design, DerivedHardware, DerivedJoint, DerivedPart, Vec3 } from "@woodchuck/core";

/** One piece in the row beside the one you're on. */
export interface RowPiece {
  key: string;
  name: string;
  parts: DerivedPart[];
  joints: DerivedJoint[];
  hardware: DerivedHardware[];
  design: Pick<Design, "materials" | "finishes">;
  /** How far it stands from the one you're on. */
  at: Vec3;
  /** The box round it where it stands. */
  box: Box;
}

export interface Row {
  others: RowPiece[];
  /** The one you're on, by name. */
  name: string;
  /** The space between one piece and the next, in millimetres. */
  gap: number;
  /** How far along the row the one you're on stands, so the view can hold still when you move to another. */
  along: number;
  /** Changes when the row is another row, so the view doesn't slide between the two. */
  id: string;
}

/** The usual space between two pieces: a third of the widest, within reason. */
export const rowGap = (boxes: readonly Box[]) => Math.round(Math.min(700, Math.max(200, Math.max(...boxes.map((b) => b.max[0] - b.min[0])) / 3)));

/**
 * Where each piece stands from the one you're on, left to right, with their
 * backs in line. Along is how far the one you're on is from the row's start.
 */
export function lineUp(boxes: readonly Box[], on: number, gap = rowGap(boxes)): { at: Vec3[]; along: number } {
  let x = 0;
  const starts = boxes.map((b) => {
    const start = x - b.min[0];
    x += b.max[0] - b.min[0] + gap;
    return start;
  });
  const along = starts[on]!;
  return { along, at: boxes.map((b, i): Vec3 => [starts[i]! - along, 0, boxes[on]!.min[2] - b.min[2]]) };
}

const boxOfAll = (boxes: readonly Box[]): Box | null =>
  boxes.length ? { min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Vec3, max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Vec3 } : null;
const shift = (b: Box, o: Vec3): Box => ({ min: b.min.map((v, k) => v + o[k]!) as Vec3, max: b.max.map((v, k) => v + o[k]!) as Vec3 });

export interface RowEntry {
  key: string;
  name: string;
  parts: DerivedPart[];
  joints: DerivedJoint[];
  hardware: DerivedHardware[];
  design: Pick<Design, "materials" | "finishes">;
}

/** The row for these pieces, or null when there's nothing to stand beside the one you're on. The space is the one chosen, or the usual one. */
export function makeRow(id: string, entries: readonly RowEntry[], on: string, spacing: number | null = null): Row | null {
  const drawn = entries.flatMap((e) => {
    const box = boxOfAll(e.parts.filter((p) => !p.broken).map((p) => p.nominal));
    return box ? [{ e, box }] : [];
  });
  const i = drawn.findIndex((d) => d.e.key === on);
  if (i < 0 || drawn.length < 2) return null;
  const boxes = drawn.map((d) => d.box);
  const gap = spacing ?? rowGap(boxes);
  const { at, along } = lineUp(boxes, i, gap);
  return {
    // Spreading the row out is no move along it, so the camera holds still.
    id: `${id}:${gap}`,
    gap,
    along,
    name: drawn[i]!.e.name,
    others: drawn.flatMap(({ e, box }, k) => (k === i ? [] : [{ ...e, at: at[k]!, box: shift(box, at[k]!) }])),
  };
}
