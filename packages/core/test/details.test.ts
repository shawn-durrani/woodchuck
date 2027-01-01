// Issue #86: a long, narrow part drawn small enough to fit printed its
// small sizes on top of each other. Where a row of dimensions would, the
// part's sheet draws that spot again larger as a detail. Issue #92: a
// Domino mortise is set out by its centre, and a part laid out evenly along
// its length from its middle. The pieces are invented. A record rack's rail,
// 1500 long and 45 wide in 19 mm pine, houses three pairs of 6 mm ply fins
// 4 mm apart. A hall frame's rails take a stile at each end and three
// braces between, each on one Domino.

import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  dominoList,
  emptyDesign,
  jointExample,
  JOINT_TYPES,
  partSheetTexts,
  recordConsoleOps,
  textWidth_mm,
  workshopDrawings,
  type Design,
  type Mark,
  type Op,
  type Sheet,
} from "../src/index.js";

const frame: Op[] = [
  { op: "define_material", id: "pine19", name: "19 mm pine", kind: "solid", thickness_mm: 19, grained: true },
  { op: "add_panel", id: "top_rail", name: "Top rail", material: "pine19", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "1500" }, y: { start: { at: "881" } }, z: { start: { at: "0" }, size: "45" } },
  { op: "add_panel", id: "bottom_rail", name: "Bottom rail", material: "pine19", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "1500" }, y: { start: { at: "0" } }, z: { start: { at: "0" }, size: "45" } },
  { op: "add_panel", id: "stile_l", name: "Stile", material: "pine19", thickness_axis: "x", grain_axis: "y", x: { start: { at: "0" } }, y: { start: { face: "bottom_rail.top" }, end: { face: "top_rail.bottom" } }, z: { start: { at: "0" }, size: "45" } },
  { op: "add_panel", id: "stile_r", name: "Stile", material: "pine19", thickness_axis: "x", grain_axis: "y", x: { end: { at: "1500" } }, y: { start: { face: "bottom_rail.top" }, end: { face: "top_rail.bottom" } }, z: { start: { at: "0" }, size: "45" } },
  ...["370", "730", "1090"].map(
    (at, i): Op => ({ op: "add_panel", id: `brace_${i + 1}`, name: "Brace", material: "pine19", thickness_axis: "z", grain_axis: "y", x: { start: { at }, size: "40" }, y: { start: { face: "bottom_rail.top" }, end: { face: "top_rail.bottom" } }, z: { start: { at: "4" } } }),
  ),
  ...["top_rail", "bottom_rail"].flatMap((host) =>
    ["stile_l", "stile_r", "brace_1", "brace_2", "brace_3"].map((guest): Op => ({ op: "add_joint", id: `${guest}_${host}`, type: "domino", host, guest, thickness: "5", length: "30", depth: "12", count: 1 })),
  ),
];

const rack: Op[] = [
  { op: "define_material", id: "ply6", name: "6 mm birch ply", kind: "sheet", thickness_mm: 6, grained: true },
  { op: "define_material", id: "pine19", name: "19 mm pine", kind: "solid", thickness_mm: 19, grained: true },
  { op: "add_panel", id: "rail", name: "Rail", material: "pine19", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "1500" }, y: { start: { at: "0" } }, z: { start: { at: "0" }, size: "45" } },
  ...["370", "730", "1090"].flatMap((at, i): Op[] => [
    { op: "add_panel", id: `fin_${i}a`, name: "Fin", material: "ply6", thickness_axis: "x", grain_axis: "y", x: { start: { at } }, y: { start: { face: "rail.top" }, size: "200" }, z: { start: { at: "0" }, size: "45" } },
    { op: "add_panel", id: `fin_${i}b`, name: "Fin", material: "ply6", thickness_axis: "x", grain_axis: "y", x: { start: { face: `fin_${i}a.right`, offset: "4" } }, y: { start: { face: "rail.top" }, size: "200" }, z: { start: { at: "0" }, size: "45" } },
    { op: "add_joint", id: `fin_${i}a_in`, type: "dado", host: "rail", guest: `fin_${i}a` },
    { op: "add_joint", id: `fin_${i}b_in`, type: "dado", host: "rail", guest: `fin_${i}b` },
  ]),
];

