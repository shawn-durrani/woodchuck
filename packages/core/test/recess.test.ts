// Issue #144: a cutout with a depth, which stops part way through. An
// invented 400 × 700 × 18 door has two 35 mm hinge cups, 13 mm deep, in its
// back. Its numbers are pinned here in the shape, the cut list, the
// drawings, the pictures and the checks.

import { describe, expect, it } from "vitest";
import {
  assemblyOrder,
  drillingList,
  workStages,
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
  renderView,
  runChecks,
  shapeSig,
  signedArea,
  solidOf,
  workshopDrawings,
  AXES,
  AXIS_FACES,
  type Axis,
  type Bound,
  type Design,
  type Op,
} from "../src/index.js";

type CutoutOp = Extract<Op, { op: "set_cutout" }>;
const ply: Op = { op: "define_material", id: "ply18", name: "18 mm birch ply", kind: "sheet", thickness_mm: 18, grained: true };
/** The door's back is at z 0 and its front at z 18. */
const door = (id = "door", x = "0"): Op => ({
  op: "add_panel",
  id,
  name: "Cupboard door",
  material: "ply18",
  thickness_axis: "z",
  grain_axis: "y",
  x: { start: { at: x }, size: "400" },
  y: { start: { at: "0" }, size: "700" },
  z: { start: { at: "0" } },
  tags: ["wall_mounted"],
});
const cup = (cut: string, y: Bound, over: Partial<CutoutOp> = {}): Op =>
  ({ op: "set_cutout", id: "door", cut, shape: "circle", centre: { x: { face: "door.left", offset: "22.5" }, y }, diameter: "35", depth: "13", side: "back", ...over }) as Op;
const top = cup("cup_top", { face: "door.top", offset: "-100" });
const low = cup("cup_low", { face: "door.bottom", offset: "100" });
const pocket = (over: Partial<CutoutOp> = {}): Op =>
  ({ op: "set_cutout", id: "door", cut: "pocket", shape: "rect", x: { start: { at: "200" }, size: "60" }, y: { start: { at: "300" }, size: "120" }, depth: "8", side: "back", ...over }) as Op;
const design = (...more: Op[]): Design => applyOps(emptyDesign("Hinge cups"), [ply, door(), ...more]);
const hinged = design(top, low);

const problems = (d: Design) => runChecks(d, derive(d)).issues.map((i) => `${i.severity} ${i.code}: ${i.message}`);
const doorOf = (d: Design, id = "door") => derive(d).byId.get(id)!;
const refused = (op: Op, d = design()): string => {
  try {
    applyOp(d, op);
  } catch (e) {
    expect(e).toBeInstanceOf(OpError);
    return (e as Error).message;
  }
  return "taken";
};
const TOP_TEXT = "35 mm round recess 13 mm deep in the back face, centre 600 from the bottom and 22.5 from the left";

