// Issue #194: a slide's quantity can count pairs or single runners, and a
// list that said 12 for three drawers passed every check. Both ways of
// recording slides stay good, the hardware list says what each row comes to,
// and only a count that's neither is flagged. Every piece here is invented: a
// chest for Mateo, 600 wide, with drawers 120 high.

import { describe, expect, it } from "vitest";
import { applyOps, cutList, cutListCsv, derive, emptyDesign, recordConsoleOps, runChecks, workshopDrawings, type Design, type Op } from "../src/index.js";

type Range = [number, number];
const panel = (id: string, name: string, x: Range, y: Range, z: Range, tags: string[] = []): Op => {
  const spans = { x, y, z };
  const size = (a: "x" | "y" | "z") => spans[a][1] - spans[a][0];
  const [t, , g] = (["x", "y", "z"] as const).toSorted((a, b) => size(a) - size(b));
  const run = (a: "x" | "y" | "z") => ({ start: { at: String(spans[a][0]) }, ...(a === t ? {} : { size: String(size(a)) }) });
  return { op: "add_panel", id, name, material: `ply${size(t!)}`, thickness_axis: t, grain_axis: g, x: run("x"), y: run("y"), z: run("z"), tags } as Op;
};
const joint = (host: string, guest: string): Op => ({ op: "add_joint", id: `${guest}_to_${host}`, type: "screws", host, guest }) as Op;
const slide = (id: string, connects: string[], qty: number, name = "AcmeCo slide, 350 mm", spec: Record<string, string | number> = { length_mm: 350 }): Op =>
  ({ op: "set_hardware", id, kind: "drawer_slide", name, connects, qty, spec }) as Op;

const carcass: Op[] = [
  ...[12, 18].map((t) => ({ op: "define_material", id: `ply${t}`, name: `${t} mm ply`, kind: "sheet", thickness_mm: t, grained: true }) as Op),
  panel("side_l", "Left side", [0, 18], [0, 800], [0, 400]),
  panel("side_r", "Right side", [582, 600], [0, 800], [0, 400]),
  panel("base", "Base", [18, 582], [0, 18], [0, 400]),
  panel("top", "Top", [18, 582], [782, 800], [0, 400]),
  joint("side_l", "base"),
  joint("side_r", "base"),
  joint("side_l", "top"),
  joint("side_r", "top"),
];
const box = (n: string, y: number, joined = true): Op[] => [
  panel(`${n}_l`, `Drawer ${n} side, left`, [31, 43], [y, y + 120], [30, 380]),
  panel(`${n}_r`, `Drawer ${n} side, right`, [557, 569], [y, y + 120], [30, 380]),
  panel(`${n}_front`, `Drawer ${n} front`, [43, 557], [y, y + 120], [368, 380]),
  panel(`${n}_back`, `Drawer ${n} back`, [43, 557], [y, y + 120], [30, 42]),
  ...(joined ? [`${n}_l`, `${n}_r`].flatMap((s) => [joint(s, `${n}_front`), { ...joint(s, `${n}_back`), id: `${n}_back_to_${s}` } as Op]) : []),
];
const NAMES = ["a", "b", "c"];
const boxes = NAMES.flatMap((n, i) => box(n, 100 + 200 * i));
const chest = (...ops: Op[]): Design => applyOps(emptyDesign("Fairhaven chest"), [...carcass, ...ops]);
const sides = NAMES.flatMap((n) => [`${n}_l`, `${n}_r`]);

const warned = (d: Design) => runChecks(d, derive(d)).issues.filter((i) => i.code === "slide_count");
const notes = (d: Design) => cutList(d, derive(d)).hardware.map((h) => [h.qty, h.note]);

