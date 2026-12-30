// Issue #148: Open slides out the drawers and swings the doors, worked out
// from the slides, hinges and runners a design records. Every piece here is
// invented, with round sizes: a 600 × 800 × 400 cabinet, and a 400 × 200 ×
// 300 box with a lid.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  emptyDesign,
  openableNamed,
  openAmounts,
  openPoses,
  placed,
  placedBox,
  recordConsoleOps,
  stepOpen,
  unplaced,
  whatOpens,
  whyNothingOpens,
  withNeeds,
  withoutThese,
  type Box,
  type Derived,
  type Openable,
  type Op,
  type Pose,
  type Vec3,
} from "../src/index.js";

type Range = [number, number];
/** A panel from its corners, as thick as its thinnest side. */
const panel = (id: string, name: string, x: Range, y: Range, z: Range, tags: string[] = []): Op => {
  const spans = { x, y, z };
  const size = (a: "x" | "y" | "z") => spans[a][1] - spans[a][0];
  const [t, , g] = (["x", "y", "z"] as const).toSorted((a, b) => size(a) - size(b));
  const run = (a: "x" | "y" | "z") => (a === t ? { start: { at: String(spans[a][0]) } } : { start: { at: String(spans[a][0]) }, size: String(size(a)) });
  return { op: "add_panel", id, name, material: `ply${size(t!)}`, thickness_axis: t, grain_axis: g, x: run("x"), y: run("y"), z: run("z"), tags } as Op;
};
const joint = (host: string, guest: string): Op => ({ op: "add_joint", id: `${guest}_to_${host}`, type: "screws", host, guest }) as Op;
const hw = (id: string, kind: string, connects: string[], more: Record<string, unknown> = {}): Op => ({ op: "set_hardware", id, kind, name: `AcmeCo ${id}`, connects, qty: 1, spec: { load_kg: 20 }, ...more }) as Op;
/** A block for hardware's model, placed by its corner. */
const model = (size: Vec3, at: Vec3) => ({ shape: [{ name: "body", min_mm: [0, 0, 0], max_mm: size }], place: { x: String(at[0]), y: String(at[1]), z: String(at[2]) } });

const mats: Op[] = [6, 12, 18].map((t) => ({ op: "define_material", id: `ply${t}`, name: `${t} mm ply`, kind: "sheet", thickness_mm: t, grained: true }) as Op);
const carcass: Op[] = [
  panel("side_l", "Left side", [0, 18], [0, 800], [0, 400]),
  panel("side_r", "Right side", [582, 600], [0, 800], [0, 400]),
  panel("base", "Base", [18, 582], [0, 18], [0, 400]),
  panel("top", "Top", [18, 582], [782, 800], [0, 400]),
  panel("back", "Back", [18, 582], [18, 782], [0, 6]),
  joint("side_l", "base"),
  joint("side_r", "base"),
  joint("side_l", "top"),
  joint("side_r", "top"),
  joint("base", "back"),
];
/** A drawer box from y0 to y1 with a front of its own screwed on, and a slide each side. */
const drawer = (n: string, name: string, y0: number, y1: number, front: Range = [400, 418], spec: Record<string, number | string> = { length_mm: 350 }): Op[] => [
  panel(`${n}_l`, `${name} side, left`, [30, 42], [y0, y1], [40, 400 + Math.min(0, front[0] - 400)]),
  panel(`${n}_r`, `${name} side, right`, [558, 570], [y0, y1], [40, 400 + Math.min(0, front[0] - 400)]),
  panel(`${n}_box`, `${name} box front`, [42, 558], [y0, y1], [front[0] - 12, front[0]]),
  panel(`${n}_end`, `${name} back`, [42, 558], [y0, y1], [40, 52]),
  panel(`${n}_floor`, `${name} bottom`, [42, 558], [y0, y0 + 6], [52, front[0] - 12]),
  panel(`${n}_front`, `${name} front`, front[0] >= 400 ? [2, 598] : [44, 556], [y0 - 20, y1 + 20], front),
  joint(`${n}_l`, `${n}_box`),
  joint(`${n}_r`, `${n}_box`),
  joint(`${n}_l`, `${n}_end`),
  joint(`${n}_r`, `${n}_end`),
  joint(`${n}_box`, `${n}_floor`),
  joint(`${n}_box`, `${n}_front`),
  hw(`${n}_slide_l`, "drawer_slide", ["side_l", `${n}_l`], { spec, ...model([350, 40, 12], [18, y0 + 20, 40]), ...{ place: { x: "18", y: String(y0 + 20), z: "40", length_axis: "z" } } }),
  hw(`${n}_slide_r`, "drawer_slide", [`${n}_r`, "side_r"], { spec }),
];
const build = (...ops: Op[]): Derived => derive(applyOps(emptyDesign("Fairhaven cabinet"), [...mats, ...ops]));
const only = (d: Derived): Openable => {
  const all = whatOpens(d);
  expect(all).toHaveLength(1);
  return all[0]!;
};

