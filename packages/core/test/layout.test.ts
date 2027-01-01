// Cutting layouts: parts placed on the sheets and lengths you buy,
// with the saw's kerf and the grain respected, the same way every time.

import { describe, expect, it } from "vitest";
import {
  applyOp,
  applyOps,
  cutLayout,
  cutList,
  cuttingPlan,
  cuttingPlanText,
  toBuy,
  toBuyText,
  derive,
  diffDesigns,
  emptyDesign,
  OpError,
  sawSteps,
  sawStepsText,
  stockSettings,
  type CutLayout,
  type Design,
  type Op,
  type PlacedPart,
} from "../src/index.js";

/** A flat part: its length runs along x, which is the grain. */
const part = (id: string, material: string, length: number, width: number, at = 0): Op => ({
  op: "add_panel",
  id,
  name: id.replace(/_\d+$/, "").replace(/_/g, " "),
  material,
  thickness_axis: "z",
  grain_axis: "x",
  x: { start: { at: String(at) }, size: String(length) },
  y: { start: { at: "0" }, size: String(width) },
  z: { start: { at: "0" } },
});

const materials: Op[] = [
  { op: "define_material", id: "ply18", name: "18 mm birch ply", kind: "sheet", thickness_mm: 18, grained: true },
  { op: "define_material", id: "mdf16", name: "16 mm MDF", kind: "sheet", thickness_mm: 16, grained: false },
  { op: "define_material", id: "fir", name: "42 mm Douglas fir", kind: "solid", thickness_mm: 42, grained: true },
  { op: "define_material", id: "oak", name: "30 mm oak", kind: "solid", thickness_mm: 30, grained: true },
];

// A bookcase and a bench, for Alex's workshop in Fairhaven.
const pieces: Op[] = [
  part("side_1", "ply18", 1800, 300),
  part("side_2", "ply18", 1800, 300, 2000),
  ...[1, 2, 3, 4].map((k) => part(`shelf_${k}`, "ply18", 764, 300, 4000 + 1000 * k)),
  part("back", "ply18", 1800, 800, 9000),
  ...[1, 2, 3].map((k) => part(`door_${k}`, "mdf16", 1100, 700, 11000 + 2000 * k)),
  ...[1, 2, 3, 4].map((k) => part(`leg_${k}`, "fir", 720, 42, 20000 + 1000 * k)),
  ...[1, 2, 3, 4].map((k) => part(`long_rail_${k}`, "fir", 1200, 90, 30000 + 2000 * k)),
  ...[1, 2].map((k) => part(`short_rail_${k}`, "fir", 500, 90, 40000 + 1000 * k)),
  part("bench_top", "oak", 1200, 600, 50000),
];

const build = (extra: Op[] = []): Design => applyOps(emptyDesign("Fairhaven bench"), [...materials, ...pieces, ...extra]);
const layoutOf = (d: Design): CutLayout => cutLayout(d, cutList(d, derive(d)));
const of = (l: CutLayout, id: string) => l.materials.find((m) => m.material === id)!;

/** How much of the stock a placed part covers, along it and across it. */
const footprint = (p: PlacedPart) => (p.rotated ? [p.width_mm, p.length_mm] : [p.length_mm, p.width_mm]) as [number, number];

