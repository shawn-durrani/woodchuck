// Issue #127: a bevel along a part's edge. An invented 600 × 200 × 18 drawer
// front has a 12 × 12 finger pull cut behind its top edge, which leaves 6 mm
// square at the front. Its numbers are pinned here in the shape, the cut
// list, the drawings, the pictures and the checks.

import { describe, expect, it } from "vitest";
import {
  applyOp,
  applyOps,
  cutLayout,
  cutList,
  derive,
  diffDesigns,
  emptyDesign,
  explainPart,
  faceAreas,
  OpError,
  partFaces,
  partSheetTexts,
  runChecks,
  shapeSig,
  solidOf,
  workshopDrawings,
  AXES,
  AXIS_FACES,
  AXIS_INDEX,
  FACE_AXIS,
  FACE_IS_MAX,
  type Axis,
  type Design,
  type Op,
  type Vec3,
} from "../src/index.js";

const ply: Op = { op: "define_material", id: "ply18", name: "18 mm birch ply", kind: "sheet", thickness_mm: 18, grained: true };
/** The front stands on the floor, its back at z 0 and its front at z 18. */
const front: Op = {
  op: "add_panel",
  id: "front",
  name: "Drawer front",
  material: "ply18",
  thickness_axis: "z",
  grain_axis: "x",
  x: { start: { at: "0" }, size: "600" },
  y: { start: { at: "0" }, size: "200" },
  z: { start: { at: "0" } },
};
type BevelOp = Extract<Op, { op: "set_edge_bevel" }>;
const bevel = (over: Partial<BevelOp> = {}): BevelOp => ({ op: "set_edge_bevel", id: "front", cut: "pull", edge: "top", side: "back", across: "12", down: "12", ...over });
const design = (...more: Op[]): Design => applyOps(emptyDesign("Bevel"), [ply, front, ...more]);
const TEXT = "bevel along the top edge, 12 mm across the thickness and 12 mm down the back face, 45°, leaving 6 mm square at the front";

const problems = (d: Design) => runChecks(d, derive(d)).issues.map((i) => `${i.severity} ${i.code}: ${i.message}`);
const refused = (d: Design, op: Op): string => {
  try {
    applyOp(d, op);
  } catch (e) {
    expect(e).toBeInstanceOf(OpError);
    return (e as Error).message;
  }
  return "taken";
};
const round = (loops: Vec3[][]) => loops.map((l) => l.map((q) => q.map((v) => Math.round(v * 1e4) / 1e4)));