describe("hinge cups in a door's back", () => {
  const p = doorOf(hinged);

  it("are clean, and leave the blank, the outline and the cutting layout alone", () => {
    const plain = doorOf(design());
    expect(problems(hinged)).toEqual([]);
    expect([p.nominal, p.box, p.cut, p.finished]).toEqual([plain.nominal, plain.box, plain.cut, plain.finished]);
    expect(p.profile!.outline_mm).toEqual([
      [0, 0],
      [400, 0],
      [400, 700],
      [0, 700],
    ]);
    expect(p.profile!.holes).toEqual([]);
    const layout = (d: Design) => cutLayout(d, cutList(d, derive(d)));
    expect(layout(hinged)).toEqual(layout(design()));
  });

  it("keep their side, their depth and a true circle", () => {
    expect(p.profile!.recesses!.map((r) => [r.id, r.side, r.depth_mm, r.circle])).toEqual([
      ["cup_top", "back", 13, { centre_mm: [22.5, 600], diameter_mm: 35 }],
      ["cup_low", "back", 13, { centre_mm: [22.5, 100], diameter_mm: 35 }],
    ]);
  });

  it("open the back face alone, with a floor 13 mm in and a wall between", () => {
    const s = solidOf(p)!;
    expect(s.caps.map((c) => [c.face, c.loops.length])).toEqual([
      ["back", 3],
      ["front", 1],
    ]);
    expect(s.recesses.map((r) => [r.floor.face, r.floor.normal, r.floor.loops[0]![0]![2]])).toEqual([
      ["back", [0, 0, -1], 13],
      ["back", [0, 0, -1], 13],
    ]);
    for (const w of s.recesses[0]!.walls) expect([...new Set(w.corners.map((q) => q[2]))].sort((a, b) => a - b)).toEqual([0, 13]);
  });

  it("keep the back's area, since the floor makes up for the opening, and add their walls", () => {
    const [cut, whole] = [faceAreas(p), faceAreas({ ...doorOf(design()), profile: { ...p.profile!, recesses: [] } })];
    expect(cut.back).toBeCloseTo(whole.back, 6);
    expect(cut.front).toBe(whole.front);
    const walls = (["left", "right", "top", "bottom"] as const).reduce((s, f) => s + cut[f] - whole[f], 0);
    expect(walls).toBeCloseTo(2 * Math.PI * 35 * 13, 0);
  });

  it("read the same on the cut list, the part's working and the change list", () => {
    expect(cutList(hinged, derive(hinged)).rows[0]!.shape![0]).toBe(TOP_TEXT);
    const working = JSON.stringify(explainPart(derive(hinged), "door"));
    expect(working).toContain(TOP_TEXT);
    expect(working).toContain("depth 13");
    expect(diffDesigns(design(), design(top))).toEqual(["Added cut cup_top (recess) on door"]);
    expect(diffDesigns(design(top), design())).toEqual(["Removed cut cup_top (recess) on door"]);
  });

  it("follow an expression, and change the shape's key when the depth or the side does", () => {
    const d = applyOps(emptyDesign("P"), [{ op: "set_param", name: "cup", expr: "13", unit: "mm" }, ply, door(), cup("cup_top", { at: "600" }, { depth: "cup" })]);
    expect(doorOf(d).profile!.recesses![0]!.depth_mm).toBe(13);
    const deeper = applyOp(d, { op: "set_param", name: "cup", expr: "12", unit: "mm" });
    expect(doorOf(deeper).profile!.recesses![0]!.depth_mm).toBe(12);
    const front = design(cup("cup_top", { at: "600" }, { side: "front" }));
    expect(new Set([shapeSig(doorOf(d)), shapeSig(doorOf(deeper)), shapeSig(doorOf(front))]).size).toBe(3);
  });

  it("can be a rectangle with round corners", () => {
    const d = design(pocket({ radius: "6" }));
    expect(problems(d)).toEqual([]);
    expect(doorOf(d).profile!.cuts[0]!.text).toBe("120 × 60 recess with 6 mm round corners, 8 mm deep in the back face, 300 from the bottom and 200 from the left");
  });
});

describe("the pictures of a recess", () => {
  const p = doorOf(hinged);

  it("show it from its own face and never from the other", () => {
    expect(partFaces("back", p)).toHaveLength(3);
    expect(partFaces("front", p)).toEqual(partFaces("front", doorOf(design())));
    expect(partFaces("left", p).map((f) => f.face)).toEqual(["left"]);
  });

  it("show its wall at an angle, kept inside the opening", () => {
    const front = doorOf(design(pocket({ side: "front" })));
    const iso = partFaces("iso", front);
    // The opening, two walls, the floor, and the box's three faces.
    const shades = new Set(iso.map((f) => f.light));
    expect(shades.size).toBeGreaterThan(3);
    const floor = partFaces("front", front)[0]!;
    expect(floor.light).toBeLessThan(partFaces("front", front).at(-1)!.light);
    expect(partFaces("iso", doorOf(design(pocket())))).toHaveLength(partFaces("iso", doorOf(design())).length);
  });

  it("draw a hinge in front of the door when its recess opens towards you, and behind it when it doesn't", () => {
    const iso = (side: "back" | "front") => {
      const z = side === "front" ? "6" : "0";
      const hinge = { op: "set_hardware", id: "h", kind: "hinge", name: "Cup hinge", connects: ["door"], qty: 1, spec: { cup_mm: 35 }, shape: [{ name: "cup", min_mm: [0, 0, 0], max_mm: [35, 35, 12] }], place: { x: "5", y: "582.5", z } } as Op;
      const d = design(cup("cup_top", { at: "600" }, { side }), hinge);
      expect(problems(d)).toEqual([]);
      const { svg } = renderView("iso", derive(d), { labels: false });
      const [metal, wood] = [svg.indexOf('fill="#adb5bd"'), svg.lastIndexOf('fill="#d2ab7c"')];
      expect(Math.min(metal, wood)).toBeGreaterThan(0);
      return metal > wood;
    };
    expect(iso("front")).toBe(true);
    expect(iso("back")).toBe(false);
  });
});