describe("cutting layouts", () => {
  it("pins the sheets and lengths to buy for a small piece", () => {
    const l = layoutOf(build());
    expect(l.kerf_mm).toBe(3);
    expect(l.trim_mm).toBe(10);
    expect(l.buy.map((b) => b.text)).toEqual([
      "2 sheets of 18 mm birch ply 2400 × 1200",
      "1 sheet of 16 mm MDF 2400 × 1200",
      "2 lengths of 90 × 42 Douglas fir at 3000",
      "1 length of 42 × 42 Douglas fir at 3000",
      "1 length of 300 × 30 oak at 3000",
    ]);
    expect(of(l, "ply18").stock).toHaveLength(2);
    expect(of(l, "fir").stock.map((s) => `${s.width_mm}:${s.parts.map((p) => p.length_mm).join("+")}`)).toEqual([
      "90:1200+1200+500",
      "90:1200+1200+500",
      "42:720+720+720+720",
    ]);
    // By area: 5800 × 90 of rail from 6000 × 90, and 2880 × 42 of leg from 3000 × 42.
    expect(of(l, "fir").waste_pct).toBe(3.5);
    for (const m of l.materials) expect(m.unplaced).toEqual([]);
  });

  it("keeps a kerf between parts and every part inside the trim", () => {
    for (const extra of [[], [{ op: "set_stock", kerf_mm: 4.5, trim_mm: 15 } as Op]]) {
      const l = layoutOf(build(extra));
      const { kerf_mm: kerf, trim_mm: trim } = l;
      for (const m of l.materials) {
        for (const s of m.stock) {
          const edge = m.kind === "sheet" ? trim : 0;
          const boxes = s.parts.map((p) => {
            const [w, h] = footprint(p);
            return { x0: p.x_mm, y0: p.y_mm, x1: p.x_mm + w, y1: p.y_mm + h };
          });
          for (const b of boxes) {
            expect(b.x0).toBeGreaterThanOrEqual(edge - 0.01);
            expect(b.y0).toBeGreaterThanOrEqual(edge - 0.01);
            expect(b.x1).toBeLessThanOrEqual(s.length_mm - edge + 0.01);
            expect(b.y1).toBeLessThanOrEqual(s.width_mm - edge + 0.01);
          }
          boxes.forEach((a, i) =>
            boxes.slice(i + 1).forEach((b) => {
              const apart = a.x1 + kerf <= b.x0 + 0.01 || b.x1 + kerf <= a.x0 + 0.01 || a.y1 + kerf <= b.y0 + 0.01 || b.y1 + kerf <= a.y0 + 0.01;
              expect(apart, `${m.material}: parts closer than the kerf`).toBe(true);
            }),
          );
        }
      }
    }
  });

  it("keeps the grain along a grained sheet, and turns parts where there's no grain", () => {
    const l = layoutOf(build());
    for (const s of of(l, "ply18").stock) for (const p of s.parts) expect(p.rotated).toBe(false);
    // Three 1100 × 700 doors fit one sheet only if they're turned.
    const mdf = of(l, "mdf16");
    expect(mdf.stock).toHaveLength(1);
    expect(mdf.stock[0]!.parts.every((p) => p.rotated)).toBe(true);
    const grained = layoutOf(build([{ op: "define_material", id: "mdf16", name: "16 mm oak veneer MDF", kind: "sheet", thickness_mm: 16, grained: true }]));
    expect(of(grained, "mdf16").stock).toHaveLength(2);
    expect(of(grained, "mdf16").stock.flatMap((s) => s.parts).every((p) => !p.rotated)).toBe(true);
  });

  it("gives the same layout every time", () => {
    expect(JSON.stringify(layoutOf(build()))).toBe(JSON.stringify(layoutOf(build())));
    const d = build();
    const list = cutList(d, derive(d));
    expect(cutLayout(d, list)).toEqual(cutLayout(d, list));
  });

  it("glues up a solid part wider than a board, and says so", () => {
    const oak = of(layoutOf(build()), "oak");
    expect(oak.stock).toHaveLength(1);
    // Two 1200 boards and a kerf don't fit 2400, so it's one 3000.
    expect(oak.stock[0]!.parts.map((p) => [p.part, p.board, p.length_mm, p.width_mm])).toEqual([
      ["bench_top", [1, 2], 1200, 300],
      ["bench_top", [2, 2], 1200, 300],
    ]);
    expect(oak.notes).toEqual(["bench top is 600 mm wide, more than a 300 mm board, so it's a glue-up of 2 boards 300 mm wide. Glue them up, then cut to width"]);
    expect(oak.stock[0]!.offcuts).toEqual([{ x_mm: 2406, y_mm: 0, length_mm: 594, width_mm: 300 }]);

    // A material that comes in wide boards needs no glue-up.
    const wide = layoutOf(build([{ op: "define_material", id: "oak", name: "30 mm oak", kind: "solid", thickness_mm: 30, grained: true, board_max_width_mm: 650 }]));
    expect(of(wide, "oak").notes).toEqual([]);
    expect(of(wide, "oak").buy.map((b) => b.text)).toEqual(["1 length of 600 × 30 oak at 2400"]);
  });

  it("lists a part too big for any stock, and lays out the rest", () => {
    const l = layoutOf(build([part("plinth", "ply18", 2500, 100, 60000), part("beam", "fir", 6000, 90, 70000)]));
    expect(of(l, "ply18").unplaced.map((u) => [u.part, u.reason])).toEqual([
      ["plinth", "2500 × 100 mm doesn't fit a 2400 × 1200 sheet inside its 10 mm trim with the grain along the sheet"],
    ]);
    expect(of(l, "fir").unplaced.map((u) => [u.part, u.reason])).toEqual([
      ["beam", "6000 mm long, and the longest length is 3600 mm. Join two lengths, or add a longer stock length"],
    ]);
    expect(of(l, "ply18").stock).toHaveLength(2);
  });

  it("uses the design's sheet sizes, lengths, kerf and trim", () => {
    const l = layoutOf(
      build([
        { op: "set_stock", material: "ply18", sheet_mm: [2440, 1220] },
        { op: "set_stock", material: "fir", lengths_mm: [2400, 1800] },
        { op: "set_stock", kerf_mm: 0 },
      ]),
    );
    expect(of(l, "ply18").custom).toBe(true);
    expect(of(l, "ply18").buy.map((b) => b.text)).toEqual(["2 sheets of 18 mm birch ply 2440 × 1220"]);
    expect(of(l, "fir").lengths_mm).toEqual([1800, 2400]);
    // With no kerf, two 1200 boards fill a 2400 exactly.
    expect(of(l, "oak").buy.map((b) => b.text)).toEqual(["1 length of 300 × 30 oak at 2400"]);
    // Three lengths either way, and the two 500s need only an 1800.
    expect(of(l, "fir").buy.map((b) => b.text)).toEqual([
      "2 lengths of 90 × 42 Douglas fir at 2400",
      "1 length of 90 × 42 Douglas fir at 1800",
      "2 lengths of 42 × 42 Douglas fir at 1800",
    ]);
  });

  it("lays out a design saved before stock settings with the defaults", () => {
    const d = build();
    expect(d.stock).toBeUndefined();
    expect(stockSettings(d)).toEqual({ kerf_mm: 3, trim_mm: 10 });
    expect(of(layoutOf(d), "ply18").sheet_mm).toEqual([2400, 1200]);
    expect(of(layoutOf(d), "fir").lengths_mm).toEqual([2400, 3000, 3600]);
  });
});