describe("a finger pull behind a front's top edge", () => {
  const d = design(bevel());
  const r = derive(d);
  const p = r.byId.get("front")!;

  it("leaves the blank, the outline and the cut size alone", () => {
    const plain = derive(design()).byId.get("front")!;
    expect([p.nominal, p.box, p.cut, p.finished]).toEqual([plain.nominal, plain.box, plain.cut, plain.finished]);
    expect(p.profile!.outline_mm).toEqual([
      [0, 0],
      [600, 0],
      [600, 200],
      [0, 200],
    ]);
    expect(p.profile!.holes).toEqual([]);
    expect(problems(d)).toEqual([]);
  });

  it("takes 12 mm across and 12 mm down, leaving 6 mm square at 45°", () => {
    expect(p.profile!.bevels).toEqual([{ id: "pull", edge: "top", side: "back", across_mm: 12, down_mm: 12, left_mm: 6, angle_deg: 45 }]);
    expect(p.profile!.cuts).toEqual([{ id: "pull", kind: "bevel", run_mm: 600, angle_deg: 45, text: TEXT, trace: "across 12; down 12" }]);
  });

  it("is one sloped face, from the square edge down to the back", () => {
    const s = solidOf(p)!;
    expect(s.facets).toHaveLength(1);
    const f = s.facets[0]!;
    expect(f.face).toBe("top");
    expect(f.normal.map((n) => Math.round(n * 1e6) / 1e6)).toEqual([0, 0.707107, -0.707107]);
    // The back is z 0, so the slope runs from z 12 at the top to z 0, 12 mm down.
    expect(new Set(round(f.loops)[0]!.map(String))).toEqual(new Set(["0,188,0", "600,188,0", "600,200,12", "0,200,12"]));
    const top = s.walls.find((w) => w.face === "top")!;
    expect(new Set(round([top.corners])[0]!.map(String))).toEqual(new Set(["0,200,12", "600,200,12", "600,200,18", "0,200,18"]));
    // Each end shows the true profile, five corners round.
    const end = s.walls.find((w) => w.face === "right")!;
    expect(new Set(round([end.corners])[0]!.map(String))).toEqual(new Set(["600,0,0", "600,188,0", "600,200,12", "600,200,18", "600,0,18"]));
    expect(s.caps.map((c) => [c.face, Math.max(...c.loops[0]!.map((q) => q[1]))])).toEqual([
      ["back", 188],
      ["front", 200],
    ]);
  });

  it("counts its slope in the top edge's area, for the finish", () => {
    const a = faceAreas(p);
    expect(a.front).toBeCloseTo(600 * 200, 4);
    expect(a.back).toBeCloseTo(600 * 188, 4);
    expect(a.top).toBeCloseTo(600 * 6 + 600 * Math.hypot(12, 12), 4);
    expect(a.left).toBeCloseTo(200 * 18 - 72, 4);
  });

  it("reads the same on the cut list, the part's working and the change list", () => {
    const [row] = cutList(d, r).rows;
    expect(row!.shape).toEqual([TEXT]);
    expect([row!.length_mm, row!.width_mm, row!.thickness_mm]).toEqual([600, 200, 18]);
    expect(JSON.stringify(explainPart(r, "front"))).toContain(TEXT);
    expect(diffDesigns(design(), d)).toEqual(["Added cut pull (bevel) on front"]);
    // The cutting layout has no shape to draw inside the blank.
    expect(JSON.stringify(cutLayout(d, cutList(d, r)))).toBe(JSON.stringify(cutLayout(design(), cutList(design(), derive(design())))));
  });

  it("follows an expression, and changes the shape's key when a size does", () => {
    const by = (expr: string) => derive(applyOps(emptyDesign("Bevel"), [{ op: "set_param", name: "pull", expr, unit: "mm" }, ply, front, bevel({ across: "pull", down: "pull * 2" })])).byId.get("front")!;
    expect(by("8").profile!.bevels![0]).toMatchObject({ across_mm: 8, down_mm: 16, left_mm: 10 });
    expect(by("8").profile!.cuts[0]!.text).toContain("16 mm down the back face, 63.4° off square, leaving 10 mm square at the front");
    expect(shapeSig(by("8"))).not.toBe(shapeSig(by("9")));
  });
});

