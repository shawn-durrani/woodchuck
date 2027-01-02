// The pictures of a part its cuts shape: the plan views and the workshop
// drawings draw its true outline with its holes open, and a design with no
// cuts draws exactly as it did before. The tray and the panel are invented,
// and so is every size.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  applyOps,
  derive,
  emptyDesign,
  jointExample,
  JOINT_TYPES,
  outlineOnBlank,
  partFaces,
  recordConsoleOps,
  renderSheet,
  renderView,
  sheetSvg,
  shapeSig,
  solidOf,
  VIEW_NAMES,
  workshopDrawings,
  type Design,
  type JointType,
  type Mark,
  type Op,
  type Sheet,
} from "../src/index.js";

/** A tray whose sides slope from a tall back to a low front, and a panel with a round hole, a slot and a notch at its foot. */
const trayOps = (): Op[] => [
  { op: "define_material", id: "ply15", name: "15 mm birch ply", kind: "sheet", thickness_mm: 15, grained: true },
  { op: "set_param", name: "depth", expr: "380", unit: "mm" },
  { op: "set_param", name: "back_h", expr: "150", unit: "mm" },
  { op: "set_param", name: "front_h", expr: "80", unit: "mm" },
  ...(["side_l", "side_r"] as const).map(
    (id): Op => ({
      op: "add_panel",
      id,
      name: id === "side_l" ? "Tray side, left" : "Tray side, right",
      material: "ply15",
      thickness_axis: "x",
      grain_axis: "z",
      x: id === "side_l" ? { start: { at: "0" } } : { end: { at: "330" } },
      y: { start: { at: "0" }, size: "back_h" },
      z: { start: { at: "0" }, size: "depth" },
    }),
  ),
  {
    op: "add_panel",
    id: "back",
    name: "Tray back",
    material: "ply15",
    thickness_axis: "z",
    grain_axis: "x",
    x: { start: { face: "side_l.right" }, end: { face: "side_r.left" } },
    y: { start: { at: "0" }, size: "back_h" },
    z: { start: { face: "side_l.back" } },
  },
  {
    op: "add_panel",
    id: "front",
    name: "Tray front",
    material: "ply15",
    thickness_axis: "z",
    grain_axis: "x",
    x: { start: { face: "side_l.right" }, end: { face: "side_r.left" } },
    y: { start: { at: "0" }, size: "front_h" },
    z: { end: { face: "side_l.front" } },
  },
  // The back's dado sits in each side's inner face. The right side's is on its lower face, so its drawing turns it over.
  { op: "add_joint", id: "back_l", type: "dado", host: "side_l", guest: "back", depth: "5" },
  { op: "add_joint", id: "back_r", type: "dado", host: "side_r", guest: "back", depth: "5" },
  { op: "set_edge_cut", id: "side_l", cut: "slope", edge: "top", start: { face: "back.top" }, end: { face: "front.top" } },
  { op: "set_edge_cut", id: "side_r", cut: "slope", edge: "top", start: { face: "back.top" }, end: { face: "front.top" } },
  {
    op: "add_panel",
    id: "panel",
    name: "Divider panel",
    material: "ply15",
    thickness_axis: "z",
    grain_axis: "y",
    x: { start: { at: "400" }, size: "360" },
    y: { start: { at: "0" }, size: "420" },
    z: { start: { at: "100" } },
  },
  { op: "set_cutout", id: "panel", cut: "cable", shape: "circle", centre: { x: { at: "490" }, y: { at: "320" } }, diameter: "40" },
  { op: "set_cutout", id: "panel", cut: "slot", shape: "rect", x: { start: { at: "560" }, size: "140" }, y: { start: { at: "300" }, size: "36" }, radius: "18" },
  { op: "set_cutout", id: "panel", cut: "kick", shape: "rect", x: { start: { at: "390" }, size: "80" }, y: { start: { at: "-10" }, size: "60" } },
];

const tray = (): Design => applyOps(emptyDesign("Shaped tray"), trayOps());
const sha = (v: unknown) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");

