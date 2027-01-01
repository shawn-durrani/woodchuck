// Issues #152 and #172: a finish can run from one colour to the next, or to bare
// timber, over each part or the whole piece. Each colour can have settings of
// its own, and lies over the ones before it. The table is invented.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  emptyDesign,
  evenEach,
  fadeAmounts,
  fadeColour,
  fadeFinish,
  fadeSpan,
  fadeStops,
  layFilms,
  applyFinish,
  lookupFinish,
  oiledColour,
  toHex,
  toLinear,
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
    expect(put({ colours: ["moskva"] })).toThrow(/needs 2 to 4 colours/);
    expect(put({ colours: ["moskva", "raw", "gent", "raw", "gent"] })).toThrow(/needs 2 to 4 colours/);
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
    expect(fadeAmounts(f(), 0)).toEqual([1, 0]);
    expect(fadeAmounts(f(), 0.5)).toEqual([0.5, 0.5]);
    expect(fadeAmounts(f(), 1)).toEqual([0, 1]);
    for (let t = -0.2; t <= 1.2; t += 0.05) {
      const three = fadeAmounts(f({ colours: ["raw", "moskva", "gent"] }), t);
      expect(three.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    }
    expect(fadeAmounts(f({ colours: ["raw", "moskva", "gent"] }), 0.5)).toEqual([0, 1, 0]);
  });

  it("changes only inside its band, and all at once with no softness", () => {
    const narrow = f({ at_pct: 70, soft_pct: 20 });
    expect(fadeAmounts(narrow, 0.59)).toEqual([1, 0]);
    expect(fadeAmounts(narrow, 0.81)).toEqual([0, 1]);
    const hard = f({ at_pct: 70, soft_pct: 0 });
    expect(fadeAmounts(hard, 0.699)).toEqual([1, 0]);
    expect(fadeAmounts(hard, 0.701)).toEqual([0, 1]);
  });

  it("keeps its middle colour in sight however little softness it's given", () => {
    const three = f({ colours: ["moskva", "raw", "gent"], soft_pct: 0 });
    expect(three.soft_pct).toBe(10);
    expect(fadeAmounts(three, 0.5)[1]).toBeCloseTo(1, 9);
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

  it("says which colours need their maker's coat over them, in a fade too", () => {
    const d = table({ op: "set_finish", targets: ["leg"], fade: { colours: ["delft", "gent"] } });
    const needs = Object.fromEntries(finishSchedule(d, derive(d).parts).map((u) => [u.finish, u.topcoat]));
    expect(needs).toEqual({ "satin_wood_oil/delft": "Linolie's Lakpolish", "satin_wood_oil/gent": undefined });
  });
});