const AX = [0, 1, 2] as const;
type Corner = Vec3;
const cornersOf = (b: Box, p?: Pose): Corner[] =>
  [b.min[0], b.max[0]].flatMap((x) => [b.min[1], b.max[1]].flatMap((y) => [b.min[2], b.max[2]].map((z): Corner => (p ? placed(p, [x, y, z]) : [x, y, z]))));
/** How deep two solids are inside each other, by separating axes, or 0 when they're clear. Doors turn about an axis, so face normals are enough. */
function depth(a: Box, pa: Pose | undefined, b: Box, pb?: Pose): number {
  const normals = (p?: Pose): Vec3[] => AX.map((k) => {
    const e = [0, 0, 0] as Vec3;
    e[k] = 1;
    return p?.turn ? ([0, 1, 2].map((r) => p.turn![r * 3 + k]!) as Vec3) : e;
  });
  const [ca, cb] = [cornersOf(a, pa), cornersOf(b, pb)];
  let least = Infinity;
  for (const n of [...normals(pa), ...normals(pb)]) {
    const on = (c: Corner[]) => c.map((q) => q[0] * n[0] + q[1] * n[1] + q[2] * n[2]);
    const [x, y] = [on(ca), on(cb)];
    least = Math.min(least, Math.min(Math.max(...x), Math.max(...y)) - Math.max(Math.min(...x), Math.min(...y)));
  }
  return Math.max(0, least);
}
/** The deepest any opened part gets into a part that stays, over the whole way open. */
function worst(d: Derived, items: Openable[] = whatOpens(d)): number {
  let most = 0;
  for (let s = 0; s <= 36; s++) {
    const { parts } = openPoses(items, openAmounts(items, items.map((i) => i.id), s / 36));
    for (const [id, pose] of parts) for (const q of d.parts) if (!parts.has(q.id)) most = Math.max(most, depth(d.parts.find((p) => p.id === id)!.nominal, pose, q.nominal));
  }
  return most;
}
const boxAt = (d: Derived, id: string, items = whatOpens(d), amount = 1): Box => placedBox(openPoses(items, openAmounts(items, items.map((i) => i.id), amount)).parts.get(id)!, d.parts.find((p) => p.id === id)!.nominal);
const near = (b: Box, min: Vec3, max: Vec3) => AX.forEach((k) => (expect(b.min[k]).toBeCloseTo(min[k], 6), expect(b.max[k]).toBeCloseTo(max[k], 6)));

