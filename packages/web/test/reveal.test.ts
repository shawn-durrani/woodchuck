// Issue #210: Show me framed parts that something else hid. These hold the
// rule for what helps: turn first, then open, then see through, and leave
// alone what you can already see.

import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, whatOpens, type Op, type Vec3 } from "@woodchuck/core";
import { boxesNow, eyeFor, framesThem, helpStays, helpToSee, helpWords, inSight, MANY, openedToo, placeKept, waysFrom, whenFollowingEnds, type From, type Now, type Scene } from "../src/reveal.js";
import { HIDEAWAY_OPS, PIGEONHOLE_OPS } from "./hideaway.js";

const ISO: Vec3 = [0.9, 0.75, 1.25];
const FRONT: Vec3 = [0, 0, 1];

const sceneOf = (ops: Op[], more: Partial<Scene> = {}): Scene => {
  const d = derive(applyOps(emptyDesign("Made up"), ops));
  expect(d.parts.filter((p) => p.broken)).toEqual([]);
  return { parts: d.parts, hardware: d.hardware, items: whatOpens(d), goal: new Map(), canOpen: true, ...more };
};
const from = (way: Vec3, aspect = 1.4, hold = false): From => ({ way, eye: (w, b) => eyeFor(w, b, { fov: 35, aspect }), ...(hold ? { hold } : {}) });
const cabinet = sceneOf(HIDEAWAY_OPS);