describe("slides listed in an honest way", () => {
  const all = ["side_l", "side_r", ...sides];
  it.each<[string, Op[], (number | string | undefined)[][]]>([
    ["one item in pairs", [slide("slides", all, 3)], [[3, "3 pairs (6 runners), for 3 drawers"]]],
    ["one item in single runners", [slide("slides", all, 6)], [[6, "6 runners (3 pairs), for 3 drawers"]]],
    [
      "an item for each side of each drawer, by name",
      NAMES.flatMap((n) => [slide(`${n}_sl`, ["side_l", `${n}_l`], 1, "AcmeCo slide, left"), slide(`${n}_sr`, ["side_r", `${n}_r`], 1, "AcmeCo slide, right")]),
      [[3, "3 runners, 1 for each of 3 drawers"], [3, "3 runners, 1 for each of 3 drawers"]],
    ],
    ["an item for each side, sharing a row", NAMES.flatMap((n) => [slide(`${n}_sl`, ["side_l", `${n}_l`], 1), slide(`${n}_sr`, ["side_r", `${n}_r`], 1)]), [[6, "6 runners (3 pairs), for 3 drawers"]]],
    ["a pair for each drawer", NAMES.map((n) => slide(`${n}_s`, ["side_l", `${n}_l`, `${n}_r`], 1)), [[3, "3 pairs (6 runners), for 3 drawers"]]],
    ["a centre-mount slide each", [slide("slides", all, 3, "AcmeCo slide", { length_mm: 350, mount: "centre" })], [[3, "3 runners, for 3 drawers"]]],
    ["slides whose holes are measured centre to centre", [slide("slides", all, 3, "AcmeCo slide", { length_mm: 350, mounting_holes: "centre to centre 32" })], [[3, "3 pairs (6 runners), for 3 drawers"]]],
  ])("passes %s", (_, hw, want) => {
    const d = chest(...boxes, ...hw);
    expect(warned(d)).toEqual([]);
    expect(notes(d)).toEqual(want);
  });

  it("counts each size of slide on its own", () => {
    const d = chest(...boxes, slide("small", ["side_l", "a_l", "a_r", "b_l", "b_r"], 2), slide("big", ["side_l", "c_l", "c_r"], 2, "AcmeCo slide, 300 mm"));
    expect(warned(d)).toEqual([]);
    expect(notes(d)).toEqual([[2, "2 pairs (4 runners), for 2 drawers"], [2, "2 runners (1 pair), for 1 drawer"]]);
  });

  it("says what's needed, with no warning, when the name counts one way and the quantity the other", () => {
    const d = chest(...boxes, slide("slides", all, 6, "AcmeCo slide pair"));
    expect(warned(d)).toEqual([]);
    expect(notes(d)).toEqual([[6, "3 drawers need 3 pairs (6 runners)"]]);
  });

  it("reads the record console's five pairs, one for each copy in the array", () => {
    const d = applyOps(emptyDesign("t"), recordConsoleOps());
    expect(warned(d)).toEqual([]);
    expect(notes(d)).toEqual([[5, "5 pairs (10 runners), for 5 drawers"]]);
  });
});