describe("settings on each colour", () => {
  const four = { colours: ["moskva", "gent", "raw", "delft"], each: [{ from_pct: 0, to_pct: 60, soft_pct: 20 }, { from_pct: 40, to_pct: 70, strength_pct: 50 }, {}, { from_pct: 80, to_pct: 100, soft_pct: 0 }] };

  it("is stored as one line of text that reads back the same, with what was left out filled in", () => {
    const id = fadeFinish(four);
    expect(id).toBe(`fade:part:bottom:each:0,60,20,100>40,70,33,50>50,83,33,100>80,100,0,100:${RED}>${BLUE}>raw>satin_wood_oil/delft`);
    expect(fadeFinish(parseFade(id))).toBe(id);
    expect(normaliseFinish(id)).toBe(id);
  });

  it("says each colour's settings in its name", () => {
    expect(finishLabel(fadeFinish(four))).toBe("a fade going down, laid on in order: 47 Moskva from 0 to 60% with 20% soft edges, then 30 Gent from 40 to 70% with 33% soft edges at 50% strength, then bare timber, then 32 Delft from 80 to 100% with hard edges");
  });

  it("refuses settings that don't fit, and says why", () => {
    const put = (each: unknown) => () => fadeFinish(fade({ each }));
    expect(put([{}])).toThrow(/one entry for each/);
    expect(put("wide")).toThrow(/one entry for each/);
    expect(put([{}, 5])).toThrow(/must be an object/);
    expect(put([{}, { from_pct: 70, to_pct: 70 }])).toThrow(/Colour 2 .* end after it starts/);
    expect(put([{ strength_pct: 120 }, {}])).toThrow(/strength_pct must be from 0 to 100/);
  });

  it("reads no fade in text that isn't written as one", () => {
    for (const bad of ["0,60,20>40,100,20,100", "0,60,20,100", "0,60,20,1e2>40,100,20,100", "60,40,20,100>40,100,20,100", "0,060,20,100>40,100,20,100"]) {
      expect(parseFade(`fade:part:bottom:each:${bad}:${RED}>${BLUE}`), bad).toBeNull();
    }
  });

  it("starts from the even spread without moving a colour", () => {
    for (const colours of [["moskva", "gent"], ["moskva", "raw", "gent"]]) {
      const even = parseFade(fadeFinish({ colours, at_pct: 40, soft_pct: 40 }))!;
      const each = parseFade(fadeFinish({ colours, each: evenEach(even) }))!;
      for (let t = 0; t <= 1; t += 0.1) fadeAmounts(each, t).forEach((a, i) => expect(a).toBeCloseTo(fadeAmounts(even, t)[i]!, 9));
    }
    // One that changes at an end keeps its fade.
    for (const [colours, at_pct] of [[["raw", "moskva"], 0], [["moskva", "raw"], 100], [["raw", "moskva", "gent"], 25], [["moskva", "gent", "raw"], 75], [["moskva", "gent", "raw", "delft"], 35]] as [string[], number][]) {
      const even = parseFade(fadeFinish({ colours, at_pct }))!;
      const each = parseFade(fadeFinish({ colours, each: evenEach(even) }))!;
      for (let t = 0; t <= 1; t += 0.1) fadeAmounts(each, t).forEach((a, i) => expect(Math.abs(a - fadeAmounts(even, t)[i]!), `${colours} ${t}`).toBeLessThan(0.06));
    }
    for (let at_pct = 0; at_pct <= 100; at_pct += 5) {
      for (const soft_pct of [0, 10, 50, 100]) {
        for (const colours of [[RED, "raw"], [RED, "raw", BLUE], [RED, BLUE, "raw", RED]]) expect(() => fadeFinish({ colours, each: evenEach({ colours, at_pct, soft_pct }) })).not.toThrow();
      }
    }
    // One that runs off both ends still gives settings a fade can take.
    expect(() => fadeFinish({ colours: ["moskva", "gent", "raw", "delft"], at_pct: 0, each: evenEach({ colours: [RED, BLUE, "raw", RED], at_pct: 0, soft_pct: 100 }) })).not.toThrow();
  });

  it("puts each colour where it's told, as thick as it's told", () => {
    const f = parseFade(fadeFinish(fade({ each: [{ from_pct: 0, to_pct: 60, soft_pct: 0 }, { from_pct: 40, to_pct: 90, soft_pct: 0, strength_pct: 50 }] })))!;
    expect(fadeAmounts(f, 0)).toEqual([1, 0]);
    expect(fadeAmounts(f, 0.5)).toEqual([1, 0.5]);
    expect(fadeAmounts(f, 0.7)).toEqual([0, 0.5]);
    expect(fadeAmounts(f, 0.95)).toEqual([0, 0]);
    expect(fadeColour(OAK, f, 0.95)).toBe(finishedColour("white_oak", "raw"));
  });

  it("gives a gradient both sides of a hard edge, and stops in order", () => {
    const f = parseFade(fadeFinish(fade({ each: [{ from_pct: 0, to_pct: 60, soft_pct: 0 }, { from_pct: 40, to_pct: 100, soft_pct: 20 }] })))!;
    const stops = fadeStops(f);
    expect(stops.filter((s) => s.offset === 0.6)).toHaveLength(2);
    expect(stops.map((s) => s.offset)).toEqual(stops.map((s) => s.offset).sort((a, b) => a - b));
    expect([stops[0]!.offset, stops.at(-1)!.offset]).toEqual([0, 1]);
  });
});