describe("the pictures and drawings of a bevel", () => {
  const d = design(bevel());
  const r = derive(d);

  it("show the slope from behind and above, and not from the front", () => {
    const p = r.byId.get("front")!;
    const lights = (v: "front" | "back" | "top") => partFaces(v, p).map((f) => f.face);
    expect(lights("front")).toEqual(["front"]);
    expect(lights("back")).toEqual(["top", "back"]);
    expect(lights("top")).toEqual(["top", "top"]);
    // Leaning halfway between up and back, the slope is lit between the two.
    const [slope] = partFaces("back", p);
    const [flat] = partFaces("back", r.byId.get("front")!).slice(-1);
    expect(slope!.light).not.toBe(flat!.light);
  });

  it("draw its true profile full size with both sizes, the angle and the square edge", () => {
    const sheet = workshopDrawings(d, r).find((s) => s.kind === "part")!;
    const own = sheet.dims.filter((x) => x.view === "bevel on the top edge");
    expect(own).toEqual([
      { view: "bevel on the top edge", along: "thickness", kind: "chain", values_mm: [6, 12], scale: 1 },
      { view: "bevel on the top edge", along: "back face", kind: "bevel", values_mm: [12], angle_deg: 45, scale: 1 },
    ]);
    const words = sheet.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(words).toContain("Bevel on the top edge, 1:1");
    expect(words).toContain("Off the back face, 45°");
    expect(words).toContain("6 left square at the front");
    // The end view is the five-sided profile, not a rectangle.
    expect(sheet.marks.filter((m) => m.kind === "shape" && m.points_mm.length === 5)).toHaveLength(1);
    // Seen from the front, the line 12 mm down the back is out of sight.
    expect(sheet.marks.some((m) => m.kind === "line" && m.dashed)).toBe(true);
    // Both marks keep to the sheet's own overall sizes.
    expect(sheet.dims.filter((x) => x.kind === "overall").map((x) => x.values_mm[0])).toEqual([600, 200, 18]);
  });

  it("say it in words, measured from the whole bottom edge", () => {
    const [words] = partSheetTexts(d, r);
    expect(words!.notes).toEqual(["Top edge bevelled 12 across the thickness and 12 down the back face, 45°, leaving 6 square at the front."]);
    expect(words!.reference).toBe("Face side: the front face. Face edge: the bottom edge.");
    const both = design(bevel(), bevel({ cut: "under", edge: "bottom" }));
    expect(partSheetTexts(both, derive(both))[0]!.reference).toBe("Face side: the front face. Face edge: the top edge.");
  });

  it("stay beside the views when a Domino's setup is in the notes", () => {
    const side: Op = { op: "add_panel", id: "side", name: "Drawer side", material: "ply18", thickness_axis: "x", grain_axis: "z", x: { start: { at: "0" } }, y: { start: { at: "0" }, size: "180" }, z: { end: { face: "front.back" }, size: "300" } };
    const withSide = design(bevel(), side, { op: "add_joint", id: "corner", type: "domino", host: "front", guest: "side" } as Op);
    const sheet = workshopDrawings(withSide, derive(withSide)).find((s) => s.kind === "part")!;
    const words = sheet.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(words).toContain("Bevel on the top edge, 1:1");
    // There's no room for the mortises' details as well, so the sheet keeps its notes, and one number covers both mortises.
    expect(words.filter((w) => w === "1")).toHaveLength(3);
    expect(words.join(" ")).toContain("2 × Domino mortise");
  });

  it("count on the cut list's sheet", () => {
    const sheet = workshopDrawings(d, r).find((s) => s.kind === "cut list")!;
    expect(sheet.marks.some((m) => m.kind === "text" && m.text === "bevel")).toBe(true);
  });
});

describe("every way a part can lie", () => {
  const at = { x: "600", y: "200", z: "300" };
  const cases = AXES.flatMap((t) => AXES.filter((a) => a !== t).flatMap((e) => AXIS_FACES[e].flatMap((edge) => AXIS_FACES[t].map((side) => [t, edge, side] as const))));

  it.each(cases)("thick along %s, the %s edge bevels off the %s face", (t, edge, side) => {
    const grain = AXES.find((a) => a !== t)!;
    const span = (a: Axis) => (a === t ? { start: { at: "50" } } : { start: { at: "50" }, size: at[a] });
    const d = applyOps(emptyDesign("Axes"), [
      ply,
      { op: "add_panel", id: "p", name: "Panel", material: "ply18", thickness_axis: t, grain_axis: grain, x: span("x"), y: span("y"), z: span("z"), tags: ["wall_mounted"] },
      { op: "set_edge_bevel", id: "p", cut: "b", edge, side, across: "10", down: "25" },
    ]);
    const p = derive(d).byId.get("p")!;
    expect(problems(d)).toEqual([]);
    const s = solidOf(p)!;
    expect(s.facets).toHaveLength(1);
    const f = s.facets[0]!;
    const [ie, it] = [AXIS_INDEX[FACE_AXIS[edge]], AXIS_INDEX[t]];
    const faceAt = (x: typeof edge) => (FACE_IS_MAX[x] ? p.nominal.max : p.nominal.min)[AXIS_INDEX[FACE_AXIS[x]]];
    const out = (x: typeof edge) => (FACE_IS_MAX[x] ? 1 : -1);
    // Two corners on the edge, 10 in from the side, and two on the side, 25 in from the edge.
    const places = f.loops[0]!.map((q) => [Math.round((faceAt(edge) - q[ie]!) * out(edge) * 1e4) / 1e4 + 0, Math.round((faceAt(side) - q[it]!) * out(side) * 1e4) / 1e4 + 0].join());
    expect([...places].sort()).toEqual(["0,10", "0,10", "25,0", "25,0"]);
    // It looks out of both faces, and squarely off neither.
    const l = Math.hypot(10, 25);
    expect(f.normal[ie]! * out(edge)).toBeCloseTo(10 / l, 9);
    expect(f.normal[it]! * out(side)).toBeCloseTo(25 / l, 9);
    expect(f.face).toBe(edge);
    expect(p.profile!.cuts[0]!.text).toContain("68.2° off square, leaving 8 mm square");
    // Its sheet draws whichever way the part lies.
    expect(workshopDrawings(d, derive(d)).find((x) => x.kind === "part")!.dims.some((x) => x.kind === "bevel" && x.values_mm[0] === 25)).toBe(true);
  });
});