describe("stock lengths you can carry home", () => {
  // Lengths stop at 3.6 m, and 2.4 m is the commonest at the yard.
  const fir = (ops: Op[]) => layoutOf(applyOps(emptyDesign("Rails"), [materials[2]!, ...ops]));
  const lengths = (l: CutLayout) => of(l, "fir").stock.map((s) => s.length_mm);

  it("never buys longer than 3600 by default", () => {
    const l = fir([1, 2, 3, 4, 5].map((k) => part(`rail_${k}`, "fir", 1700, 90, 2000 * k)));
    expect(Math.max(...lengths(l))).toBe(3600);
  });

  it("buys the least timber first, so two 1700 rails share one 3600 length", () => {
    expect(lengths(fir([1, 2].map((k) => part(`rail_${k}`, "fir", 1700, 90, 2000 * k))))).toEqual([3600]);
  });

  it("takes 2400 lengths when they cost no more timber", () => {
    expect(lengths(fir([1, 2, 3, 4].map((k) => part(`rail_${k}`, "fir", 1170, 90, 2000 * k))))).toEqual([2400, 2400]);
  });
});

describe("the set_stock operation", () => {
  it("sets stock, and null goes back to the default", () => {
    const d = applyOps(build(), [
      { op: "set_stock", kerf_mm: 2.5, trim_mm: 12 },
      { op: "set_stock", material: "fir", lengths_mm: [3600, 2400, 2400] },
    ]);
    expect(d.stock).toEqual({ kerf_mm: 2.5, trim_mm: 12, materials: { fir: { lengths_mm: [2400, 3600] } } });
    const back = applyOps(d, [
      { op: "set_stock", kerf_mm: null, trim_mm: null },
      { op: "set_stock", material: "fir", lengths_mm: null },
    ]);
    expect(back.stock).toBeUndefined();
    expect(JSON.stringify(back)).toBe(JSON.stringify(build()));
  });

  it("refuses stock it can't use, and says how to fix the call", () => {
    const d = build();
    const bad = (op: Omit<Extract<Op, { op: "set_stock" }>, "op">, msg: RegExp) => {
      expect(() => applyOp(d, { op: "set_stock", ...op })).toThrow(OpError);
      expect(() => applyOp(d, { op: "set_stock", ...op })).toThrow(msg);
    };
    bad({}, /needs kerf_mm, trim_mm, or a material/);
    bad({ kerf_mm: -1 }, /kerf_mm must be from 0 to 20 mm/);
    bad({ kerf_mm: 25 }, /kerf_mm must be from 0 to 20 mm/);
    bad({ trim_mm: 150 }, /trim_mm must be from 0 to 100 mm/);
    bad({ kerf_mm: "3" as unknown as number }, /kerf_mm must be a number/);
    bad({ sheet_mm: [2400, 1200] }, /Say which material/);
    bad({ material: "walnut", sheet_mm: [2400, 1200] }, /no material "walnut"/);
    bad({ material: "ply18" }, /Give sheet_mm, lengths_mm, widths_mm or owned for ply18/);
    bad({ material: "ply18", widths_mm: [90] }, /ply18 is sheet goods/);
    bad({ material: "fir", widths_mm: [0] }, /Each width must be above 0/);
    bad({ material: "fir", owned: [{ length_mm: 2400, width_mm: 90, qty: 0 }] }, /qty must be a whole number from 1 to 200/);
    bad({ material: "fir", owned: [{ length_mm: 2400, width_mm: 2000, qty: 1 }] }, /up to 1000 mm/);
    bad({ material: "ply18", lengths_mm: [2400] }, /ply18 is sheet goods/);
    bad({ material: "fir", sheet_mm: [2400, 1200] }, /fir is solid timber/);
    bad({ material: "ply18", sheet_mm: [2400] as unknown as [number, number] }, /sheet_mm must be \[length along the grain, width\]/);
    bad({ material: "ply18", sheet_mm: [2400, 15] }, /more than twice the 10 mm trim/);
    bad({ material: "fir", lengths_mm: [] }, /lengths_mm must list 1 to 20 lengths/);
    bad({ material: "fir", lengths_mm: [2400, -5] }, /Each length must be above 0/);
  });

  it("drops a material's stock when the material goes or changes kind", () => {
    const d = applyOps(emptyDesign("t"), [
      ...materials,
      { op: "set_stock", material: "ply18", sheet_mm: [2440, 1220] },
      { op: "set_stock", material: "fir", lengths_mm: [2400] },
    ]);
    expect(applyOp(d, { op: "delete_material", id: "ply18" }).stock).toEqual({ materials: { fir: { lengths_mm: [2400] } } });
    const solid = applyOp(d, { op: "define_material", id: "ply18", name: "18 mm birch", kind: "solid", thickness_mm: 18, grained: true });
    expect(solid.stock).toEqual({ materials: { fir: { lengths_mm: [2400] } } });
    // Renaming it keeps the stock.
    const renamed = applyOp(d, { op: "define_material", id: "ply18", name: "18 mm hoop pine ply", kind: "sheet", thickness_mm: 18, grained: true });
    expect(renamed.stock?.materials?.ply18).toEqual({ sheet_mm: [2440, 1220] });
  });

  it("says what changed in the version history", () => {
    const before = build();
    const after = applyOps(before, [
      { op: "set_stock", kerf_mm: 2.5 },
      { op: "set_stock", trim_mm: 0 },
      { op: "set_stock", material: "ply18", sheet_mm: [2440, 1220] },
      { op: "set_stock", material: "fir", lengths_mm: [2400, 3000, 3600] },
    ]);
    expect(diffDesigns(before, after)).toEqual([
      "Changed the saw kerf from 3 to 2.5 mm",
      "Changed the sheet trim from 10 to 0 mm",
      "Changed stock for fir to 2400, 3000 and 3600 mm lengths",
      "Changed stock for ply18 to 2440 × 1220 mm sheets",
    ]);
    const back = applyOp(after, { op: "set_stock", material: "ply18", sheet_mm: null });
    expect(diffDesigns(after, back)).toEqual(["Changed stock for ply18 back to the default"]);
  });
});