/** A side with pin holes and a hook hole that waits for the glue, on a joint so there's an order to work in. */
const hole = (cut: string, x: string, y: string, over: Partial<CutoutOp> = {}): Op =>
  ({ op: "set_cutout", id: "door", cut, shape: "circle", centre: { x: { at: x }, y: { at: y } }, diameter: "5", depth: "10", side: "back", note: "shelf pins", ...over }) as Op;
const post: Op = { op: "add_panel", id: "post", name: "Post", material: "ply18", thickness_axis: "x", grain_axis: "y", x: { start: { at: "400" } }, y: { start: { at: "0" }, size: "700" }, z: { start: { at: "0" }, size: "200" } } as Op;
const screwed: Op = { op: "add_joint", id: "j", type: "butt", host: "post", guest: "door" } as unknown as Op;
const drilled = design(hole("p1", "50", "300"), hole("p2", "350", "300"), hole("p3", "50", "400"), hole("p4", "350", "400"), hole("late", "200", "600", { diameter: "6", note: "Hook", after_glue: true }), post, screwed);

describe("holes to drill", () => {
  const notes = partSheetTexts(drilled, derive(drilled)).find((t) => t.parts.includes("door"))!.notes;

  it("share one note where they match, with every centre, what they're for and whether they wait", () => {
    expect(notes).toContain("4 × Ø5 hole, 10 deep in the back face, centres 300 and 400 along, 50 and 350 from the face edge. Shelf pins.");
    expect(notes).toContain("Ø6 hole, 10 deep in the back face, centre 600 along, 200 from the face edge. Hook. Drill it once the glue is dry.");
  });

  it("are on the drilling list, and a hinge cup isn't", () => {
    const d = design(top, hole("p1", "50", "300"));
    expect(drillingList(d, derive(d))).toEqual([
      { row: 1, part: "Cupboard door", qty: 1, holes: "holes", with: "Shelf pins", count: 1, diameter_mm: 5, depth_mm: 10, through: false, face: "back face", centres: ["300 along, 50 from the face edge"] },
    ]);
  });

  it("keep after_glue on a recess, and refuse it on a cut that goes right through or as anything but true or false", () => {
    const cuts = drilled.parts.find((p) => p.id === "door")!.cuts!;
    expect(cuts.find((c) => c.id === "late")).toMatchObject({ after_glue: true });
    expect(cuts.find((c) => c.id === "p1")).not.toHaveProperty("after_glue");
    expect(refused(hole("x", "50", "50", { depth: undefined, side: undefined, after_glue: true }))).toMatch(/goes right through, and after_glue is only for a recess/);
    expect(refused(hole("x", "50", "50", { after_glue: "yes" as unknown as boolean }))).toMatch(/after_glue must be true or false/);
  });

  it("keep parts apart on the cut list when one's hole waits, or is for something else", () => {
    const rows = (over: Partial<CutoutOp>) => {
      const d = design(door("twin", "1000"), hole("p", "50", "300"), hole("p", "1050", "300", { id: "twin", ...over }));
      return cutList(d, derive(d)).rows.length;
    };
    expect(rows({})).toBe(1);
    expect(rows({ after_glue: true })).toBe(2);
    expect(rows({ note: "hook" })).toBe(2);
  });

  it("print a note whole, without what a page can't show", () => {
    const d = design(hole("p", "50", "300", { note: "pins | upper\u0007 row" }), post, screwed);
    expect(partSheetTexts(d, derive(d)).find((t) => t.parts.includes("door"))!.notes[0]).toMatch(/Pins \| upper row\.$/);
    expect(workStages(derive(d), cutList(d, derive(d)))!.flat.flatMap((r) => r.jobs)).toContain("1 Ø5 hole, 10 deep, pins | upper row");
  });

  it("still warn when a hole that waits for the glue would meet a screw", () => {
    const at = (after_glue: boolean) => {
      const plain = design(post, { ...screwed, type: "screws" } as unknown as Op);
      const s = derive(plain).joints[0]!.features.find((f) => f.kind === "fastener" && f.from && f.to)!;
      const mid = [0, 1, 2].map((i) => (s.from![i]! + s.to![i]!) / 2);
      const host = mid[0]! < 400 ? "door" : "post";
      const d = applyOps(plain, [hole("x", String(Math.min(390, mid[0]!)), String(mid[1]), { after_glue, depth: "15" })]);
      return [host, problems(d).filter((p) => p.includes("recess_joint")).join()] as const;
    };
    expect(at(false)[1]).toContain("fasteners");
    expect(at(true)[1]).toMatch(/takes wood from joint j: \d of its \d fasteners?\./);
  });

  it("wait for the glue in the order to work in, and in the last step", () => {
    const s = workStages(derive(drilled), cutList(drilled, derive(drilled)))!;
    expect(s.flat.find((r) => r.parts.includes("door"))!.jobs).toEqual(["4 Ø5 holes, 10 deep, shelf pins"]);
    expect(s.measured).toEqual([]);
    expect(s.glued.map((r) => [r.parts, r.jobs])).toEqual([[["door"], ["1 Ø6 hole, 10 deep. Hook."]]]);
    expect(assemblyOrder(drilled, derive(drilled))!.builds.at(-1)!.steps.at(-1)!.text).toBe("Once the glue is dry, drill Cupboard door.");
  });
});

