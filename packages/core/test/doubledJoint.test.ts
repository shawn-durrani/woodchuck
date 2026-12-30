// Issue 139: two housing joints on one end added their depths, so the part
// was cut too long and the design still read as ready to cut.

import { describe, expect, it } from "vitest";
import { applyOps, cutList, derive, emptyDesign, explainPart, runChecks, type Op } from "../src/index.js";
import { cutOutline } from "../src/profile.js";

const panel = (id: string, t: "x" | "y", x: object, y: object, z: object): Op => ({ op: "add_panel", id, name: id, material: "ply18", thickness_axis: t, grain_axis: t === "x" ? "y" : "x", x, y, z }) as Op;
const joint = (id: string, host: string, depth: string, more: object = {}): Op => ({ op: "add_joint", id, type: "dado", host, guest: "shelf", depth, ...more }) as Op;
const upright = (id: string, x: string, z = "0", size = "300") => panel(id, "x", { start: { at: x } }, { start: { at: "0" }, size: "700" }, { start: { at: z }, size });
const base: Op[] = [
  { op: "define_material", id: "ply18", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true },
  upright("right", "582"),
];
const shelf = panel("shelf", "y", { start: { at: "18" }, end: { at: "582" } }, { start: { at: "300" } }, { start: { at: "0" }, size: "300" });
const run = (ops: Op[]) => {
  const d = applyOps(emptyDesign("t"), [...base, ...ops, joint("in_right", "right", "6")]);
  const r = derive(d);
  const c = runChecks(d, r);
  return { d, r, c, codes: c.issues.filter((i) => i.severity === "error").map((i) => i.code), long: cutList(d, r).rows.find((x) => x.parts.includes("shelf"))!.length_mm };
};

describe("two housing joints on one end", () => {
  it("cuts the end once, and says the joint is doubled", () => {
    const { c, codes, long } = run([upright("left", "0"), shelf, joint("a", "left", "9"), joint("b", "left", "9")]);
    expect(long).toBe(579);
    expect(codes).toEqual(["joint_doubled"]);
    expect(c.issues.find((i) => i.code === "joint_doubled")!.message).toBe("Joint b cuts the same place in left for shelf as joint a. Delete one of them");
    expect(c.ready_to_cut).toBe(false);
  });

  const posts = [upright("front_post", "0", "200", "100"), upright("back_post", "0", "0", "100")];

  it("lengthens an end that sits in two posts by one depth", () => {
    const { r, codes, long } = run([...posts, shelf, joint("a", "front_post", "6"), joint("b", "back_post", "6")]);
    expect(long).toBe(576);
    expect(codes).toEqual([]);
    expect(explainPart(r, "shelf")).toContain("Cut length 576 = visible 564 + 6 into front_post (a) and back_post (b) + 6 into right (in_right)");
  });

  it("keeps each housing to its own depth, and reports the end that's too long for the shallow one", () => {
    const { r, codes, long } = run([...posts, shelf, joint("a", "front_post", "9"), joint("b", "back_post", "6")]);
    expect(long).toBe(579);
    const depth = (id: string) => {
      const b = r.joints.find((j) => j.id === id)!.features.find((f) => f.kind === "removed")!.box!;
      return b.max[0] - b.min[0];
    };
    expect([depth("a"), depth("b")]).toEqual([9, 6]);
    expect(codes).toEqual(["overlap"]);
  });

  it("allows a tenon through a shallower housing in the same part", () => {
    const { codes, long } = run([upright("left", "0"), shelf, joint("a", "left", "3"), joint("b", "left", "12", { type: "mortise_tenon" })]);
    expect(codes).not.toContain("joint_doubled");
    expect(long).toBe(564 + 12 + 6);
  });

  it("draws a cut shelf's outline once for two posts", () => {
    const notch: Op = { op: "set_edge_cut", id: "shelf", cut: "slope", edge: "front", start: { at: "300" }, end: { at: "280" } } as Op;
    const { r } = run([...posts, shelf, notch, joint("a", "front_post", "6"), joint("b", "back_post", "6")]);
    const p = r.byId.get("shelf")!;
    const { outline } = cutOutline(p)!;
    const xs = outline.map((q) => q[p.profile!.u === "x" ? 0 : 1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(576);
    expect(new Set(outline.map((q) => q.join())).size).toBe(outline.length);
  });
});