/** Makes the cuts on a pretend board, and returns the pieces left on the bench. */
function saw(l: CutLayout, m: CutLayout["materials"][number], s: CutLayout["materials"][number]["stock"][number]) {
  const t = m.kind === "sheet" && !s.owned ? l.trim_mm : 0;
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.06;
  let bench = [{ x: t, y: t, w: s.length_mm - 2 * t, h: s.width_mm - 2 * t }];
  const steps = sawSteps(s, m.kind, l.kerf_mm, l.trim_mm)!;
  expect(steps).not.toBeNull();
  for (const step of steps) {
    for (const c of step.cuts) {
      const rip = step.way === "rip";
      // The cut runs right across one piece on the bench, from edge to edge.
      const on = bench.find((b) =>
        rip
          ? near(b.x, c.x1_mm) && near(b.x + b.w, c.x2_mm) && c.y1_mm > b.y && c.y1_mm < b.y + b.h
          : near(b.y, c.y1_mm) && near(b.y + b.h, c.y2_mm) && c.x1_mm > b.x && c.x1_mm < b.x + b.w,
      )!;
      expect(on, `${s.label} ${step.way} ${c.size_mm}`).toBeDefined();
      // Its size is what's left on the near side, measured from that piece's own edge.
      expect(near(c.size_mm, rip ? c.y1_mm - on.y : c.x1_mm - on.x)).toBe(true);
      const [a, b] = rip
        ? [{ ...on, h: c.y1_mm - on.y }, { ...on, y: c.y1_mm + l.kerf_mm, h: on.y + on.h - c.y1_mm - l.kerf_mm }]
        : [{ ...on, w: c.x1_mm - on.x }, { ...on, x: c.x1_mm + l.kerf_mm, w: on.x + on.w - c.x1_mm - l.kerf_mm }];
      bench = [...bench.filter((q) => q !== on), a, b];
    }
  }
  for (const p of s.parts) {
    const [w, h] = footprint(p);
    expect(bench.some((b) => near(b.x, p.x_mm) && near(b.y, p.y_mm) && near(b.w, w) && near(b.h, h)), `${s.label} ${p.part}`).toBe(true);
  }
  return bench;
}