describe("the drawings of a recess", () => {
  it("give its size, depth, face and centre, from the ends and edges the other notes use", () => {
    expect(partSheetTexts(hinged, derive(hinged))[0]!.notes).toEqual([
      "Ø35 recess, 13 deep in the back face, centre 600 along, 22.5 from the face edge.",
      "Ø35 recess, 13 deep in the back face, centre 100 along, 22.5 from the face edge.",
    ]);
    const d = design(pocket({ radius: "6" }));
    expect(partSheetTexts(d, derive(d))[0]!.notes).toEqual([
      "120 × 60 recess, 8 deep in the back face, corners rounded to 6, at 300 to 420 along, 200 to 260 from the face edge, centre 360 along, 230 from it.",
    ]);
  });

  it("look down on the recessed face, grey there and dashed from the side, with the notes always on", () => {
    const sheet = workshopDrawings(hinged, derive(hinged)).find((s) => s.kind === "part")!;
    const texts = sheet.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(texts).toContain("Back face");
    expect(texts.join(" ")).toContain("13 deep in the back face");
    const cups = sheet.marks.filter((m) => m.kind === "circle" && Math.abs(m.r_mm - 17.5 / sheet.scale!) < 1e-9);
    expect(cups).toHaveLength(2);
    expect(cups.every((m) => m.kind === "circle" && m.fill && !m.dashed)).toBe(true);
    // Each cup's depth, dashed in the edge view and the end view.
    expect(sheet.marks.filter((m) => m.kind === "shape" && m.dashed)).toHaveLength(4);
  });

  it("dash one that's cut from the far face", () => {
    const d = design(top, low, pocket({ cut: "a", side: "front" }), pocket({ cut: "b", side: "front", y: { start: { at: "500" }, size: "50" } }), pocket({ cut: "c", side: "front", y: { start: { at: "100" }, size: "50" } }));
    const sheet = workshopDrawings(d, derive(d)).find((s) => s.kind === "part")!;
    const cups = sheet.marks.filter((m) => m.kind === "circle" && Math.abs(m.r_mm - 17.5 / sheet.scale!) < 1e-9);
    expect(cups).toHaveLength(2);
    expect(cups.every((m) => m.kind === "circle" && m.dashed && !m.fill)).toBe(true);
  });

  it("count on the cut list's sheet", () => {
    const sheet = workshopDrawings(hinged, derive(hinged)).find((s) => s.title === "Cut list")!;
    expect(sheet.marks.some((m) => m.kind === "text" && m.text === "recess ×2")).toBe(true);
  });
});

