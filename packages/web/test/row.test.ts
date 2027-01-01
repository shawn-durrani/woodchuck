// Issue #162: the Compare row stands other pieces around the one you're on,
// which never moves. The boxes are invented.

import { describe, expect, it } from "vitest";
import type { Box, DerivedPart } from "@woodchuck/core";
import { lineUp, makeRow, rowGap, type RowEntry } from "../src/row";

const box = (x0: number, x1: number, z0 = 0): Box => ({ min: [x0, 0, z0], max: [x1, 500, z0 + 400] });
const entry = (key: string, b: Box | null): RowEntry => ({ key, name: key, parts: b ? [{ id: "board", nominal: b } as unknown as DerivedPart] : [], hardware: [], design: { materials: [] } });

describe("the Compare row", () => {
  it("stands same-sized pieces left to right with even gaps", () => {
    const b = box(-20, 780);
    const gap = rowGap([b, b, b]);
    expect(lineUp([b, b, b], 1).at).toEqual([[-(800 + gap), 0, 0], [0, 0, 0], [800 + gap, 0, 0]]);
  });

  it("stands them as far apart as you say, from touching up, and the one you're on never moves", () => {
    const entries = ["a", "b", "c"].map((k) => entry(k, box(0, 800)));
    const at = (mm: number | null) => makeRow("r", entries, "b", mm)!;
    expect(at(0).others.map((o) => o.at[0])).toEqual([-800, 800]);
    expect(at(500).others.map((o) => o.at[0])).toEqual([-1300, 1300]);
    expect(at(null).gap).toBe(rowGap([box(0, 800)]));
    // Spread out, it's another row to the camera, which only slides as you move along one.
    expect(at(0).id).not.toBe(at(500).id);
  });

  it("moves along by one place when you move to the next piece, and holds the rest still", () => {
    const boxes = [box(0, 800), box(10, 600), box(0, 1000)];
    const [a, b] = [lineUp(boxes, 0), lineUp(boxes, 2)];
    // From the row's own point of view, every piece stands where it did.
    boxes.forEach((_, i) => expect(a.at[i]![0] + a.along).toBeCloseTo(b.at[i]![0] + b.along));
  });

  it("puts their backs in line", () => {
    expect(lineUp([box(0, 800, -18), box(0, 800, 40)], 0).at[1]![2]).toBe(-58);
  });

  it("leaves the one you're on out of the others, and has no row with nothing beside it", () => {
    const row = makeRow("r", [entry("Pale", box(0, 800)), entry("Dark", box(0, 800))], "Dark")!;
    expect(row.others.map((o) => o.key)).toEqual(["Pale"]);
    expect(row.others[0]!.box.max[0]).toBeLessThan(0);
    expect(makeRow("r", [entry("Pale", box(0, 800)), entry("Empty", null)], "Pale")).toBeNull();
    expect(makeRow("r", [entry("Pale", box(0, 800))], "Pale")).toBeNull();
  });
});