describe("the order of cuts", () => {
  const every = (d: Design) => {
    const l = layoutOf(d);
    for (const m of l.materials) for (const s of m.stock) saw(l, m, s);
    return l;
  };

  it("frees every part with cuts that run from edge to edge, in the order given", () => {
    every(build());
    every(build([{ op: "set_stock", material: "fir", owned: [{ length_mm: 3000, width_mm: 200, qty: 2 }] } as Op]));
  });

  it("holds for many mixes of parts, on grained and plain sheets", () => {
    // The same made-up sizes every run.
    let seed = 7;
    const pick = (lo: number, hi: number) => lo + ((seed = (seed * 1103515245 + 12345) % 2147483648) % (hi - lo + 1));
    for (let k = 0; k < 40; k++) {
      const ops = Array.from({ length: pick(1, 22) }, (_, i) => part(`p_${i}`, ["ply18", "mdf16"][pick(0, 1)]!, pick(60, 1500) + pick(0, 9) / 10, pick(30, 700), 3000 * i));
      every(applyOps(emptyDesign("Mixed parts"), [...materials, ...ops]));
    }
    // Sizes a few mm apart, where one part's cut falls within a kerf of the next one's.
    for (let k = 0; k < 200; k++) {
      const [L, W] = [[800, 300, 560], [560, 348, 200]];
      const ops = Array.from({ length: pick(4, 9) }, (_, i) => part(`p_${i}`, "ply18", L[pick(0, 2)]! - pick(0, 5), W[pick(0, 2)]! - pick(0, 5), 3000 * i));
      every(applyOps(emptyDesign("Near sizes"), [...materials, ...ops]));
    }
  });

  it("trims the sliver off alone when two parts end within a kerf of each other", () => {
    const sizes = [[601, 560], [800, 348], [800, 201], [797, 201], [301, 347]] as const;
    every(applyOps(emptyDesign("Sliver"), [...materials, ...sizes.map(([l, w], i) => part(`p_${i}`, "ply18", l, w, 3000 * i))]));
  });

  it("puts every step's number on the drawing, or names the parts it runs beside", () => {
    const sizes = [[1500, 500], [800, 300], [700, 300], [700, 45], [700, 40], [60, 300], [50, 500], [45, 300], [40, 300], [30, 500]] as const;
    const d = applyOps(emptyDesign("Small parts"), [...materials, ...sizes.map(([l, w], i) => part(`p_${i}`, "ply18", l, w, 3000 * i))]);
    const l = layoutOf(d);
    const texts = cuttingPlan(d, derive(d)).flatMap((x) => x.marks).flatMap((m) => (m.kind === "text" ? [m.text] : []));
    const said = texts.join(" ");
    const steps = of(l, "ply18").stock.flatMap((s) => sawSteps(s, "sheet", l.kerf_mm, l.trim_mm)!);
    steps.forEach((s, i) => expect(texts.includes(String(i + 1)) || new RegExp(`\\b${i + 1} ${s.way} [^;]*beside #`).test(said), `step ${i + 1}`).toBe(true));
  });

  it("numbers the cuts on a board that's only ripped", () => {
    const d = applyOps(emptyDesign("Two slats"), [
      ...materials,
      { op: "set_stock", material: "fir", owned: [{ length_mm: 900, width_mm: 190, qty: 1 }] } as Op,
      part("slat_1", "fir", 900, 90),
      part("slat_2", "fir", 900, 90, 3000),
    ]);
    const texts = cuttingPlan(d, derive(d)).flatMap((x) => x.marks).flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(texts.some((t) => t.startsWith("1 rip 90"))).toBe(true);
    expect(texts).toContain("1");
  });

  it("rips first when two rows break at different lengths, as no crosscut can run across both", () => {
    const d = applyOps(emptyDesign("Two rows"), [
      ...materials,
      { op: "set_stock", material: "ply18", owned: [{ length_mm: 2400, width_mm: 1210, qty: 1 }] } as Op,
      part("end_1", "ply18", 700, 600),
      part("end_2", "ply18", 700, 600, 1000),
      part("top", "ply18", 800, 600, 2000),
      part("shelf", "ply18", 740, 600, 3000),
      part("middle", "ply18", 650, 600, 4000),
    ]);
    const l = layoutOf(d);
    const steps = sawSteps(of(l, "ply18").stock[0]!, "sheet", l.kerf_mm, l.trim_mm)!;
    expect(steps[0]!.way).toBe("rip");
    expect(steps[0]!.cuts.map((c) => c.size_mm)).toEqual([600, 600]);
    expect(steps.slice(1).map((s) => s.way)).toEqual(["crosscut", "crosscut"]);
    expect(cuttingPlanText(l).join("\n")).toContain(`A, cuts in order: ${sawStepsText(steps)}.`);
    // The printed plan puts each step's number on its cuts, and says what to set under the sheet.
    const marks = cuttingPlan(d, derive(d)).flatMap((x) => x.marks).flatMap((m) => (m.kind === "text" ? [m.text] : []));
    expect(["1", "2", "3"].map((n) => marks.filter((t) => t === n).length)).toEqual(steps.map((x) => x.cuts.length));
    expect(marks.some((t) => t.startsWith("1 rip 600 (2 times);"))).toBe(true);
  });
});

