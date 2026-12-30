// Issue #152: a finish can run from one colour to the next, or to bare
// timber, over each part or the whole piece. The table is invented.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  emptyDesign,
  fadeColour,
  fadeFinish,
  fadeSpan,
  fadeWeights,
  finishedColour,
  finishedFaceColour,
  finishLabel,
  finishSchedule,
  normaliseFinish,
  parseFade,
  pieceBox,
  renderView,
  SPECIES,
  type Design,
  type Op,
} from "../src/index.js";

const OAK = SPECIES.white_oak!;
const RED = "satin_wood_oil/moskva";
const BLUE = "satin_wood_oil/gent";

/** A top on one leg: 500 high in all, with the leg 460 of it. */
const table = (...more: Op[]): Design =>
  applyOps(emptyDesign("Trial table"), [
    { op: "define_material", id: "oak40", name: "40 mm oak", kind: "solid", thickness_mm: 40, grained: true, species: "white_oak" },
    { op: "add_panel", id: "leg", name: "Leg", material: "oak40", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { at: "0" }, size: "460" }, z: { start: { at: "0" }, size: "40" } },
    { op: "add_panel", id: "top", name: "Top", material: "oak40", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { start: { at: "460" } }, z: { start: { at: "0" }, size: "300" } },
    ...more,
  ]);

const fade = (more: object = {}) => ({ colours: ["moskva", "gent"], ...more });
const part = (d: Design, id: string) => derive(d).byId.get(id)!;