describe("drawers on slides", () => {
  const d = build(...carcass, ...drawer("up", "Top drawer", 500, 700), ...drawer("low", "Bottom drawer", 100, 400));

  it("come out the front with everything fixed to them, and the cabinet stays", () => {
    const items = whatOpens(d);
    expect(items.map((i) => [i.id, i.kind, i.label, i.slide_mm, i.needs])).toEqual([
      ["up_front", "drawer", "Top drawer", [0, 0, 350], []],
      ["low_front", "drawer", "Bottom drawer", [0, 0, 350], []],
    ]);
    expect(items[0]!.parts).toEqual(["up_box", "up_end", "up_floor", "up_front", "up_l", "up_r"]);
    // The slides stay with the cabinet.
    expect(items.flatMap((i) => i.hardware)).toEqual([]);
    expect(worst(d)).toBeLessThan(0.01);
  });

  it("go as far as the slide says, with its travel first, and never further than their own depth", () => {
    const far = (spec: Record<string, number | string>) => only(build(...carcass, ...drawer("a", "Drawer", 100, 300, [400, 418], spec))).slide_mm![2];
    expect(far({ travel_mm: 250, length_mm: 350 })).toBe(250);
    expect(far({ nominal_length_mm: 300 })).toBe(300);
    expect(far({ length_mm: "300" })).toBe(300);
    // The drawer is 378 deep, front and all.
    expect(far({ length_mm: 900 })).toBe(378);
    // Nothing says, so the model's own length does.
    expect(far({ load_kg: 20 })).toBe(350);
  });

  it("come out three quarters of the way with no figure and no model", () => {
    const ops = drawer("a", "Drawer", 100, 300).filter((o) => o.op !== "set_hardware");
    const d2 = build(...carcass, ...ops, hw("slides", "drawer_slide", ["a_l", "a_r", "side_l"]));
    expect(only(d2).slide_mm).toEqual([0, 0, 378 * 0.75]);
  });

  it("come out the back of a piece that faces the other way", () => {
    // The same cabinet, turned round.
    const flip = (o: Op): Op => {
      if (o.op !== "add_panel") return o;
      const z = o.z as { start: { at: string }; size?: string };
      const t = Number(z.size ?? o.material.slice(3));
      return { ...o, z: { ...z, start: { at: String(500 - Number(z.start.at) - t) } } } as Op;
    };
    const turned = build(...[...carcass, ...drawer("a", "Drawer", 100, 300)].map(flip).filter((o) => o.op !== "set_hardware"), hw("slides", "drawer_slide", ["a_l", "a_r", "side_l"], { spec: { length_mm: 300 } }));
    expect(only(turned).slide_mm).toEqual([0, 0, -300]);
  });

  it("follow a slide that runs across the piece", () => {
    const side = build(
      panel("table", "Table", [0, 600], [300, 318], [0, 400]),
      panel("tray", "Pull-out shelf", [20, 600], [200, 212], [20, 380]),
      hw("slide", "drawer_slide", ["table", "tray"], { ...model([400, 20, 12], [100, 212, 20]) }),
    );
    expect(only(side)).toMatchObject({ id: "tray", slide_mm: [400, 0, 0] });
  });

  it("are the drawers even when the cabinet's sides aren't joined up yet", () => {
    const loose = build(...carcass.filter((o) => o.op !== "add_joint"), ...drawer("a", "Drawer", 100, 300));
    expect(only(loose)).toMatchObject({ id: "a_front", slide_mm: [0, 0, 350] });
  });

  it("reads the record console's five, each by its number", () => {
    const items = whatOpens(derive(applyOps(emptyDesign("t"), recordConsoleOps())));
    expect(items.map((i) => i.label)).toEqual([1, 2, 3, 4, 5].map((n) => `Drawer ${n} of 5`));
    expect(items[1]).toMatchObject({ id: "false_front#2", slide_mm: [0, 0, 450] });
  });

  it("carry what lies in them, and a front only screws hold on", () => {
    const unscrewed = drawer("a", "Drawer", 100, 300).filter((o) => !("id" in o) || o.id !== "a_front_to_a_box");
    const d2 = build(...carcass, ...unscrewed, panel("box_file", "Card box", [100, 300], [106, 124], [100, 300]), hw("front_fix", "fixing", ["a_box", "a_front"]));
    expect(only(d2).parts).toEqual(["a_box", "a_end", "a_floor", "a_front", "a_l", "a_r", "box_file"]);
    expect(only(d2).hardware).toEqual(["front_fix"]);
  });
});

describe("drawers on wooden runners", () => {
  const runner = (id: string, x: Range): Op => panel(id, "Runner", x, [88, 100], [6, 400], ["runner"]);
  const box = drawer("a", "Drawer", 100, 300).filter((o) => o.op !== "set_hardware");

  it("slide out three quarters of their depth, so the runners keep hold", () => {
    const d = build(...carcass, runner("run_l", [18, 42]), runner("run_r", [558, 582]), joint("side_l", "run_l"), joint("side_r", "run_r"), ...box);
    expect(only(d)).toMatchObject({ id: "a_front", label: "Drawer", slide_mm: [0, 0, 378 * 0.75], needs: [] });
    expect(only(d).parts).not.toContain("run_l");
  });

  it("slide off a shelf let into the sides, and the cabinet stays", () => {
    const shelf = { ...panel("shelf", "Shelf", [18, 582], [82, 100], [6, 400], ["runner"]) } as Op;
    const dado = (host: string): Op => ({ op: "add_joint", id: `shelf_in_${host}`, type: "dado", host, guest: "shelf" }) as Op;
    expect(only(build(...carcass, shelf, dado("side_l"), dado("side_r"), ...box)).id).toBe("a_front");
  });
});

