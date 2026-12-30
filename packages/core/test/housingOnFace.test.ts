// Issue 138: a housing joint on a guest's broad face grew the guest's
// thickness, so the cut list asked for a panel thicker than its sheet.

import { describe, expect, it } from "vitest";
import { applyOps, cutList, derive, emptyDesign, JOINT_FAMILY, JOINT_TYPES, runChecks, type Op } from "../src/index.js";

const sheet = (id: string, t: number): Op => ({ op: "define_material", id, name: id, kind: "sheet", thickness_mm: t, grained: true });
const cabinet: Op[] = [
  sheet("ply18", 18),
  sheet("ply9", 9),
  { op: "add_panel", id: "side", name: "Side", material: "ply18", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { at: "0" }, size: "700" }, z: { start: { at: "0" }, size: "300" } },
];
const flatBack: Op = { op: "add_panel", id: "back", name: "Back", material: "ply9", thickness_axis: "z", grain_axis: "y", x: { start: { at: "0" }, size: "600" }, y: { start: { at: "0" }, size: "700" }, z: { end: { face: "side.back" } } };
const insetBack: Op = { op: "add_panel", id: "back", name: "Back", material: "ply9", thickness_axis: "z", grain_axis: "y", x: { start: { face: "side.right" }, size: "564" }, y: { start: { at: "0" }, size: "700" }, z: { start: { at: "0" } } };
const housings = JOINT_TYPES.filter((t) => JOINT_FAMILY[t] === "housing" || JOINT_FAMILY[t] === "inset");
const result = (back: Op, type: (typeof JOINT_TYPES)[number]) => {
  const d = applyOps(emptyDesign("t"), [...cabinet, back, { op: "add_joint", id: "back_on_side", type, host: "side", guest: "back", depth: "6" } as Op]);
  const r = derive(d);
  const c = runChecks(d, r);
  return { c, row: cutList(d, r).rows.find((x) => x.parts.includes("back"))! };
};

describe("a housing joint on a broad face", () => {
  it.each(housings)("refuses a %s and leaves the part as thick as its sheet", (type) => {
    const { c, row } = result(flatBack, type);
    const said = c.issues.find((i) => i.code === "joint_on_face")!;
    expect(said.severity).toBe("error");
    expect(said.message).toContain("Joint back_on_side: back meets side with its broad face");
    expect(c.ready_to_cut).toBe(false);
    expect([row.length_mm, row.width_mm, row.thickness_mm]).toEqual([700, 600, 9]);
  });

  it("still takes the same back by its edge", () => {
    const { c, row } = result(insetBack, "rabbet");
    expect(c.issues.some((i) => i.code === "joint_on_face")).toBe(false);
    expect([row.length_mm, row.width_mm, row.thickness_mm]).toEqual([700, 570, 9]);
  });

  it("still lets screws go through a broad face", () => {
    expect(result(flatBack, "screws").c.issues.some((i) => i.code === "joint_on_face")).toBe(false);
  });
});