describe("one colour over another", () => {
  const lay = (...films: [string, number, number?][]) => layFilms(OAK, films.map(([colour, on, strength = 1]) => ({ colour, on, strength })));
  const hex = (...films: [string, number, number?][]) => toHex(lay(...films));
  const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 2));

  it("makes one colour, fully on, the colour on the card", () => {
    for (const c of [RED, BLUE, "satin_wood_oil/natur", "osmo_polyx/white_3040"]) close(lay([c, 1]), toLinear(finishedColour("white_oak", c)));
    expect(hex([RED, 0])).toBe(finishedColour("white_oak", "raw"));
  });

  it("looks halfway when it's halfway out to bare timber, or at half strength", () => {
    for (const c of [RED, BLUE, "satin_wood_oil/natur", "osmo_polyx/white_3040"]) {
      const [full, bare] = [lay([c, 1]), toLinear(finishedColour("white_oak", "raw"))];
      const half = full.map((v, i) => (v + bare[i]!) / 2);
      close(lay([c, 0.5]), half);
      close(lay([c, 1, 0.5]), half);
    }
  });

  it("lays a colour over what's there, not over bare wood", () => {
    const under = applyFinish(oiledColour(OAK), lookupFinish(RED)!.colour);
    close(lay([RED, 1], [BLUE, 1]), applyFinish(under, lookupFinish(BLUE)!.colour));
  });

  it("comes out different with the order changed", () => {
    expect(hex([RED, 1], [BLUE, 1])).not.toBe(hex([BLUE, 1], [RED, 1]));
    expect(hex([RED, 0.5], [BLUE, 0.5])).not.toBe(hex([BLUE, 0.5], [RED, 0.5]));
  });

  it("covers the wood where two edges meet, and makes one colour of the same colour twice", () => {
    close(lay([RED, 0.5], [RED, 0.5]), lay([RED, 1]));
    // Bare oak is far paler than either, so a gap between them would show as a pale line.
    const light = (rgb: readonly number[]) => rgb.reduce((a, b) => a + b, 0);
    for (let a = 0; a <= 1; a += 0.1) expect(light(lay([RED, 1 - a], [BLUE, a]))).toBeLessThanOrEqual(Math.max(light(lay([RED, 1])), light(lay([BLUE, 1]))) + 1e-6);
  });

  it("shows more of what's under it the weaker it is", () => {
    const red = lay([RED, 1]);
    const off = (strength: number) => Math.hypot(...lay([RED, 1], [BLUE, 1, strength]).map((v, i) => v - red[i]!));
    expect(off(0.3)).toBeLessThan(off(0.6));
    expect(off(0.6)).toBeLessThan(off(1));
  });

  it("only wets the wood under clear oil, and bare timber puts nothing on", () => {
    close(lay(["satin_wood_oil/natur", 1], ["raw", 1]), toLinear(finishedColour("white_oak", "satin_wood_oil/natur")));
  });

  it("needs oil for the overlap twice, and less for a thin coat", () => {
    const use = (each: object[]) => {
      const d = table({ op: "set_finish", targets: ["leg"], fade: fade({ each }) } as Op);
      return Object.fromEntries(finishSchedule(d, derive(d).parts).map((u) => [u.finish, u.area_m2]));
    };
    const all = { from_pct: 0, to_pct: 100 };
    const whole = use([all, all]);
    expect(whole[RED]).toBe(whole[BLUE]);
    expect(use([all, { ...all, strength_pct: 50 }])[BLUE]).toBeCloseTo(whole[BLUE]! / 2, 1);
  });
});