describe("bevels that meet", () => {
  const solid = (...ops: Op[]) => solidOf(derive(design(...ops)).byId.get("front")!)!;

  it("mitre where two on one face share a corner", () => {
    const s = solid(bevel(), bevel({ cut: "end", edge: "left" }));
    expect(problems(design(bevel(), bevel({ cut: "end", edge: "left" })))).toEqual([]);
    expect(s.facets).toHaveLength(2);
    // Both run to the corner, 12 across at (0, 200), and to where their lines cross on the back.
    for (const f of s.facets) {
      const at = round(f.loops)[0]!.map(String);
      expect(at).toContain("0,200,12");
      expect(at).toContain("12,188,0");
    }
  });

  it("sit on both faces of one edge while 1 mm stays between them", () => {
    const both = design(bevel({ across: "8" }), bevel({ cut: "fore", side: "front", across: "9", down: "5" }));
    expect(problems(both)).toEqual([]);
    expect(derive(both).byId.get("front")!.profile!.bevels).toHaveLength(2);
    expect(problems(design(bevel({ across: "8" }), bevel({ cut: "fore", side: "front", across: "9.5", down: "5" })))).toEqual([
      "error cut_error: Cut fore on front: it meets bevel pull at the top edge. Coming from opposite faces they take 8 and 9.5 mm of the 18 mm thickness, and at least 1 mm has to stay between them",
    ]);
  });

  it("are refused where they'd cross at a corner or over the face", () => {
    expect(problems(design(bevel(), bevel({ cut: "end", edge: "left", side: "front" })))).toEqual([
      "error cut_error: Cut end on front: it meets bevel pull at the corner between the top edge and the left end. Coming from opposite faces they take 12 and 12 mm of the 18 mm thickness, and at least 1 mm has to stay between them",
    ]);
    expect(problems(design(bevel({ down: "120" }), bevel({ cut: "low", edge: "bottom", down: "80" })))).toEqual([
      "error cut_error: Cut low on front: it meets bevel pull on the back face. They reach 120 and 80 mm over it from its two edges, and the part is 200 mm there",
    ]);
    expect(problems(design(bevel(), bevel({ cut: "again", across: "3" })))).toEqual([
      "error cut_error: Cut again on front: bevel pull already takes the corner between the top edge and the back face. Change that one, or delete it",
    ]);
  });
});