describe("every way a part can lie", () => {
  it.each(AXES.flatMap((t) => AXIS_FACES[t].map((side) => [t, side] as const)))("thickness on %s, cut from the %s", (t, side) => {
    const [u, v] = AXES.filter((a) => a !== t) as [Axis, Axis];
    const d = applyOps(emptyDesign("Lie"), [
      ply,
      { op: "add_panel", id: "p", name: "Panel", material: "ply18", thickness_axis: t, grain_axis: u, [u]: { start: { at: "0" }, size: "300" }, [v]: { start: { at: "0" }, size: "200" }, [t]: { start: { at: "0" } } } as unknown as Op,
      { op: "set_cutout", id: "p", cut: "r", shape: "rect", [u]: { start: { at: "50" }, size: "80" }, [v]: { start: { at: "40" }, size: "60" }, depth: "7", side } as unknown as Op,
    ]);
    expect(problems(d)).toEqual([]);
    const s = solidOf(doorOf(d, "p"))!;
    const r = s.recesses[0]!;
    const it = AXES.indexOf(t);
    expect(r.floor.loops[0]!.every((q) => q[it] === (side === AXIS_FACES[t][1] ? 11 : 7))).toBe(true);
    // Every wall looks into the recess, towards its middle.
    const mid = [0, 0, 0];
    mid[AXES.indexOf(u)] = 90;
    mid[AXES.indexOf(v)] = 70;
    for (const w of r.walls) {
      const toMid = w.corners[0]!.reduce((sum, c, i) => sum + (i === it ? 0 : (mid[i]! - c) * w.normal[i]!), 0);
      expect(toMid).toBeGreaterThan(0);
    }
    expect(Math.abs(signedArea(doorOf(d, "p").profile!.recesses![0]!.points_mm))).toBe(4800);
  });
});

