// Issue #128: screws and dowels are placed clear of every other cut, and the
// checks name the ones that still sit badly. The drawer is invented: a box
// front 400 × 120 in 15 mm ply, screwed from inside into an 18 mm front, with
// its 6 mm bottom in a groove 10 mm up and its sides rabbeted into its ends.

import { describe, expect, it } from "vitest";
import {
  applyOp,
  applyOps,
  cutList,
  derive,
  drillingList,
  emptyDesign,
  partSheetTexts,
  runChecks,
  workshopDrawings,
  type Axis,
  type AxisSpec,
  type Design,
  type Op,
  type Vec3,
} from "../src/index.js";

const mat = (t: number): Op => ({ op: "define_material", id: `ply${t}`, name: `${t} mm ply`, kind: "sheet", thickness_mm: t, grained: true });
const stock = [6, 12, 15, 18].map(mat);
const IDX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** A board by its span on each axis, thinnest across `t`, with its length along `g`. */
const board = (id: string, thick: number, t: Axis, g: Axis, spans: Record<Axis, [number, number]>): Op => {
  const spec = (a: Axis): AxisSpec => (a === t ? { start: { at: String(spans[a][0]) } } : { start: { at: String(spans[a][0]) }, end: { at: String(spans[a][1]) } });
  return { op: "add_panel", id, name: id, material: `ply${thick}`, thickness_axis: t, grain_axis: g, x: spec("x"), y: spec("y"), z: spec("z"), tags: ["wall_mounted"] } as Op;
};
const joint = (id: string, type: string, host: string, guest: string, more: object = {}): Op => ({ op: "add_joint", id, type, host, guest, ...more }) as Op;

/** Which way the drawer points: the axis its front moves along, along its length and up its height. */
type Way = { out: Axis; along: Axis; up: Axis; back?: boolean };
const FORWARD: Way = { out: "z", along: "x", up: "y" };

interface Drawer {
  way?: Way;
  bottomUp?: number;
  tall?: number;
  bottom?: 6 | 12;
  screws?: object;
}
function drawer({ way = FORWARD, bottomUp = 10, tall = 120, bottom = 6, screws = { count: 4 } }: Drawer = {}): Op[] {
  const at = (out: [number, number], along: [number, number], up: [number, number]) =>
    ({ [way.out]: way.back ? [-out[1], -out[0]] : out, [way.along]: along, [way.up]: up }) as Record<Axis, [number, number]>;
  return [
    ...stock,
    board("box_front", 15, way.out, way.along, at([0, 15], [0, 400], [0, tall])),
    board("front", 18, way.out, way.along, at([15, 33], [-20, 420], [-10, tall + 30])),
    board("side_l", 15, way.along, way.out, at([-300, 0], [0, 15], [0, tall])),
    board("side_r", 15, way.along, way.out, at([-300, 0], [385, 400], [0, tall])),
    board("bottom", bottom, way.up, way.out, at([-300, 0], [15, 385], [bottomUp, bottomUp + bottom])),
    joint("front_fix", "screws", "box_front", "front", screws),
    joint("side_l_in", "rabbet", "box_front", "side_l", { depth: "5" }),
    joint("side_r_in", "rabbet", "box_front", "side_r", { depth: "5" }),
    joint("bottom_in", "groove", "box_front", "bottom", { depth: "5" }),
    joint("bottom_in_l", "groove", "side_l", "bottom", { depth: "5" }),
    joint("bottom_in_r", "groove", "side_r", "bottom", { depth: "5" }),
  ];
}
const build = (ops: Op[]): Design => applyOps(emptyDesign("Invented drawer"), ops);
const problems = (d: Design) => runChecks(d, derive(d)).issues.map((i) => `${i.severity}: ${i.message}`);
/** A joint's fasteners on two axes, in order along the first. */
const places = (d: Design, id: string, [a, b]: [Axis, Axis] = ["x", "y"]) =>
  derive(d)
    .joints.find((j) => j.id === id)!
    .features.filter((f) => f.kind === "fastener")
    .map((f) => [a, b].map((x) => Math.round(f.from![IDX[x]] * 1e6) / 1e6));