/** A door over or between the sides, with hinges near one edge. */
const door = (x: Range, y: Range, z: Range, id = "door", name = "Door"): Op => panel(id, name, x, y, z);
const hinged = (to: string, spec: Record<string, number | string> = { cup_mm: 35 }, id = "door") => hw(`${id}_hinges`, "hinge", [id, to], { spec, qty: 2 });

describe("doors", () => {
  it("over the sides swing square, about the outer corner of the edge they're hinged on", () => {
    const left = build(...carcass, door([2, 598], [2, 798], [400, 418]), hinged("side_l"));
    expect(only(left)).toMatchObject({ id: "door", kind: "door", label: "Door", swing: { axis: "y", about_mm: [2, 2, 418] } });
    near(boxAt(left, "door"), [2, 2, 418], [20, 798, 418 + 596]);
    const right = build(...carcass, door([2, 598], [2, 798], [400, 418]), hinged("side_r"));
    near(boxAt(right, "door"), [580, 2, 418], [598, 798, 418 + 596]);
    for (const d of [left, right]) expect(worst(d)).toBeLessThan(0.01);
  });

  it("between the sides clear the frame all the way", () => {
    for (const [side, min, max] of [["side_l", 20, 38], ["side_r", 562, 580]] as const) {
      const d = build(...carcass, door([20, 580], [20, 780], [382, 400]), hinged(side));
      const b = boxAt(d, "door");
      expect([b.min[0], b.max[0]].map(Math.round)).toEqual([min, max]);
      expect(b.min[2]).toBeCloseTo(400, 6);
      // The far corner leads by a hair as it starts to move, inside the 2 mm gap.
      expect(worst(d)).toBeLessThan(0.01);
    }
  });

  it("read the hinged edge from where the hinges sit before the part they're on", () => {
    // Both hinge models sit near the right, on a door whose only named neighbour is the base.
    const at = (id: string, y: number) => hw(id, "hinge", ["door", "base"], { ...model([40, 40, 12], [540, y, 388]) });
    const d = build(...carcass, door([2, 598], [2, 798], [400, 418]), at("h_top", 700), at("h_low", 60));
    expect(only(d).swing!.about_mm[0]).toBe(598);
    expect(only(d).hardware).toEqual(["h_top", "h_low"]);
  });

  it("hinged at the top or the bottom are flaps", () => {
    const up = build(...carcass, door([2, 598], [402, 798], [400, 418], "flap", "Flap"), hinged("top", { cup_mm: 35 }, "flap"));
    expect(only(up)).toMatchObject({ label: "Flap", swing: { axis: "x", about_mm: [2, 798, 418] } });
    near(boxAt(up, "flap"), [2, 780, 418], [598, 798, 418 + 396]);
    const down = build(...carcass, door([2, 598], [2, 398], [400, 418], "flap", "Front"), hinged("base", { cup_mm: 35 }, "flap"));
    near(boxAt(down, "flap"), [2, 2, 418], [598, 20, 418 + 396]);
    expect(only(down).label).toBe("Flap");
    for (const d of [up, down]) expect(worst(d)).toBeLessThan(0.01);
  });

  it("open as far as the hinge says, within reason, and stop before they run into the piece", () => {
    const angle = (deg: number | string, z: Range = [400, 418], x: Range = [2, 598]) => Math.abs(only(build(...carcass, door(x, [20, 780], z), hinged("side_l", { opening_angle_deg: deg }))).swing!.degrees);
    expect(angle(110)).toBe(110);
    expect(angle("95")).toBe(95);
    expect(angle(5)).toBe(30);
    expect(angle(720)).toBe(180);
    expect(angle("wide")).toBe(90);
    // Set back 60 mm between the sides, it comes round onto the side's front edge past square.
    expect(angle(170, [322, 340], [20, 580])).toBe(90);
  });

  it("in a pair each swing on their own side, though one line of hardware lists both", () => {
    const d = build(...carcass, door([2, 299], [2, 798], [400, 418], "door_l", "Door, left"), door([301, 598], [2, 798], [400, 418], "door_r", "Door, right"), hw("hinges", "hinge", ["door_l", "side_l", "door_r", "side_r"], { qty: 4 }));
    expect(whatOpens(d).map((i) => [i.label, i.swing!.about_mm[0], i.swing!.degrees])).toEqual([["Door, left", 2, -90], ["Door, right", 598, 90]]);
    expect(worst(d)).toBeLessThan(0.01);
  });

  it("move their handles and hinges, and leave a mounting plate on the cabinet", () => {
    const d = build(
      ...carcass,
      door([2, 598], [2, 798], [400, 418]),
      hinged("side_l"),
      panel("pull", "Pull", [540, 552], [350, 450], [418, 436]),
      hw("pull_screws", "handle", ["door", "pull"]),
      hw("plates", "hinge", ["side_l"]),
      hw("cups", "hinge", ["door"]),
    );
    expect(only(d).parts).toEqual(["door", "pull"]);
    expect(only(d).hardware).toEqual(["door_hinges", "pull_screws", "cups"]);
    // The handle sticks out past the door's face, and the door still turns about its own corner.
    expect(only(d).swing!.about_mm[2]).toBe(418);
  });

  it("shut a cabinet shallower than they are wide", () => {
    const wall = build(
      panel("side_l", "Left side", [0, 18], [0, 700], [0, 90]),
      panel("side_r", "Right side", [482, 500], [0, 700], [0, 90]),
      panel("base", "Base", [18, 482], [0, 18], [0, 90]),
      joint("side_l", "base"),
      joint("side_r", "base"),
      door([0, 500], [0, 700], [90, 108]),
      hinged("side_l"),
    );
    expect(only(wall)).toMatchObject({ id: "door", label: "Door" });
  });
});

