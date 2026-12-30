// Issue #153: one colour in the grain lines and another between them, as bold
// as the timber holds it. The panel is invented.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  emptyDesign,
  fadeFinish,
  finishedColour,
  finishedFaceColour,
  finishLabel,
  finishSchedule,
  grainColours,
  grainFinish,
  grainNote,
  normaliseFinish,
  parseGrain,
  renderView,
  SPECIES,
  type Design,
  type Op,
} from "../src/index.js";

const BLUE = "satin_wood_oil/delft";
const RED = "satin_wood_oil/moskva";
const TWO = { lines: "delft", between: "moskva" };

const panel = (species: string, ...more: Op[]): Design =>
  applyOps(emptyDesign("Trial panel"), [
    { op: "define_material", id: "board", name: "Board", kind: "solid", thickness_mm: 20, grained: true, species },
    { op: "add_panel", id: "door", name: "Door", material: "board", thickness_axis: "z", grain_axis: "y", x: { start: { at: "0" }, size: "400" }, y: { start: { at: "0" }, size: "600" }, z: { start: { at: "0" } } },
    ...more,
  ]);

/** How far apart two hex colours are, summed over red, green and blue. */
const apart = (a: string, b: string) => [1, 3, 5].reduce((s, i) => s + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);

describe("two colours in the grain", () => {
  it("is stored as one line of text that reads back the same", () => {
    const id = grainFinish(TWO);
    expect(id).toBe(`grain:${BLUE}>${RED}`);
    expect(parseGrain(id)).toEqual({ lines: BLUE, between: RED });
    expect(normaliseFinish(id)).toBe(id);
    expect(finishLabel(id)).toBe("32 Delft in the grain and 47 Moskva between");
    for (const bad of ["grain:", `grain:${BLUE}`, `grain:${BLUE}>${BLUE}`, `grain:${BLUE}>${RED}>raw`, `grain:delft>${RED}`]) expect(normaliseFinish(bad), bad).toBeNull();
  });

  it("refuses what it can't draw, and says why", () => {
    const put = (grain: unknown) => () => panel("white_oak", { op: "set_finish", targets: ["door"], grain } as Op);
    expect(put({ lines: "delft" })).toThrow(/needs a colour for between/);
    expect(put({ lines: "delft", between: "32" })).toThrow(/two different colours/);
    expect(put({ lines: "mauve", between: "delft" })).toThrow(/"mauve" isn't a colour/);
    expect(put({ lines: fadeFinish({ colours: ["raw", "delft"] }), between: "delft" })).toThrow(/isn't a colour/);
    expect(put("delft")).toThrow(/must be an object/);
    expect(() => fadeFinish({ colours: ["raw", grainFinish(TWO)] })).toThrow(/isn't a colour/);
    expect(() => panel("white_oak", { op: "set_finish", targets: ["door"], finish: "raw", grain: TWO })).toThrow(/not several/);
  });

  it("shows bold lines in oak, faint ones in birch and none in MDF", () => {
    const g = parseGrain(grainFinish(TWO))!;
    const gap = (species: string) => {
      const c = grainColours(SPECIES[species]!, g);
      return apart(c.lines, c.between);
    };
    expect(gap("white_oak")).toBeGreaterThan(gap("birch_ply") * 1.5);
    expect(gap("birch_ply")).toBeGreaterThan(gap("mdf"));
    expect(grainNote(SPECIES.white_oak!)).toBeNull();
    expect(grainNote(SPECIES.birch_ply!)).toMatch(/faint/);
    expect(grainNote(SPECIES.mdf!)).toMatch(/no grain lines/);
    for (const s of Object.values(SPECIES)) expect(s.grain_hold >= 0 && s.grain_hold <= 1, s.id).toBe(true);
  });

  it("draws stripes on the faces along the grain, and the average on the end grain", () => {
    const d = panel("white_oak", { op: "set_finish", targets: ["door"], grain: TWO });
    const { lines, between, average } = grainColours(SPECIES.white_oak!, parseGrain(d.finishes!.door)!);
    const front = renderView("front", derive(d), { finished: d, dims: false, labels: false }).svg;
    const pattern = /<pattern id="finish-front-0".*?<\/pattern>/.exec(front)![0];
    expect(pattern).toContain(`fill="${lines}"`);
    expect(pattern).toContain(`fill="${between}"`);
    // The door's grain runs up, so its stripes do.
    expect(pattern).toMatch(/rotate\(-?90\.00\)/);
    expect(front).toContain('fill="url(#finish-front-0)"');
    expect(renderView("top", derive(d), { finished: d, dims: false, labels: false }).svg).not.toContain('id="finish-');
    expect(finishedFaceColour(d, derive(d).byId.get("door")!, "top")).toBe(average);
    expect(finishedColour("white_oak", d.finishes!.door)).toBe(average);
    expect(renderView("front", derive(d), {}).svg).not.toContain('id="finish-');
  });

  it("needs each colour over the whole face, and none for bare timber", () => {
    const one = panel("white_oak", { op: "set_finish", targets: ["door"], finish: "delft" });
    const whole = finishSchedule(one, derive(one).parts)[0]!;
    const two = panel("white_oak", { op: "set_finish", targets: ["door"], grain: TWO });
    expect(finishSchedule(two, derive(two).parts).map((u) => [u.finish, u.area_m2]).sort()).toEqual([[BLUE, whole.area_m2], [RED, whole.area_m2]]);
    const bare = panel("white_oak", { op: "set_finish", targets: ["door"], grain: { lines: "delft", between: "raw" } });
    expect(finishSchedule(bare, derive(bare).parts)).toEqual([whole]);
  });
});