const sheetsOf = (d: Design, notes = false) => workshopDrawings(d, derive(d), { date: "10 October 2026", notes });
const texts = (s: Sheet) => s.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));
const chains = (s: Sheet) => s.dims.filter((x) => x.kind === "chain").map(({ view, along, values_mm, scale }) => ({ view, along, values_mm, ...(scale ? { scale } : {}) }));

describe("details of the spots too small to read", () => {
  const sheets = sheetsOf(applyOps(emptyDesign("Record rack"), rack));
  const sheet = (title: string) => sheets.find((s) => s.title === title)!;

  it("draws each crowded spot of a long rail again larger, with all its sizes", () => {
    const rail = sheet("Part 1: Rail");
    expect(rail.scale).toBe(8);
    // Each pair of housings is 6, 4 and 6 mm, too small to read at 1:8. The main view keeps where each pair starts.
    // Issue #96: with the notes left off, the detail has room to draw full size.
    expect(chains(rail)).toEqual([
      { view: "face", along: "length", values_mm: [370, 360, 360, 410] },
      { view: "detail A", along: "length", values_mm: [6, 4, 6], scale: 1 },
      { view: "detail A", along: "width", values_mm: [45], scale: 1 },
    ]);
    // The three pairs are drawn the same, so they share one detail, circled three times, with what's cut there under it.
    expect(texts(rail)).toEqual(expect.arrayContaining(["Detail A, 1:1, 3 places", "dado 6 wide, 6.5 deep"]));
    // The notes are left off unless asked for, and so are their balloons.
    expect(texts(rail)).not.toContain("Machining");
    expect(sheetsOf(applyOps(emptyDesign("Record rack"), rack), true).find((x) => x.title === "Part 1: Rail")!.marks.some((m) => m.kind === "text" && m.text === "Machining")).toBe(true);
    expect(texts(rail).filter((t) => t === "A")).toHaveLength(3);
    expect(rail.marks.filter((m) => m.kind === "circle" && m.dashed)).toHaveLength(3);
  });

  it("leaves a sheet whose numbers all read as it was", () => {
    expect(sheet("Part 2: Fin").dims.some((x) => x.view.startsWith("detail"))).toBe(false);
  });

  it("writes a narrow end gap's number past the row's end, with no detail", () => {
    // The drawer side's dados leave 10 then 5 at each end, which printed over each other.
    const rc = applyOps(emptyDesign("Record console"), recordConsoleOps());
    const side = sheetsOf(rc).find((s) => s.title === "Part 6: Drawer side, left")!;
    expect(chains(side)).toContainEqual({ view: "face", along: "length", values_mm: [10, 5, 443, 5, 10] });
    expect(side.dims.some((x) => x.view.startsWith("detail"))).toBe(false);
    // Each 10 sits on the line past its end of the row, and the 5 beside it is lifted.
    const row = side.marks
      .filter((m): m is Extract<Mark, { kind: "text" }> => m.kind === "text" && !m.vertical && ["10", "5", "443"].includes(m.text))
      .sort((p, q) => p.x_mm - q.x_mm);
    const line = row.find((m) => m.text === "443")!.y_mm;
    expect(row.map((m) => [m.text, Math.round((line - m.y_mm) * 10) / 10])).toEqual([
      ["10", 0],
      ["5", 3.5],
      ["443", 0],
      ["5", 3.5],
      ["10", 0],
    ]);
  });
});

