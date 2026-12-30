// Issue #156: a finish over every exposed surface at once, less those taken
// off. The cabinet is invented.

import { describe, expect, it } from "vitest";
import { applyOps, coverOf, derive, emptyDesign, EXPOSED, exposedFaces, finishOn, recordConsoleOps, type Design, type DerivedPart, type Face, type Op } from "../src/index.js";
import { cabinetOps } from "./cabinet.js";

const cabinet = (...more: Op[]) => applyOps(emptyDesign("Trial cabinet"), [...cabinetOps(), ...more]);
const partsOf = (d: Design) => derive(d).parts;
const fade = (towards: Face) => ({ colours: ["moskva", "ankara"], towards });
const put = (more: Record<string, unknown>) => ({ op: "set_finish", targets: [EXPOSED], ...more }) as Op;
const facesIn = (d: Design, starts: string) =>
  partsOf(d).flatMap((p: DerivedPart) => (["left", "right", "bottom", "top", "back", "front"] as Face[]).filter((f) => finishOn(d, p, f)?.startsWith(starts)).map((f) => `${p.id}.${f}`)).sort();

describe("exposed surfaces", () => {
  const seen = new Set(exposedFaces(partsOf(cabinet())));
  const of = (id: string) => [...seen].filter((k) => k.startsWith(`${id}.`)).map((k) => k.split(".")[1]).sort();

  it("takes in the outside and an open niche", () => {
    expect(of("top")).toEqual(["back", "bottom", "front", "left", "right", "top"]);
    expect(of("right")).toEqual(["right"]);
    // The niche's own sides, floor, ceiling and back.
    for (const k of ["left.right", "mid.left", "base.top", "shelf.bottom", "back.front"]) expect(seen.has(k), k).toBe(true);
  });

  it("leaves out a shut drawer's box, and the inside of a door and a drawer front", () => {
    for (const id of ["drawer_left", "drawer_right", "drawer_back", "drawer_bottom"]) expect(of(id), id).toEqual([]);
    expect(of("door")).toEqual(["bottom", "front", "left", "right", "top"]);
    expect(of("drawer_front")).toEqual(["bottom", "front", "left", "right", "top"]);
  });

  it("leaves out a face against another part or the floor", () => {
    for (const k of ["shelf.left", "shelf.right", "base.bottom", "left.bottom", "left.top", "right.back"]) expect(seen.has(k), k).toBe(false);
  });

  it("counts the underside of a piece that hangs on a wall", () => {
    const d = cabinet({ op: "update_panel", id: "back", tags: ["wall_mounted"] } as unknown as Op);
    expect(exposedFaces(partsOf(d))).toContain("base.bottom");
  });

  it("sees through an opening cut in a panel", () => {
    const window = { id: "window", kind: "cutout", shape: "rect", x: { start: { at: "480" }, size: "320" }, y: { start: { at: "80" }, size: "360" } };
    const d = cabinet({ op: "update_panel", id: "door", cuts: [window] } as unknown as Op);
    expect(exposedFaces(partsOf(cabinet()))).not.toContain("mid.right");
    expect(exposedFaces(partsOf(d))).toContain("mid.right");
  });

  it("sees the back of a small open pigeonhole", () => {
    const box = (id: string, axis: "x" | "y" | "z", at: [number, number, number], size: [number, number, number]) => {
      const spec = (k: 0 | 1 | 2, a: string) => ({ start: { at: String(at[k]) }, ...(a === axis ? {} : { size: String(size[k]) }) });
      return { op: "add_panel", id, name: id, material: "ply", thickness_axis: axis, grain_axis: axis === "x" ? "y" : "x", x: spec(0, "x"), y: spec(1, "y"), z: spec(2, "z") } as unknown as Op;
    };
    const d = applyOps(emptyDesign("Pigeonhole"), [
      { op: "define_material", id: "ply", name: "12 mm ply", kind: "sheet", thickness_mm: 12, grained: true, species: "birch_ply" },
      box("floor", "y", [0, 0, 0], [124, 12, 300]),
      box("roof", "y", [0, 112, 0], [124, 12, 300]),
      box("near", "x", [0, 12, 0], [12, 100, 300]),
      box("far", "x", [112, 12, 0], [12, 100, 300]),
      box("rear", "z", [0, 0, -12], [124, 124, 12]),
    ]);
    expect(exposedFaces(partsOf(d))).toContain("rear.front");
  });

  it("finds none in an empty design", () => {
    expect(exposedFaces([])).toEqual([]);
  });
});

