// Issue #191: ready to cut stayed green over a part that fits no sheet and
// over slides longer than their drawers. Some warnings hold a design back
// now, and the rest leave it ready. The cabinet is invented for Alex: 400
// deep, with one drawer box 380 deep on a slide each side.

import { describe, expect, it } from "vitest";
import {
  applyOp,
  applyOps,
  BLOCKING_WARNINGS,
  cutLayout,
  cutList,
  derive,
  emptyDesign,
  recordConsoleOps,
  runChecks,
  whyNotReady,
  workshopDrawings,
  type Design,
  type Op,
} from "../src/index.js";

type Range = [number, number];
/** A board from box sizes, its thin way worked out from the smallest. */
const board = (id: string, name: string, x: Range, y: Range, z: Range, grain: "x" | "y" | "z", material = "ply18"): Op => {
  const size = (r: Range) => r[1] - r[0];
  const thin = size(x) <= size(y) && size(x) <= size(z) ? "x" : size(y) <= size(z) ? "y" : "z";
  const span = (r: Range, axis: string) => ({ start: { at: String(r[0]) }, ...(axis === thin ? {} : { size: String(size(r)) }) });
  return { op: "add_panel", id, name, material, thickness_axis: thin, grain_axis: grain, x: span(x, "x"), y: span(y, "y"), z: span(z, "z") } as Op;
};
const screwed = (host: string, guest: string): Op => ({ op: "add_joint", id: `${host}_${guest}`, type: "screws", host, guest }) as Op;
const slide = (id: string, connects: string[], spec: Record<string, number | string>, more: object = {}): Op =>
  ({ op: "set_hardware", id, kind: "drawer_slide", name: "AcmeCo slide", connects, spec, ...more }) as Op;

const wood: Op[] = [
  { op: "define_material", id: "ply18", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true },
  { op: "define_material", id: "ply12", name: "12 mm ply", kind: "sheet", thickness_mm: 12, grained: true },
];
/** The cabinet, its sides `deep` from back to front. */
const cabinet = (deep = 400): Op[] => [
  board("side_l", "Left side", [0, 18], [0, 500], [0, deep], "y"),
  board("side_r", "Right side", [582, 600], [0, 500], [0, deep], "y"),
  board("base", "Bottom", [18, 582], [0, 18], [0, deep], "x"),
  board("lid", "Top", [18, 582], [482, 500], [0, deep], "x"),
  ...["side_l", "side_r"].flatMap((s) => ["base", "lid"].map((g) => screwed(s, g))),
];
/** A drawer box from z = 20, its front and back between its sides. */
const drawer = (deep = 380): Op[] => [
  board("box_l", "Drawer side", [31, 43], [100, 250], [20, 20 + deep], "z", "ply12"),
  board("box_r", "Drawer side", [557, 569], [100, 250], [20, 20 + deep], "z", "ply12"),
  board("box_front", "Drawer front", [43, 557], [100, 250], [8 + deep, 20 + deep], "x", "ply12"),
  board("box_back", "Drawer back", [43, 557], [100, 250], [20, 32], "x", "ply12"),
  ...["box_l", "box_r"].flatMap((s) => ["box_front", "box_back"].map((g) => screwed(s, g))),
];
const pair = (spec: Record<string, number | string>): Op[] => [slide("slide_l", ["side_l", "box_l"], spec), slide("slide_r", ["box_r", "side_r"], spec)];
const build = (...ops: Op[]): Design => applyOps(emptyDesign("Fairhaven cabinet"), [...wood, ...ops]);
const check = (d: Design) => runChecks(d, derive(d));
const misfits = (d: Design) => check(d).issues.filter((i) => i.code === "slide_misfit");
const withSlides = (spec: Record<string, number | string>, box = 380) => build(...cabinet(), ...drawer(box), ...pair(spec));

