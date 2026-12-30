// Colour variations: the same piece in other finishes, kept in the design.

import { describe, expect, it } from "vitest";
import { applyOp, applyOps, changeVariation, cutList, derive, diffDesigns, emptyDesign, MAX_VARIATIONS, variationNamed, variationsHold, variationsOf, type Design, type Op } from "../src/index.js";
import { cabinetOps } from "./cabinet.js";

const cabinet = (...more: Op[]) => applyOps(emptyDesign("Trial cabinet"), [...cabinetOps(), ...more]);
const start = () => cabinet({ op: "set_finish", targets: ["material:ply"], finish: "natur" });
const v = (action: "add" | "pick" | "rename" | "delete", variation?: string, name?: string): Op => ({ op: "set_variation", action, ...(variation ? { variation } : {}), ...(name ? { name } : {}) });
const names = (d: Design) => variationsOf(d).map((x) => `${x.name}${x.on ? "*" : ""}`);

describe("colour variations", () => {
  it("makes two of the first, and moves to the copy", () => {
    const d = applyOp(start(), v("add", undefined, "Dark"));
    expect(names(d)).toEqual(["Colours 1", "Dark*"]);
    expect(variationsOf(d)[0]!.finishes).toEqual(variationsOf(d)[1]!.finishes);
  });

  it("colours only the one it's on, and brings each back as it was", () => {
    const d = applyOps(start(), [v("add", undefined, "Dark"), { op: "set_finish", targets: ["material:ply"], finish: "tokyo" }]);
    expect(d.finishes).toEqual({ "material:ply": "satin_wood_oil/tokyo" });
    const back = applyOp(d, v("pick", "colours 1"));
    expect(back.finishes).toEqual(start().finishes);
    expect(applyOp(back, v("pick", "Dark"))).toEqual(d);
  });

  it("copies another one when it's named", () => {
    const d = applyOps(start(), [v("add", undefined, "Dark"), { op: "set_finish", targets: ["material:ply"], finish: "tokyo" }, v("add", "Colours 1")]);
    expect(names(d)).toEqual(["Colours 1", "Dark", "Colours 3*"]);
    expect(d.finishes).toEqual(start().finishes);
  });

  it("shares every part and size, and one piece's cut list", () => {
    const one = start();
    const d = applyOp(one, v("add"));
    expect(cutList(d, derive(d))).toEqual(cutList(one, derive(one)));
    const wider = applyOp(d, { op: "update_panel", id: d.parts[0]!.id, name: "Renamed" } as Op);
    expect(applyOp(wider, v("pick", "Colours 1")).parts).toEqual(wider.parts);
  });

  it("drops a deleted part's colours from every one", () => {
    const d = applyOps(start(), [{ op: "set_finish", targets: ["door.front"], finish: "tokyo" }, v("add"), { op: "delete_part", id: "door" }]);
    for (const x of variationsOf(d)) expect(Object.keys(x.finishes)).toEqual(["material:ply"]);
  });

  it("goes back to one plain design when the last but one is deleted", () => {
    const d = applyOps(start(), [v("add", undefined, "Dark"), v("delete", "Dark")]);
    expect(d).toEqual(start());
  });

  it("moves to a neighbour when the one it's on is deleted, and stays put otherwise", () => {
    const d = applyOps(start(), [v("add"), v("add")]);
    expect(names(applyOp(d, v("delete", "Colours 3")))).toEqual(["Colours 1", "Colours 2*"]);
    expect(names(applyOp(d, v("delete", "Colours 1")))).toEqual(["Colours 2", "Colours 3*"]);
  });

  it("changes nothing when it's asked for what's already so", () => {
    const d = applyOp(start(), v("add", undefined, "Dark"));
    expect(applyOp(d, v("pick", "Dark"))).toBe(d);
    expect(applyOp(d, v("rename", "Dark", "Dark"))).toBe(d);
  });

  it("renames, and refuses a name that's taken, blank or long", () => {
    const d = applyOp(start(), v("add", undefined, "Dark"));
    expect(names(applyOp(d, v("rename", "Dark", " Night  sky ")))).toEqual(["Colours 1", "Night sky*"]);
    for (const bad of ["colours 1", "  ", "x".repeat(41)]) expect(() => applyOp(d, { op: "set_variation", action: "rename", variation: "Dark", name: bad })).toThrow(/name|already/);
    expect(() => applyOp(d, v("pick", "Nope"))).toThrow(/no variation called "Nope"/);
    expect(() => applyOp(start(), v("pick", "Dark"))).toThrow(/no colour variations yet/);
  });

  it("holds a set number", () => {
    let d = start();
    for (let i = 1; i < MAX_VARIATIONS; i++) d = applyOp(d, v("add"));
    expect(variationsOf(d)).toHaveLength(MAX_VARIATIONS);
    expect(() => applyOp(d, v("add"))).toThrow(/up to 8/);
  });

  it("says what changed", () => {
    const one = start();
    const d = applyOp(one, v("add", undefined, "Dark"));
    expect(diffDesigns(one, d)).toEqual(['Added the colour variation "Colours 1"', 'Added the colour variation "Dark"']);
    expect(diffDesigns(d, applyOp(d, v("pick", "Colours 1")))).toEqual(['Now on the colour variation "Colours 1"']);
    expect(diffDesigns(d, applyOp(d, v("rename", "Dark", "Night")))).toEqual(['Renamed the colour variation "Dark" to "Night"']);
  });

  it("checks a list from a file", () => {
    const d = applyOp(start(), v("add"));
    expect(variationsHold(d)).toBe(true);
    expect(variationsHold(emptyDesign("Plain"))).toBe(true);
    for (const bad of [{ variation: "x" }, { ...d, variation: "Nope" }, { ...d, variations: "no" }, { ...d, variations: [{ name: "a" }, { name: "A" }], variation: "a" }, { ...d, variations: [null, { name: "a" }], variation: "a" }, { ...d, variations: [{ name: "a" }, { name: "b", finishes: { x: 1 } }], variation: "a" }])
      expect(variationsHold(bad)).toBe(false);
  });

  it("refuses an action it doesn't know", () => {
    expect(() => changeVariation(start(), { action: "paint" as "add" })).toThrow(/action must be/);
  });

  it("puts a finish on the variation it names, wherever the design is", () => {
    const d = cabinet({ op: "set_variation", action: "add", name: "Dark" }, { op: "set_variation", action: "pick", variation: "Colours 1" });
    const done = applyOps(d, [{ op: "set_finish", targets: ["material:ply"], finish: "moskva", variation: "dark" }]);
    expect(done.variation).toBe("Colours 1");
    expect(done.finishes).toEqual(d.finishes);
    expect(variationNamed(done, "Dark")!.finishes["material:ply"]).toMatch(/moskva/);
    expect(diffDesigns(d, done).join()).toMatch(/Dark/);
    expect(applyOps(done, [{ op: "set_finish", targets: ["material:ply"], finish: "delft", variation: "Colours 1" }]).finishes!["material:ply"]).toMatch(/delft/);
    expect(() => applyOps(d, [{ op: "set_finish", targets: ["material:ply"], finish: "moskva", variation: "Gone" }])).toThrow(/no variation called/);
  });

  it("refuses a file whose current variation isn't a name", () => {
    expect(variationsHold({ variations: [{ name: "Pale" }, { name: "Dark" }], variation: ["Dark"] })).toBe(false);
  });
});