describe("what Show me does about what's in the way", () => {
  it("opens as the made-up cabinet should", () => {
    expect(cabinet.items.map((i) => [i.id, i.needs])).toEqual([
      ["upper_front", []],
      ["door", []],
      ["tray", ["inner_front"]],
      ["lower_front", []],
      ["inner_front", ["door"]],
    ]);
  });

  it("leaves a part in sight alone, on a desktop's shape and a phone's", () => {
    for (const aspect of [1.6, 0.5]) {
      for (const id of ["door", "right", "top", "upper_front"]) expect(helpToSee(cabinet, [id], from(ISO, aspect)), id).toBeNull();
      // A board edge on is how it looks from the front, so that counts.
      expect(helpToSee(sceneOf(PIGEONHOLE_OPS.slice(0, -1)), ["row_5", "post_4_4"], from(FRONT, aspect))).toBeNull();
    }
  });

  it("only turns the view when another side shows the part", () => {
    const back = helpToSee(cabinet, ["back"], from(ISO))!;
    expect(back).toMatchObject({ open: [], parts: [], hardware: [] });
    expect(back.way![2]).toBeLessThan(0);
    // The nearest side that shows it, rather than all the way round.
    const left = helpToSee(cabinet, ["left"], from([1, 0.5, 0.2]))!;
    expect(left).toMatchObject({ open: [], parts: [] });
    expect(left.way).not.toBeNull();
  });

  it("opens the drawer a part is in, and only that one", () => {
    expect(helpToSee(cabinet, ["divider"], from(ISO))).toMatchObject({ open: ["upper_front"], parts: [], hardware: [] });
    expect(helpToSee(cabinet, ["lower_back"], from(ISO))).toMatchObject({ open: ["lower_front"], parts: [] });
  });

  it("opens the door a part is behind, when the camera can't go round", () => {
    expect(helpToSee(cabinet, ["back"], from(FRONT, 1.4, true))!.open).toContain("door");
    expect(helpToSee(cabinet, ["shelf"], from(FRONT))).toMatchObject({ open: ["door"], parts: [] });
  });

  it("opens everything on the way to a part deep inside", () => {
    expect(helpToSee(cabinet, ["tray"], from(ISO))!.open).toEqual(["door", "inner_front"]);
    const pad = helpToSee(cabinet, ["pad"], from(ISO))!;
    expect(pad.open).toEqual(expect.arrayContaining(["door", "inner_front"]));
  });

  it("makes as little as it can see-through when opening can't show it", () => {
    const shut = { ...cabinet, canOpen: false };
    const help = helpToSee(shut, ["divider"], from(ISO))!;
    expect(help.open).toEqual([]);
    expect(help.parts.length).toBeGreaterThan(0);
    expect(help.parts.length).toBeLessThanOrEqual(2);
    expect(help.parts).not.toContain("divider");
    // With those see-through, it's in sight from there, so nothing more is needed.
    expect(helpToSee({ ...shut, clear: (id) => help.parts.includes(id) }, ["divider"], from(help.way ?? ISO))).toBeNull();
    // And each one of them mattered.
    for (const kept of help.parts) expect(helpToSee({ ...shut, clear: (id) => id !== kept && help.parts.includes(id) }, ["divider"], from(help.way ?? ISO, 1.4, true)), kept).not.toBeNull();
  });

  it("shows both parts of a joint inside, not just one", () => {
    const pair = ["divider", "upper_bottom"];
    const help = helpToSee(cabinet, pair, from(ISO))!;
    expect(help.open).toEqual(["upper_front"]);
    const after: Scene = { ...cabinet, goal: openedToo(cabinet.items, cabinet.goal, help.open), clear: (id) => help.parts.includes(id) };
    expect(helpToSee(after, pair, from(help.way ?? ISO))).toBeNull();
  });

  it("builds on what you've opened, and never closes it", () => {
    const half: Scene = { ...cabinet, goal: new Map([["lower_front", 0.5]]) };
    const help = helpToSee(half, ["divider"], from(ISO))!;
    expect(help.open).toEqual(["upper_front"]);
    expect([...openedToo(half.items, half.goal, help.open)]).toEqual([["lower_front", 0.5], ["upper_front", 1]]);
    // Once you've opened it yourself, there's nothing to help with.
    expect(helpToSee({ ...cabinet, goal: new Map([["upper_front", 1]]) }, ["upper_front"], from(ISO))).toBeNull();
  });

  it("reads a part where it sits pulled apart, and opens nothing then", () => {
    const away = (id: string) => (id === "divider" ? { move_mm: [0, 900, 0] as Vec3 } : null);
    const apart: Scene = { ...cabinet, canOpen: false, apart: { part: away, hardware: () => null } };
    expect(helpToSee(apart, ["divider"], from(ISO))).toBeNull();
    expect(boxesNow(apart, new Set(["divider"]))[0]!.min[1]).toBe(1412);
  });

  it("looks round a neighbour in a row, which it can't see through", () => {
    const b = { min: [950, 0, 0] as Vec3, max: [1850, 700, 416] as Vec3 };
    const help = helpToSee({ ...cabinet, beside: [b] }, ["right"], from([1, 0.1, 0]))!;
    expect(help.parts).toEqual([]);
    expect(help.way).not.toBeNull();
  });

  it("looks through a hole in a board, and not through the board", () => {
    const ops = (cuts: unknown[]): Op[] => [
      { op: "define_material", id: "ply18", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true },
      { op: "add_panel", id: "behind", name: "Behind", material: "ply18", thickness_axis: "z", grain_axis: "x", x: { start: { at: "200" }, size: "200" }, y: { start: { at: "200" }, size: "200" }, z: { start: { at: "0" } } },
      { op: "add_panel", id: "frame", name: "Frame", material: "ply18", thickness_axis: "z", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { start: { at: "0" }, size: "600" }, z: { start: { at: "30" } }, cuts },
    ] as unknown as Op[];
    const hole = { id: "window", kind: "cutout", shape: "rect", x: { start: { at: "150" }, size: "300" }, y: { start: { at: "150" }, size: "300" } };
    expect(helpToSee(sceneOf(ops([])), ["behind"], from(FRONT, 1, true))!.parts).toEqual(["frame"]);
    expect(helpToSee(sceneOf(ops([hole])), ["behind"], from(FRONT, 1, true))).toBeNull();
  });

  it("is quick on a hundred parts", () => {
    const wall = sceneOf(PIGEONHOLE_OPS);
    expect(wall.parts.length).toBeGreaterThan(100);
    const start = performance.now();
    const help = helpToSee(wall, ["post_4_4", "row_5"], from(ISO))!;
    expect(help.parts.length).toBeGreaterThan(0);
    // A hundredth of this on a quiet computer. It only catches a search that runs away.
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it("tries the nearest turn first, and never looks up through the floor", () => {
    const ways = waysFrom(ISO);
    expect(ways[0]!.turn).toBe(0);
    expect(ways.map((w) => w.turn)).toEqual(ways.map((w) => w.turn).sort((a, b) => a - b));
    for (const w of ways) expect(w.way[1]).toBeGreaterThan(0);
  });

  it("says what it did in a few words, and nothing for a turn", () => {
    expect(helpWords(["Top drawer"], [])).toBe("opened Top drawer");
    expect(helpWords(["Door"], ["Shelf", "Back"])).toBe("opened Door and made Shelf and Back see-through");
    expect(helpWords([], ["a", "b", "c"])).toBe("made 3 parts see-through");
    expect(helpWords([], [])).toBeNull();
  });
});

describe("whether Show me's help stays", () => {
  const help = { picked: ["divider"], view: "shut" };
  const now = (more: Partial<Now>): Now => ({ picked: ["divider"], onModel: false, view: "shut", parts: new Set(["divider", "upper_bottom", "door"]), ...more });

  it("stays while its parts are picked, with the same record", () => {
    const s = helpStays(help, now({}));
    expect(s).toEqual({ keep: true, picked: ["divider"] });
    // The same list, so the window has nothing to redraw.
    expect(s.keep && s.picked).toBe(help.picked);
  });

  it("ends and gives the camera back when you clear the pick, wherever you clear it", () => {
    for (const onModel of [false, true]) expect(helpStays(help, now({ picked: [], onModel }))).toEqual({ keep: false, back: true });
  });

  it("ends and gives the camera back when you pick from a list", () => {
    expect(helpStays(help, now({ picked: ["door"] }))).toEqual({ keep: false, back: true });
  });

  it("stays when you pick on the model, and is for that pick from then on", () => {
    const s = helpStays(help, now({ picked: ["upper_bottom"], onModel: true }));
    expect(s).toEqual({ keep: true, picked: ["upper_bottom"] });
    // Then a list pick ends it, even back to the first part.
    expect(helpStays({ ...help, picked: ["upper_bottom"] }, now({}))).toEqual({ keep: false, back: true });
  });

  it("stays when a shift-click adds a part or takes one away", () => {
    expect(helpStays(help, now({ picked: ["divider", "door"], onModel: true }))).toEqual({ keep: true, picked: ["divider", "door"] });
    expect(helpStays({ ...help, picked: ["divider", "door"] }, now({ picked: ["door"], onModel: true }))).toEqual({ keep: true, picked: ["door"] });
    expect(helpStays(help, now({ picked: ["divider", "door"] }))).toEqual({ keep: true, picked: ["divider"] });
  });

  it("ends where you are when you change the view's own settings", () => {
    expect(helpStays(help, now({ view: "open" }))).toEqual({ keep: false, back: false });
    // Cleared in the same go, the camera still goes back.
    expect(helpStays(help, now({ view: "open", picked: [] }))).toEqual({ keep: false, back: true });
  });

  it("ends when its only part is deleted, and carries on for the rest when one of them is", () => {
    const parts = new Set(["door"]);
    expect(helpStays(help, now({ parts }))).toEqual({ keep: false, back: true });
    expect(helpStays({ ...help, picked: ["divider", "door"] }, now({ parts, picked: ["door"] }))).toEqual({ keep: true, picked: ["door"] });
  });

});

describe("the view once following Claude is over", () => {
  const yours = { selection: ["pad"], faces: [] };
  const pick = (...selection: string[]) => ({ selection, faces: [] as string[] });

  it("gives back your pick and your view, whatever Show me had opened for it", () => {
    expect(whenFollowingEnds(yours, "door\ntop", pick("door", "top"))).toEqual({ pick: yours, view: true });
    expect(whenFollowingEnds(yours, "pad", pick("pad"))).toEqual({ pick: yours, view: true });
    expect(whenFollowingEnds(pick(), "door", pick("door"))).toEqual({ pick: pick(), view: true });
  });

  it("gives back the view when the parts it picked have gone", () => {
    expect(whenFollowingEnds(yours, "door", pick())).toEqual({ pick: null, view: true });
  });

  it("leaves a pick made since as it is", () => {
    expect(whenFollowingEnds(yours, "door", pick("top"))).toEqual({ pick: null, view: false });
    expect(whenFollowingEnds(yours, "door", { selection: ["door"], faces: ["door.top"] })).toEqual({ pick: null, view: false });
  });

  it("keeps the first place you had through Show me's frames and Claude's", () => {
    expect(placeKept({ lend: true, following: false, has: false })).toBe("take");
    expect(placeKept({ lend: true, following: false, has: true })).toBe("keep");
    expect(placeKept({ lend: true, following: true, has: false })).toBe("take");
    expect(placeKept({ lend: false, following: true, has: true })).toBe("keep");
  });

  it("holds no place when only Claude moved the camera, or another frame was asked for", () => {
    expect(placeKept({ lend: false, following: true, has: false })).toBe("drop");
    expect(placeKept({ lend: false, following: false, has: true })).toBe("drop");
  });
});

describe("whether the camera frames the parts", () => {
  const ask = (more: Partial<Parameters<typeof framesThem>[0]>) => framesThem({ hold: false, onlyIfHidden: false, count: 1, inSight: () => true, offScreen: () => false, ...more });

  it("always does for Show me, in sight or not, unless the camera is held", () => {
    expect(ask({})).toBe(true);
    expect(ask({ hold: true })).toBe(false);
    expect(ask({ hold: true, onlyIfHidden: true, inSight: () => false })).toBe(false);
  });

  it("does for another chat only when they're hidden or off the screen", () => {
    expect(ask({ onlyIfHidden: true })).toBe(false);
    expect(ask({ onlyIfHidden: true, inSight: () => false })).toBe(true);
    expect(ask({ onlyIfHidden: true, offScreen: () => true })).toBe(true);
  });

  it("frames a great many parts without looking for what hides them", () => {
    const never = () => {
      throw new Error("looked");
    };
    expect(ask({ onlyIfHidden: true, count: MANY + 1, inSight: never, offScreen: never })).toBe(true);
    const wall = sceneOf(PIGEONHOLE_OPS);
    expect(helpToSee(wall, wall.parts.map((p) => p.id), from(ISO))).toBeNull();
    expect(helpToSee(wall, wall.parts.slice(0, MANY).map((p) => p.id), from(ISO))).not.toBeNull();
  });

  it("frames a part that's hidden from up close and clear from further back", () => {
    // Nose to the door, its edge hides the side beside it. Stood back and round, the side shows.
    const near: Vec3 = [880, 350, 520];
    expect(inSight(cabinet, ["right"], near)).toBe(false);
    expect(helpToSee(cabinet, ["right"], from([1, 0.5, 0.6]))).toBeNull();
  });

  it("agrees with the search about what's in sight", () => {
    for (const id of ["door", "right", "divider", "shelf", "pad"]) {
      const at = from(ISO);
      const box = boxesNow(cabinet, new Set([id]))[0]!;
      expect(inSight(cabinet, [id], at.eye(ISO, box)), id).toBe(helpToSee(cabinet, [id], at) === null);
    }
  });
});