describe("a bevel with other cuts", () => {
  it("runs past a notch and a hole, cutting only the wood that's there", () => {
    const d = design(bevel({ down: "30" }), { op: "set_cutout", id: "front", cut: "grip", shape: "rect", x: { start: { at: "250" }, size: "100" }, y: { start: { at: "170" }, end: { at: "210" } } });
    expect(problems(d)).toEqual([]);
    const s = solidOf(derive(d).byId.get("front")!)!;
    // The notch goes as deep as the bevel, so its slope is in two pieces.
    expect(s.facets.map((f) => [Math.min(...f.loops[0]!.map((q) => q[0])), Math.max(...f.loops[0]!.map((q) => q[0]))])).toEqual([
      [0, 250],
      [350, 600],
    ]);
  });

  it("warns that it doesn't follow a corner cut off the same edge", () => {
    const corner: Op = { op: "set_edge_cut", id: "front", cut: "corner", edge: "top", start: { at: "200" }, start_along: { at: "560" }, end: { at: "160" } };
    expect(problems(design(corner, bevel()))).toEqual([
      "warning bevel_meets_cut: Cut pull on front: cut corner takes part of the top edge away. The bevel runs straight along the blank's own edge and doesn't turn to follow that cut, so check the 3D view shows the shape you mean",
    ]);
  });

  it("is refused on an edge a slope made", () => {
    const slope: Op = { op: "set_edge_cut", id: "front", cut: "slope", edge: "top", start: { at: "190" }, end: { at: "150" } };
    const d = design(slope, bevel());
    expect(problems(d)).toEqual([
      "error cut_error: Cut pull on front: cut slope leaves none of the blank's top edge, and Woodchuck can't bevel an edge another cut made. Bevel an edge that's still the blank's own, or take the other cut off",
    ]);
    expect(derive(d).byId.get("front")!.profile!.bevels).toBeUndefined();
  });
});

describe("sizes that don't fit", () => {
  it.each([
    [{ across: "0" }, "its across works out to 0 mm. It needs to be more than nothing"],
    [{ down: "-3" }, "its down works out to -3 mm. It needs to be more than nothing"],
    [{ across: "17.5" }, "it goes 17.5 mm across the 18 mm thickness. Leave at least 1 mm of square edge, so 17 mm or less"],
    [{ down: "200" }, "it reaches 200 mm over the back face, and the part is only 200 mm there. It has to stop short of the far edge"],
  ])("%o is a problem, and the part stays its blank", (over, why) => {
    const d = design(bevel(over));
    expect(problems(d)).toEqual([`error cut_error: Cut pull on front: ${why}`]);
    expect(derive(d).byId.get("front")!.profile).toBeUndefined();
    expect(cutList(d, derive(d)).rows[0]!.shape).toBeUndefined();
  });
  it("takes 17 mm across, which leaves the least square edge", () => {
    expect(problems(design(bevel({ across: "17" })))).toEqual([]);
  });
});

describe("the bevel operation", () => {
  const d = design();
  it("refuses what isn't a bevel", () => {
    expect(refused(d, bevel({ edge: "front" }))).toBe("front cut pull can't run along the front face, which is a broad face of front. Pick one of its edges: left, right, bottom, top");
    expect(refused(d, bevel({ side: "left" }))).toBe("front cut pull can't come off the left side, which is an edge of front. Its side is a broad face: back or front");
    expect(refused(d, { ...bevel(), across: undefined } as unknown as Op)).toMatch(/^front cut pull needs across and down/);
    expect(refused(d, { ...bevel(), angle: "45" } as unknown as Op)).toBe("angle isn't a field of a bevel. Its fields: edge, side, across, down, note");
    expect(refused(d, bevel({ across: "nothing_here" }))).toContain("nothing_here");
    expect(refused(d, bevel({ id: "gone" }))).toBe('There\'s no panel "gone"');
  });
  it("replaces its own cut, keeps its id from another kind, and comes off", () => {
    const one = applyOp(d, bevel());
    expect(applyOp(one, bevel())).toEqual(one);
    expect(applyOp(one, bevel({ across: "9" })).parts[0]!.cuts).toHaveLength(1);
    expect(refused(one, { op: "set_edge_cut", id: "front", cut: "pull", edge: "top", start: { at: "190" }, end: { at: "150" } })).toBe(
      "front already has a bevel called pull. Change it with set_edge_bevel, or delete_cut it first",
    );
    expect(applyOp(one, { op: "delete_cut", id: "front", cut: "pull" })).toEqual(d);
  });
  it("isn't stranded when the part turns over its thickness", () => {
    const turned: Op = { op: "update_panel", id: "front", thickness_axis: "y", y: { start: { at: "0" } }, z: { start: { at: "0" }, size: "200" } };
    expect(refused(design(bevel()), turned)).toContain("would strand cut pull, which comes off its back face");
  });
  it("counts as using a parameter", () => {
    const own = applyOps(emptyDesign("Bevel"), [{ op: "set_param", name: "pull", expr: "12", unit: "mm" }, ply, front, bevel({ across: "pull" })]);
    expect(refused(own, { op: "delete_param", name: "pull" })).toContain("cut pull on front");
  });
});