describe("asking for a fade", () => {
  it("is stored as one line of text that reads back the same", () => {
    const id = fadeFinish(fade({ at_pct: 30, soft_pct: 40 }));
    expect(id).toBe(`fade:part:bottom:30:40:${RED}>${BLUE}`);
    expect(parseFade(id)).toEqual({ colours: [RED, BLUE], towards: "bottom", at_pct: 30, soft_pct: 40, across: "part" });
    expect(normaliseFinish(id)).toBe(id);
  });

  it("runs over the piece for a material and over the part for a part, unless told", () => {
    const d = table({ op: "set_finish", targets: ["material:oak40"], fade: fade() }, { op: "set_finish", targets: ["leg"], fade: fade() });
    expect(parseFade(d.finishes!["material:oak40"])!.across).toBe("piece");
    expect(parseFade(d.finishes!.leg)!.across).toBe("part");
  });

  it("names its colours and which way it runs", () => {
    expect(finishLabel(fadeFinish(fade()))).toBe("a fade from 47 Moskva to 30 Gent, going down");
    expect(finishLabel(fadeFinish({ colours: ["raw", 47, "30"], towards: "top", across: "piece" }))).toBe("a fade from bare timber through 47 Moskva to 30 Gent, going up over the whole piece");
  });

  it("refuses what it can't draw, and says why", () => {
    const put = (f: unknown) => () => table({ op: "set_finish", targets: ["leg"], fade: f } as Op);
    expect(put({ colours: ["moskva"] })).toThrow(/needs 2 or 3 colours/);
    expect(put({ colours: ["raw", "raw"] })).toThrow(/two different colours/);
    expect(put({ colours: ["moskva", "mauve"] })).toThrow(/"mauve" isn't a colour/);
    expect(put({ colours: ["moskva", fadeFinish(fade())] })).toThrow(/isn't a colour/);
    expect(put(fade({ towards: "sideways" }))).toThrow(/runs towards one of/);
    expect(put(fade({ at_pct: 101 }))).toThrow(/at_pct must be from 0 to 100/);
    expect(put(fade({ soft_pct: "wide" }))).toThrow(/soft_pct must be/);
    expect(put(fade({ across: "room" }))).toThrow(/each "part" or the whole "piece"/);
    expect(put("moskva")).toThrow(/must be an object/);
    expect(() => table({ op: "set_finish", targets: ["leg"], finish: "raw", fade: fade() })).toThrow(/not several/);
    expect(() => table({ op: "set_finish", targets: ["leg"] })).toThrow(/Give finish/);
  });

  it("reads no fade in text that isn't written as one", () => {
    for (const bad of ["fade:", `fade:part:bottom:50:100:${RED}`, `fade:part:up:50:100:${RED}>${BLUE}`, `fade:part:bottom:050:100:${RED}>${BLUE}`, `fade:part:bottom:50:100:${RED}>${BLUE}:x`, `fade:part:bottom:50:100:moskva>gent`]) {
      expect(normaliseFinish(bad), bad).toBeNull();
    }
  });
});

describe("where a fade's colours fall", () => {
  const f = (more: object = {}) => parseFade(fadeFinish(fade(more)))!;

  it("starts on the first colour, ends on the last and is even between", () => {
    expect(fadeWeights(f(), 0)).toEqual([1, 0]);
    expect(fadeWeights(f(), 0.5)).toEqual([0.5, 0.5]);
    expect(fadeWeights(f(), 1)).toEqual([0, 1]);
    for (let t = -0.2; t <= 1.2; t += 0.05) {
      const three = fadeWeights(f({ colours: ["raw", "moskva", "gent"] }), t);
      expect(three.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    }
    expect(fadeWeights(f({ colours: ["raw", "moskva", "gent"] }), 0.5)).toEqual([0, 1, 0]);
  });

  it("changes only inside its band, and all at once with no softness", () => {
    const narrow = f({ at_pct: 70, soft_pct: 20 });
    expect(fadeWeights(narrow, 0.59)).toEqual([1, 0]);
    expect(fadeWeights(narrow, 0.81)).toEqual([0, 1]);
    const hard = f({ at_pct: 70, soft_pct: 0 });
    expect(fadeWeights(hard, 0.699)).toEqual([1, 0]);
    expect(fadeWeights(hard, 0.701)).toEqual([0, 1]);
  });

  it("keeps its middle colour in sight however little softness it's given", () => {
    const three = f({ colours: ["moskva", "raw", "gent"], soft_pct: 0 });
    expect(three.soft_pct).toBe(10);
    expect(fadeWeights(three, 0.5)[1]).toBeCloseTo(1, 9);
  });

  it("colours a ledge inside the part by where it sits, not by the part's end", () => {
    const d = table({ op: "set_finish", targets: ["leg"], fade: fade() });
    const leg = part(d, "leg");
    expect(finishedFaceColour(d, leg, "top", undefined, [0, 115, 0])).toBe(fadeColour(OAK, f(), 0.75));
  });

  it("runs towards the face it's told, over the part or the piece", () => {
    const d = table();
    const parts = derive(d).parts;
    const piece = pieceBox(parts)!;
    expect(fadeSpan(f(), part(d, "leg"), piece)).toEqual({ axis: 1, from: 460, to: 0 });
    expect(fadeSpan(f({ across: "piece" }), part(d, "leg"), piece)).toEqual({ axis: 1, from: 500, to: 0 });
    expect(fadeSpan(f({ towards: "right", across: "piece" }), part(d, "leg"), piece)).toEqual({ axis: 0, from: 0, to: 600 });
  });

  it("shows each colour's own shade at its end", () => {
    expect(fadeColour(OAK, f(), 0)).toBe(finishedColour("white_oak", RED));
    expect(fadeColour(OAK, f(), 1)).toBe(finishedColour("white_oak", BLUE));
    const bare = f({ colours: ["moskva", "raw"] });
    expect(fadeColour(OAK, bare, 1)).toBe(finishedColour("white_oak", "raw"));
  });

  it("gives a face across the end of the fade that end's colour alone", () => {
    const d = table({ op: "set_finish", targets: ["leg"], fade: fade() });
    expect(finishedFaceColour(d, part(d, "leg"), "top")).toBe(finishedColour("white_oak", RED));
    expect(finishedFaceColour(d, part(d, "leg"), "bottom")).toBe(finishedColour("white_oak", BLUE));
  });
});

describe("a fade in the still pictures", () => {
  const front = (d: Design) => renderView("front", derive(d), { finished: d, dims: false, labels: false }).svg;

  it("draws a gradient down the leg, from the top of the leg to its foot", () => {
    const svg = front(table({ op: "set_finish", targets: ["leg"], fade: fade() }));
    const g = /<linearGradient id="([^"]+)" gradientUnits="userSpaceOnUse" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)">(.*?)<\/linearGradient>/.exec(svg)!;
    const [x1, y1, x2, y2] = g.slice(2, 6).map(Number) as [number, number, number, number];
    const leg = new RegExp(`<polygon points="([^"]+)" fill="url\\(#${g[1]}\\)"`).exec(svg)![1]!.split(" ").map((q) => q.split(",").map(Number));
    expect(x1).toBeCloseTo(x2, 1);
    expect(y1).toBeCloseTo(Math.min(...leg.map((q) => q[1]!)), 0);
    expect(y2).toBeCloseTo(Math.max(...leg.map((q) => q[1]!)), 0);
    expect(g[6]).toContain(`<stop offset="0.0000" stop-color="${finishedColour("white_oak", RED)}"/>`);
    expect(g[6]).toContain(`<stop offset="1.0000" stop-color="${finishedColour("white_oak", BLUE)}"/>`);
  });

  it("runs one fade through every part when it goes over the piece", () => {
    const svg = front(table({ op: "set_finish", targets: ["material:oak40"], fade: fade() }));
    const spans = [...svg.matchAll(/y1="([\d.]+)" x2="[\d.]+" y2="([\d.]+)">/g)].filter((m) => svg.slice(0, m.index).includes("linearGradient")).map((m) => `${m[1]}-${m[2]}`);
    expect(new Set(spans).size).toBe(1);
  });

  it("keeps the gradient's ends in the piece from the corner too", () => {
    const d = table({ op: "set_finish", targets: ["material:oak40"], fade: fade({ towards: "right" }) });
    const svg = renderView("iso", derive(d), { finished: d, labels: false }).svg;
    expect(svg).toContain("<linearGradient");
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it("draws no gradient in the plain look, or for one colour", () => {
    const d = table({ op: "set_finish", targets: ["leg"], fade: fade() });
    expect(renderView("front", derive(d), {}).svg).not.toContain("linearGradient");
    expect(front(table({ op: "set_finish", targets: ["leg"], finish: "moskva" }))).not.toContain("linearGradient");
  });
});

describe("oil for a fade", () => {
  it("shares each face between the colours on it, and none for bare timber", () => {
    const one = table({ op: "set_finish", targets: ["leg"], finish: "moskva" });
    const whole = finishSchedule(one, derive(one).parts)[0]!.area_m2;
    const two = table({ op: "set_finish", targets: ["leg"], fade: fade() });
    const uses = finishSchedule(two, derive(two).parts);
    expect(uses.map((u) => u.finish).sort()).toEqual([BLUE, RED].sort());
    expect(uses[0]!.area_m2 + uses[1]!.area_m2).toBeCloseTo(whole, 1);
    const bare = table({ op: "set_finish", targets: ["leg"], fade: { colours: ["moskva", "raw"] } });
    expect(finishSchedule(bare, derive(bare).parts).map((u) => u.finish)).toEqual([RED]);
  });
});