describe("a recess that can't be cut, or only just", () => {
  const cut = (over: Partial<CutoutOp>, ...first: Op[]) => problems(design(...first, cup("cup", { at: "600" }, over)));
  const at = (x: string, y: string) => ({ centre: { x: { at: x }, y: { at: y } } });

  it("is an error when it reaches the far face", () => {
    for (const depth of ["18", "25"]) {
      expect(cut({ depth })).toEqual([
        `error cut_error: Cut cup on door: it goes ${depth} mm into the 18 mm thickness, so it comes out through the front face. Make it shallower, or take its depth and side off to cut right through`,
      ]);
    }
    expect(doorOf(design(cup("cup", { at: "600" }, { depth: "18" }))).profile).toBeUndefined();
    expect(cut({ depth: "0" }).join()).toContain("its depth works out to 0 mm. It needs to be more than nothing");
  });

  it("warns under 3 mm of wood at its floor, and not at 3", () => {
    expect(cut({ depth: "16" })).toEqual([
      "warning cut_thin: Cut cup on door: it leaves only 2 mm of wood between its floor and the front face. Under 3 mm can break through or show on the other face, so make it shallower if you can",
    ]);
    expect(cut({ depth: "15" })).toEqual([]);
  });

  it("warns under 3 mm of wood beside it, and not at 3", () => {
    expect(cut(at("19.5", "600")).join()).toContain("it leaves only 2 mm of wood between its side and the left edge");
    expect(cut(at("20.5", "600"))).toEqual([]);
  });

  it("warns when it misses the wood or sits where the wood has gone", () => {
    expect(cut(at("900", "600"))).toEqual(["warning cut_removes_nothing: Cut cup on door: it misses the wood, so it takes nothing off. Check where it sits"]);
    const hole = pocket({ cut: "hole", depth: undefined, side: undefined });
    expect(cut(at("230", "360"), hole).join()).toContain("it sits where cut hole has taken the wood, so it takes nothing off");
    expect(cut({ ...at("230", "360"), depth: "5" }, pocket()).join()).toContain("it sits inside recess pocket, so it takes nothing off");
  });

  it("is refused where it runs out through an edge", () => {
    expect(cut(at("10", "600"))).toEqual(["error cut_error: Cut cup on door: it runs out through the left edge. A recess has to stay inside its face, so move it in or make it smaller"]);
    expect(cut(at("10", "695")).join()).toContain("it runs out through the left edge and top end.");
  });

  it("is refused where it runs into a cut that goes right through", () => {
    const hole = pocket({ cut: "hole", depth: undefined, side: undefined });
    expect(cut(at("190", "360"), hole).join()).toContain("error cut_error: Cut cup on door: it runs into cut hole, which goes right through.");
    // Just clear of it is only thin.
    expect(cut(at("181", "360"), hole).join()).toContain("it leaves only 1.5 mm of wood between its side and cut hole");
    const slope: Op = { op: "set_edge_cut", id: "door", cut: "slope", edge: "left", start: { at: "0" }, end: { at: "60" } };
    expect(cut(at("55", "600"), slope).join()).toContain("it runs into cut slope, which goes right through");
  });

  it("is refused where it runs into another on its face, or breaks into one behind it", () => {
    expect(cut(at("190", "360"), pocket()).join()).toContain("it runs into recess pocket on the same face");
    expect(cut({ ...at("190", "360") }, pocket({ side: "front" })).join()).toContain("it breaks through into recess pocket, cut from the front face behind it");
    expect(cut({ ...at("190", "360"), depth: "8" }, pocket({ side: "front" })).join()).toContain("it leaves only 2 mm of wood between its floor and recess pocket");
    expect(cut({ ...at("190", "360"), depth: "7" }, pocket({ side: "front" }))).toEqual([]);
  });

  it("is refused where it runs into a bevel on its face, or breaks into one behind it", () => {
    const bevel = (side: "back" | "front"): Op => ({ op: "set_edge_bevel", id: "door", cut: "slope", edge: "left", side, across: "12", down: "20" });
    expect(cut({}, bevel("back")).join()).toContain("it runs into bevel slope, which has sloped the back face away there");
    // 5 mm in from the edge the slope behind is 9 deep, and the cup is 13.
    expect(cut({}, bevel("front")).join()).toContain("it breaks through into bevel slope, cut from the front face behind it");
    expect(cut(at("45", "600"), bevel("front"))).toEqual([]);
  });

  it("stays quick and quiet beside a long row of holes", () => {
    const pins = Array.from({ length: 40 }, (_, i): Op => ({ op: "set_cutout", id: "door", cut: `pin_${i}`, shape: "circle", centre: { x: { at: "100" }, y: { at: String(20 + i * 16) } }, diameter: "5" }) as Op);
    expect(problems(design(...pins, top, low))).toEqual([]);
  });
});