describe("what holds a design back from ready to cut", () => {
  it("lists the blocking warnings", () => {
    expect(Object.keys(BLOCKING_WARNINGS)).toEqual(["unverified_present", "stock_too_small", "slide_misfit"]);
  });

  it("holds back a part that fits no sheet, and one longer than any board", () => {
    const sheet = check(build(board("top", "Top", [0, 2600], [0, 18], [0, 400], "x")));
    expect(sheet).toMatchObject({ errors: 0, warnings: 1, ready_to_cut: false });
    expect(whyNotReady(sheet)).toEqual(["a part fits no sheet or board"]);
    const oak: Op = { op: "define_material", id: "oak", name: "30 mm oak", kind: "solid", thickness_mm: 30, grained: true };
    const long = check(build(oak, board("beam", "Beam", [0, 3700], [0, 30], [0, 90], "x", "oak")));
    expect(long).toMatchObject({ errors: 0, warnings: 1, ready_to_cut: false });
  });

  it("lets a part through that only your own sheet can hold, while there's one for it", () => {
    const own: Op = { op: "set_stock", material: "ply18", owned: [{ length_mm: 2800, width_mm: 600, qty: 1 }] } as Op;
    const top = (id: string, z: number) => board(id, "Top", [0, 2600], [0, 18], [z, z + 400], "x");
    expect(check(build(top("a", 0), own))).toMatchObject({ warnings: 0, ready_to_cut: true });
    const two = check(build(top("a", 0), top("b", 1000), own));
    expect(two.issues.map((i) => i.code)).toEqual(["stock_too_small"]);
    expect(two.ready_to_cut).toBe(false);
  });

  it("keeps your own sheet for the part that fits nothing else", () => {
    const own = { op: "set_stock", material: "ply18", owned: [{ length_mm: 2800, width_mm: 600, qty: 1 }] } as Op;
    const flat = (id: string, long: number, wide: number, z: number) => board(id, id, [0, long], [0, 18], [z, z + wide], "x");
    const d = build(flat("long", 2600, 400, 0), flat("small_a", 1300, 590, 1000), flat("small_b", 1300, 590, 2000), own);
    expect(check(d)).toMatchObject({ warnings: 0, ready_to_cut: true });
    const plan = cutLayout(d, cutList(d, derive(d))).materials[0]!;
    expect(plan.unplaced).toEqual([]);
    expect(plan.stock.find((s) => s.owned)!.parts.map((p) => p.part)).toEqual(["long"]);
  });

  it("holds back a stand-in part, and a design with nothing to cut", () => {
    const d = build(...cabinet(), { op: "add_unverified_box", id: "pull", name: "Pull", min_mm: [200, 0, 500], max_mm: [300, 20, 510], reason: "No tool yet" });
    expect(whyNotReady(check(d))).toEqual(["a stand-in part still needs replacing"]);
    expect(whyNotReady(check(build()))).toEqual(["there's nothing to cut"]);
  });

  it("stays ready with warnings you can read and accept", () => {
    const rule: Op = { op: "set_rule", id: "low", expr: "side_l.top <= 450", severity: "warning", message: "Lower than the sill" };
    const ruled = check(build(...cabinet(), rule));
    expect(ruled.issues.map((i) => i.code)).toEqual(["rule_failed"]);
    expect(ruled.ready_to_cut).toBe(true);
    const loose = check(build(...cabinet(), board("shelf", "Shelf", [100, 300], [200, 218], [0, 300], "x")));
    expect(loose.issues.map((i) => i.code)).toEqual(["floating"]);
    expect(loose.ready_to_cut).toBe(true);
  });

  it("says on the drawings what holds it back", () => {
    const d = build(board("top", "Top", [0, 2600], [0, 18], [0, 400], "x"));
    const r = derive(d);
    const words = JSON.stringify(workshopDrawings(d, r)[0]);
    expect(words).toContain("Not ready to cut yet: a part fits no sheet or board. See the Check tab.");
  });
});