/** Two boards face to face: the host 15 mm and the guest 18 mm, with nothing else about. */
const flat = (w: number, h: number, more: object = {}, type = "screws") =>
  build([
    ...stock,
    board("inner", 15, "z", "x", { x: [0, w], y: [0, h], z: [0, 15] }),
    board("outer", 18, "z", "x", { x: [0, w], y: [0, h], z: [15, 33] }),
    joint("fix", type, "inner", "outer", more),
  ]);

describe("a drawer front screwed on from inside its box", () => {
  const ways: [string, Way][] = [
    ["front to back", FORWARD],
    ["back to front", { ...FORWARD, back: true }],
    ["side to side", { out: "x", along: "z", up: "y" }],
    ["up and down", { out: "y", along: "x", up: "z" }],
    ["up and down, turned over", { out: "y", along: "x", up: "z", back: true }],
  ];
  it.each(ways)("puts four screws near the corners, clear of the groove, facing %s", (_, way) => {
    const d = build(drawer({ way }));
    // 30 mm in from each end and the top edge, and 15 mm over the bottom panel, which tops out at 16.
    expect(places(d, "front_fix", [way.along, way.up])).toEqual([
      [30, 31],
      [30, 90],
      [370, 31],
      [370, 90],
    ]);
    expect(problems(d)).toEqual([]);
    expect(derive(d).joints[0]!.params.length).toBe(30);
  });

  it("moves the whole row when the groove moves", () => {
    // Up at 25 to 31, the lower row goes over it. Up at 40 to 46, going under is nearer.
    expect(places(build(drawer({ bottomUp: 25 })), "front_fix").map((p) => p[1])).toEqual([46, 90, 46, 90]);
    expect(places(build(drawer({ bottomUp: 40 })), "front_fix").map((p) => p[1])).toEqual([25, 90, 25, 90]);
    for (const bottomUp of [10, 25, 40, 60]) expect(problems(build(drawer({ bottomUp })))).toEqual([]);
  });

  it("names the screws when there's nowhere clear to put them", () => {
    // In a box 30 tall, the line can go no higher than 10 mm from the top edge, which is 4 mm over the groove.
    const low = build(drawer({ tall: 30, screws: { count: 2 } }));
    expect(places(low, "front_fix")).toEqual([
      [30, 20],
      [370, 20],
    ]);
    expect(problems(low)).toEqual([
      "warning: Joint front_fix: both screws sit 2 mm from the groove for bottom in box_front, from joint bottom_in, and wood that thin breaks out. Leave at least 6 mm: move the cut or the parts, or change how many screws there are",
    ]);
    const thick = build(drawer({ tall: 30, bottom: 12, bottomUp: 9, screws: { count: 2 } }));
    expect(problems(thick)).toContain(
      "error: Joint front_fix: both screws run into the groove for bottom in box_front, from joint bottom_in. Keep 6 mm of wood between them: move the cut or the parts, or change how many screws there are",
    );
    expect(runChecks(thick, derive(thick)).ready_to_cut).toBe(false);
  });

  it("gives the same positions on the cut list, the drilling list, the part's sheet and the drawings", () => {
    const d = build(drawer());
    const r = derive(d);
    const row = cutList(d, r).rows.find((x) => x.name === "box_front")!;
    expect(row.machining).toContain("4 screw holes, 4 mm, through the back face for front centred at (30,31,0), (30,90,0), (370,31,0), (370,90,0)");
    // The face edge is the top one, so across is measured down from 120.
    const centres = ["30 along, 30 from the face edge", "30 along, 89 from the face edge", "370 along, 30 from the face edge", "370 along, 89 from the face edge"];
    expect(drillingList(d, r)).toEqual([expect.objectContaining({ part: "box_front", with: "front", count: 4, through: true, face: "back face", centres })]);
    const sheet = partSheetTexts(d, r).find((s) => s.name === "box_front")!;
    expect(sheet.notes[0]).toBe(`4 screw holes, 4 mm, through the back face for front. Centres ${centres.join("; ")}.`);
    const drawn = workshopDrawings(d, r, { date: "30 December 2026" }).find((s) => s.title.endsWith("box_front"))!;
    expect(drawn.dims.filter((x) => x.kind === "chain").flatMap((x) => x.values_mm)).toEqual(expect.arrayContaining([30, 59]));
    expect(r.byId.get("box_front")!.machining.find((m) => m.label === "screw holes")!.centres).toEqual([
      [30, 31, 0],
      [30, 90, 0],
      [370, 31, 0],
      [370, 90, 0],
    ]);
  });

  it("comes out the same whatever order the joints are in", () => {
    const ops = drawer();
    const [parts, joints] = [ops.filter((o) => o.op !== "add_joint"), ops.filter((o) => o.op === "add_joint")];
    const extra = [joint("brace_fix", "screws", "side_l", "box_front", { count: 3 }), joint("dowel_fix", "dowels", "side_r", "box_front")];
    const read = (js: Op[]) => {
      const r = derive(build([...parts, ...js]));
      const byId = Object.fromEntries(r.joints.map((j) => [j.id, j.features.filter((f) => f.kind === "fastener")]));
      return [Object.entries(byId).sort(([a], [b]) => (a < b ? -1 : 1)), r.issues.map((i) => i.message).sort()];
    };
    const all = [...joints, ...extra];
    expect(read([...all].reverse())).toEqual(read(all));
    expect(read([...all.slice(4), ...all.slice(0, 4)])).toEqual(read(all));
  });
});