describe("a shaped part's solid", () => {
  const d = derive(tray());

  it("is its outline carried through its thickness, where its box would be", () => {
    const side = solidOf(d.byId.get("side_l")!)!;
    expect(side.t_mm).toEqual([0, 15]);
    expect(side.caps.map((c) => c.face)).toEqual(["left", "right"]);
    expect(side.caps[1]!.loops[0]).toEqual([
      [15, 0, 0],
      [15, 150, 0],
      [15, 80, 380],
      [15, 0, 380],
    ]);
    // Each wall counts as the face its edge does, so the slope is the top.
    expect(side.walls.map((w) => w.face)).toEqual(["back", "top", "front", "bottom"]);
    const top = side.walls[1]!;
    expect(top.normal[1]).toBeGreaterThan(0.98);
    expect(top.normal[2]).toBeCloseTo(70 / Math.hypot(70, 380), 9);
  });

  it("gives a hole's walls the faces they look towards", () => {
    const panel = solidOf(d.byId.get("panel")!)!;
    expect(panel.loops).toHaveLength(3);
    const slot = panel.faces[2]!;
    expect(new Set(slot)).toEqual(new Set(["left", "right", "bottom", "top"]));
  });

  it("has no solid and no shape key without cuts", () => {
    const back = d.byId.get("back")!;
    expect(solidOf(back)).toBeNull();
    expect(shapeSig(back)).toBe("");
    expect(shapeSig(d.byId.get("panel")!)).not.toBe("");
  });

  it("lays its outline on the blank along its length, for the cutting layout", () => {
    const on = outlineOnBlank(d.byId.get("side_l")!)!;
    expect(on.outline).toEqual([
      [0, 0],
      [0, 150],
      [380, 80],
      [380, 0],
    ]);
    expect(outlineOnBlank(d.byId.get("panel")!)!.holes).toHaveLength(2);
  });
});

describe("the plan views of a shaped part", () => {
  const d = derive(tray());
  const ys = (fs: ReturnType<typeof partFaces>) => fs.flatMap((f) => f.pts.map((p) => p[1]));

  it("show a sloped side's true outline from the side", () => {
    const faces = partFaces("left", d.byId.get("side_l")!);
    expect(faces).toHaveLength(1);
    expect(faces[0]!.pts).toEqual([
      [0, -0],
      [0, -150],
      [380, -80],
      [380, -0],
    ]);
  });

  it("show the slope rising behind the front end from the front, up to the back's height", () => {
    const faces = partFaces("front", d.byId.get("side_l")!);
    expect(faces).toHaveLength(2);
    expect(Math.min(...ys(faces))).toBe(-150);
    // The front end stops at the front's height, and the slope carries on above it.
    expect(faces.some((f) => Math.min(...f.pts.map((p) => p[1])) === -80)).toBe(true);
  });

  it("leave a panel's holes open, drawn by the even-odd rule", () => {
    const faces = partFaces("front", d.byId.get("panel")!);
    expect(faces).toHaveLength(1);
    expect(faces[0]!.holes).toHaveLength(2);
    const svg = renderView("front", d).svg;
    const path = /<path d="([^"]+)" fill-rule="evenodd"/.exec(svg);
    expect(path).not.toBeNull();
    expect(path![1]!.match(/M/g)).toHaveLength(3);
  });

  it("draw the walls seen through a hole before the face with the hole in it", () => {
    const faces = partFaces("iso", d.byId.get("panel")!);
    expect(faces.at(-1)!.holes).toHaveLength(2);
    expect(faces.length).toBeGreaterThan(10);
  });

  it("leave out walls hidden behind wood when looking along the face", () => {
    // From the left, the outer edge hides the holes' walls, and the notch's wall shows below it.
    const faces = partFaces("left", d.byId.get("panel")!);
    expect(faces).toHaveLength(2);
    expect(faces.map((f) => Math.max(...f.pts.map((p) => -p[1]))).sort((a, b) => a - b)).toEqual([50, 420]);
  });
});

const shapes = (s: Sheet) => s.marks.filter((m): m is Extract<Mark, { kind: "shape" }> => m.kind === "shape");
const texts = (s: Sheet) => s.marks.flatMap((m) => (m.kind === "text" ? [m.text] : []));