// Issue #194: a material whose parts fit no stock went missing from the buy list.
describe("parts that fit no stock, on the buy list", () => {
  const small = (...extra: Op[]): Design => applyOps(emptyDesign("Fairhaven shelf"), [...materials, ...extra]);

  it("keeps the material there, with how many parts and the least size that holds them", () => {
    const l = layoutOf(small(part("top_1", "ply18", 2600, 400), part("top_2", "ply18", 2500, 800, 3000), part("rail", "fir", 4000, 90, 6000)));
    expect(l.buy).toEqual([]);
    expect(toBuy(l)).toEqual([
      "18 mm birch ply, not counted in the sheets: 2 parts fit no 2400 × 1200 sheet and need one at least 2620 × 820 mm, trim included",
      "42 mm Douglas fir, not counted in the lengths: 1 part fits no length on offer and needs a board at least 4000 mm long and 90 mm wide",
    ]);
    // A wide top is glued up from several boards, and every one of them has to be bought.
    const top = toBuy(layoutOf(small(part("top", "fir", 4000, 700))));
    expect(top).toEqual(["42 mm Douglas fir, not counted in the lengths: 1 part fits no length on offer and needs 3 boards at least 4000 mm long and 234 mm wide"]);
    expect(toBuyText(l)).toBe(`To buy: ${toBuy(l).join("; ")}.`);
    expect(cuttingPlanText(l)).toContain(toBuyText(l));
  });

  it("gives a size that does hold them, turned or not", () => {
    const parts = [part("mdf_1", "mdf16", 1300, 2500), part("mdf_2", "mdf16", 2700, 600, 3000)];
    expect(toBuy(layoutOf(small(...parts)))[0]).toContain("at least 2720 × 1320 mm");
    const l = layoutOf(small(...parts, { op: "set_stock", material: "mdf16", sheet_mm: [2720, 1320] }));
    expect(of(l, "mdf16").unplaced).toEqual([]);
    expect(toBuy(l)).toEqual(l.buy.map((b) => b.text));
  });

  it("says so beside the sheets that are counted, when only some fit", () => {
    const l = layoutOf(small(part("side", "ply18", 1800, 300), part("top", "ply18", 2600, 300, 3000)));
    expect(toBuy(l)).toEqual([
      "1 sheet of 18 mm birch ply 2400 × 1200",
      "18 mm birch ply, not counted in the sheets: 1 part fits no 2400 × 1200 sheet and needs one at least 2620 × 320 mm, trim included",
    ]);
  });

  it("leaves out what your own stock holds", () => {
    const mine: Op = { op: "set_stock", material: "ply18", owned: [{ length_mm: 3000, width_mm: 500, qty: 1 }] };
    const l = layoutOf(small(part("top", "ply18", 2600, 400), mine));
    expect(toBuy(l)).toEqual([]);
    expect(toBuyText(l)).toBe("Nothing to buy.");
  });

  it("prints it on the cutting plan, which doesn't call that nothing to cut", () => {
    const d = small(part("top", "ply18", 2600, 400));
    const words = cuttingPlan(d, derive(d)).flatMap((s) => s.marks.flatMap((m) => ("text" in m ? [m.text] : []))).join(" ");
    expect(words).toContain("To buy: 18 mm birch ply, not counted in the sheets: 1 part fits no 2400 × 1200 sheet");
    expect(words).not.toMatch(/Nothing to (buy|cut)/);
  });
});