describe("a long rail set out by its Dominos' centres, from its middle", () => {
  const sheets = sheetsOf(applyOps(emptyDesign("Hall frame"), frame));
  const sheet = (title: string) => sheets.find((s) => s.title === title)!;

  it("places each mortise by its centre, with the rail's middle to set out from, and zooms every Domino", () => {
    const top = sheet("Part 1: Top rail");
    // A stile's mortise 9.5 in from each end, and the braces 360 apart either side of the middle.
    // The width's three small gaps side by side are cramped, so the details give them.
    expect(chains(top)).toEqual([
      { view: "face", along: "length", values_mm: [9.5, 380.5, 360, 360, 380.5, 9.5] },
      { view: "detail A", along: "length", values_mm: [9.5], scale: 2 },
      { view: "detail A", along: "width", values_mm: [22.5, 22.5], scale: 2 },
      { view: "detail B", along: "width", values_mm: [13.5, 31.5], scale: 2 },
      { view: "detail C", along: "length", values_mm: [9.5], scale: 2 },
      { view: "detail C", along: "width", values_mm: [22.5, 22.5], scale: 2 },
    ]);
    expect(top.dims).toContainEqual({ view: "face", along: "length", kind: "middle", values_mm: [750] });
  });

  it("says under each Domino's detail how to set the joiner up for it", () => {
    // Issue #96: the fence goes on the nearer face, at the height to dial in.
    const top = texts(sheet("Part 1: Top rail"));
    expect(top).toEqual(expect.arrayContaining(["Detail B, 1:2, 3 places", "Domino 5 × 30", "Depth 12, width middle", "Fence on the back edge at 13.5"]));
    // A stile's mortise runs across the rail, so its pencil centre line goes in too.
    expect(top).toEqual(expect.arrayContaining(["Fence on the left end at 9.5", "Centre line at 22.5 from the face edge"]));
  });

  it("measures the bottom rail's details up from its own front edge", () => {
    // The top rail is turned over for its mortises, so its width runs up from the back.
    expect(chains(sheet("Part 2: Bottom rail"))).toContainEqual({ view: "detail B", along: "width", values_mm: [31.5, 13.5], scale: 2 });
  });

  it("gives the same brace mortise the same setup on both rails", () => {
    // Issue #94: the rails are drawn opposite ways round, but both are set out the same.
    const noted = sheetsOf(applyOps(emptyDesign("Hall frame"), frame), true);
    const note = (title: string) => texts(noted.find((x) => x.title === title)!).find((t) => t.includes("for brace_1."))!;
    expect(note("Part 2: Bottom rail")).toBe("Domino mortise 5 wide × 24.8 long × 12 deep, width middle, in the top face for brace_1. Fence on the back edge at 13.5, centre line at 390 along.");
    expect(note("Part 1: Top rail").split(". Fence")[1]).toBe(note("Part 2: Bottom rail").split(". Fence")[1]);
    expect(texts(sheet("Part 1: Top rail"))).toContain("Face side: the top face. Face edge: the front edge.");
  });

  it("lists every Domino on one sheet, grouped by how the joiner is set, in Festool's words", () => {
    // Issue #98: the depth stop, the width dial and the fence, for the whole piece on one page.
    const d = applyOps(emptyDesign("Hall frame"), frame);
    expect(dominoList(d, derive(d)).map((r) => [r.part, r.count, r.tenon, r.depth_mm, r.width, r.fence, r.height_mm, r.centres])).toEqual([
      ["Top rail", 1, "5 × 30", 12, "middle", "left end", 9.5, "22.5 from the face edge"],
      ["Top rail", 1, "5 × 30", 12, "middle", "right end", 9.5, "22.5 from the face edge"],
      ["Top rail", 3, "5 × 30", 12, "middle", "back edge", 13.5, "390, 750, 1110 along"],
      ["Bottom rail", 1, "5 × 30", 12, "middle", "left end", 9.5, "22.5 from the face edge"],
      ["Bottom rail", 1, "5 × 30", 12, "middle", "right end", 9.5, "22.5 from the face edge"],
      ["Bottom rail", 3, "5 × 30", 12, "middle", "back edge", 13.5, "390, 750, 1110 along"],
      ["Stile", 2, "5 × 30", 20, "tight", "left face", 9.5, "22.5 from the face edge"],
      ["Brace", 2, "5 × 30", 20, "tight", "front face", 9.5, "20 from the face edge"],
    ]);
    const sheet = sheetsOf(d).find((x) => x.kind === "domino")!;
    expect(sheet.title).toBe("Domino settings");
    expect(texts(sheet)).toEqual(expect.arrayContaining(["Tenon", "Depth", "Width", "Fence on", "Height", "back edge", "13.5", "390, 750, 1110 along"]));
    // A piece with no Dominos has no such sheet.
    expect(sheetsOf(applyOps(emptyDesign("Record rack"), rack)).some((x) => x.kind === "domino")).toBe(false);
  });

  it("gives a part with work only at its ends no middle", () => {
    const rc = applyOps(emptyDesign("Record console"), recordConsoleOps());
    const side = sheetsOf(rc).find((s) => s.title === "Part 6: Drawer side, left")!;
    expect(side.dims.some((x) => x.kind === "middle")).toBe(false);
  });
});