describe("a count that's neither", () => {
  it("flags 12 for three drawers, as a warning", () => {
    const d = chest(...boxes, slide("slides", ["side_l", "side_r", ...sides], 12));
    const [w, ...more] = warned(d);
    expect(more).toEqual([]);
    expect(w).toMatchObject({
      severity: "warning",
      message: "The hardware list has 12 of AcmeCo slide, 350 mm (slides), for 3 drawers. That's neither 3 pairs nor 6 single runners. Set its qty to 3 to count in pairs, or 6 to count single runners",
    });
    expect(notes(d)).toEqual([[12, "3 drawers need 3 pairs (6 runners)"]]);
  });

  it("adds up items for each side before it judges them", () => {
    const d = chest(...boxes, ...NAMES.flatMap((n) => [slide(`${n}_sl`, ["side_l", `${n}_l`], 2, "AcmeCo slide, left"), slide(`${n}_sr`, ["side_r", `${n}_r`], 2, "AcmeCo slide, right")]));
    expect(warned(d).map((w) => w.message)).toEqual([
      "The hardware list has 12 of AcmeCo slide, left (a_sl), AcmeCo slide, right (a_sr), AcmeCo slide, left (b_sl), AcmeCo slide, right (b_sr) and 2 more, for 3 drawers. That's neither 3 pairs nor 6 single runners. Make them come to 3 to count in pairs, or 6 to count single runners",
    ]);
    expect(notes(d)).toEqual([[6, "3 drawers need 3 pairs (6 runners) in all"], [6, "3 drawers need 3 pairs (6 runners) in all"]]);
  });

  it("gives the quantity for one copy when the slides repeat in an array", () => {
    const d = applyOps(applyOps(emptyDesign("t"), recordConsoleOps()), [
      { op: "set_hardware", id: "slides", kind: "drawer_slide", name: "AcmeCo slide", connects: ["drawer_side_l", "drawer_side_r", "bottom"], qty: 5, spec: { length_mm: 450 } },
    ]);
    expect(warned(d).map((w) => w.message)).toEqual([
      "The hardware list has 25 of AcmeCo slide (slides), for 5 drawers. That's neither 5 pairs nor 10 single runners. It repeats with its drawer, so set its qty to 1 to count in pairs, or 2 to count single runners",
    ]);
  });

  it("holds centre-mount slides to one each", () => {
    const d = chest(...boxes, slide("slides", ["base", ...sides], 6, "AcmeCo centre-mount slide"));
    expect(warned(d).map((w) => w.message)).toEqual(["The hardware list has 6 of AcmeCo centre-mount slide (slides), for 3 drawers. Each drawer takes one centre-mount slide. Set its qty to 3"]);
  });
});

describe("a count that can't be worked out", () => {
  const quiet = (d: Design) => {
    expect(warned(d)).toEqual([]);
    expect(notes(d).every(([, note]) => note === undefined)).toBe(true);
  };
  it("stays silent when a slide joins no drawer", () => quiet(chest(...boxes, slide("slides", ["side_l"], 12))));
  it("stays silent when the drawer's sides aren't joined up yet", () => quiet(chest(...box("a", 100, false), slide("slides", ["side_l", "a_l", "a_r"], 1))));
  it("stays silent when other drawers aren't on any slide", () => quiet(chest(...boxes, slide("slides", ["side_l", "a_l", "a_r"], 3))));
  it("stays silent on packs and on clips", () => {
    quiet(chest(...boxes, slide("slides", ["side_l", ...sides], 1, "AcmeCo slide", { length_mm: 350, pack_qty: 6 })));
    quiet(chest(...boxes, slide("slides", ["side_l", ...sides], 3), slide("clips", ["a_front", "side_l"], 12, "AcmeCo slide clips")));
  });
  it("isn't put off by a rail of the carcass named for the drawers", () => {
    const rail = [panel("drawer_rail", "Drawer rail", [18, 582], [240, 258], [300, 400], ["drawer"]), joint("side_l", "drawer_rail")];
    expect(warned(chest(...boxes, ...rail, slide("slides", ["side_l", ...sides], 12)))).toHaveLength(1);
  });
});

describe("where the count shows", () => {
  const d = chest(...boxes, slide("slides", ["side_l", "side_r", ...sides], 3));
  const r = derive(d);
  it("is in the CSV, in a column of its own", () => {
    expect(cutListCsv(cutList(d, r))).toContain('Hardware,Kind,Qty,Spec,Note\n"AcmeCo slide, 350 mm",drawer_slide,3,length_mm 350,"3 pairs (6 runners), for 3 drawers"\n');
  });
  it("is on the printed hardware list", () => {
    const sheet = workshopDrawings(d, r, { date: "1 Jan 2027" }).find((s) => s.kind === "hardware")!;
    expect(JSON.stringify(sheet.marks)).toContain("3 pairs (6 runners), for 3 drawers. length_mm 350");
  });
});