describe("the workshop drawings of a shaped part", () => {
  const design = tray();
  const d = derive(design);
  const sheets = workshopDrawings(design, d, { date: "5 October 2026", notes: true });
  const sheet = (name: string) => sheets.find((s) => s.kind === "part" && s.title.endsWith(name))!;

  it("size a slope's angle and the height left at the right end", () => {
    const side = sheet("Tray side, right");
    expect(side.dims).toContainEqual({ view: "face", along: "top edge", kind: "angle", values_mm: [380, 70], angle_deg: 10.4 });
    expect(side.dims).toContainEqual({ view: "face", along: "right end", kind: "chain", values_mm: [80, 70] });
    expect(texts(side)).toContain("10.4°");
    expect(texts(side)).toContain("Top edge cut on a slope from 0 along, 150 from the face edge, to 380 along, 80 from it, 10.4°.");
    expect(texts(side)).toContain("Machining and shape");
  });

  it("turn the slope over where that's what you see, with the back end on the left", () => {
    const side = sheet("Tray side, left");
    // Look at a left side's inside face with its back end on your left, and it's upside down. It's still the top edge in the piece, though the sheet draws it at the bottom.
    expect(side.dims).toContainEqual({ view: "face", along: "top edge", kind: "angle", values_mm: [380, 70], angle_deg: 10.4 });
    expect(side.dims).toContainEqual({ view: "face", along: "right end", kind: "chain", values_mm: [70, 80] });
    expect(texts(side)).toContain("Top edge cut on a slope from 0 along, 150 from the face edge, to 380 along, 80 from it, 10.4°.");
    // On the face view the full-length edge is now at the top, and the slope drops to the left end's corner.
    const face = shapes(side).find((m) => m.points_mm.length === 4 && m.stroke_mm === 0.35 && new Set(m.points_mm.map((p) => p[1])).size === 3)!;
    const lowest = Math.max(...face.points_mm.map((p) => p[1]));
    const left = Math.min(...face.points_mm.map((p) => p[0]));
    expect(face.points_mm.filter((p) => p[1] === lowest)).toEqual([[left, lowest]]);
  });

  it("draw a panel's holes open, and size and place each one", () => {
    const panel = sheet("Divider panel");
    const face = shapes(panel).find((m) => m.holes_mm)!;
    expect(face.holes_mm).toHaveLength(2);
    // The cable hole's centre sits 16 from the slot's end, too close for a chain, so each place is given from one end.
    expect(panel.dims).toContainEqual({ view: "face", along: "length", kind: "running", values_mm: [50, 300, 320, 336] });
    expect(panel.dims).toContainEqual({ view: "face", along: "width", kind: "running", values_mm: [70] });
    expect(panel.dims).toContainEqual({ view: "face", along: "right end", kind: "chain", values_mm: [60, 140, 70, 90] });
    expect(texts(panel)).toContain("Shape");
    const notes = texts(panel).join(" ");
    expect(notes).toContain("Ø40 hole right through, centre 320 along, 90 from the face edge.");
    expect(notes).toContain("36 × 140 cutout right through, corners rounded to 18, at 300 to 336 along, 160 to 300 from the face edge.");
    expect(sheetSvg(panel)).toMatch(/<path d="M[^"]+ZM[^"]+ZM[^"]+Z" fill-rule="evenodd" fill="#ffffff"/);
  });

  it("draw the true shapes on the general arrangement", () => {
    const front = shapes(sheets[0]!).filter((m) => m.holes_mm);
    expect(front).toHaveLength(1);
    expect(front[0]!.holes_mm).toHaveLength(2);
  });
});