describe("copies and grouping", () => {
  it("repeats on every copy of an array", () => {
    const d = design(bevel(), { op: "set_array", id: "fronts", parts: ["front"], axis: "y", count: "3", pitch: "210" });
    const r = derive(d);
    for (const id of ["front", "front#2", "front#3"]) expect(r.byId.get(id)!.profile!.bevels).toHaveLength(1);
    const third = solidOf(r.byId.get("front#3")!)!.facets[0]!;
    expect(Math.max(...third.loops[0]!.map((q) => q[1]))).toBe(620);
    expect(cutList(d, r).rows.map((x) => [x.qty, x.shape])).toEqual([[3, [TEXT]]]);
  });

  it("keeps a bevelled front off a plain one's row, and off a mirrored one's", () => {
    const twin = (id: string): Op => ({ ...front, id, z: { start: { at: id === "plain" ? "100" : "200" } } }) as Op;
    const d = design(bevel(), twin("plain"), twin("turned"), bevel({ id: "turned", side: "front" }));
    expect(cutList(d, derive(d)).rows.map((x) => x.parts)).toEqual([["front"], ["plain"], ["turned"]]);
  });
});

describe("a bevel where parts meet", () => {
  /** A side runs back from the front's back face, near its left end, this high. */
  const side = (height: string): Op => ({
    op: "add_panel",
    id: "side",
    name: "Drawer side",
    material: "ply18",
    thickness_axis: "x",
    grain_axis: "z",
    x: { start: { at: "0" } },
    y: { start: { at: "0" }, size: height },
    z: { end: { face: "front.back" }, size: "300" },
  });
  const join = (type: string): Op => ({ op: "add_joint", id: "corner", type, host: "front", guest: "side" }) as Op;

  it("says nothing when the joint sits clear of it", () => {
    for (const type of ["butt", "screws", "dado"]) expect(problems(design(bevel(), side("180"), join(type))).filter((x) => x.includes("bevel"))).toEqual([]);
  });

  it("warns when it takes wood from where they meet, and places the joint as before", () => {
    const d = design(bevel(), side("195"), join("butt"));
    expect(problems(d)).toEqual([
      "warning bevel_joint: Cut pull on front: the bevel takes wood from joint corner: where side meets it. The joint is worked out and drawn as if the bevel weren't there, so move it clear or make the bevel smaller if it needs that wood",
    ]);
    const plain = derive(design(side("195"), join("butt")));
    expect(derive(d).joints).toEqual(plain.joints);
  });

  it("names a housing it runs into", () => {
    expect(problems(design(bevel(), side("195"), join("dado"))).join()).toContain("takes wood from joint corner: where side meets it and the dado.");
  });

  it("counts the fasteners it cuts into", () => {
    // A rail along the top of the back, 12 mm deep where the slope is.
    const rail: Op = { op: "add_panel", id: "rail", name: "Rail", material: "ply18", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { end: { face: "front.top" } }, z: { end: { face: "front.back" }, size: "80" } };
    const d = design(bevel(), rail, { op: "add_joint", id: "fix", type: "screws", host: "front", guest: "rail", count: 3 } as Op);
    expect(problems(d).filter((x) => x.includes("bevel_joint"))).toEqual([
      "warning bevel_joint: Cut pull on front: the bevel takes wood from joint fix: where rail meets it and 3 of its 3 fasteners. The joint is worked out and drawn as if the bevel weren't there, so move it clear or make the bevel smaller if it needs that wood",
    ]);
  });

  it("is an error when all the wood where they meet is gone", () => {
    const strip: Op = { op: "add_panel", id: "strip", name: "Strip", material: "ply18", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { end: { face: "front.top" } }, z: { end: { face: "front.back" }, size: "80" } };
    const d = design(bevel({ down: "30" }), strip, { op: "add_joint", id: "fix", type: "butt", host: "front", guest: "strip" } as Op);
    expect(problems(d).filter((x) => x.includes("bevel_joint"))).toEqual([
      "error bevel_joint: Cut pull on front: the bevel takes all the wood where strip meets it, so joint fix has nothing to hold there. Move the joint clear of it, or make the bevel smaller",
    ]);
  });

  it("warns on a guest whose own end is housed, since the bevel runs out through it", () => {
    const d = design(side("150"), join("dado"), bevel({ id: "side", side: "right" }));
    expect(problems(d).join()).toContain("Cut pull on side: the bevel takes wood from joint corner: where front meets it");
    expect(derive(d).byId.get("side")!.profile!.bevels).toHaveLength(1);
  });

  it("is refused on the end that goes into the housing", () => {
    const d = design(side("150"), join("dado"), bevel({ id: "side", edge: "front", side: "right" }));
    expect(problems(d)).toEqual([
      "error cut_error: Cut pull on side: its front edge goes into front in joint corner, and Woodchuck can't bevel an edge that sits in a housing. Bevel another edge, or change the joint",
    ]);
    expect(derive(d).byId.get("side")!.profile).toBeUndefined();
  });
});