describe("a finish over them", () => {
  it("runs one fade over the whole piece, on the exposed surfaces alone", () => {
    const d = cabinet(put({ fade: fade("left") }));
    expect(facesIn(d, "fade:piece:left:")).toEqual([...exposedFaces(partsOf(d))].sort());
  });

  it("keeps off what's left out: a side, a part or one face", () => {
    const d = cabinet(put({ fade: fade("left"), except: ["facing:back", "door", "top.front"] }));
    const on = facesIn(d, "fade:");
    expect(on.filter((k) => k.endsWith(".back") || k.startsWith("door.") || k === "top.front")).toEqual([]);
    expect(on).toContain("top.top");
  });

  it("leaves nothing of the old fade when it's turned", () => {
    const d = cabinet({ op: "set_finish", targets: ["material:ply"], fade: fade("bottom") } as Op, put({ fade: fade("left"), except: ["top"] }));
    expect(JSON.stringify(d.finishes)).not.toContain(":bottom:");
    expect(facesIn(d, "fade:").some((k) => k.startsWith("top."))).toBe(false);
  });

  it("gives a surface taken off its material's finish back, or bare timber", () => {
    const oiled = cabinet({ op: "set_finish", targets: ["material:ply"], finish: "natur" }, put({ fade: fade("left") }), put({ fade: fade("left"), except: ["top.top"] }));
    const top = partsOf(oiled).find((p) => p.id === "top")!;
    expect(finishOn(oiled, top, "top")).toBe("satin_wood_oil/natur");
    const same = cabinet({ op: "set_finish", targets: ["material:ply"], finish: "natur" }, put({ finish: "natur", except: ["top.top"] }));
    expect(finishOn(same, top, "top")).toBeUndefined();
    expect(finishOn(same, top, "front")).toBe("satin_wood_oil/natur");
  });

  it("keeps a colour of its own on a surface left out", () => {
    const d = cabinet({ op: "set_finish", targets: ["door.front"], finish: "delft" }, put({ fade: fade("left"), except: ["door.front"] }));
    expect(d.finishes!["door.front"]).toBe("satin_wood_oil/delft");
  });

  it("makes no change the second time, and null takes it off", () => {
    const once = cabinet(put({ fade: fade("left"), except: ["facing:back"] }));
    expect(applyOps(once, [put({ fade: fade("left"), except: ["facing:back"] })]).finishes).toEqual(once.finishes);
    expect(applyOps(once, [put({ finish: null })]).finishes).toBeUndefined();
  });

  it("reads back what it covers, what's off and what was added", () => {
    const d = cabinet({ op: "set_finish", targets: [EXPOSED, "drawer_left.right"], fade: fade("left"), except: ["top.top"] } as Op);
    const parts = partsOf(d);
    const c = coverOf(d, parts, exposedFaces(parts))!;
    expect(c.finish).toMatch(/^fade:piece:left:/);
    expect([c.off, c.extra]).toEqual([["top.top"], ["drawer_left.right"]]);
    // A colour on a material, or on a few faces, isn't one put over the exposed surfaces.
    const plain = cabinet({ op: "set_finish", targets: ["material:ply", "door.front"], finish: "natur" });
    expect(coverOf(plain, partsOf(plain), exposedFaces(partsOf(plain)))).toBeNull();
  });

  it("tells an array's copies apart", () => {
    const d = applyOps(emptyDesign("Console"), [...recordConsoleOps(), put({ fade: fade("right"), except: ["false_front#1.front", "false_front#3"] })]);
    const on = facesIn(d, "fade:");
    expect(on).toContain("false_front#2.front");
    expect(on).not.toContain("false_front.front");
    expect(on.some((k) => k.startsWith("false_front#3."))).toBe(false);
  });

  it("follows a part that gains or loses its copies", () => {
    const row = (count: string) => ({ op: "set_array", id: "row", parts: ["board"], axis: "x", count, pitch: "200" }) as unknown as Op;
    const span = (size: string) => ({ start: { at: "0" }, size });
    const one = applyOps(emptyDesign("Boards"), [
      { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 20, grained: true, species: "white_oak" },
      { op: "add_panel", id: "board", name: "Board", material: "oak", thickness_axis: "z", grain_axis: "y", x: span("100"), y: span("400"), z: { start: { at: "0" } } },
      put({ finish: "natur" }),
    ]);
    const three = applyOps(one, [row("3")]);
    expect(applyOps(three, [put({ finish: null })]).finishes).toBeUndefined();
    const back = applyOps(three, [put({ finish: "natur" }), { op: "delete_array", id: "row" }, put({ finish: "delft" })]);
    expect(finishOn(back, partsOf(back)[0]!, "top")).toBe("satin_wood_oil/delft");
    expect(coverOf(back, partsOf(back), exposedFaces(partsOf(back)))!.finish).toBe("satin_wood_oil/delft");
  });

  it("takes a hidden surface off again, and stays known with most surfaces off", () => {
    const added = cabinet({ op: "set_finish", targets: [EXPOSED, "drawer_left.right"], finish: "natur" });
    const less = applyOps(added, [put({ finish: "natur", except: ["drawer_left.right", "facing:top", "facing:front", "facing:left", "facing:right"] })]);
    const parts = partsOf(less);
    expect(coverOf(less, parts, exposedFaces(parts))).toBeNull();
    const c = coverOf(less, parts, exposedFaces(parts), "satin_wood_oil/natur")!;
    expect(c.on.length).toBeGreaterThan(0);
    expect(c.extra).toEqual([]);
  });

  it("refuses what it can't leave out, and says why", () => {
    expect(() => cabinet(put({ finish: "natur", except: ["attic"] }))).toThrow(/no part "attic" to leave out/);
    expect(() => cabinet(put({ finish: "natur", except: ["facing:up"] }))).toThrow(/must face one of/);
    expect(() => cabinet(put({ finish: "natur", except: ["material:ply"] }))).toThrow(/can't be left out/);
    expect(() => applyOps(emptyDesign("Empty"), [put({ finish: "natur" })])).toThrow(/no parts to finish yet/);
    expect(() => cabinet({ op: "set_finish", targets: ["top"], finish: "natur", except: ["door"] })).toThrow(/except only goes with/);
    expect(() => cabinet({ op: "set_finish", targets: [EXPOSED, "material:ply"], finish: "natur" })).toThrow(/Only single faces/);
    expect(() => cabinet(put({ finish: "natur", except: Array.from({ length: 2001 }, (_, i) => `x${i}`) }))).toThrow(/the most is 2000/);
  });
});