describe("how many screws there are", () => {
  it.each([
    [1, [[200, 60]]],
    [2, [[30, 60], [370, 60]]],
    [3, [[30, 90], [200, 30], [370, 90]]],
    [4, [[30, 30], [30, 90], [370, 30], [370, 90]]],
    [5, [[30, 30], [30, 90], [200, 90], [370, 30], [370, 90]]],
    [6, [[30, 30], [30, 90], [200, 30], [200, 90], [370, 30], [370, 90]]],
  ] as [number, number[][]][])("lays out %i on a 400 × 120 patch", (count, at) => {
    const d = flat(400, 120, { count });
    expect(places(d, "fix")).toEqual(at);
    expect(problems(d)).toEqual([]);
  });

  it("scales the inset down on a small patch, and gives a narrow one a single line along its length", () => {
    expect(places(flat(80, 60, { count: 4 }), "fix")).toEqual([[20, 15], [20, 45], [60, 15], [60, 45]]);
    expect(places(flat(400, 30, { count: 4 }), "fix").map((p) => p.map((v) => Math.round(v!)))).toEqual([[30, 15], [143, 15], [257, 15], [370, 15]]);
    // The line runs along the longer side, whichever way the boards' grain goes.
    expect(places(flat(30, 400), "fix")).toEqual([[15, 30], [15, 370]]);
  });

  it("says when they run into each other", () => {
    expect(problems(flat(60, 30, { count: 20 }))).toEqual(["error: Joint fix: its screws run into each other, with 1.6 mm between their middles and 4 mm holes. Use fewer"]);
  });
});