describe("a slide against its drawer and cabinet", () => {
  it("passes a slide that fits both", () => {
    expect(check(withSlides({ length_mm: 350 }))).toMatchObject({ issues: [], ready_to_cut: true });
    expect(misfits(withSlides({ length_mm: 380 }))).toEqual([]);
  });

  it("flags a slide longer than its drawer box, and passes one named a little longer", () => {
    const d = withSlides({ length_mm: 350 }, 300);
    expect(misfits(d).map((i) => [i.severity, i.parts, i.message])).toEqual([
      ["warning", ["box_l"], "AcmeCo slide (slide_l) is 350 mm long, but the drawer box at box_l is 300 mm deep. Use a shorter slide or a deeper drawer. If the maker gives a drawer length for it, record that in its spec as drawer_length_mm"],
      ["warning", ["box_r"], expect.stringContaining("slide_r")],
    ]);
    expect(whyNotReady(check(d))).toEqual(["a drawer slide doesn't fit"]);
    expect(check(d).ready_to_cut).toBe(false);
    expect(misfits(withSlides({ length_mm: 350 }, 340))).toEqual([]);
  });

  it("flags a slide longer than the cabinet side", () => {
    const d = build(...cabinet(340), ...drawer(320), slide("slide_l", ["side_l", "box_l"], { length_mm: 350, drawer_length_mm: 320 }));
    expect(misfits(d).map((i) => i.message)).toEqual(["AcmeCo slide (slide_l) is 350 mm long, but the cabinet is 340 mm deep at side_l. Use a shorter slide or a deeper cabinet"]);
  });

  it("trusts the maker's own figures before the slide's length", () => {
    expect(misfits(withSlides({ length_mm: 420, drawer_length_mm: 380, min_cabinet_depth_mm: 400 }))).toEqual([]);
    expect(misfits(withSlides({ length_mm: 350, drawer_length_mm: 400 })).map((i) => i.message)).toContain(
      "AcmeCo slide (slide_l) takes a drawer 400 mm long by the maker's figures, but the drawer box at box_l is 380 mm deep. Use a shorter slide or a deeper drawer",
    );
    expect(misfits(withSlides({ length_mm: 350, max_drawer_length_mm: 350 }))).toHaveLength(2);
    expect(misfits(withSlides({ length_mm: 350, min_cabinet_depth_mm: 420 })).map((i) => i.parts)).toEqual([["side_l"], ["side_r"]]);
    // A maker's figure it can't read is still the maker's say, so it stays quiet.
    expect(misfits(withSlides({ length_mm: 395, drawer_length_mm: "length less 15" }))).toEqual([]);
  });

  it("holds the box to a plain drawer length both ways, under each name for it", () => {
    for (const name of ["drawer_length_mm", "box_length_mm", "drawer_box_depth_mm"]) {
      expect(misfits(withSlides({ nominal_length_mm: 390, [name]: 380 }))).toEqual([]);
      expect(misfits(withSlides({ nominal_length_mm: 310, [name]: 300 })).map((i) => i.message)).toContain(
        "AcmeCo slide (slide_l) takes a drawer 300 mm long by the maker's figures, but the drawer box at box_l is 380 mm deep. Use a longer slide or a shallower drawer",
      );
      expect(misfits(withSlides({ nominal_length_mm: 400, [name]: 390 }))).toHaveLength(2);
    }
    expect(misfits(withSlides({ length_mm: 300, min_drawer_length_mm: 300 }))).toEqual([]);
    expect(misfits(withSlides({ length_mm: 300, drawer_length_min_mm: 300, drawer_length_max_mm: 340 }))).toHaveLength(2);
  });

  it("isn't put off by other sizes with drawer in their names", () => {
    const other = { drawer_bottom_recess_depth_mm: 13, drawer_extension_length_mm: 360, drawer_front_mounting_depth_mm: 20, max_inside_cabinet_depth_mm: 100, min_cabinet_depth_inset_18_mm: 900 };
    expect(misfits(withSlides({ length_mm: 350, ...other }))).toEqual([]);
    expect(misfits(withSlides({ length_mm: 350, ...other }, 300))).toHaveLength(2);
  });

  it("reads a nominal length, and a length written with its unit", () => {
    const specs: Record<string, number | string>[] = [{ nominal_length_mm: 350 }, { length_mm: "350 mm" }];
    for (const spec of specs) expect(misfits(withSlides(spec, 300))).toHaveLength(2);
  });

  it("doesn't take a divider in the drawer for its side", () => {
    const divider = (name: string) => [board("mid", name, [290, 302], [100, 250], [200, 388], "z", "ply12"), screwed("box_front", "mid")];
    for (const name of ["Drawer divider", "Middle"]) {
      expect(misfits(build(...cabinet(), ...drawer(), ...divider(name), slide("slide_l", ["side_l", "box_l", "mid"], { length_mm: 350 })))).toEqual([]);
    }
  });

  it("stays quiet about a box that isn't joined up yet", () => {
    for (const name of ["Drawer side", "Side"]) {
      const loose = [
        board("box_l", name, [31, 43], [100, 250], [50, 350], "z", "ply12"),
        board("box_r", name, [557, 569], [100, 250], [50, 350], "z", "ply12"),
        board("box_front", "Drawer front", [31, 569], [100, 250], [350, 368], "x"),
        board("box_back", "Drawer back", [31, 569], [100, 250], [32, 50], "x"),
      ];
      expect(misfits(build(...cabinet(), ...loose, slide("slides", ["side_l", "box_l", "box_r", "side_r"], { length_mm: 350 })))).toEqual([]);
      expect(misfits(build(...cabinet(), ...loose, ...pair({ length_mm: 350 })))).toEqual([]);
    }
  });

  it("says nothing when the length, the kind or the sides aren't known", () => {
    const short = [...cabinet(), ...drawer(200)];
    expect(misfits(build(...short, ...pair({ load_kg: 30 })))).toEqual([]);
    expect(misfits(build(...short, ...pair({ length_mm: "about 350" })))).toEqual([]);
    expect(misfits(build(...short, slide("slides", ["base"], { length_mm: 700 })))).toEqual([]);
    expect(misfits(build(...short, slide("slides", ["side_l", "box_front"], { length_mm: 350 })))).toEqual([]);
    expect(misfits(build(...cabinet(), slide("slides", ["side_l", "side_r"], { length_mm: 700 })))).toEqual([]);
  });

  it("checks a pair recorded against the drawer's two sides alone", () => {
    expect(misfits(build(...cabinet(), ...drawer(300), slide("slides", ["box_l", "box_r"], { length_mm: 450 })))).toHaveLength(1);
  });

  it("counts a box front that covers the ends of the sides", () => {
    const housed = [
      board("box_l", "Drawer side", [31, 43], [100, 250], [50, 350], "z", "ply12"),
      board("box_front", "Drawer box front", [31, 569], [100, 250], [350, 368], "x"),
      board("box_back", "Drawer box back", [31, 569], [100, 250], [32, 50], "x"),
      screwed("box_l", "box_front"),
      screwed("box_l", "box_back"),
    ];
    expect(misfits(build(...cabinet(), ...housed, slide("slide_l", ["side_l", "box_l"], { length_mm: 350 })))).toEqual([]);
  });

  it("lets a slide run between the legs of a table", () => {
    const legs = [
      board("leg_b", "Back leg", [0, 18], [0, 500], [0, 60], "y"),
      board("leg_f", "Front leg", [0, 18], [0, 500], [340, 400], "y"),
      board("rail", "Side rail", [0, 18], [300, 400], [60, 340], "z"),
      screwed("leg_b", "rail"),
      screwed("leg_f", "rail"),
    ];
    expect(misfits(build(...legs, ...drawer(), slide("slide_l", ["leg_f", "leg_b", "box_l"], { length_mm: 350 })))).toEqual([]);
  });

  it("finds the record console's slides fit in every drawer, until the box gets too short", () => {
    const d = applyOps(emptyDesign("t"), recordConsoleOps());
    expect(misfits(d)).toEqual([]);
    expect(misfits(applyOp(d, { op: "set_param", name: "top_depth", expr: "450", unit: "mm" }))).toHaveLength(5);
  });
});