/** An invented sideboard, 900 × 500 × 700, with Dominos on every edge of its panels: two sides, a divider, four rails and two kick strips. */
const sideboard: Op[] = (() => {
  const panel = (id: string, name: string, thick: string, grain: string, x: object, y: object, z: object) => ({ op: "add_panel", id, name, material: "ply24", thickness_axis: thick, grain_axis: grain, x, y, z });
  const at = (v: number, size?: number) => ({ start: { at: String(v) }, ...(size ? { size: String(size) } : {}) });
  const join = (host: string, guest: string) => ({ op: "add_joint", id: `${guest}_${host}`, type: "domino", host, guest });
  const rails = ["left", "right"].flatMap((bay, i) => ["low", "high"].map((place, k) => panel(`rail_${bay}_${place}`, `Rail, ${bay} ${place}`, "z", "x", at(i ? 462 : 24, 414), at(k ? 576 : 74, 100), at(0))));
  return [
    { op: "define_material", id: "ply24", name: "24 mm birch ply", kind: "sheet", thickness_mm: 24, grained: true },
    panel("top", "Top", "y", "x", at(0, 900), at(676), at(0, 500)),
    panel("base", "Base", "y", "x", at(24, 852), at(50), at(0, 500)),
    panel("side_l", "Side, left", "x", "y", at(0), at(0, 676), at(0, 500)),
    panel("side_r", "Side, right", "x", "y", at(876), at(0, 676), at(0, 500)),
    panel("divider", "Divider", "x", "y", at(438), at(74, 602), at(0, 500)),
    ...rails,
    panel("kick_f", "Kick, front", "z", "x", at(24, 852), at(10, 40), at(430)),
    panel("kick_b", "Kick, back", "z", "x", at(24, 852), at(10, 40), at(20)),
    join("top", "side_l"),
    join("top", "side_r"),
    join("top", "divider"),
    join("base", "divider"),
    join("side_l", "base"),
    join("side_r", "base"),
    join("base", "kick_f"),
    join("base", "kick_b"),
    ...["left", "right"].flatMap((bay) => [join("top", `rail_${bay}_high`), join("base", `rail_${bay}_low`), ...["low", "high"].flatMap((place) => [join(bay === "left" ? "side_l" : "side_r", `rail_${bay}_${place}`), join("divider", `rail_${bay}_${place}`)])]),
  ] as unknown as Op[];
})();

/** Where a text mark sits on the paper, roughly, from its font's widths. */
function box(m: Extract<Mark, { kind: "text" }>) {
  const w = textWidth_mm(m.text, m.size_mm, m.bold);
  const s0 = m.anchor === "middle" ? -w / 2 : m.anchor === "end" ? -w : 0;
  const up = 0.72 * m.size_mm;
  const down = 0.18 * m.size_mm;
  if (!m.vertical) return { x0: m.x_mm + s0, x1: m.x_mm + s0 + w, y0: m.y_mm - up, y1: m.y_mm + down };
  // Vertical text reads from the bottom up.
  return { x0: m.x_mm - up, x1: m.x_mm + down, y0: m.y_mm - s0 - w, y1: m.y_mm - s0 };
}

