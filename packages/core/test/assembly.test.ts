// What's needed to build from the printed pack: the order to put a piece
// together, where its drawer slides go, and the screws, dowels, glue and
// finish its joints call for. Every piece here is invented.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  assemblyOrder,
  cutListCsv,
  cutList,
  derive,
  drillingList,
  emptyDesign,
  fixingsList,
  heldPairs,
  pairKey,
  partSheetTexts,
  recordConsoleOps,
  slidePositions,
  textWidth_mm,
  workStages,
  workshopDrawings,
  type Axis,
  type Box,
  type Design,
  type Op,
  type Sheet,
} from "../src/index.js";

type Span = [number, number];
const AXES = ["x", "y", "z"] as const;

/** A panel by its box: as thick as its material, from the low end of its thickness. */
function panel(id: string, name: string, material: string, thickness: Axis, grain: Axis, x: Span, y: Span, z: Span): Op {
  const spans = { x, y, z };
  const placed = Object.fromEntries(AXES.map((a) => [a, { start: { at: String(spans[a][0]) }, ...(a === thickness ? {} : { end: { at: String(spans[a][1]) } }) }]));
  return { op: "add_panel", id, name, material, thickness_axis: thickness, grain_axis: grain, ...placed } as unknown as Op;
}
const joint = (type: string, host: string, guest: string, more: object = {}): Op => ({ op: "add_joint", id: `${guest}_${type}_${host}`, type, host, guest, ...more }) as unknown as Op;
const sheetGood = (id: string, mm: number): Op => ({ op: "define_material", id, name: `${mm} mm ply`, kind: "sheet", thickness_mm: mm, grained: true }) as unknown as Op;
const slide = (id: string, connects: string[], x: string, y: string, z: string, more: object = {}): Op =>
  ({
    op: "set_hardware",
    id,
    kind: "drawer_slide",
    name: "AcmeCo Glide 450",
    connects,
    qty: 1,
    spec: { length_mm: 450, setback_mm: 3 },
    shape: [{ name: "slide", min_mm: [0, 0, 0], max_mm: [450, 45, 13] }],
    place: { x, y, z, length_axis: "z" },
    ...more,
  }) as unknown as Op;

const build = (...ops: Op[]): Design => applyOps(emptyDesign("test"), ops);
const order = (design: Design) => assemblyOrder(design, derive(design))!;
const texts = (s: Sheet) => s.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));

/** Three drawers, one above another, each on a pair of slides. */
const stack = build(
  ...[sheetGood("ply18", 18), sheetGood("ply12", 12), sheetGood("ply6", 6)],
  panel("side_l", "Left side", "ply18", "x", "y", [0, 18], [0, 800], [0, 500]),
  panel("side_r", "Right side", "ply18", "x", "y", [482, 500], [0, 800], [0, 500]),
  panel("base", "Base", "ply18", "y", "x", [18, 482], [40, 58], [0, 500]),
  joint("dado", "side_l", "base", { depth: "6" }),
  joint("dado", "side_r", "base", { depth: "6" }),
  panel("dl", "Drawer side, left", "ply12", "x", "z", [31, 43], [80, 260], [30, 482]),
  panel("dr", "Drawer side, right", "ply12", "x", "z", [457, 469], [80, 260], [30, 482]),
  panel("df", "Drawer front", "ply12", "z", "x", [43, 457], [80, 260], [470, 482]),
  panel("db", "Drawer back", "ply12", "z", "x", [43, 457], [80, 260], [30, 42]),
  panel("dbot", "Drawer bottom", "ply6", "y", "x", [43, 457], [90, 96], [42, 470]),
  ...["dl", "dr"].flatMap((s) => ["df", "db"].map((e) => joint("dado", s, e, { depth: "5" }))),
  ...["dl", "dr", "df", "db"].map((h) => joint("groove", h, "dbot", { depth: "5" })),
  slide("sl", ["side_l", "dl"], "side_l.right", "120", "29"),
  slide("sr", ["side_r", "dr"], "dr.right", "120", "29"),
  { op: "set_array", id: "stack", parts: ["dl", "dr", "df", "db", "dbot"], axis: "y", count: "3", pitch: "235" } as unknown as Op,
);

/** Three panels, each set in the other two by dados that run different ways, so none can go in last. */
const locked = build(
  sheetGood("ply", 18),
  panel("base", "Base", "ply", "y", "x", [0, 400], [0, 18], [0, 300]),
  panel("post", "Post", "ply", "x", "y", [0, 18], [0, 300], [300, 500]),
  panel("fin", "Fin", "ply", "z", "x", [18, 400], [18, 300], [290, 308]),
  joint("dado", "base", "fin", { depth: "6" }),
  joint("dado", "post", "fin", { depth: "6" }),
  joint("dado", "base", "post", { depth: "6" }),
);

/** A box with a solid top on pocket-screwed rails, a dowelled shelf and countersunk screws. */
const cupboard = build(
  sheetGood("ply18", 18),
  { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 20, grained: true } as unknown as Op,
  panel("left", "Left side", "ply18", "x", "y", [0, 18], [0, 600], [0, 400]),
  panel("right", "Right side", "ply18", "x", "y", [582, 600], [0, 600], [0, 400]),
  panel("shelf", "Shelf", "ply18", "y", "x", [18, 582], [300, 318], [0, 400]),
  panel("rail_f", "Front rail", "ply18", "y", "x", [18, 582], [582, 600], [320, 400]),
  panel("rail_b", "Back rail", "ply18", "y", "x", [18, 582], [582, 600], [0, 80]),
  panel("top", "Oak top", "oak", "y", "x", [-10, 610], [600, 620], [-10, 410]),
  ...["left", "right"].flatMap((s) => [joint("dowels", s, "shelf", { count: 3 }), joint("pocket_screws", s, "rail_f", { count: 2 }), joint("pocket_screws", s, "rail_b", { count: 2 })]),
  joint("screws", "rail_f", "top", { count: 3 }),
  joint("screws", "rail_b", "top", { count: 3 }),
);

const consolePiece = build(...recordConsoleOps());

/** The side each word in a step comes from: its axis, and which way is out. */
const SIDES: Record<string, [0 | 1 | 2, 1 | -1]> = { left: [0, -1], right: [0, 1], below: [1, -1], above: [1, 1], back: [2, -1], front: [2, 1] };

/** Whether a part sliding in along a straight line from one side goes through another. */
function blocked(part: Box, other: Box, [axis, out]: [0 | 1 | 2, 1 | -1]): boolean {
  return [0, 1, 2].every((i) => {
    const [lo, hi] = i !== axis ? [part.min[i]!, part.max[i]!] : out > 0 ? [part.min[i]!, Infinity] : [-Infinity, part.max[i]!];
    return Math.min(hi, other.max[i]!) - Math.max(lo, other.min[i]!) > 0.01;
  });
}