describe("how long the screws are", () => {
  const withLength = (length: string) => problems(flat(400, 120, { count: 4, length }));

  it("is an error when they come out through the far face", () => {
    expect(withLength("35")).toEqual(["error: Joint fix: the 35 mm screws come out through outer's front face by 2 mm. inner is 15 mm there and outer 18 mm, so use screws of 30 mm or less"]);
    expect(withLength("33")[0]).toMatch(/^error: Joint fix: the 33 mm screws come out through outer's front face\. /);
  });

  it("is a warning when they stop under 3 mm short of it, and clean at 30 mm", () => {
    expect(withLength("32")).toEqual(["warning: Joint fix: the 32 mm screws stop 1 mm short of outer's front face, and the points can show through. inner is 15 mm there and outer 18 mm, so use screws of 30 mm or less"]);
    expect(withLength("30")).toEqual([]);
  });

  it("stops short by itself, and says so when that leaves too little bite", () => {
    const turned = build([
      ...stock,
      board("inner", 15, "z", "x", { x: [0, 400], y: [0, 120], z: [0, 15] }),
      board("outer", 18, "z", "x", { x: [0, 400], y: [0, 120], z: [15, 33] }),
      joint("fix", "screws", "outer", "inner", { count: 4 }),
    ]);
    expect(derive(turned).joints[0]!.params.length).toBe(30);
    expect(problems(turned)).toEqual([
      "warning: fix (screwed joint joining inner to outer): Only 12 mm of each screw reaches the guest. The guest is 15 mm there, so a screw has room for 12 mm at most. Drive them through the guest into the host instead, which is 18 mm",
    ]);
    // A short screw where there's room for more still gets the plain advice.
    expect(withLength("25")[0]).toMatch(/Only 10 mm of each screw reaches the guest\. Aim for 15 mm or more$/);
  });

  it("says when a screw can't reach through a deep host", () => {
    const deep = build([
      ...stock,
      board("shelf", 18, "y", "x", { x: [0, 600], y: [100, 118], z: [0, 300] }),
      board("side", 18, "x", "y", { x: [600, 618], y: [0, 400], z: [0, 300] }),
      joint("fix", "screws", "shelf", "side"),
    ]);
    expect(problems(deep)).toEqual([
      "warning: fix (screwed joint joining side to shelf): The screws are 100 mm and the host is 600 mm deep there, so none of them reaches the guest. Use longer screws, or drive them through the guest into the host",
    ]);
    // The line runs along the shelf's end, not across its 18 mm.
    expect(places(deep, "fix", ["y", "z"])).toEqual([[109, 75], [109, 225]]);
  });
});

/** An upright side with a shelf's end against it, screwed through the side. */
const shelfOps = (more: Op[] = [], fix: object = { count: 2 }, type = "screws"): Op[] => [
  ...stock,
  board("side", 18, "x", "y", { x: [0, 18], y: [0, 400], z: [0, 300] }),
  board("shelf", 18, "y", "x", { x: [18, 500], y: [200, 218], z: [0, 300] }),
  joint("shelf_fix", type, "side", "shelf", fix),
  ...more,
];

describe("a joint into an edge or an end", () => {
  it("keeps its even line", () => {
    const d = build(shelfOps());
    expect(places(d, "shelf_fix", ["y", "z"])).toEqual([[209, 75], [209, 225]]);
    expect(problems(d)).toEqual([]);
  });

  it("slides one along the line when a cut is in its way, and leaves the rest", () => {
    const hole: Op = { op: "set_cutout", id: "side", cut: "cable", shape: "rect", y: { start: { at: "190" }, end: { at: "230" } }, z: { start: { at: "60" }, end: { at: "80" } } };
    const d = build(shelfOps([hole]));
    // The line already spreads over the wood the hole leaves, which puts the first screw 10 mm past it.
    expect(places(d, "shelf_fix", ["y", "z"])).toEqual([[209, 90], [209, 230]]);
    expect(problems(d)).toEqual([]);
    // A groove from 72 to 78 has the first screw in it, so that one moves to 6 mm of wood from it.
    const groove = [board("back", 6, "z", "x", { x: [18, 500], y: [0, 400], z: [72, 78] }), joint("back_in", "groove", "side", "back", { depth: "6" })];
    const g = derive(build(shelfOps(groove)));
    expect(g.joints[0]!.features.map((f) => f.from![2])).toEqual([64, 225]);
  });

  it("goes through the housing that holds the same shelf", () => {
    const d = build(shelfOps([joint("shelf_in", "dado", "side", "shelf", { depth: "6" })]));
    expect(places(d, "shelf_fix", ["y", "z"])).toEqual([[209, 75], [209, 225]]);
    expect(problems(d)).toEqual([]);
  });

  it("warns near an end, and when two joints' screws meet", () => {
    const short = build([
      ...stock,
      board("side", 18, "x", "y", { x: [0, 18], y: [0, 400], z: [0, 300] }),
      board("cleat", 18, "y", "x", { x: [18, 300], y: [200, 218], z: [100, 124] }),
      joint("cleat_fix", "screws", "side", "cleat"),
    ]);
    expect(problems(short)).toEqual(["warning: Joint cleat_fix: 1 of its 2 screws sits 6 mm from cleat's back edge, and can split it. Keep the middle of each 7 mm or more in, with fewer or thinner screws or a bigger part"]);
    // Two shelves at one height on either side of a divider, each screwed through it from the other's side. They miss each other where they can.
    const far = (z: [number, number], count: number) => [board("far", 18, "y", "x", { x: [-400, 0], y: [200, 218], z }), joint("far_fix", "screws", "side", "far", { count })];
    const both = build(shelfOps(far([0, 300], 2)));
    expect(places(both, "far_fix", ["y", "z"])).toEqual([[209, 75], [209, 225]]);
    expect(places(both, "shelf_fix", ["y", "z"])).toEqual([[209, 67], [209, 217]]);
    expect(problems(both)).toEqual([
      "warning: Joint shelf_fix: both screws have no room for their heads on side's left face, because far is in the way. Keep them 15 mm from it, or drive them before far goes on",
      "warning: Joint far_fix: both screws have no room for their heads on side's right face, because shelf is in the way. Keep them 15 mm from it, or drive them before shelf goes on",
    ]);
    const tight = build([
      ...stock,
      board("side", 18, "x", "y", { x: [0, 18], y: [0, 400], z: [0, 300] }),
      board("shelf", 18, "y", "x", { x: [18, 500], y: [200, 218], z: [100, 116] }),
      joint("shelf_fix", "screws", "side", "shelf", { count: 1 }),
      ...far([100, 116], 1),
    ]);
    expect(problems(tight)).toContain("error: Joint far_fix: a screw runs into a screw from joint shelf_fix in side, with 1 mm between their middles. They need 4 mm or more, so change how many one of the joints has, or move a part");
  });
});

describe("cuts in the way of a flat joint", () => {
  it("moves both ends in for a notch, and names a hole it can't miss", () => {
    const notch: Op = { op: "set_cutout", id: "inner", cut: "notch", shape: "rect", x: { start: { at: "-5" }, end: { at: "40" } }, y: { start: { at: "60" }, end: { at: "125" } } };
    const d = applyOp(flat(400, 120, { count: 4 }), notch);
    // The notch runs to 40, and the outer screws keep 6 mm of wood from it at both ends to match.
    expect(places(d, "fix")).toEqual([[48, 30], [48, 90], [352, 30], [352, 90]]);
    expect(problems(d)).toEqual([]);
    const slot: Op = { op: "set_cutout", id: "outer", cut: "slot", shape: "rect", x: { start: { at: "5" }, end: { at: "395" } }, y: { start: { at: "5" }, end: { at: "25" } } };
    const none = applyOp(flat(400, 30, { count: 2 }), slot);
    expect(problems(none).filter((m) => m.includes("cut slot on outer"))).toHaveLength(1);
  });

  it("measures a round hole to its curve", () => {
    const hole: Op = { op: "set_cutout", id: "inner", cut: "pull", shape: "circle", centre: { x: { at: "200" }, y: { at: "60" } }, diameter: "30" };
    const [[x, y]] = places(applyOp(flat(400, 120, { count: 1 }), hole), "fix") as [[number, number]];
    // 15 mm radius, 2 mm of screw and 6 mm of wood.
    expect(Math.hypot(x - 200, y - 60)).toBeCloseTo(23, 1);
  });
});

describe("copies in an array", () => {
  const two: Op = { op: "set_array", id: "drawers", parts: ["box_front", "front", "side_l", "side_r", "bottom"], axis: "x", count: "2", pitch: "500" };
  const shifted = (d: Design, id: string, by: number) => places(d, id).map(([x, y]) => [x! - by, y]);

  it("repeat the positions, and share a cut-list row", () => {
    const d = build([...drawer(), two]);
    expect(shifted(d, "front_fix#2", 500)).toEqual(places(d, "front_fix"));
    expect(cutList(d, derive(d)).rows.find((r) => r.name === "box_front")!.qty).toBe(2);
    expect(problems(d)).toEqual([]);
  });

  it("stay the same when only one copy has something in the way", () => {
    const block: Op[] = [board("cleat", 12, "x", "z", { x: [530, 542], y: [16, 120], z: [-60, 0] }), joint("cleat_in", "dado", "box_front#2", "cleat", { depth: "5" })];
    const d = build([...drawer(), two, ...block]);
    expect(places(d, "front_fix")).not.toEqual(places(build(drawer()), "front_fix"));
    expect(shifted(d, "front_fix#2", 500)).toEqual(places(d, "front_fix"));
    expect(problems(d)).toEqual([]);
  });

  it("take a joint on one copy alone", () => {
    const ops = drawer().filter((o) => !(o.op === "add_joint" && o.id === "front_fix"));
    const d = build([...ops, two, joint("second", "screws", "box_front#2", "front#2", { count: 4 })]);
    expect(shifted(d, "second", 500)).toEqual([[30, 31], [30, 90], [370, 31], [370, 90]]);
    expect(derive(d).byId.get("box_front")!.machining.some((m) => m.label === "screw holes")).toBe(false);
    expect(cutList(d, derive(d)).rows.filter((r) => r.name.startsWith("box_front"))).toHaveLength(2);
  });

  it("list mirror-image parts apart, since their holes are in different places", () => {
    // Two panels on one rail: side by side it's behind the right end of one and the left end of the other.
    const rows = (rail: Op, b: [[number, number], [number, number]]) => {
      const panel = (id: string, x: [number, number], y: [number, number]) => [board(id, 15, "z", "x", { x, y, z: [0, 15] }), joint(`fix_${id}`, "screws", id, "rail")];
      const d = build([...stock, rail, ...panel("a", [0, 300], [0, 120]), ...panel("b", ...b)]);
      return cutList(d, derive(d)).rows.filter((r) => r.thickness_mm === 15).map((r) => r.machining);
    };
    expect(rows(board("rail", 18, "z", "x", { x: [200, 500], y: [0, 120], z: [15, 33] }), [[400, 700], [0, 120]])).toEqual([
      ["2 screw holes, 4 mm, through the back face for rail centred at (250,30,0), (250,90,0)"],
      ["2 screw holes, 4 mm, through the back face for rail centred at (50,30,0), (50,90,0)"],
    ]);
    expect(rows(board("rail", 18, "z", "y", { x: [0, 100], y: [0, 400], z: [15, 33] }), [[0, 300], [200, 320]])).toHaveLength(1);
  });
});

describe("dowels", () => {
  it("lay out like screws between two broad faces, and match in both parts", () => {
    const d = flat(400, 120, { count: 4 }, "dowels");
    const r = derive(d);
    expect(places(d, "fix")).toEqual([[30, 30], [30, 90], [370, 30], [370, 90]]);
    const holes = ["inner", "outer"].map((id) => r.byId.get(id)!.machining[0]!);
    expect(holes[0]!.centres).toEqual(holes[1]!.centres);
    expect(holes[0]!.centres![0]).toEqual([30, 30, 15] satisfies Vec3);
    // 24 mm leaves 3 mm behind each dowel in the 15 mm board.
    expect(r.joints[0]!.params.length).toBe(24);
    expect(problems(d)).toEqual([]);
  });

  it("move off a groove and never come out through a face", () => {
    const d = build(drawer().map((o) => (o.op === "add_joint" && o.id === "front_fix" ? joint("front_fix", "dowels", "box_front", "front", { count: 4 }) : o)));
    // A 6 mm dowel keeps 6 mm of wood from the groove, which ends at 16, and has no head to clear the bottom.
    expect(places(d, "front_fix").map((p) => p[1])).toEqual([30, 90, 30, 90]);
    expect(problems(d)).toEqual([]);
    expect(problems(flat(400, 120, { length: "30" }, "dowels"))).toEqual([
      "error: Joint fix: the 16 mm deep dowel holes come out through inner's back face, since it's 15 mm there. Use dowels of 24 mm or less",
    ]);
    expect(problems(flat(400, 120, { length: "26" }, "dowels"))).toEqual(["warning: Joint fix: the 14 mm deep dowel holes leave 1 mm of inner at its back face, and the drill can break through. Use dowels of 24 mm or less"]);
  });
});

// Issue #150: a pocket screw was never checked against the cuts round it. An
// invented divider, 30 mm thick, has a rail on Dominos on one side and a back
// panel on pocket screws on the other, at the same heights.
describe("a pocket screw", () => {
  const divider = (depth: string, more: Op[] = []) =>
    derive(
      applyOps(emptyDesign("Fairhaven divider"), [
        ...stock,
        mat(30),
        board("divider", 30, "x", "y", { x: [0, 30], y: [0, 400], z: [0, 300] }),
        board("rail", 18, "z", "x", { x: [-300, 0], y: [0, 400], z: [0, 18] }),
        board("back", 18, "z", "y", { x: [30, 330], y: [0, 400], z: [0, 18] }),
        joint("rail_in", "domino", "divider", "rail", { thickness: "6", length: "40", depth, count: 2 }),
        joint("back_fix", "pocket_screws", "divider", "back", { count: 2, length: "30" }),
        ...more,
      ]),
    );
  const said = (d: ReturnType<typeof derive>) => d.issues.filter((i) => i.message.startsWith("Joint back_fix"));

  it("that runs into a Domino mortise from the other side is named", () => {
    expect(said(divider("20"))).toEqual([
      expect.objectContaining({ severity: "warning", code: "fastener_place", parts: ["divider", "back"], message: expect.stringContaining("both pocket screws run into the Domino mortise for rail in divider, from joint rail_in") }),
    ]);
  });

  it("that passes too near one is named, with the distance", () => {
    expect(said(divider("15")).map((i) => i.message)).toEqual([expect.stringContaining("both pocket screws pass 1 mm from the Domino mortise")]);
  });

  it("with 3 mm or more to spare says nothing", () => {
    expect(said(divider("12"))).toEqual([]);
  });

  it("that crosses a dowel is named, and only once for the joint", () => {
    const on = (length: string) =>
      derive(
        applyOps(emptyDesign("Fairhaven divider"), [
          ...stock,
          mat(30),
          board("divider", 30, "x", "y", { x: [0, 30], y: [0, 400], z: [0, 300] }),
          board("rail", 18, "z", "x", { x: [-300, 0], y: [0, 400], z: [0, 18] }),
          board("back", 18, "z", "y", { x: [30, 330], y: [0, 400], z: [0, 18] }),
          joint("rail_pins", "dowels", "divider", "rail", { count: 2, diameter: "8", length }),
          joint("back_fix", "pocket_screws", "divider", "back", { count: 2, length: "30" }),
        ]),
      );
    expect(said(on("20"))).toEqual([]);
    expect(said(on("50")).map((i) => i.message)).toEqual([expect.stringContaining("both pocket screws run into a dowel from joint rail_pins. Leave at least 3 mm: use shorter ones")]);
  });

  it("through a housing its own two parts share is right", () => {
    const d = divider("12", [joint("back_in", "dado", "divider", "back", { depth: "6" })]);
    expect(d.parts.find((p) => p.id === "divider")!.machining.some((m) => m.joint === "back_in")).toBe(true);
    expect(said(d).filter((i) => i.message.includes("back_in"))).toEqual([]);
  });
});