describe("the operation", () => {
  it("wants a depth and a side together, on a broad face", () => {
    expect(refused(cup("c", { at: "600" }, { side: undefined }))).toBe("door cut c has a depth, so it needs a side: the broad face it's cut from, back or front");
    expect(refused(cup("c", { at: "600" }, { depth: undefined }))).toBe("door cut c has a side, so it needs a depth: how far in from that face it goes, in mm. Leave both out to cut right through");
    expect(refused(cup("c", { at: "600" }, { side: "left" }))).toBe("door cut c can't be cut in from the left side, which is an edge of door. Its side is a broad face: back or front");
    expect(refused(cup("c", { at: "600" }, { side: "inside" as never }))).toContain("door cut c side");
    expect(refused(cup("c", { at: "600" }, { depth: "nothing_here" }))).toContain("nothing_here");
    expect(refused(pocket({ z: { start: { at: "0" }, size: "8" } }))).toContain("Its depth and side say how far it goes that way");
  });

  it("replaces its own cut, turns a recess back into a hole, and counts as using a parameter", () => {
    const d = applyOp(design(top), cup("cup_top", { at: "600" }, { depth: undefined, side: undefined }));
    expect(d.parts.find((p) => p.id === "door")!.cuts).toHaveLength(1);
    expect(doorOf(d).profile!.holes).toHaveLength(1);
    expect(doorOf(d).profile!.recesses).toBeUndefined();
    const p = applyOps(emptyDesign("P"), [{ op: "set_param", name: "cup", expr: "13", unit: "mm" }, ply, door(), cup("c", { at: "600" }, { depth: "cup" })]);
    expect(refused({ op: "delete_param", name: "cup" } as Op, p)).not.toBe("taken");
  });
});

describe("copies and grouping", () => {
  it("repeats on every copy of an array, in one row", () => {
    const d = applyOp(hinged, { op: "set_array", id: "row", parts: ["door"], axis: "x", count: "3", pitch: "450" });
    const copies = derive(d).parts.filter((p) => p.source === "door" || p.id === "door");
    expect(copies).toHaveLength(3);
    for (const c of copies) expect(c.profile!.recesses).toEqual(doorOf(hinged).profile!.recesses);
    expect(cutList(d, derive(d)).rows.map((r) => r.qty)).toEqual([3]);
  });

  it("keeps a mirror image, a plain door and one cut from the other face off its row", () => {
    const other = (id: string, x: string, over: Partial<CutoutOp> | null): Op[] => [door(id, x), ...(over ? [{ ...cup("cup_top", { at: "600" }), id, centre: { x: { at: String(Number(x) + 22.5) }, y: { at: "600" } }, ...over } as Op] : [])];
    const rows = (...ops: Op[]) => {
      const d = design(top, ...ops);
      return cutList(d, derive(d)).rows.map((r) => r.parts);
    };
    expect(rows(...other("twin", "500", {}))).toEqual([["door", "twin"]]);
    expect(rows(...other("mirror", "500", { centre: { x: { at: "877.5" }, y: { at: "600" } } }))).toHaveLength(2);
    expect(rows(...other("plain", "500", null))).toHaveLength(2);
    expect(rows(...other("faced", "500", { side: "front" }))).toHaveLength(2);
    expect(rows(...other("shallow", "500", { depth: "12" }))).toHaveLength(2);
  });
});

describe("a recess where parts meet", () => {
  /** A rail against the door's back, 100 high. */
  const rail = (y: string): Op => ({
    op: "add_panel",
    id: "rail",
    name: "Rail",
    material: "ply18",
    thickness_axis: "y",
    grain_axis: "x",
    x: { start: { at: "0" }, size: "400" },
    y: { start: { at: y } },
    z: { end: { face: "door.back" }, size: "80" },
  });
  const join = (type: string, more = {}): Op => ({ op: "add_joint", id: "fix", type, host: "door", guest: "rail", ...more }) as Op;
  const joints = (d: Design) => problems(d).filter((x) => x.includes("recess_joint"));

  it("says nothing when the joint sits clear of it", () => {
    for (const type of ["butt", "screws", "dado"]) expect(joints(design(top, rail("300"), join(type)))).toEqual([]);
  });

  it("warns when it takes wood from where they meet, and places the joint as before", () => {
    const d = design(top, rail("590"), join("butt"));
    expect(joints(d)).toEqual([
      "warning recess_joint: Cut cup_top on door: the recess takes wood from joint fix: where rail meets it. The joint is worked out and drawn as if the recess weren't there, so move it clear or make the recess smaller if it needs that wood",
    ]);
    expect(derive(d).joints).toEqual(derive(design(rail("590"), join("butt"))).joints);
  });

  it("names a housing it runs into, and counts the screws", () => {
    expect(joints(design(top, rail("590"), join("dado"))).join()).toContain("where rail meets it and the dado");
    const wide = pocket({ x: { start: { at: "10" }, size: "380" }, y: { start: { at: "602" }, size: "10" } });
    expect(joints(design(wide, rail("598"), join("screws", { count: 3 }))).join()).toContain("3 of its 3 fasteners");
    // A recess in the far face meets the screws' heads but not where the parts touch.
    const far = joints(design({ ...wide, side: "front" } as Op, rail("598"), join("screws", { count: 3 }))).join();
    expect(far).toContain("3 of its 3 fasteners");
    expect(far).not.toContain("where rail meets it");
  });

  it("is an error when all the wood where they meet is gone", () => {
    const block: Op = { ...(rail("320") as Extract<Op, { op: "add_panel" }>), x: { start: { at: "210" }, size: "40" } };
    expect(joints(design(pocket(), block, join("butt")))).toEqual([
      "error recess_joint: Cut pocket on door: the recess takes all the wood where rail meets it, so joint fix has nothing to hold there. Move the joint clear of it, or make the recess smaller",
    ]);
  });
});