describe("the order to put a piece together", () => {
  // Worked out here from the boxes alone, not from the code that found the order.
  it.each([
    ["record console", consolePiece],
    ["drawer stack", stack],
    ["cupboard", cupboard],
  ])("never puts a part of the %s in through one that's already there", (_, design) => {
    const d = derive(design);
    const made = order(design);
    let checked = 0;
    for (const b of made.builds) {
      expect(b.problem).toBeUndefined();
      // One of each, since copies are built apart from one another.
      const inBuild = new Set(b.parts.filter((id) => b.make === 1 || !id.includes("#")));
      const there: string[] = [];
      for (const s of b.steps) {
        const from = /from (?:the )?(left|right|below|above|back|front)\.$/.exec(s.text)?.[1];
        const parts = s.parts.filter((id) => inBuild.has(id));
        if (from) {
          for (const id of parts) {
            for (const other of there) {
              expect(blocked(d.byId.get(id)!.nominal, d.byId.get(other)!.nominal, SIDES[from]!), `${s.text} ${id} through ${other}`).toBe(false);
              checked++;
            }
          }
        }
        there.push(...parts);
      }
    }
    expect(checked).toBeGreaterThan(5);
    // Every part goes in, in some build.
    expect(new Set(made.builds.flatMap((b) => b.steps.flatMap((s) => s.parts)))).toEqual(new Set(d.parts.map((p) => p.id)));
  });

  it("builds the drawers on their own, puts them in last, and numbers straight through", () => {
    const { builds } = order(stack);
    expect(builds.map((b) => b.make)).toEqual([3, 1]);
    const steps = builds.flatMap((b) => b.steps);
    expect(steps.map((s) => s.n)).toEqual(steps.map((_, i) => i + 1));
    expect(steps.at(-1)!.text).toMatch(/^Add Drawer × 3, from the front\.$/);
    expect(steps.at(-2)!.text).toBe("Fix the drawer slides to the sides and to the drawers.");
    // The bottom sits in grooves all round, so a side has to close on it.
    const drawer = builds[0]!.steps;
    const at = (id: string) => drawer.findIndex((s) => s.parts.includes(id));
    expect(at("dbot")).toBeLessThan(Math.max(at("dl"), at("dr")));
  });

  it("has the slides marked out while the parts that carry them are flat, and fitted once it stands", () => {
    const first = (design: Design) => order(design).builds.map((b) => b.steps[0]!);
    expect(first(stack).map((s) => [s.text, ...s.how])).toEqual([
      ["Mark and drill the slide screw holes in Drawer side, left and Drawer side, right, while they're flat.", "See the slide positions sheet."],
      ["Mark and drill the slide screw holes in Left side and Right side, while they're flat.", "See the slide positions sheet."],
    ]);
    // The fitting stays after the cabinet is up, since a fitted slide could block a part going in.
    const cabinet = order(stack).builds[1]!.steps;
    expect(cabinet.findIndex((s) => s.text.startsWith("Fix the drawer slides"))).toBeGreaterThan(cabinet.findIndex((s) => s.parts.includes("side_r")));
    // With no positions to go to, it's the maker's sheet.
    for (const s of first(consolePiece)) {
      expect(s.text).toBe("Mark and drill the slide screw holes in the parts that carry the slides, while they're flat.");
      expect(s.how).toEqual(["Their positions aren't set in the design. Take them from the maker's sheet."]);
    }
    expect(first(cupboard)[0]!.text).toMatch(/^Start with/);
  });

  it("says where glue goes, where screws go and what stays loose", () => {
    const steps = order(cupboard).builds.flatMap((b) => b.steps);
    const how = (id: string) => steps.find((s) => s.parts.includes(id))!.how.join(" ");
    expect(how("shelf")).toMatch(/Glue it to Left side\. 3 dowels, 8 × 30/);
    expect(how("rail_f")).toMatch(/^2 pocket screws, .+ from Front rail into Left side\.$/);
    expect(how("top")).toMatch(/3 screws, .+ through Front rail into Oak top/);
    expect(how("top")).toContain("Don't glue Oak top to Front rail or Back rail. Slot the screw holes across its grain, so the solid timber can move.");
  });

  it("leaves a hole that waits for the glue to the build that makes its part's last joint, and asks once", () => {
    const leg = (n: number, x: number, z: number) => panel(`leg${n}`, `Leg ${n}`, "oak", "x", "y", [x, x + 40], [0, 700], [z, z + 40]);
    const rail = (id: string, legs: number[], ...span: [Axis, Axis, Span, Span, Span]) => [panel(id, id, "ply18", ...span), ...legs.map((n) => joint("mortise_tenon", `leg${n}`, id))];
    const table = build(
      sheetGood("ply18", 18),
      { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 40, grained: true } as unknown as Op,
      ...[leg(1, 0, 0), leg(2, 760, 0), leg(3, 0, 560), leg(4, 760, 560)],
      ...rail("short_l", [1, 3], "x", "z", [11, 29], [600, 700], [40, 560]),
      ...rail("short_r", [2, 4], "x", "z", [771, 789], [600, 700], [40, 560]),
      ...rail("long_b", [1, 2], "z", "x", [40, 760], [600, 700], [11, 29]),
      ...rail("long_f", [3, 4], "z", "x", [40, 760], [600, 700], [571, 589]),
      { op: "set_cutout", id: "leg2", cut: "peg", shape: "circle", centre: { y: { at: "660" }, z: { at: "20" } }, diameter: "8", depth: "30", side: "left", after_glue: true } as unknown as Op,
    );
    const builds = order(table).builds;
    expect(builds.length).toBeGreaterThan(1);
    const asks = builds.flatMap((b, i) => b.steps.filter((s) => s.text === "Once the glue is dry, drill Leg 2.").map(() => i));
    expect(asks).toEqual([builds.length - 1]);
  });

  it("says so when no order is safe, rather than printing a wrong one", () => {
    const [only, ...more] = order(locked).builds;
    expect(more).toEqual([]);
    expect(only!.steps).toEqual([]);
    expect(only!.problem).toMatch(/^No safe order was found for this\./);
    const sheets = workshopDrawings(locked, derive(locked), { only: ["assembly"] });
    expect(sheets.map((s) => s.title)).toEqual(["Before you glue", "Exploded view", "Order to put it together"]);
    const written = texts(sheets[2]!).join(" ");
    expect(written).toContain("No safe order");
    expect(written).not.toContain("no part goes in after one that blocks it");
  });
});

/** A cabinet of every sort that has to take its moving parts last. */
const AXIS = { x: 0, y: 1, z: 2 } as const;

interface Kind {
  back: "none" | "grooved" | "overlay";
  door: "none" | "overlay" | "inset";
  on: "slides" | "grooved runners" | "runners under";
  drawers: number;
  wood?: "ply" | "solid sides" | "solid";
}
const X = { l: [0, 18], r: [582, 600] } as const;
function cabinet({ back, door, on, drawers, wood = "ply" }: Kind, ...more: Op[]): Design {
  const ops: Op[] = [
    ...[sheetGood("ply18", 18), sheetGood("ply12", 12), sheetGood("ply6", 6)],
    { op: "define_material", id: "oak18", name: "18 mm oak", kind: "solid", thickness_mm: 18, grained: true } as unknown as Op,
    panel("side_l", "Left side", wood === "ply" ? "ply18" : "oak18", "x", "y", [...X.l], [0, 800], [0, 500]),
    panel("side_r", "Right side", wood === "ply" ? "ply18" : "oak18", "x", "y", [...X.r], [0, 800], [0, 500]),
    panel("base", "Base", wood === "solid" ? "oak18" : "ply18", "y", "x", [18, 582], [40, 58], [20, 480]),
    panel("top", "Top", wood === "solid" ? "oak18" : "ply18", "y", "x", [18, 582], [782, 800], [20, 480]),
    ...["side_l", "side_r"].flatMap((s) => ["base", "top"].map((g) => joint("dado", s, g, { depth: "6" }))),
    panel("shelf", "Shelf", "ply18", "y", "x", [19, 581], [720, 738], [30, 440]),
  ];
  if (back === "grooved") ops.push(panel("back", "Back", "ply6", "z", "y", [18, 582], [58, 782], [10, 16]), joint("groove", "side_l", "back", { depth: "6", fit: "0.5" }), joint("groove", "side_r", "back", { depth: "6", fit: "0.5" }));
  if (back === "overlay") ops.push(panel("back", "Back", "ply6", "z", "y", [0, 600], [0, 800], [-6, 0]), joint("screws", "back", "side_l", { count: 3 }), joint("screws", "back", "side_r", { count: 3 }));
  if (door !== "none") {
    ops.push(door === "overlay" ? panel("door", "Door", "ply18", "z", "y", [1, 599], [1, 799], [500, 518]) : panel("door", "Door", "ply18", "z", "y", [20, 580], [60, 780], [482, 500]));
    ops.push({ op: "set_hardware", id: "hinges", kind: "hinge", name: "AcmeCo hinge", connects: ["door", "side_l"], qty: 2, spec: { opening_angle_deg: 100 } } as unknown as Op);
  }
  for (let n = 0; n < drawers; n++) {
    const y = 80 + 200 * n;
    const id = (s: string) => `${s}_${n}`;
    ops.push(
      panel(id("dl"), "Drawer side, left", "ply12", "x", "z", [31, 43], [y, y + 150], [30, 470]),
      panel(id("dr"), "Drawer side, right", "ply12", "x", "z", [557, 569], [y, y + 150], [30, 470]),
      panel(id("df"), "Drawer front", "ply12", "z", "x", [43, 557], [y, y + 150], [458, 470]),
      panel(id("db"), "Drawer back", "ply12", "z", "x", [43, 557], [y, y + 150], [30, 42]),
      panel(id("dbot"), "Drawer bottom", "ply6", "y", "x", [43, 557], [y + 10, y + 16], [42, 458]),
      ...["dl", "dr"].flatMap((s) => ["df", "db"].map((e) => joint("dado", id(s), id(e), { depth: "5" }))),
      ...["dl", "dr", "df", "db"].map((h) => joint("groove", id(h), id("dbot"), { depth: "5" })),
    );
    for (const [hand, side, box] of [["l", "side_l", id("dl")], ["r", "side_r", id("dr")]] as const) {
      if (on === "slides") ops.push({ op: "set_hardware", id: id(`slide_${hand}`), kind: "drawer_slide", name: "AcmeCo Glide 450", connects: [side, box], qty: 1, spec: { length_mm: 450 } } as unknown as Op);
      else {
        const runner = id(`run_${hand}`);
        const [inside, reach] = on === "grooved runners" ? [13, [y + 60, y + 72]] : [30, [y - 12, y]];
        ops.push(
          { ...panel(runner, hand === "l" ? "Runner left" : "Runner right", "ply12", "y", "z", hand === "l" ? [18, 18 + inside] : [582 - inside, 582], reach as Span, [30, 470]), tags: ["runner"] } as Op,
          joint("screws", side, runner, { count: 2 }),
        );
        if (on === "grooved runners") ops.push(joint("groove", box, runner, { depth: "6", fit: "1" }));
      }
    }
  }
  return build(...ops, ...more);
}