describe("a box with a lid", () => {
  const sides: Op[] = [
    panel("front", "Front", [0, 400], [0, 200], [282, 300]),
    panel("rear", "Back", [0, 400], [0, 200], [0, 18]),
    panel("end_l", "Left end", [0, 18], [0, 200], [18, 282]),
    panel("end_r", "Right end", [382, 400], [0, 200], [18, 282]),
    joint("front", "end_l"),
    joint("front", "end_r"),
    joint("rear", "end_l"),
    joint("rear", "end_r"),
  ];
  it("lifts it at the front, about the back edge it rests on", () => {
    const d = build(...sides, panel("lid", "Lid", [0, 400], [200, 218], [0, 300]), hinged("rear", { cup_mm: 35 }, "lid"));
    expect(only(d)).toMatchObject({ label: "Lid", swing: { axis: "x", about_mm: [0, 200, 0] } });
    near(boxAt(d, "lid"), [0, 200, -18], [400, 500, 0]);
    expect(worst(d)).toBeLessThan(0.01);
  });
  it("turns one set in between the sides about its top corner, clear of the back", () => {
    const d = build(...sides, panel("lid", "Lid", [20, 380], [182, 200], [20, 280]), hinged("rear", { cup_mm: 35 }, "lid"));
    expect(only(d).swing!.about_mm).toEqual([20, 200, 20]);
    expect(worst(d)).toBeLessThan(0.01);
  });
});

