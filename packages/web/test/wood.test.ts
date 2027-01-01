// How a finish reaches the 3D view's wood: one colour in the first slot, or a
// fade's colours in order with how far along it each point is. The post is
// invented.

import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, FACES, MAX_FADE_COLOURS, pieceBox, type Op } from "@woodchuck/core";
import { lookKey, makeWoodMaterial, setWood, woodLookOf } from "../src/wood.js";

const build = (...more: Op[]) => {
  const d = applyOps(emptyDesign("Trial post"), [
    { op: "define_material", id: "oak40", name: "40 mm oak", kind: "solid", thickness_mm: 40, grained: true, species: "white_oak" },
    { op: "add_panel", id: "low", name: "Low", material: "oak40", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { at: "0" }, size: "300" }, z: { start: { at: "0" }, size: "40" } },
    { op: "add_panel", id: "high", name: "High", material: "oak40", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { at: "300" }, size: "100" }, z: { start: { at: "0" }, size: "40" } },
    ...more,
  ]);
  const r = derive(d);
  return { d, r, look: (id: string) => woodLookOf(d, r.byId.get(id)!, pieceBox(r.parts)) };
};
const front = FACES.indexOf("front");

describe("the wood's finish", () => {
  it("gives one colour one slot", () => {
    const { look } = build({ op: "set_finish", targets: ["low"], finish: "moskva" });
    expect(look("low").faces.every((f) => f.colours.length === 1)).toBe(true);
  });

  it("places a fade over the piece, so parts meet at the same colour", () => {
    const { look } = build({ op: "set_finish", targets: ["material:oak40"], fade: { colours: ["moskva", "gent"] } });
    const at = (id: string, y: number) => {
      const [, slope, , offset] = look(id).faces[front]!.along;
      return slope * y + offset;
    };
    // Each mesh is centred on its part, so the low one's top is 150 up and the high one's foot is 50 down.
    expect(at("low", 150)).toBeCloseTo(0.25, 9);
    expect(at("high", -50)).toBeCloseTo(0.25, 9);
    expect(at("high", 50)).toBeCloseTo(0, 9);
    expect(at("low", -150)).toBeCloseTo(1, 9);
  });

  it("puts the grain's two colours in their slots, and how well the timber holds them", () => {
    const { r, look } = build({ op: "set_finish", targets: ["low"], grain: { lines: "delft", between: "raw" } });
    const m = makeWoodMaterial();
    setWood(m, r.byId.get("low")!, look("low"));
    const u = m.userData.uniforms;
    // Below zero marks the grain rather than a fade.
    expect(u.uCount.value[front]).toBe(-1);
    expect(u.uPigment.value[front * MAX_FADE_COLOURS].w).toBe(1);
    expect(u.uPigment.value[front * MAX_FADE_COLOURS + 1].w).toBe(0);
    expect(u.uHold.value).toBe(1);
    const other = build({ op: "set_finish", targets: ["low"], grain: { lines: "raw", between: "delft" } });
    expect(lookKey(other.look("low"))).not.toBe(lookKey(look("low")));
  });

  it("fills a slot for each colour, and changes its key with any setting", () => {
    const with_ = (f: object) => build({ op: "set_finish", targets: ["low"], fade: { colours: ["moskva", "raw", "gent"], ...f } });
    const { r, look } = with_({ at_pct: 40, soft_pct: 20 });
    const m = makeWoodMaterial();
    setWood(m, r.byId.get("low")!, look("low"));
    const u = m.userData.uniforms;
    expect(u.uCount.value[front]).toBe(3);
    const film = (k: number) => u.uFilm.value[front * MAX_FADE_COLOURS + k].toArray().map((v: number) => Math.round(v * 100) / 100);
    expect(film(0)).toEqual([-100, 0.35, 0.1, 1]);
    expect(film(2)).toEqual([0.45, 100, 0.1, 1]);
    // Bare timber puts nothing on, so its film has no thickness.
    expect(film(1)).toEqual([0.35, 0.45, 0.1, 0]);
    // The middle colour is bare timber, which starts from the bare wood.
    expect(u.uPigment.value[front * MAX_FADE_COLOURS + 1].w).toBe(1);
    expect(u.uPigment.value[front * MAX_FADE_COLOURS].w).toBe(0);
    const keys = [{}, { at_pct: 40 }, { soft_pct: 20 }, { towards: "top" }].map((f) => lookKey(with_(f).look("low")));
    expect(new Set(keys).size).toBe(4);
  });

  it("takes four colours with settings of their own, and changes its key with any of them", () => {
    const colours = ["moskva", "gent", "delft", "raw"];
    const with_ = (last: object) => build({ op: "set_finish", targets: ["low"], fade: { colours, each: [{}, {}, { from_pct: 50, to_pct: 90, soft_pct: 10, strength_pct: 60, ...last }, {}] } });
    const { r, look } = with_({});
    const m = makeWoodMaterial();
    setWood(m, r.byId.get("low")!, look("low"));
    const u = m.userData.uniforms;
    expect(u.uCount.value[front]).toBe(4);
    expect(u.uFilm.value[front * MAX_FADE_COLOURS + 2].toArray()).toEqual([0.5, 0.9, 0.1, 0.6]);
    const keys = [{}, { from_pct: 40 }, { to_pct: 80 }, { soft_pct: 20 }, { strength_pct: 70 }].map((f) => lookKey(with_(f).look("low")));
    expect(new Set(keys).size).toBe(5);
  });
});