describe("a cabinet's moving parts", () => {
  const kinds = (["none", "grooved", "overlay"] as const).flatMap((back) =>
    (["none", "overlay", "inset"] as const).flatMap((door) => (["slides", "grooved runners", "runners under"] as const).flatMap((on) => [1, 3].map((drawers): Kind => ({ back, door, on, drawers })))),
  );

  it.each(kinds)("go in once it's whole, by a clear way, and with no glue: $back back, $door door, $drawers on $on", (kind) => {
    const design = cabinet(kind);
    const d = derive(design);
    const made = order(design);
    expect(made.builds.map((b) => b.problem).filter(Boolean)).toEqual([]);
    const last = made.builds.at(-1)!;
    const moving = (id: string) => (id === "shelf" ? 1 : /^d(l|r|f|b|bot)_/.test(id) ? 2 : id === "door" ? 3 : 0);
    // Fixed parts, runners among them, then the shelf, then every drawer, then the door.
    const went = last.steps.flatMap((s) => s.parts.map(moving));
    expect(went).toEqual([...went].sort());
    expect(new Set(last.steps.flatMap((s) => s.parts))).toEqual(new Set(d.parts.map((p) => p.id)));
    const there: string[] = [];
    for (const s of last.steps) {
      const from = /from (?:the )?(left|right|below|above|back|front)\.$/.exec(s.text)?.[1];
      // Copies go in one at a time, and a drawer goes in whole.
      const groups = s.parts.some((id) => moving(id) === 2) ? [...new Set(s.parts.map((id) => id.split("_").at(-1)!))].map((n) => s.parts.filter((id) => id.endsWith(`_${n}`))) : s.parts.map((id) => [id]);
      for (const g of groups) {
        for (const id of from ? g : []) for (const other of there) expect(blocked(d.byId.get(id)!.nominal, d.byId.get(other)!.nominal, SIDES[from!]!), `${s.text} ${id} through ${other}`).toBe(false);
        there.push(...g);
      }
      if (s.parts.some((id) => moving(id) === 2)) expect(s.how.join(" ")).toMatch(kind.on === "slides" ? /runs on its slides/ : /slides on its runners, with no glue/);
      if (s.parts.some((id) => id.startsWith("run_"))) expect(s.how.join(" ")).not.toMatch(/[Gg]lue/);
    }
  });

  it("say so when a fixed part leaves a drawer no way in", () => {
    const design = cabinet({ back: "grooved", door: "none", on: "slides", drawers: 1 }, panel("post", "Post", "ply18", "x", "y", [291, 309], [58, 782], [480, 500]), joint("screws", "base", "post", { count: 1 }), joint("screws", "top", "post", { count: 1 }));
    const last = order(design).builds.at(-1)!;
    expect(last.steps).toEqual([]);
    expect(last.problem).toMatch(/Drawer can't go in once the rest is together, since Post is in the way/);
  });

  it("put a tray into its drawer before the drawer goes in", () => {
    const design = cabinet(
      { back: "grooved", door: "overlay", on: "slides", drawers: 1 },
      panel("tl", "Tray side, left", "ply6", "x", "z", [56, 62], [120, 180], [60, 300]),
      panel("tr", "Tray side, right", "ply6", "x", "z", [538, 544], [120, 180], [60, 300]),
      panel("tbot", "Tray bottom", "ply6", "y", "x", [62, 538], [120, 126], [60, 300]),
      joint("dado", "tl", "tbot", { depth: "2" }),
      joint("dado", "tr", "tbot", { depth: "2" }),
      { op: "set_hardware", id: "ts", kind: "drawer_slide", name: "AcmeCo tray slide", connects: ["dl_0", "tl"], qty: 1, spec: { length_mm: 240 } } as unknown as Op,
      { op: "set_hardware", id: "ts2", kind: "drawer_slide", name: "AcmeCo tray slide", connects: ["dr_0", "tr"], qty: 1, spec: { length_mm: 240 } } as unknown as Op,
    );
    const { builds } = order(design);
    expect(builds.map((b) => b.problem).filter(Boolean)).toEqual([]);
    expect(builds).toHaveLength(3);
    expect(builds[1]!.steps.at(-1)!.parts).toEqual(expect.arrayContaining(["tl", "tr", "tbot"]));
  });
});

describe("what holds each pair of parts", () => {
  const frame = () =>
    build(
      sheetGood("ply18", 18),
      { op: "define_material", id: "oak18", name: "Oak", kind: "solid", thickness_mm: 18, grained: true } as unknown as Op,
      { op: "define_material", id: "oak6", name: "Thin oak", kind: "solid", thickness_mm: 6, grained: true } as unknown as Op,
      panel("stile_l", "Left stile", "oak18", "z", "y", [0, 60], [0, 600], [0, 18]),
      panel("stile_r", "Right stile", "oak18", "z", "y", [340, 400], [0, 600], [0, 18]),
      panel("rail_t", "Top rail", "oak18", "z", "x", [60, 340], [540, 600], [0, 18]),
      panel("rail_b", "Bottom rail", "oak18", "z", "x", [60, 340], [0, 60], [0, 18]),
      panel("field", "Panel", "oak6", "z", "y", [60, 340], [60, 540], [6, 12]),
      ...["stile_l", "stile_r"].flatMap((s) => ["rail_t", "rail_b"].map((r) => joint("dowels", s, r, { count: 2 }))),
      ...["stile_l", "stile_r", "rail_t", "rail_b"].map((h) => joint("groove", h, "field", { depth: "8" })),
    );
  const woods = (["ply", "solid sides", "solid"] as const).flatMap((wood) =>
    (["none", "grooved", "overlay"] as const).flatMap((back) =>
      (["none", "overlay", "inset"] as const).flatMap((door) =>
        (["slides", "grooved runners", "runners under"] as const).flatMap((on) => [1, 3].map((drawers): [string, Design] => [`${wood}, ${back} back, ${door} door, ${drawers} on ${on}`, cabinet({ back, door, on, drawers, wood })])),
      ),
    ),
  );

  const oak = (id: string, mm: number) => ({ op: "define_material", id, name: id, kind: "solid", thickness_mm: mm, grained: true }) as unknown as Op;
  const WOODS = { ply: ["ply18", "ply18", "ply6"], "solid top or bottom": ["ply18", "oak18", "oak6"], "all solid": ["oak18", "oak18", "oak6"] } as const;
  type Wood = keyof typeof WOODS;
  /** A 400 mm top on a frame of four rails, joined one way all round. */
  const onRails = (wood: Wood, type: string, rails: string[] = ["front", "back", "left", "right"]) => {
    const [r, t] = WOODS[wood];
    return build(
      ...[sheetGood("ply18", 18), sheetGood("ply6", 6), oak("oak18", 18), oak("oak6", 6)],
      panel("front", "Front rail", r, "z", "x", [18, 782], [620, 700], [382, 400]),
      panel("back", "Back rail", r, "z", "x", [18, 782], [620, 700], [0, 18]),
      panel("left", "Left rail", r, "x", "z", [0, 18], [620, 700], [0, 400]),
      panel("right", "Right rail", r, "x", "z", [782, 800], [620, 700], [0, 400]),
      ...["left", "right"].flatMap((s) => ["front", "back"].map((g) => joint("dado", s, g, { depth: "6" }))),
      panel("top", "Top", t, "y", "x", [0, 800], [700, 718], [0, 400]),
      ...rails.map((g) => (type === "dado" ? joint(type, "top", g, { depth: "6" }) : joint(type, "top", g, type === "butt" ? {} : { count: 3 }))),
    );
  };
  /** A drawer box whose bottom sits in the grooves named, with its grain either way. */
  const tray = (wood: Wood, grain: "x" | "z", grooves: string[], overBack = false) => {
    const [s, , b] = WOODS[wood];
    return build(
      ...[sheetGood("ply18", 18), sheetGood("ply6", 6), oak("oak18", 18), oak("oak6", 6)],
      panel("dl", "Box left", s, "x", "z", [0, 18], [0, 120], [0, 400]),
      panel("dr", "Box right", s, "x", "z", [482, 500], [0, 120], [0, 400]),
      panel("df", "Box front", s, "z", "x", [18, 482], [0, 120], [382, 400]),
      panel("db", "Box back", s, "z", "x", [18, 482], [overBack ? 16 : 0, 120], [0, 18]),
      ...["dl", "dr"].flatMap((h) => ["df", "db"].map((g) => joint("dado", h, g, { depth: "6" }))),
      panel("bottom", "Bottom", b, "y", grain, [18, 482], [10, 16], [overBack ? 0 : 18, 382]),
      ...grooves.map((h) => joint("groove", h, "bottom", { depth: "6" })),
      ...(overBack ? [joint("screws", "db", "bottom", { count: 2 })] : []),
    );
  };
  const cases = (Object.keys(WOODS) as Wood[]).flatMap((wood): [string, Design][] => [
    ...["butt", "dowels", "dado", "screws"].flatMap((type): [string, Design][] => [
      [`${wood}: top, ${type} to four rails`, onRails(wood, type)],
      [`${wood}: top, ${type} to front and back rails`, onRails(wood, type, ["front", "back"])],
    ]),
    ...(["x", "z"] as const).flatMap((grain): [string, Design][] => [
      [`${wood}: bottom, three grooves, grain ${grain}`, tray(wood, grain, ["dl", "dr", "df"])],
      [`${wood}: bottom, three grooves and screwed back, grain ${grain}`, tray(wood, grain, ["dl", "dr", "df"], true)],
      [`${wood}: bottom, two grooves, grain ${grain}`, tray(wood, grain, ["dl", "dr"])],
      [`${wood}: bottom, four grooves, grain ${grain}`, tray(wood, grain, ["dl", "dr", "df", "db"])],
    ]),
  ]);
  /** Two ends with a front and a back rail between them, and a top if it's wanted. */
  const ends = (wood: Wood, type: string, top: boolean) => {
    const [r, e] = WOODS[wood];
    return build(
      ...[sheetGood("ply18", 18), oak("oak18", 18)],
      panel("left", "Left side", e, "x", "y", [0, 18], [0, 700], [0, 400]),
      panel("right", "Right side", e, "x", "y", [782, 800], [0, 700], [0, 400]),
      panel("front", "Front rail", r, "z", "x", [18, 782], [620, 700], [382, 400]),
      panel("back", "Back rail", r, "z", "x", [18, 782], [620, 700], [0, 18]),
      ...["left", "right"].flatMap((s) => ["front", "back"].map((g) => joint(type, s, g, type === "dowels" ? { count: 2 } : {}))),
      ...(top ? [panel("top", "Top", e, "y", "x", [0, 800], [700, 718], [0, 400]), ...["front", "back"].map((g) => joint("dowels", "top", g, { count: 3 }))] : []),
    );
  };
  /** A panel in a groove on two cheeks that nothing else joins. */
  const cheeks = (wood: Wood) => {
    const [r, , p] = WOODS[wood];
    return build(
      ...[sheetGood("ply18", 18), sheetGood("ply6", 6), oak("oak18", 18), oak("oak6", 6)],
      panel("cl", "Left cheek", r, "x", "z", [0, 18], [0, 120], [0, 400]),
      panel("cr", "Right cheek", r, "x", "z", [482, 500], [0, 120], [0, 400]),
      panel("tray", "Tray", p, "y", "z", [18, 482], [40, 46], [0, 400]),
      ...["cl", "cr"].map((h) => joint("groove", h, "tray", { depth: "6" })),
    );
  };
  const between = (Object.keys(WOODS) as Wood[]).flatMap((wood): [string, Design][] => [
    ...["dowels", "butt"].flatMap((type) => [false, true].map((top): [string, Design] => [`${wood}: rails, ${type} between ends${top ? ", with a top" : ""}`, ends(wood, type, top)])),
    [`${wood}: panel between two cheeks`, cheeks(wood)],
  ]);
  const everything = [...woods, ...cases, ...between, ["cupboard", cupboard], ["record console", consolePiece], ["drawer stack", stack], ["frame", frame()]] as [string, Design][];

  it.each(everything)("%s: one instruction each, room to move, and nothing left unheld", (what, design) => {
    const d = derive(design);
    const name = (id: string) => d.byId.get(d.byId.get(id)!.source)!.name;
    const has = (text: string, n: string) => new RegExp(`(^|[^\\w])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(text);
    const seen = new Set<string>();
    const solid = (id: string) => design.materials.find((m) => m.id === d.byId.get(id)!.material)!.kind === "solid";
    const rigid: { a: string; b: string; line: string; pinned: boolean; step: string }[] = [];
    const captured = (id: string) => {
      const sides = d.joints.filter((j) => j.guest === id && ["groove", "dado"].includes(j.type)).map((j) => [j.axis!, d.byId.get(j.host)!.nominal.min[AXIS[j.axis!]]! > d.byId.get(id)!.nominal.min[AXIS[j.axis!]]!] as const);
      return sides.some(([a, far]) => far && sides.some(([b, other]) => a === b && !other));
    };
    for (const b of order(design).builds) {
      expect(b.problem).toBeUndefined();
      const held: string[] = [];
      const there: string[] = [];
      const whole = new Set<string>();
      for (const s of b.steps) {
        const mine = s.parts.filter((id) => b.make === 1 || !id.includes("#"));
        const drawer = /^Add Drawer( ×|,|$)/.test(s.text);
        // Its own joints were checked in its own build.
        if (drawer) for (const id of mine) whole.add(id);
        const lines = s.how.map((h) => h.replace(/^Each: /, ""));
        for (const j of d.joints) {
          const own = mine.includes(j.host) && there.includes(j.guest) ? j.host : mine.includes(j.guest) && there.includes(j.host) ? j.guest : null;
          if (!own || drawer) continue;
          const other = own === j.host ? j.guest : j.host;
          const on = (h: string) => has(h, name(other)) && (has(h, name(own)) || /^[Gg]lue it to/.test(h));
          const glued = lines.filter((h) => /^([Gg]lue|Don't glue|Leave)/.test(h) && on(h));
          const screws = lines.filter((h) => /^\d+ (pocket )?screws?,/.test(h) && on(h));
          expect(glued.length, `${s.text} ${own} and ${other}: ${lines.join(" ")}`).toBeLessThanOrEqual(1);
          expect(glued.length + screws.length, `${s.text} ${own} and ${other} say nothing`).toBeGreaterThan(0);
          const line = glued[0] ?? "";
          const slotted = /Slot the screw holes/.test(line);
          if (slotted) expect(screws.length, line).toBeGreaterThan(0);
          if (/^[Gg]lue/.test(line) || screws.length) held.push(own, other);
          // Pins fix a board whether or not there's glue.
          const pinned = ["dowels", "domino", "mortise_tenon"].includes(j.type);
          if (pinned || !/^(Don't|Leave)/.test(line)) rigid.push({ a: own, b: other, line, pinned, step: lines.join(" ") });
          seen.add(j.id);
        }
        there.push(...mine);
      }
      for (const id of there.filter((x) => !whole.has(x))) {
        const joined = d.joints.some((j) => (j.host === id || j.guest === id) && there.includes(j.host) && there.includes(j.guest) && !(/^run_/.test(j.guest) && /^d[lr]_/.test(j.host)));
        if (joined && !captured(id)) expect(held, `${id} is left dry`).toContain(id);
      }
    }
    expect(seen.size).toBeGreaterThan(1);
    const flags = order(design).builds.flatMap((b) => b.steps.flatMap((s) => s.how.filter((h) => /check this joint can take it/.test(h))));
    if (!between.some(([w]) => w === what) && !rigid.some((r) => r.pinned)) expect(flags).toEqual([]);
    for (const p of d.parts.filter((x) => solid(x.id))) {
      const i = AXIS[p.width_axis];
      const meets = (r: { a: string; b: string }) => [r.a, r.b].includes(p.id) && ((q) => !(solid(q.id) && q.width_axis === p.width_axis))(d.byId.get(r.a === p.id ? r.b : r.a)!);
      const pins = rigid.filter((r) => r.pinned && meets(r));
      const ends = pins.flatMap((r) => ((q) => [q.nominal.min[i]!, q.nominal.max[i]!].map((v) => Math.min(p.nominal.max[i]!, Math.max(p.nominal.min[i]!, v))))(d.byId.get(r.a === p.id ? r.b : r.a)!));
      if (pins.length && Math.max(...ends) - Math.min(...ends) >= 150) {
        for (const r of pins) expect(r.step, `${p.name} is pinned and the step doesn't say so`).toMatch(new RegExp(`${name(p.id)}[^.]* solid and moves?`));
        for (const s of order(design).builds.flatMap((b) => b.steps.flatMap((x) => x.how))) if (has(s.split(/ to | dry /)[0]!, name(p.id))) expect(s).not.toMatch(/can move|lets it move/);
      }
      const spots = rigid.flatMap(({ a, b, line, pinned }) => {
        if (a !== p.id && b !== p.id) return [];
        const q = d.byId.get(a === p.id ? b : a)!;
        if (solid(q.id) && q.width_axis === p.width_axis) return [];
        const [from, to] = [q.nominal.min[i]!, q.nominal.max[i]!].map((v) => Math.min(p.nominal.max[i]!, Math.max(p.nominal.min[i]!, v))) as [number, number];
        const place = / in one place only, (.*), so /.exec(line)?.[1] ?? "";
        if (pinned) return [from, to];
        const level = d.parts.find((x) => place.includes(`level with ${x.name}`));
        if (level) return [Math.min(to, Math.max(from, (level.nominal.min[i]! + level.nominal.max[i]!) / 2))];
        if (p.width_axis === "z" && /front/.test(place)) return [to];
        if (p.width_axis === "y" && /bottom/.test(place)) return [from];
        if (p.width_axis === "x" && /middle/.test(place)) return [(from + to) / 2];
        return [from, to];
      });
      if (spots.length && Math.max(...spots) - Math.min(...spots) >= 150) expect(flags.some((f) => has(f.split(/ (is|are) solid/)[0]!, name(p.id))), `${p.name} can't move and no step says so`).toBe(true);
    }
  });

  it("leaves ply as it was", () => {
    for (const [what, design] of everything.filter(([w]) => w.startsWith("ply"))) for (const h of heldPairs(design, derive(design)).values()) expect(["glue", "screws", "slides"], what).toContain(h.hold);
  });

  it("glues a solid board at one edge and says how the rest is held", () => {
    const how = (design: Design) => order(design).builds.flatMap((b) => b.steps.flatMap((s) => s.how)).join(" ");
    for (const type of ["butt"]) {
      const text = how(onRails("solid top or bottom", type, ["front", "back"]));
      expect(text).toMatch(/Glue it to Front rail\./);
      expect(text).toContain("Don't glue Top to Back rail. Hold it with something that lets it move, such as buttons or slotted screws.");
    }
    const bottom = heldPairs(tray("solid top or bottom", "z", ["dl", "dr", "df"]), derive(tray("solid top or bottom", "z", ["dl", "dr", "df"])));
    expect(bottom.get(pairKey("df", "bottom"))).toMatchObject({ hold: "one place", place: "in the middle" });
    for (const side of ["dl", "dr"]) expect(bottom.get(pairKey(side, "bottom"))).toMatchObject({ hold: "dry", grooved: true });
    expect(how(tray("solid top or bottom", "z", ["dl", "dr", "df"]))).toMatch(/Leave Bottom dry in the groove in Box (left|right).*, so it can move\./);
  });

  it("flags a rail between solid ends, and a solid top pinned front and back", () => {
    const text = (design: Design) => order(design).builds.flatMap((b) => b.steps.flatMap((s) => [s.text, ...s.how])).join(" ");
    const flag = (names: string) => `${names} solid and moves across its grain, so check this joint can take it before you glue.`;
    const plain = text(ends("solid top or bottom", "dowels", false));
    expect(plain).toContain(flag("Left side is"));
    expect(plain).toContain(flag("Right side is"));
    expect(plain).not.toContain("buttons");
    const topped = text(ends("solid top or bottom", "dowels", true));
    expect(topped).toMatch(/Glue it to (Front rail and Back rail|Back rail and Front rail)\./);
    expect(topped).toContain(flag("Top is"));
    expect(topped).not.toMatch(/buttons|can move/);
  });

  it("puts the glue where the pins are, and claims no movement when they span the board", () => {
    const text = (design: Design) => order(design).builds.flatMap((b) => b.steps.flatMap((s) => s.how)).join(" ");
    const flag = "Top is solid and moves across its grain, so check this joint can take it before you glue.";
    const rails = onRails("solid top or bottom", "butt", ["front", "left"]);
    const back = text(applyOps(rails, [joint("dowels", "top", "back", { count: 3 })]));
    expect(back).toContain("Glue it to Back rail.");
    expect(back).toContain("Don't glue Top to Front rail. Hold it with something that lets it move");
    expect(back).toContain("Glue Top to Left rail in one place only, level with Back rail, so the solid timber can move");
    expect(back).not.toContain(flag);
    for (const type of ["dowels", "domino", "mortise_tenon"]) {
      const side = text(applyOps(onRails("solid top or bottom", "screws", ["front", "back"]), [joint(type, "top", "left", {})]));
      expect(side, type).toContain("Glue Top to Left rail in one place only, at the front.");
      expect(side, type).toContain("Slot the screw holes across its grain. ");
      expect(side, type).toContain(flag);
      expect(side, type).not.toContain("can move");
    }
  });

  it("just glues a solid carcass whose grain matches", () => {
    const design = cabinet({ back: "grooved", door: "none", on: "slides", drawers: 1, wood: "solid" });
    const pairs = heldPairs(design, derive(design));
    for (const s of ["side_l", "side_r"]) for (const g of ["base", "top"]) expect(pairs.get(pairKey(s, g))!.hold).toBe("glue");
  });

  it("keeps the glue in a solid side when a cleat is screwed to it", () => {
    const plain = cabinet({ back: "none", door: "none", on: "slides", drawers: 1, wood: "solid sides" });
    const design = applyOps(plain, [panel("cleat", "Cleat", "ply18", "y", "z", [18, 60], [600, 618], [50, 450]), joint("screws", "side_l", "cleat", { count: 3 })]);
    const rule = (a: string, b: string) => heldPairs(design, derive(design)).get(pairKey(a, b))!.hold;
    expect(rule("side_l", "cleat")).toBe("slots");
    expect(rule("side_l", "base")).toBe("one place");
    expect(rule("side_r", "base")).toBe("one place");
  });

  it("leaves a solid panel free only when it's in a groove all round, and glues ply whatever its fit", () => {
    const framed = heldPairs(frame(), derive(frame()));
    expect(framed.get(pairKey("stile_l", "field"))!.hold).toBe("floats");
    const open = applyOps(frame(), [{ op: "delete_joint", id: "field_groove_rail_b" } as unknown as Op]);
    expect(heldPairs(open, derive(open)).get(pairKey("stile_l", "field"))!.hold).toBe("dry");
    expect(heldPairs(open, derive(open)).get(pairKey("rail_t", "field"))!.hold).toBe("one place");
    const ply = cabinet({ back: "grooved", door: "none", on: "grooved runners", drawers: 1 });
    const pairs = heldPairs(ply, derive(ply));
    expect(pairs.get(pairKey("side_l", "back"))!.hold).toBe("glue");
    expect(pairs.get(pairKey("dl_0", "run_l_0"))!.hold).toBe("slides");
  });

  it("never says no joint holds a part that a later step holds", () => {
    for (const [, design] of woods) {
      const d = derive(design);
      for (const s of order(design).builds.at(-1)!.steps) {
        if (/no joint|No joint/.test(s.how.join(" "))) for (const id of s.parts) expect(d.joints.some((j) => j.host === id || (j.guest === id && !/^d/.test(j.host))), `${s.text} ${s.how.join(" ")}`).toBe(false);
      }
    }
  });
});