describe("the checks and a bevel's missing wood", () => {
  const bar = (z: string, size = "4"): Op => ({
    op: "add_panel",
    id: "bar",
    name: "Bar",
    material: "ply18",
    thickness_axis: "y",
    grain_axis: "x",
    x: { start: { at: "0" }, size: "600" },
    y: { start: { at: "196" } },
    z: { start: { at: z }, size },
    tags: ["wall_mounted"],
  });

  it("find no overlap where the bevel took the wood, and one where it didn't", () => {
    // At 196 up, the slope has taken everything behind z 8.
    expect(problems(design(bevel(), bar("0"))).filter((x) => x.includes("overlap"))).toEqual([]);
    expect(problems(design(bevel(), bar("4"))).filter((x) => x.includes("overlap"))).toEqual([]);
    expect(problems(design(bevel(), bar("6"))).join()).toContain("front and bar overlap by up to");
    expect(problems(design(bar("4"))).join()).toContain("front and bar overlap by");
  });

  it("don't count a part resting on wood that's gone as held up", () => {
    // It sits on the front's top edge, over the slope alone.
    const lid = (z: string): Op => ({ op: "add_panel", id: "lid", name: "Lid", material: "ply18", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { start: { face: "front.top" } }, z: { start: { at: z }, size: "10" } });
    expect(problems(design(bevel(), lid("0")))).toEqual(["warning floating: Nothing holds up lid. Join it to the rest with a joint or hardware, or tag a part wall_mounted"]);
    expect(problems(design(bevel(), lid("5")))).toEqual([]);
  });
});

describe("designs from before bevels", () => {
  it("keep profiles with no bevel in them as they were", () => {
    const d = design({ op: "set_cutout", id: "front", cut: "hole", shape: "circle", centre: { x: { at: "300" }, y: { at: "100" } }, diameter: "30" });
    const p = derive(d).byId.get("front")!;
    expect(Object.keys(p.profile!)).toEqual(["u", "v", "outline_mm", "edge_faces", "holes", "extensions", "cuts"]);
    expect(JSON.parse(shapeSig(p))).toHaveLength(4);
    expect(solidOf(p)!.facets).toEqual([]);
  });
});
