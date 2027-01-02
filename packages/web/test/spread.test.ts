// Issue #148: a click, a pin, a label and a box select read a part where it
// sits now, whether it's pulled apart, slid out or swung round. The door and
// the drawer are invented, with round sizes.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { openPoses, placed, type Openable, type Vec3 } from "@woodchuck/core";
import { OpenBar, needsWords } from "../src/components/OpenBar.js";
import { arrived, awayBoxes, hardwarePlace, ownPoint, placeOf, together, whereNow } from "../src/spread.js";
import { partsInRect } from "../src/select.js";

const door = { id: "door", nominal: { min: [0, 0, 400] as Vec3, max: [600, 800, 418] as Vec3 } };
const front = { id: "front", nominal: { min: [0, 0, 400] as Vec3, max: [600, 200, 418] as Vec3 } };
const side = { id: "side", nominal: { min: [0, 0, 0] as Vec3, max: [18, 800, 400] as Vec3 } };
const items: Openable[] = [
  { id: "door", kind: "door", label: "Door", parts: ["door"], hardware: ["hinge"], needs: [], swing: { axis: "y", about_mm: [0, 0, 418], degrees: -90 } },
  { id: "front", kind: "drawer", label: "Drawer", parts: ["front"], hardware: [], needs: [], slide_mm: [0, 0, 300] },
];
const opened = (k: number) => {
  const { parts, hardware } = openPoses(items, new Map([["door", k], ["front", k]]));
  return { ...together(), parts, hardware };
};

describe("whether the parts have got to where they're going (#210)", () => {
  it("waits for a drawer opening, and for it shutting", () => {
    const half = { ...together(), open: new Map([["front", 0.5]]) };
    expect(arrived(together(), 0, new Map())).toBe(true);
    expect(arrived(together(), 0, new Map([["front", 1]]))).toBe(false);
    expect(arrived(half, 0, new Map([["front", 1]]))).toBe(false);
    expect(arrived(half, 0, new Map([["front", 0.5]]))).toBe(true);
    expect(arrived(half, 0, new Map())).toBe(false);
  });

  it("waits for the piece to come apart, and to go back together", () => {
    expect(arrived(together(), 1, new Map())).toBe(false);
    expect(arrived({ ...together(), shown: 0.4 }, 1, new Map())).toBe(false);
    expect(arrived({ ...together(), shown: 1 }, 1, new Map())).toBe(true);
    expect(arrived({ ...together(), shown: 1 }, 0, new Map())).toBe(false);
  });
});

describe("where a part sits now", () => {
  it("is its own place, untouched, with nothing open or pulled apart", () => {
    const s = together();
    expect(placeOf(s, "door")).toBeNull();
    expect(hardwarePlace(s, "hinge", ["door", "side"])).toBeNull();
    expect(whereNow(s, door)).toBe(door);
    expect(ownPoint(s, "door", [1.25, 2, 3])).toEqual([1.25, 2, 3]);
  });

  it("slides when it's pulled apart, with hardware between what it joins", () => {
    const s = { ...together(), shown: 1, offsets: new Map([["door", [0, 0, 100] as Vec3]]) };
    expect(placeOf(s, "door")).toEqual({ move_mm: [0, 0, 100] });
    expect(ownPoint(s, "door", [300, 400, 518])).toEqual([300, 400, 418]);
    expect(hardwarePlace(s, "hinge", ["door", "side"])).toEqual({ move_mm: [0, 0, 50] });
    expect(whereNow(s, door).nominal.min).toEqual([300, 400, 509]);
  });

  it("takes a pin on an opened door back to the same spot on the door when it's shut", () => {
    for (const k of [0.2, 0.5, 1]) {
      const s = opened(k);
      const spot: Vec3 = [540, 450, 418];
      const seen = placed(placeOf(s, "door")!, spot);
      if (k === 1) [0, 450, 958].forEach((v, i) => expect(seen[i]).toBeCloseTo(v, 6));
      ownPoint(s, "door", seen).forEach((v, i) => expect(v).toBeCloseTo(spot[i]!, 6));
    }
    // The hinge's model rides the door, and the side stays.
    const open = opened(1);
    expect(hardwarePlace(open, "hinge", ["door", "side"])).toBe(placeOf(open, "door"));
    expect(placeOf(opened(1), "side")).toBeNull();
  });

  it("is where box select and the frame find it", () => {
    const s = opened(1);
    // Looking from above: x across, z down the screen.
    const above = (p: Vec3) => ({ x: p[0], y: p[2], behind: false });
    const all = [door, front, side].map((p) => whereNow(s, p));
    expect(partsInRect(all, above, { x0: 0, y0: 690, x1: 20, y1: 730 })).toEqual(["door"]);
    expect(partsInRect(all, above, { x0: 280, y0: 690, x1: 320, y1: 730 })).toEqual(["front"]);
    const [d, f] = awayBoxes([door, front, side], s.parts);
    expect([...d!.min, ...d!.max].map(Math.round)).toEqual([0, 0, 418, 18, 800, 1018]);
    expect(f).toEqual({ min: [0, 0, 700], max: [600, 200, 718] });
  });
});

describe("the bar over the model", () => {
  const noop = () => {};
  const bar = (list: Parameters<typeof OpenBar>[0]["items"], amount = 1) => renderToStaticMarkup(createElement(OpenBar, { items: list, amount, onToggle: noop, onAmount: noop, onClose: noop }));
  const list = [
    { id: "door", label: "Door", open: true, needs: [] },
    { id: "inner", label: "Inner drawer", open: false, needs: ["Door"] },
  ];
  it("lists each drawer and door by name, pressed while it's open", () => {
    const html = bar(list);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Door<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Inner drawer<\/button>/);
    expect(html).toContain('aria-label="How far open"');
  });
  it("says when opening one opens another", () => {
    expect(needsWords([list[0]!])).toEqual([]);
    expect(needsWords(list)).toEqual(["Opening Inner drawer opens Door too."]);
    // Everything behind the same doors shares a line.
    const doors = ["Left door", "Right door"];
    expect(needsWords([{ label: "Tray", needs: doors }, { label: "Top drawer", needs: doors }, { label: "Bin", needs: ["Flap"] }])).toEqual([
      "Opening Tray or Top drawer opens Left door and Right door too.",
      "Opening Bin opens Flap too.",
    ]);
    expect(bar(list)).toContain("Opening Inner drawer opens Door too.");
  });
  it("holds the slider still with nothing open", () => {
    expect(bar(list.map((i) => ({ ...i, open: false })))).toMatch(/<input[^>]*disabled/);
    expect(bar(list)).not.toMatch(/<input[^>]*disabled/);
  });
});