describe("where the drawer slides go", () => {
  const at = (design: Design, part: string, face?: string) => slidePositions(derive(design))!.parts.filter((p) => p.part === part && (!face || p.face === face));
  const sizes = (design: Design, part: string) => at(design, part).flatMap((p) => p.places.map((s) => [s.up_mm, s.back_mm, s.length_mm]));

  it("measures each from its own part's bottom and front edges, on both hands", () => {
    // Front of the slide is at 29 + 450 = 479, the sides' front edge at 500 and the drawers' at 482.
    const up = [120, 355, 590];
    expect(at(stack, "side_l").map((p) => [p.face, p.front])).toEqual([["right", "front"]]);
    expect(at(stack, "side_r").map((p) => [p.face, p.front])).toEqual([["left", "front"]]);
    expect(sizes(stack, "side_l")).toEqual(up.map((u) => [u, 21, 450]));
    expect(sizes(stack, "side_r")).toEqual(up.map((u) => [u, 21, 450]));
  });

  it("gives each arrayed drawer its own slide, in the same place", () => {
    for (const copy of ["", "#2", "#3"]) {
      expect(at(stack, `dl${copy}`).map((p) => p.face)).toEqual(["left"]);
      expect(at(stack, `dr${copy}`).map((p) => p.face)).toEqual(["right"]);
      for (const side of ["dl", "dr"]) expect(sizes(stack, side + copy), side + copy).toEqual([[40, 3, 450]]);
    }
  });

  it("names the maker's figures as the maker's, and gives no screw hole without them", () => {
    expect(slidePositions(derive(stack))!.maker).toEqual([{ slide: "AcmeCo Glide 450", figures: ["length 450 mm", "setback 3 mm"] }]);
    const sheet = workshopDrawings(stack, derive(stack), { only: ["assembly"], paper: "A3" }).find((s) => s.kind === "slides")!;
    const written = texts(sheet);
    expect(written).toContain("AcmeCo Glide 450, the maker's figures: length 450 mm, setback 3 mm.");
    expect(written).toContain("Screw holes aren't in the design. Take them from the maker's sheet.");
    expect(sheet.dims).toContainEqual({ view: "side_l right", along: "C", kind: "slide", values_mm: [590, 21, 450] });
  });

  const withHoles = (spec: object) => applyOps(stack, [slide("sl", ["side_l", "dl"], "side_l.right", "120", "29", { spec }), slide("sr", ["side_r", "dr"], "dr.right", "120", "29", { spec })]);
  const line = { screw_line_height_mm: 37, screw_holes_from_front_mm: "69, 37, 261; plus 19, 243 with chipboard screws" };

  it("gives the maker's screw holes on the cabinet, from its own edges, on both hands", () => {
    const design = withHoles(line);
    // The slide's underside is 120 up and its front 21 back, and the next drawers are 235 and 470 higher.
    const want = [157, 392, 627].map((up_mm) => ({ up_mm, back_mm: [58, 90, 282], more: { back_mm: [40, 264], when: "with chipboard screws" } }));
    for (const side of ["side_l", "side_r"]) expect(at(design, side).flatMap((p) => p.places.map((s) => s.holes)), side).toEqual(want);
    expect(at(design, "dl").flatMap((p) => p.places.map((s) => s.holes))).toEqual([undefined]);
    for (const paper of ["A4", "A3"] as const) {
      const sheet = workshopDrawings(design, derive(design), { only: ["assembly"], paper }).find((s) => s.kind === "slides")!;
      expect(texts(sheet)).toEqual(expect.arrayContaining(["Holes up", "157", "392", "627"]));
      expect(texts(sheet).join(" ")).toContain("A, B and C: holes back 58, 90 and 282. With chipboard screws, also back 40 and 264.");
      expect(texts(sheet).join(" ")).toMatch(/Mark out from them, not from the end of the metal/);
      expect(texts(sheet).join(" ")).not.toMatch(/Screw holes aren't in the design/);
      expect(sheet.dims).toContainEqual({ view: "side_r left", along: "A", kind: "slide holes", values_mm: [157, 58, 90, 282, 40, 264] });
      // Every dot sits at its own size on the picture, whichever side the front is.
      const dots = sheet.marks.flatMap((m) => (m.kind === "circle" && m.r_mm === 0.45 ? [m] : []));
      expect(dots).toHaveLength(2 * 3 * 5);
      // Holes 18 apart still read as separate dots.
      for (const [i, a] of dots.entries()) for (const b of dots.slice(i + 1)) expect(Math.hypot(a.cx_mm - b.cx_mm, a.cy_mm - b.cy_mm)).toBeGreaterThan(1);
    }
  });

  it.each([
    ["no height", { screw_holes_from_front_mm: "37, 69" }],
    ["no holes", { screw_line_height_mm: 37 }],
    ["holes it can't read", { screw_line_height_mm: 37, screw_holes_from_front_mm: "37 and 69, or as the jig has them" }],
    ["a height it can't read", { screw_line_height_mm: "see sheet", screw_holes_from_front_mm: "37, 69" }],
    ["a hole past the back of the side", { screw_line_height_mm: 37, screw_holes_from_front_mm: "37, 690" }],
    ["a hole past the back of the slide", { screw_line_height_mm: 37, screw_holes_from_front_mm: "37, 460" }],
    ["a comma that may be a decimal point", { screw_line_height_mm: 37, screw_holes_from_front_mm: "37,5, 69" }],
    ["a hole at nothing", { screw_line_height_mm: 37, screw_holes_from_front_mm: "0, 37" }],
    ["the same hole twice", { screw_line_height_mm: 37, screw_holes_from_front_mm: "37, 69; plus 37 with chipboard screws" }],
    ["a line above the top of the side", { screw_line_height_mm: 900, screw_holes_from_front_mm: "37" }],
  ])("gives no hole with %s", (_, spec) => {
    const design = withHoles(spec);
    expect(slidePositions(derive(design))!.parts.flatMap((p) => p.places).some((s) => s.holes)).toBe(false);
    const sheet = workshopDrawings(design, derive(design), { only: ["assembly"] }).find((s) => s.kind === "slides")!;
    expect(texts(sheet)).toContain("Screw holes aren't in the design. Take them from the maker's sheet.");
  });

  const holesOf = (design: Design, id: string) => slidePositions(derive(design))!.parts.flatMap((p) => p.places.filter((s) => s.hardware === id && s.holes).map((s) => [p.part, s.holes!.up_mm]));
  const shaped = (...boxes: [number[], number[]][]) => slide("sl", ["side_l", "dl"], "side_l.right", "120", "29", { spec: line, shape: boxes.map(([min_mm, max_mm], i) => ({ name: `b${i}`, min_mm, max_mm })) });

  it("gives holes only when what's against the cabinet reaches the slide's own underside and front", () => {
    // The third size is how far out from the cabinet's side.
    const good = applyOps(stack, [shaped([[0, 0, 0], [450, 45, 2]], [[0, 0, 2], [450, 14, 13]])]);
    expect(holesOf(good, "sl")).toEqual([["side_l", 157]]);
    const inset = applyOps(stack, [shaped([[50, 20, 0], [400, 45, 2]], [[0, 0, 2], [450, 45, 13]])]);
    expect(slidePositions(derive(inset))!.parts.some((p) => p.part === "side_l")).toBe(true);
    expect(holesOf(inset, "sl")).toEqual([]);
    const brackets = applyOps(stack, [shaped([[0, 0, 0], [100, 45, 2]], [[350, 0, 0], [450, 45, 2]], [[0, 0, 2], [450, 45, 13]])]);
    expect(holesOf(brackets, "sl")).toEqual([]);
  });

  it("gives no hole when two parts of the cabinet could carry the slide", () => {
    const two = applyOps(withHoles(line), [panel("post", "Post", "ply18", "x", "y", [31, 49], [58, 800], [0, 500])]);
    expect(at(two, "post").length).toBeGreaterThan(0);
    expect(holesOf(two, "sl")).toEqual([]);
  });

  it("gives no hole on a side cut through or cut where they go, or while a drawer side isn't joined to its box", () => {
    const cut = applyOps(withHoles(line), [{ op: "set_cutout", id: "side_l", cut: "slot", shape: "rect", z: { start: { at: "400" }, size: "50" }, y: { start: { at: "140" }, size: "30" } } as unknown as Op]);
    expect(holesOf(cut, "sl")).toEqual([]);
    const thin = applyOps(withHoles(line), [{ op: "set_cutout", id: "side_l", cut: "slot", shape: "rect", depth: "12", side: "right", z: { start: { at: "400" }, size: "50" }, y: { start: { at: "140" }, size: "30" } } as unknown as Op]);
    expect(derive(thin).byId.get("side_l")!.profile!.recesses).toHaveLength(1);
    expect(holesOf(thin, "sl")).toEqual([]);
    expect(holesOf(cut, "sr").length).toBeGreaterThan(0);
    const whole = withHoles(line);
    const alone = applyOps({ ...whole, joints: whole.joints.filter((j) => !JSON.stringify(j).includes('"dl"')) }, [slide("sl", ["side_l", "dl"], "side_l.right + 3", "120", "29", { spec: line, shape: [{ name: "slide", min_mm: [0, 0, 0], max_mm: [450, 45, 10] }] })]);
    expect(holesOf(alone, "sl").filter(([id]) => String(id).startsWith("dl"))).toEqual([]);
  });

  const pin = (id: string, side: string, cut: string, y: string, z: string): Op => ({ op: "set_cutout", id, cut, shape: "circle", centre: { y: { at: y }, z: { at: z } }, diameter: "5", depth: "10", side, note: "Shelf pins" }) as unknown as Op;

  it("keeps the holes beside a recess that's clear of them, and drops them where a screw would meet one", () => {
    const up = (...ops: Op[]) => holesOf(applyOps(withHoles(line), ops), "sl").length;
    expect(up()).toBe(1);
    expect(up(pin("side_l", "right", "clear", "700", "250"))).toBe(1);
    // On the line of holes, 157 up and 58 back, whichever face it's cut from: 18 mm ply leaves 8.
    expect(up(pin("side_l", "right", "on", "157", "442"))).toBe(0);
    expect(up(pin("side_l", "left", "behind", "157", "442"))).toBe(0);
  });

  it("puts the slides' screw holes on the sheet of the side they go in, and on the drilling list", () => {
    const design = withHoles(line);
    const d = derive(design);
    const notes = partSheetTexts(design, d).filter((t) => t.parts.some((p) => p.startsWith("side_"))).flatMap((t) => t.notes).filter((n) => n.includes("screw holes"));
    expect(notes).toHaveLength(2);
    for (const n of notes) expect(n).toMatch(/9 screw holes in the (right|left) face for .+, centres 157, 392 and 627 along, 58, 90 and 282 from the face edge\. With chipboard screws, 6 more at 157, 392 and 627 along, 40 and 264 from the face edge\./);
    const rows = drillingList(design, d).filter((r) => r.holes.includes("slide screw holes"));
    expect(rows.filter((r) => r.holes === "slide screw holes").reduce((n, r) => n + r.count * r.qty, 0)).toBe(18);
    expect(rows.every((r) => r.diameter_mm === null && r.depth_mm === null)).toBe(true);
    const sides = workStages(d, cutList(design, d))!.flat.filter((r) => r.parts.some((p) => p.startsWith("side_")));
    expect(sides.flatMap((r) => r.jobs)).toContain("9 screw holes for the drawer slides");
  });

  it("names the edge a part's holes are measured from when its row draws one that stands another way", () => {
    // One plain drawer bay facing the front, and the same bay turned to face the right.
    const bay = (n: string, turned: boolean): Op[] => {
      const at = (x: Span, y: Span, z: Span): [Span, Span, Span] => (turned ? [[z[0] + 1000, z[1] + 1000], y, x] : [x, y, z]);
      const [thick, deep] = turned ? (["z", "x"] as const) : (["x", "z"] as const);
      const put = (id: string, mat: string, t: Axis, g: Axis, x: Span, y: Span, z: Span) => panel(`${id}${n}`, `${id}${n}`, mat, t, g, ...at(x, y, z));
      const rail = (id: string, connects: string[], off: string): Op => ({ ...slide(`${id}${n}`, connects.map((c) => c + n), off, "120", "29", { spec: line }), place: turned ? { x: "1029", y: "120", z: off, length_axis: "x" } : { x: off, y: "120", z: "29", length_axis: "z" } }) as unknown as Op;
      return [
        put("sl", "ply18", thick, "y", [0, 18], [0, 800], [0, 500]),
        put("sr", "ply18", thick, "y", [482, 500], [0, 800], [0, 500]),
        put("base", "ply18", "y", thick, [18, 482], [40, 58], [0, 500]),
        ...["sl", "sr"].map((h) => joint("butt", h + n, `base${n}`)),
        put("dl", "ply12", thick, deep, [31, 43], [80, 260], [30, 482]),
        put("dr", "ply12", thick, deep, [457, 469], [80, 260], [30, 482]),
        put("df", "ply12", deep, thick, [43, 457], [80, 260], [470, 482]),
        put("db", "ply12", deep, thick, [43, 457], [80, 260], [30, 42]),
        ...["dl", "dr"].flatMap((a) => ["df", "db"].map((e) => joint("dado", a + n, e + n, { depth: "5" }))),
        rail("rl", ["sl", "dl"], "18"),
        rail("rr", ["sr", "dr"], "469"),
      ];
    };
    const design = build(sheetGood("ply18", 18), sheetGood("ply12", 12), ...bay("1", false), ...bay("2", true));
    const d = derive(design);
    const row = cutList(design, d).rows.find((r) => r.parts.includes("sl1"))!;
    expect(row.parts).toEqual(["sl1", "sr1", "sl2", "sr2"]);
    const notes = partSheetTexts(design, d).find((t) => t.parts.includes("sl1"))!.notes;
    // The sheet draws one that faces the front, so the turned pair can't say "face edge". Each hole is 58, 90 or 282 back from the right.
    for (const id of ["sl1", "sr1"]) expect(notes.find((t) => t.includes(`On ${id} only`))).toContain("157 along, 58, 90 and 282 from the face edge");
    for (const id of ["sl2", "sr2"]) expect(notes.find((t) => t.includes(`On ${id} only`))).toContain("157 along from its bottom end, 218, 410 and 442 from its left edge");
    const centres = (id: string) => drillingList(design, d).find((r) => r.part.includes(id) && r.holes === "slide screw holes")!.centres[0];
    expect(centres("sl1")).toBe("157 along, 58 from the face edge");
    expect(centres("sl2")).toBe("157 along from its bottom end, 442 from its left edge");
  });

  it("does the fixed parts first and leaves the drawers until the openings are measured", () => {
    const s = workStages(derive(stack), cutList(stack, derive(stack)))!;
    const ids = (rows: { parts: string[] }[]) => rows.flatMap((r) => r.parts);
    expect(ids(s.flat)).toEqual(expect.arrayContaining(["side_l", "side_r"]));
    expect(ids(s.measured)).toContain("dl");
    expect(ids(s.flat)).not.toContain("dl");
    expect([...ids(s.flat), ...ids(s.measured)].sort()).toEqual(derive(stack).parts.map((p) => p.id).sort());
  });

  it("names a slide that's off its side when another sits against that side", () => {
    const design = applyOps(stack, [slide("sl2", ["side_l", "dl"], "side_l.right + 5", "200", "29", { name: "AcmeCo Glide 300" })]);
    const said = texts(workshopDrawings(design, derive(design), { only: ["assembly"] }).find((s) => s.kind === "slides")!).join(" ");
    expect(said).toMatch(/AcmeCo Glide 300: its position isn't set in the design on [^.]*Left side/);
    expect(said).not.toMatch(/No slide's model is against/);
  });

  it("keeps eight drawers' table on the sheet", () => {
    const design = applyOps(withHoles(line), [{ op: "set_array", id: "stack", parts: ["dl", "dr", "df", "db", "dbot"], axis: "y", count: "8", pitch: "90" } as unknown as Op]);
    const sheets = workshopDrawings(design, derive(design), { only: ["assembly"], paper: "A4" }).filter((s) => s.kind === "slides");
    for (const s of sheets) for (const m of s.marks) if (m.kind === "text" && /holes back|^(69|78)\d$/.test(m.text)) expect(m.y_mm).toBeLessThan(176);
  });

  it("keeps the letters off the holes and a long list inside its column", () => {
    const many = Array.from({ length: 14 }, (_, i) => 20.5 + i * 30);
    for (const list of ["37, 383", many.join(", ")])
      for (const paper of ["A4", "A3"] as const) {
        const design = withHoles({ screw_line_height_mm: 22, screw_holes_from_front_mm: list });
        const sheet = workshopDrawings(design, derive(design), { only: ["assembly"], paper }).find((s) => s.kind === "slides")!;
        const round = (r: number) => sheet.marks.flatMap((m) => (m.kind === "circle" && m.r_mm === r ? [m] : []));
        const dots = round(0.45);
        expect(dots).toHaveLength(6 * list.split(",").length);
        if (list === "37, 383") for (const l of round(2.1)) for (const o of dots) expect(Math.hypot(l.cx_mm - o.cx_mm, l.cy_mm - o.cy_mm)).toBeGreaterThan(2.5);
        const rows = texts(sheet).filter((t) => /holes back/.test(t));
        expect(rows).toHaveLength(2);
        expect(Math.max(...rows.map((t) => t.length))).toBeLessThan(70);
      }
  });

  it("says so when a slide has no model, or its model isn't against a part", () => {
    const d = derive(consolePiece);
    expect(slidePositions(d)).toMatchObject({ parts: [], unset: [{ why: "no model" }] });
    const sheet = workshopDrawings(consolePiece, d, { only: ["assembly"] }).find((s) => s.kind === "slides")!;
    expect(texts(sheet).join(" ")).toMatch(/its position isn't set in the design, on the drawer or on the cabinet\. Follow the maker's sheet\./);
    expect(sheet.dims).toEqual([]);

    const floating = applyOps(stack, [slide("sl", ["side_l", "dl"], "200", "120", "29")]);
    const apart = slidePositions(derive(floating))!;
    expect(apart.parts.some((p) => p.part.startsWith("dl") || p.part === "side_l")).toBe(false);
    expect(apart.unset).toEqual([expect.objectContaining({ why: "apart", parts: expect.arrayContaining(["side_l", "dl"]) })]);
  });

  it("prints no slide sheet for a piece with no slides", () => {
    expect(slidePositions(derive(cupboard))).toBeNull();
    expect(workshopDrawings(cupboard, derive(cupboard)).some((s) => s.kind === "slides")).toBe(false);
  });
});

describe("the sheets to build from", () => {
  it.each(["A4", "A3"] as const)("write every word inside the frame and clear of the others, on %s", (paper) => {
    const wrong: string[] = [];
    for (const design of [stack, cupboard, locked, consolePiece, applyOps(stack, [slide("sl", ["side_l", "dl"], "side_l.right", "120", "29", { spec: { screw_line_height_mm: 37, screw_holes_from_front_mm: "37, 69, 261; plus 19, 243, 284 with chipboard screws" } })])]) {
      for (const s of workshopDrawings(design, derive(design), { paper, only: ["assembly", "lists"] })) {
        const boxes = s.marks.flatMap((m) => {
          if (m.kind !== "text") return [];
          const w = textWidth_mm(m.text, m.size_mm, m.bold);
          const back = m.anchor === "middle" ? w / 2 : m.anchor === "end" ? w : 0;
          const [up, down] = [0.72 * m.size_mm, 0.18 * m.size_mm];
          const [x0, x1, y0, y1] = m.vertical ? [m.x_mm - up, m.x_mm + down, m.y_mm + back - w, m.y_mm + back] : [m.x_mm - back, m.x_mm - back + w, m.y_mm - up, m.y_mm + down];
          return [{ text: m.text, x0, x1, y0, y1 }];
        });
        boxes.forEach((a, i) => {
          if (a.x0 < 10 || a.x1 > s.width_mm - 10 || a.y0 < 10 || a.y1 > s.height_mm - 10) wrong.push(`${s.title}: ${a.text} runs off`);
          for (const b of boxes.slice(i + 1)) if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) wrong.push(`${s.title}: ${a.text} and ${b.text}`);
        });
      }
    }
    expect(wrong).toEqual([]);
  });

  it("names every part in the exploded view, with the step it goes in at", () => {
    const view = workshopDrawings(cupboard, derive(cupboard), { only: ["assembly"] }).find((s) => s.title === "Exploded view")!;
    const steps = order(cupboard).builds.flatMap((b) => b.steps);
    for (const p of derive(cupboard).parts) expect(texts(view)).toContain(`${p.name}, step ${steps.find((s) => s.parts.includes(p.id))!.n}`);
  });
});

describe("long tables and names", () => {
  const slats = (n: number, name: (i: number) => string) =>
    build(
      sheetGood("ply18", 18),
      panel("rail", "Rail", "ply18", "y", "x", [0, 40 * n + 40], [0, 18], [0, 300]),
      ...Array.from({ length: n }, (_, i) => panel(`s${i}`, name(i), "ply18", "x", "y", [20 + 40 * i, 38 + 40 * i], [18, 300], [0, 300])),
      panel("cap", "Cap", "ply18", "y", "x", [0, 40 * n + 40], [300, 318], [0, 300]),
      ...Array.from({ length: n }, (_, i) => [joint("dado", "rail", `s${i}`, { depth: "5" }), joint("dado", "cap", `s${i}`, { depth: "5" })]).flat(),
    );

  it("keep a step that joins a hundred parts clear of the title block, with every name", () => {
    const design = slats(100, (i) => `Upright divider with a long name ${i + 1}`);
    const sheets = workshopDrawings(design, derive(design), { only: ["assembly"] }).filter((s) => s.title.startsWith("Order"));
    for (const s of sheets) for (const m of s.marks) if (m.kind === "text" && /divider|long name/.test(m.text) && m.text !== design.name) expect(m.y_mm).toBeLessThan(s.height_mm - 36);
    const all = sheets.flatMap(texts).join(" ");
    for (let i = 1; i <= 100; i++) expect(all).toContain(`${i}`);
  });

  it("leave no row or two alone on the last page", () => {
    for (let n = 12; n < 50; n++) {
      const design = slats(n, (i) => `Slat ${i + 1}`);
      for (const paper of ["A4", "A3"] as const) {
        const pages = workshopDrawings(design, derive(design), { only: ["assembly"], paper }).filter((s) => s.title.startsWith("Order"));
        const rows = pages.map((s) => texts(s).filter((t) => /^(Add|Start)/.test(t)).length);
        if (pages.length > 1) expect(rows.at(-1), `${n} slats on ${paper}: ${rows}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("shorten a long part's name in the exploded view, and keep its step", () => {
    const design = slats(3, (i) => `A very long name for an upright divider that goes on and on, number ${i + 1}`);
    const view = workshopDrawings(design, derive(design), { only: ["assembly"] }).find((s) => s.title === "Exploded view")!;
    expect(texts(view).filter((t) => /^A very long name.*…, step \d+$/.test(t))).toHaveLength(3);
  });

  it("say what's true of several slides once, and leave words in a figure as they are", () => {
    const design = cabinet({ back: "none", door: "none", on: "slides", drawers: 3 });
    const named = applyOps(
      design,
      [0, 1, 2].flatMap((n) => (["l", "r"] as const).map((h) => ({ op: "set_hardware", id: `slide_${h}_${n}`, kind: "drawer_slide", name: `AcmeCo Glide ${h === "l" ? "left" : "right"} ${n + 1}`, connects: [`side_${h}`, `d${h}_${n}`], qty: 1, spec: { length_mm: 450, side_length_mm: "16 with chipboard screws" } }) as unknown as Op)),
    );
    const sheet = workshopDrawings(named, derive(named), { only: ["assembly"] }).find((s) => s.kind === "slides")!;
    const all = texts(sheet).join(" ");
    expect(all.match(/maker's figures/g)).toHaveLength(1);
    expect(all.match(/positions aren't set/g)).toHaveLength(1);
    for (let n = 1; n <= 3; n++) for (const h of ["left", "right"]) expect(all).toContain(`AcmeCo Glide ${h} ${n}`);
    expect(all).toContain("16 with chipboard screws.");
    expect(all).not.toContain("screws mm");
  });
});

describe("the fixings on the lists", () => {
  it("counts the screws and dowels the joints place, by kind and size", () => {
    const d = derive(cupboard);
    const { rows } = fixingsList(cupboard, d);
    expect(rows.map((r) => [r.kind, r.qty])).toEqual([
      ["countersunk screw", 6],
      ["pocket screw", 8],
      ["dowel", 6],
    ]);
    expect(rows[2]).toMatchObject({ name: "Dowel, 8 × 30 mm", diameter_mm: 8, length_mm: 30 });
    // As many as the fixings drawn in the joints, so the list and the holes agree.
    expect(rows.reduce((n, r) => n + r.qty, 0)).toBe(d.joints.flatMap((j) => j.features.filter((f) => f.kind === "fastener")).length);
  });

  it("leaves bought hardware's screws to its maker, and dominos to the hardware list", () => {
    const { rows, notes } = fixingsList(stack, derive(stack));
    expect(rows).toEqual([]);
    expect(notes).toEqual(["Screws for the slides: see the maker's sheet. They aren't counted here.", "Wood glue, for the glued joints."]);
    const pegged = applyOps(cupboard, [{ op: "delete_joint", id: "shelf_dowels_left" } as unknown as Op, joint("domino", "left", "shelf")]);
    expect(fixingsList(pegged, derive(pegged)).rows.map((r) => r.name).join()).not.toMatch(/domino/i);
  });

  it("puts the same counts on the printed list and in the spreadsheet", () => {
    const d = derive(cupboard);
    const fixings = fixingsList(cupboard, d);
    const printed = texts(workshopDrawings(cupboard, d, { only: ["lists"] }).find((s) => s.kind === "hardware")!);
    const csv = cutListCsv(cutList(cupboard, d), fixings);
    for (const r of fixings.rows) {
      expect(printed.join(" ")).toContain(r.name);
      expect(csv).toContain(`"${r.name}",${r.kind},${r.qty},${r.diameter_mm},${r.length_mm}`);
    }
    for (const n of fixings.notes) expect(csv).toContain(n);
    // Asked for without them, the spreadsheet is as it was.
    expect(csv.startsWith(cutListCsv(cutList(cupboard, d)).trimEnd())).toBe(true);
  });
});

describe("cut depths with the notes off", () => {
  it.each(["A4", "A3"] as const)("print for every cut on every part sheet, on %s", (paper) => {
    for (const design of [consolePiece, stack]) {
      const d = derive(design);
      const sheets = workshopDrawings(design, d, { paper, only: ["parts"] }).filter((s) => s.kind === "part");
      for (const row of cutList(design, d).rows) {
        const written = texts(sheets.find((s) => s.title === `Part ${row.row}: ${row.name}`)!).join(" ");
        for (const m of row.machining) {
          const cut = /(?:dado|groove|rabbet) ([\d.]+) wide × ([\d.]+) deep/.exec(m);
          if (cut) expect(written, `${row.name}: ${m}`).toMatch(new RegExp(`${cut[1]} × ${cut[2]} deep`));
        }
      }
    }
  });
});
