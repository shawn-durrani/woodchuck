// Issue 136: the checks kept one problem for each code and pair of parts, so
// a warning that came first hid an error, and the design read as ready to cut.

import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, runChecks, type Op } from "../src/index.js";

const sheet = (id: string, t: number): Op => ({ op: "define_material", id, name: id, kind: "sheet", thickness_mm: t, grained: true });
const side: Op = { op: "add_panel", id: "side", name: "Side", material: "ply18", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { at: "0" }, size: "400" }, z: { start: { at: "0" }, size: "300" } };
const shelf = (gap: string): Op => ({ op: "add_panel", id: "shelf", name: "Shelf", material: "ply18", thickness_axis: "y", grain_axis: "x", x: { start: { face: "side.right", offset: gap }, size: "400" }, y: { start: { at: "100" } }, z: { start: { at: "0" }, size: "300" } });
const report = (ops: Op[]) => {
  const d = applyOps(emptyDesign("t"), [sheet("ply18", 18), sheet("ply6", 6), ...ops]);
  return runChecks(d, derive(d));
};

describe("problems about the same two parts", () => {
  it("shows a joint's error as well as the warning before it", () => {
    const c = report([
      side,
      { op: "add_panel", id: "bottom", name: "Bottom", material: "ply6", thickness_axis: "y", grain_axis: "z", x: { start: { face: "side.right" }, size: "250" }, y: { start: { at: "12" } }, z: { start: { at: "0" }, size: "300" } },
      { op: "add_joint", id: "bottom_in_side", type: "groove", host: "side", guest: "bottom", depth: "10", width: "5" },
    ]);
    const joint = c.issues.filter((i) => i.code === "joint_check");
    expect(joint.map((i) => i.severity).sort()).toEqual(["error", "warning"]);
    expect(joint.find((i) => i.severity === "error")!.message).toContain("the panel won't go in");
    expect(c.ready_to_cut).toBe(false);
  });

  it("reports the same problems whichever joint was added first", () => {
    const screws: Op = { op: "add_joint", id: "shelf_screws", type: "screws", host: "side", guest: "shelf", length: "25" };
    const dado: Op = { op: "add_joint", id: "shelf_dado", type: "dado", host: "side", guest: "shelf", depth: "12" };
    const said = (ops: Op[]) => {
      const c = report([side, shelf("0"), ...ops]);
      expect(c.errors).toBeGreaterThan(0);
      expect(c.ready_to_cut).toBe(false);
      return c.issues.map((i) => i.message).sort();
    };
    expect(said([screws, dado])).toEqual(said([dado, screws]));
  });

  it("shows both joints when the parts don't touch, each with its own key", () => {
    const c = report([
      side,
      shelf("2"),
      { op: "add_joint", id: "shelf_screws", type: "screws", host: "side", guest: "shelf" },
      { op: "add_joint", id: "shelf_dado", type: "dado", host: "side", guest: "shelf", depth: "5" },
    ]);
    expect(c.issues.filter((i) => i.code === "joint_not_touching").map((i) => i.severity)).toEqual(["warning", "error"]);
    expect(new Set(c.issues.map((i) => i.key)).size).toBe(c.issues.length);
    expect(c.ready_to_cut).toBe(false);
  });

  it("still shows a problem found twice once, and two different ones that share a code", () => {
    const d = applyOps(emptyDesign("t"), [sheet("ply18", 18), side]);
    const r = derive(d);
    const found = (severity: "error" | "warning", message: string) => ({ severity, code: "stop_error", message, parts: ["side"] });
    const c = runChecks(d, { ...r, issues: [found("warning", "One"), found("warning", "One"), found("error", "Two")] });
    expect(c.issues.filter((i) => i.code === "stop_error").map((i) => i.message)).toEqual(["One", "Two"]);
    expect(c.errors).toBe(1);
  });
});