describe("the checks and a recess's missing wood", () => {
  const hinge = (max: [number, number, number], x = "5", z = "0"): Op =>
    ({ op: "set_hardware", id: "hinge", kind: "hinge", name: "Cup hinge", connects: ["door"], qty: 1, spec: { cup_mm: 35 }, shape: [{ name: "cup", min_mm: [0, 0, 0], max_mm: max }], place: { x, y: "582.5", z } }) as Op;

  it("let hardware sit inside it, square box and all", () => {
    expect(problems(design(hinge([35, 35, 12.5]))).join()).toContain("runs into door");
    expect(problems(design(top, hinge([35, 35, 12.5])))).toEqual([]);
    expect(problems(design(top, hinge([35, 35, 13])))).toEqual([]);
    // Most of a hinge hangs out behind the door.
    expect(problems(design(top, hinge([35, 35, 52.5], "5", "-40")))).toEqual([]);
  });

  it("find hardware that goes past its floor, or sits outside it", () => {
    expect(problems(design(top, hinge([35, 35, 14]))).join()).toContain("35 × 35 × 1 mm, past the floor of recess cup_top");
    expect(problems(design(top, hinge([35, 35, 12.5], "8"))).join()).toContain("runs into door");
    expect(problems(design(cup("cup_top", { at: "600" }, { side: "front" }), hinge([35, 35, 12.5]))).join()).toContain("runs into door");
  });

  it("still count a part let into one as an overlap", () => {
    const block: Op = { op: "add_panel", id: "block", name: "Block", material: "ply18", thickness_axis: "z", grain_axis: "x", x: { start: { at: "210" }, size: "40" }, y: { start: { at: "320" }, size: "40" }, z: { end: { at: "5" } } };
    expect(problems(design(pocket(), block)).join()).toContain("overlap");
  });

  it("don't count a part resting only on wood that's gone as held up", () => {
    const post = (y: string): Op => ({ op: "add_panel", id: "post", name: "Post", material: "ply18", thickness_axis: "x", grain_axis: "z", x: { start: { at: "215" } }, y: { start: { at: y }, size: "40" }, z: { end: { at: "0" }, size: "80" } });
    expect(problems(design(pocket(), post("340"))).join()).toContain("Nothing holds up post");
    expect(problems(design(pocket(), post("400")))).toEqual([]);
  });
});

describe("designs from before recesses", () => {
  it("keep profiles with none in them as they were", () => {
    const d = design(cup("hole", { at: "600" }, { depth: undefined, side: undefined }));
    const p = doorOf(d);
    expect(Object.keys(p.profile!)).toEqual(["u", "v", "outline_mm", "edge_faces", "holes", "extensions", "cuts"]);
    expect(JSON.parse(shapeSig(p))).toHaveLength(4);
    expect(solidOf(p)!.recesses).toEqual([]);
  });
});