describe("a drawer behind a door", () => {
  const d = build(...carcass, ...drawer("a", "Inner drawer", 100, 300, [340, 358]), door([2, 598], [2, 798], [400, 418]), hinged("side_l"));
  const items = whatOpens(d);

  it("opens the door too, and shuts with it", () => {
    expect(items.map((i) => [i.id, i.needs])).toEqual([["door", []], ["a_front", ["door"]]]);
    expect(withNeeds(items, ["a_front", "gone"])).toEqual(["door", "a_front"]);
    expect(withoutThese(items, ["door", "a_front"], ["door"])).toEqual([]);
    expect(withoutThese(items, ["door", "a_front"], ["a_front"])).toEqual(["door"]);
  });

  it("waits for the door, on the slider and as it glides", () => {
    expect([...openAmounts(items, ["a_front"], 0.25)]).toEqual([["door", 0.5]]);
    expect([...openAmounts(items, ["a_front"], 0.75)]).toEqual([["door", 1], ["a_front", 0.5]]);
    expect([...openAmounts(items, ["door"], 0.25)]).toEqual([["door", 0.25]]);
    const goal = openAmounts(items, ["a_front"], 1);
    let shown = new Map<string, number>();
    for (let i = 0; i < 40; i++) {
      shown = stepOpen(items, shown, goal, 0.1);
      if (shown.get("a_front")) expect(shown.get("door")).toBe(1);
    }
    expect([...shown]).toEqual([["door", 1], ["a_front", 1]]);
    for (let i = 0; i < 40; i++) {
      shown = stepOpen(items, shown, new Map(), 0.1);
      if (shown.get("a_front")) expect(shown.get("door")).toBe(1);
    }
    expect(shown.size).toBe(0);
  });
});

describe("one thing that opens on another", () => {
  it("goes along with it, and opens from there", () => {
    const d = build(...carcass, door([2, 298], [2, 798], [400, 418], "near_door", "Near door"), door([302, 598], [2, 798], [400, 418], "far_door", "Far door"), hinged("side_l", { cup_mm: 35 }, "near_door"), hw("fold", "hinge", ["near_door", "far_door"]));
    const items = whatOpens(d);
    expect(items.map((i) => [i.id, i.on, i.needs])).toEqual([["near_door", undefined, []], ["far_door", "near_door", ["near_door"]]]);
    // Folded back beside the near door, clear of the piece.
    expect(worst(d, items)).toBeLessThan(0.01);
    const shut = openPoses(items, new Map([["near_door", 1]]));
    expect(shut.parts.get("far_door")).toEqual(shut.parts.get("near_door"));
  });
});

describe("where an opened part sits", () => {
  it("reads back to the same spot in its own place", () => {
    const items = whatOpens(build(...carcass, door([2, 598], [2, 798], [400, 418]), hinged("side_l")));
    for (const k of [0.1, 0.5, 1]) {
      const pose = openPoses(items, new Map([["door", k]])).parts.get("door")!;
      const back = unplaced(pose, placed(pose, [300, 400, 418]));
      [300, 400, 418].forEach((v, i) => expect(back[i]).toBeCloseTo(v, 9));
    }
    expect(openPoses(items, new Map()).parts.size).toBe(0);
  });

  it("finds what opens by id, by name or by any of its parts", () => {
    const items = whatOpens(build(...carcass, ...drawer("a", "Top drawer", 100, 300)));
    for (const ref of ["a_front", "top drawer", " Top Drawer ", "a_floor"]) expect(openableNamed(items, ref)?.id, ref).toBe("a_front");
    expect(openableNamed(items, "side_l")).toBeNull();
  });
});

describe("what opens nothing", () => {
  const none = (d: Derived, why: RegExp) => {
    expect(whatOpens(d)).toEqual([]);
    expect(whyNothingOpens(d)).toMatch(why);
  };
  it("is a design with no slides, runners or hinges, or no parts", () => {
    none(build(...carcass), /no drawer slides, wooden runners or hinges/);
    none(derive(emptyDesign("t")), /no drawer slides, wooden runners or hinges/);
  });
  it("is a hinge between parts that are joined too, or on one part", () => {
    none(build(...carcass, door([2, 598], [2, 798], [400, 418]), joint("side_l", "door"), hinged("side_l")), /no joint between the two/);
    none(build(...carcass, door([2, 598], [2, 798], [400, 418]), hw("cups", "hinge", ["door"])), /has to connect/);
  });
  it("is a hinge or a slide on a part that's gone or broken", () => {
    const d = build(...carcass, door([2, 598], [2, 798], [400, 418]), hinged("side_l"));
    none({ ...d, parts: d.parts.filter((p) => p.id !== "door") }, /has to connect/);
    none({ ...d, parts: d.parts.map((p) => (p.id === "door" ? { ...p, broken: true } : p)) }, /has to connect/);
  });
  it("is a runner with nothing on it", () => {
    none(build(...carcass, panel("run", "Runner", [18, 42], [88, 100], [6, 400], ["runner"]), joint("side_l", "run")), /has to connect/);
  });
});