describe("every example's part sheets", () => {
  const designs: [string, Design][] = [
    ["record console", applyOps(emptyDesign("Record console"), recordConsoleOps())],
    ...JOINT_TYPES.map((t): [string, Design] => [t, jointExample(t)]),
    ["hall frame", applyOps(emptyDesign("Hall frame"), frame)],
    ["record rack", applyOps(emptyDesign("Record rack"), rack)],
    ["sideboard", applyOps(emptyDesign("Sideboard"), sideboard)],
  ];
  const sets = designs.flatMap(([name, d]) => [false, true].map((notes) => [`${name}${notes ? " with notes" : ""}`, sheetsOf(d, notes)] as const));
  const parts = sets.flatMap(([name, sheets]) => sheets.filter((s) => s.kind === "part").map((s) => [name, s] as const));
  const words = (s: Sheet) => s.marks.filter((m): m is Extract<Mark, { kind: "text" }> => m.kind === "text");

  it("print no number or label over another, on any sheet", () => {
    const overlaps: string[] = [];
    for (const [name, sheets] of sets) {
      for (const s of sheets) {
        const marks = words(s);
        const boxes = marks.map(box);
        boxes.forEach((a, i) =>
          boxes.slice(i + 1).forEach((b, j) => {
            if (a.x0 < b.x1 - 0.05 && b.x0 < a.x1 - 0.05 && a.y0 < b.y1 - 0.05 && b.y0 < a.y1 - 0.05) overlaps.push(`${name}, ${s.title}: "${marks[i]!.text}" and "${marks[i + j + 1]!.text}"`);
          }),
        );
      }
    }
    expect(overlaps).toEqual([]);
  });

  it("write everything inside the frame, at least 2.8 mm high", () => {
    const wrong: string[] = [];
    for (const [name, sheets] of sets) {
      for (const s of sheets) {
        for (const m of words(s)) {
          const b = box(m);
          if (m.size_mm < 2.8 || b.x0 < 10 || b.x1 > s.width_mm - 10 || b.y0 < 10 || b.y1 > s.height_mm - 10) wrong.push(`${name}, ${s.title}: "${m.text}"`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("never leave two narrow gaps side by side in a row, but the first two or the last two", () => {
    const crowded: string[] = [];
    for (const [name, s] of parts) {
      for (const dim of s.dims.filter((x) => x.kind === "chain")) {
        const scale = dim.scale ?? s.scale!;
        const narrow = dim.values_mm.map((v) => textWidth_mm(String(v), 3) > v / scale - 1);
        const n = narrow.length;
        for (let i = 1; i < n; i++) if (narrow[i - 1] && narrow[i] && i !== 1 && i !== n - 1) crowded.push(`${name}, ${s.title}, ${dim.view} ${dim.along}: ${dim.values_mm.join(", ")}`);
      }
    }
    expect(crowded).toEqual([]);
  });
});

// Issue #182: panels with many Dominos were drawn at 1:50, with every size and number on top of the last.
describe("a carcass with Dominos all round", () => {
  const d = applyOps(emptyDesign("Sideboard"), sideboard);
  const r = derive(d);
  const sheets = workshopDrawings(d, r, { date: "1 January 2027", notes: true });
  const part = (name: string) => sheets.find((s) => s.title.endsWith(`: ${name}`))!;
  const words = (s: Sheet) => s.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));

  it("draws its big panels large enough to mark out from", () => {
    expect(r.joints.every((j) => j.features.length > 0)).toBe(true);
    for (const name of ["Top", "Base", "Side, left", "Side, right", "Divider"]) expect(part(name).scale, name).toBeLessThanOrEqual(10);
  });

  it("gives every mortise from one end and from the face edge, each once", () => {
    const top = part("Top");
    const running = (along: string) => top.dims.find((x) => x.kind === "running" && x.along === along)!.values_mm;
    // The sides and divider by their middles, and each rail's four spread along its 414.
    expect(running("length")).toEqual([12, 75.8, 179.3, 282.8, 386.3, 450, 513.8, 617.3, 720.8, 824.3, 888]);
    expect(running("width")[0]).toBe(50);
    expect(running("width").at(-1)).toBe(488);
    for (const along of ["length", "width"]) for (const v of running(along)) expect(words(top)).toContain(String(v));
  });

  it("numbers mortises cut at one setting together, and notes each group once", () => {
    const notes = words(part("Top")).join(" ");
    expect(notes).toContain("5 × Domino mortise");
    expect(notes).toContain("4 × Domino mortise");
    // Two sides, the divider and two rails.
    expect(notes.match(/Domino mortise/g)).toHaveLength(5);
  });
});

/**
 * Invented units with every kind of joint on one panel: two sides with a run
 * of shelves between, some of them closer together than a number is tall. The
 * sizes come from a seed, so they're the same every run.
 */
describe("panels with mixed joints, holes and slopes", () => {
  const TYPES = ["domino", "dado", "dowels", "pocket_screws", "screws"];
  const unit = (seed: number): Op[] => {
    let k = seed;
    const pick = (lo: number, hi: number) => lo + ((k = (k * 1103515245 + 12345) % 2147483648) % (hi - lo + 1));
    const thick = [18, 24, 30][pick(0, 2)]!;
    const [wide, deep, tall] = [pick(300, 1100), pick(220, 560), pick(500, 2000)];
    const across = pick(0, 1) === 1;
    const at = (v: number, size?: number) => ({ start: { at: String(v) }, ...(size ? { size: String(size) } : {}) });
    const ops: object[] = [
      { op: "define_material", id: "ply", name: "Birch ply", kind: "sheet", thickness_mm: thick, grained: true },
      ...[0, wide - thick].map((x, i) => ({ op: "add_panel", id: `side_${i}`, name: `Side ${i}`, material: "ply", thickness_axis: "x", grain_axis: across ? "z" : "y", x: at(x), y: at(0, tall), z: at(0, deep) })),
    ];
    let y = pick(0, 60);
    for (let n = 0; y < tall - thick && n < 14; n++) {
      const back = pick(0, 3) ? 0 : pick(10, 60);
      ops.push({ op: "add_panel", id: `shelf_${n}`, name: `Shelf ${n}`, material: "ply", thickness_axis: "y", grain_axis: "x", x: at(thick, wide - 2 * thick), y: at(y), z: at(back, deep - back - (pick(0, 2) ? 0 : pick(10, 50))) });
      for (const i of [0, 1]) ops.push({ op: "add_joint", id: `j_${n}_${i}`, type: TYPES[pick(0, TYPES.length - 1)]!, host: `side_${i}`, guest: `shelf_${n}` });
      y += thick + pick(20, pick(0, 1) ? 90 : 420);
    }
    if (pick(0, 1)) ops.push({ op: "set_cutout", id: "side_0", cut: "cable", shape: "circle", centre: { y: { at: String(pick(60, tall - 60)) }, z: { at: String(pick(60, deep - 60)) } }, diameter: "60" });
    return ops as Op[];
  };
  const built = Array.from({ length: 24 }, (_, i) => applyOps(emptyDesign(`Unit ${i}`), unit(i * 7919 + 3)));
  const papers = ["A4", "A3"] as const;
  const sets = built.flatMap((d, i) => papers.flatMap((paper) => [false, true].map((notes) => [`unit ${i} ${paper}${notes ? " with notes" : ""}`, workshopDrawings(d, derive(d), { date: "1 January 2027", paper, notes }).filter((s) => s.kind === "part")] as const)));

  it("print no size, name or balloon over another, and nothing past the frame", () => {
    const wrong: string[] = [];
    for (const [name, sheets] of sets) {
      for (const s of sheets) {
        const words = s.marks.filter((m): m is Extract<Mark, { kind: "text" }> => m.kind === "text");
        const boxes = words.map(box);
        // A balloon is a filled circle with its number in the middle.
        const balloons = s.marks.filter((m): m is Extract<Mark, { kind: "circle" }> => m.kind === "circle" && m.fill === "#ffffff" && m.r_mm === 2.5);
        boxes.forEach((a, i) => {
          if (a.x0 < 10 || a.x1 > s.width_mm - 10 || a.y0 < 10 || a.y1 > s.height_mm - 10) wrong.push(`${name}, ${s.title}: "${words[i]!.text}" past the frame`);
          boxes.slice(i + 1).forEach((b, j) => {
            if (a.x0 < b.x1 - 0.05 && b.x0 < a.x1 - 0.05 && a.y0 < b.y1 - 0.05 && b.y0 < a.y1 - 0.05) wrong.push(`${name}, ${s.title}: "${words[i]!.text}" and "${words[i + j + 1]!.text}"`);
          });
          for (const c of balloons) {
            const own = words[i]!.x_mm === c.cx_mm && Math.abs(words[i]!.y_mm - c.cy_mm) < 1.5;
            if (!own && Math.hypot(Math.max(a.x0 - c.cx_mm, 0, c.cx_mm - a.x1), Math.max(a.y0 - c.cy_mm, 0, c.cy_mm - a.y1)) < c.r_mm - 0.1) wrong.push(`${name}, ${s.title}: a balloon over "${words[i]!.text}"`);
          }
        });
      }
    }
    expect(wrong).toEqual([]);
  });

  it("keep each part's sheet number the same on either paper, with the notes or without", () => {
    for (const d of built) {
      const r = derive(d);
      const numbers = partSheetTexts(d, r).map((t) => [t.sheet, `Part ${t.row}: ${t.name}`]);
      for (const paper of papers) for (const notes of [false, true]) {
        const sheets = workshopDrawings(d, r, { date: "1 January 2027", paper, notes });
        expect(numbers.map(([n]) => [n, sheets[(n as number) - 1]!.title])).toEqual(numbers);
      }
    }
  });
});