// Digests of what main drew for every example before shapes were drawn:
// [the plan views, the workshop drawings]. A change that means to alter
// these drawings updates them in the same pull request. The drawings
// gained the cutting plan and the cut list's Board column with #78, and
// named each part's sides as they sit in the piece with #80. A narrow gap
// at either end of a row writes its number past the end since #86. The
// Domino example's mortises changed with #89, when every one in the host
// took the play. Since #92 a Domino mortise is placed by its centre, and a
// part laid out evenly along its length by its middle. Since #94 each part
// sheet names its face side and face edge and measures from them. Since
// #96 the notes are left off unless asked, a V marks the face edge, and
// every Domino gets a detail with its machine setup. Since #98 the Domino
// example's drawings name its settings in Festool's words and list them on
// a sheet of their own. Since #128 the record console's drawer fronts are
// screwed on from inside the box, near the corners. Since #183 a part
// that was drawn as a mirror image is turned the right way round. Since #182
// the sheets are laid out to read at the bench. Since #185 the cutting
// plan numbers its cuts. Since #191 the note on a design that is not ready to
// cut names the Check tab.
// Since #194 the record console's hardware list says what its slides come to.
// Since #192 a part sheet gives every cut's depth with the notes off, the
// hardware list counts the joints' screws and dowels, and the set ends with
// how the piece goes together.
// Since #205 a part sheet has its drawer slides' screw holes, and the set says
// what to cut and drill before the glue goes on.
const BEFORE_SHAPES: Record<string, [string, string]> = {
  "record console": ["cfde13a57e142d8c201a8797ad9267db3e04ab6af1dddc516c711cf696445979", "15f88a21a6150f1348b9ab4392047f00dc7e8ac78736b8a3d5e63a7f68a833be"],
  butt: ["7247cd9ea1ca5482186c13ba2922a186ed4b2fb8b483748ea28cd347965d83b0", "ae258e04226399a8fde2a00d907b570e4e1c0907d32a936cf788aa4449b00ab4"],
  screws: ["80c80001aeb814d1522da28ab2a6f58e1810c3ea5a3f9dceb6184aaa2067e5bf", "98c689d0d9e581172eb311296ca5c25915162773e77b2f6ba57942ea2c59cb5b"],
  pocket_screws: ["579504124c9069ea76bce798f33c7192bbd38abad4673dd8ae8dd4a2f860309b", "f5a3aeadb741146a65c39ac4a9ad9a24a0d2a60af5163bc13b15d1f201ba2c58"],
  dowels: ["0c0a4b4f4380a39ccb0d1ba2415ecbebd90393c8b99710c345159e1fde911fba", "3948a68461fc41e9b82f6486343bad88c4da2d03b8401a2596ab663f51211cf0"],
  // Added with the joint, after shapes were drawn.
  domino: ["c3ceb112931e849d0b2cf7b662ca9325e9c6ba6c928214105e0f62b684cb9ac2", "efadb42d2341918f23d54c0169ce93f5f1c589b46d9b6c33f1f953a209927892"],
  dado: ["68d3800fbe2b97ccd10fa5144e851a6f9a799b760a3f5027cf81869fd55af310", "5a36431577a900d097ed47666af954c7a13edac318ee68688bacb9902a33ee2e"],
  groove: ["5f4bbabe437e152dbd4b6fe2ad2854ac202ab14231be19a2bf57dc4e97d773ec", "abba9ec125f6ffd0c142e1402f20c3e6772ab0080053ab390719e3232efd89b0"],
  rabbet: ["8166246aaa16084cfd00e3aa7010ec809511d0d5ba1224800eeb4571e130e593", "3155cd370fb758e1ddd659ccf94e5f60d8a29a6ee4a83a3b130edab53a8d440c"],
  tongue: ["b21ea74097ee2200876f66074e78786ef80440a202aeacd27bda7c44b5543054", "c0f49847dca18125f191308395b4eb09d2fa8fdc3754c4862ee53da75a23bece"],
  // Added with the joint, after shapes were drawn.
  dado_rabbet: ["94dde0ba7aebd3eb1c63ae186c10183b72e6e8fd61dec69978c736fd73c6d595", "81e0b3d0f9c4cec313bda04894e901245fe7241d313df2087806484cd4167707"],
  mortise_tenon: ["6db2fca2304fd851370cedb9f100cfda9f1d4ed0e588259609cd951a83408a77", "7ca352cecbee43ffdfd14cae2ac24a99c0027f35f4cb8d5db42f44beaa58aa16"],
  half_lap: ["a5d3209d053cd81ff12af550185b21751a687d67f5a739f79d5ae256eed3d388", "dc6afb319d04cf9f3ff0a651ce38bd00f4e79a7a874597ab44a968b72312edd9"],
  box_joint: ["fec73086083b6fa9e781d5588388d310c88ab815d9e5e4ddf4586fdbd464ee34", "330750bcf6ca135be088673748c32bdae831f56f01e3cf90ff228e35df852bb3"],
  through_slot: ["c76c7ef6bbb6a76a811e341b39cf52ac606bf7d67e16c5286afa0a490c77b536", "a4bc6454810fe781f83b9d616647e5e5cdfeb066522d887a0d02b9d3ec466cde"],
};

describe("designs with no cuts", () => {
  it("cover every example", () => {
    expect(Object.keys(BEFORE_SHAPES)).toEqual(["record console", ...JOINT_TYPES]);
  });

  it.each(Object.keys(BEFORE_SHAPES))("draw the %s example exactly as before shapes were drawn", (name) => {
    const design = name === "record console" ? applyOps(emptyDesign("test"), recordConsoleOps()) : jointExample(name as JointType);
    const d = derive(design);
    const views = [
      ...VIEW_NAMES.map((v) => renderView(v, d).svg),
      ...VIEW_NAMES.map((v) => renderView(v, d, { xray: true }).svg),
      renderSheet(["front", "top", "left", "iso"], d, { labels: true }).svg,
      renderSheet(["front", "top", "left", "iso"], d, { labels: true, xray: true, highlight: [d.parts[0]!.id] }).svg,
    ];
    const sheets = workshopDrawings(design, d, { date: "5 October 2026" });
    expect([sha(views), sha([JSON.stringify(sheets), ...sheets.map(sheetSvg)])]).toEqual(BEFORE_SHAPES[name]);
  });
});
