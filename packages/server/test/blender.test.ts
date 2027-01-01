// The Blender file (issue 202): the open design as one GLB, at true size,
// with each part its own object and its faces, edges and end grain told
// apart. The cabinet is invented, with round sizes: 600 × 700 × 400, with a
// drawer, a door and a prop.

import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, openAmounts, openPoses, OpError, placed, toLinear, whatOpens, type Design, type Op, type Vec3 } from "@woodchuck/core";
import { blenderFile, blenderSays, openAsked } from "../src/blender.js";

type Range = [number, number];
const panel = (id: string, name: string, material: string, t: "x" | "y" | "z", g: "x" | "y" | "z", spans: Record<"x" | "y" | "z", Range>, more: Record<string, unknown> = {}): Op => {
  const run = (a: "x" | "y" | "z") => ({ start: { at: String(spans[a][0]) }, ...(a === t ? {} : { size: String(spans[a][1] - spans[a][0]) }) });
  return { op: "add_panel", id, name, material, thickness_axis: t, grain_axis: g, x: run("x"), y: run("y"), z: run("z"), ...more } as Op;
};
const joint = (host: string, guest: string): Op => ({ op: "add_joint", id: `${guest}_to_${host}`, type: "screws", host, guest }) as Op;
const ops: Op[] = [
  { op: "define_material", id: "ply18", name: "18 mm birch ply", kind: "sheet", thickness_mm: 18, grained: true, species: "birch_ply" } as Op,
  { op: "define_material", id: "oak20", name: "20 mm oak", kind: "solid", thickness_mm: 20, grained: true, species: "white_oak" } as Op,
  panel("side_l", "Side", "ply18", "x", "y", { x: [0, 18], y: [0, 700], z: [0, 400] }),
  panel("side_r", "Side", "ply18", "x", "y", { x: [582, 600], y: [0, 700], z: [0, 400] }),
  panel("base", "Base", "ply18", "y", "x", { x: [18, 582], y: [0, 18], z: [0, 400] }),
  panel("top", "Top", "oak20", "y", "x", { x: [0, 600], y: [700, 720], z: [0, 400] }),
  panel("box_l", "Drawer side", "ply18", "x", "z", { x: [31, 49], y: [420, 560], z: [20, 382] }),
  panel("front", "Drawer front", "ply18", "z", "x", { x: [20, 580], y: [400, 690], z: [382, 400] }),
  panel("door", "Door", "ply18", "z", "y", { x: [20, 580], y: [20, 390], z: [400, 418] }),
  panel("tv", "TV", "oak20", "z", "x", { x: [50, 550], y: [720, 1000], z: [150, 170] }, { decor: true }),
  { op: "set_cutout", id: "base", cut: "cable", shape: "circle", centre: { x: { at: "300" }, z: { at: "200" } }, diameter: "60" } as Op,
  { op: "set_edge_cut", id: "side_r", cut: "slope", edge: "front", start: { at: "400" }, end: { at: "300" } } as Op,
  joint("side_l", "base"),
  joint("side_r", "base"),
  joint("side_l", "top"),
  joint("box_l", "front"),
  { op: "set_hardware", id: "slide", kind: "drawer_slide", name: "AcmeCo slide", connects: ["side_l", "box_l"], qty: 1, spec: { length_mm: 350 }, shape: [{ name: "body", min_mm: [0, 0, 0], max_mm: [350, 40, 12] }], place: { x: "18", y: "440", z: "40", length_axis: "z" } } as Op,
  { op: "set_hardware", id: "hinge", kind: "hinge", name: "AcmeCo hinge", connects: ["side_l", "door"], qty: 2, spec: { cup_mm: 35 } } as Op,
];
const design = (...more: Op[]): Design => applyOps(emptyDesign("Fairhaven cabinet"), [...ops, ...more]);

interface Node { name: string; mesh?: number; children?: number[]; translation?: Vec3; rotation?: [number, number, number, number]; extras: Record<string, unknown> }
interface Accessor { bufferView: number; count: number; type: string; min?: number[]; max?: number[] }
interface Gltf {
  nodes: Node[];
  meshes: { primitives: { attributes: Record<string, number>; material: number }[] }[];
  materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[]; baseColorTexture?: { index: number; texCoord: number }; metallicFactor: number }; extras: Record<string, unknown> }[];
  accessors: Accessor[];
  bufferViews: { byteOffset: number; byteLength: number }[];
  buffers: { byteLength: number }[];
  images?: { bufferView: number }[];
  textures?: unknown[];
}
function read(glb: Buffer) {
  expect(glb.toString("latin1", 0, 4)).toBe("glTF");
  expect([glb.readUInt32LE(4), glb.readUInt32LE(8)]).toEqual([2, glb.length]);
  const n = glb.readUInt32LE(12);
  expect([n % 4, glb.toString("latin1", 16, 20)]).toEqual([0, "JSON"]);
  const g = JSON.parse(glb.toString("utf8", 20, 20 + n)) as Gltf;
  const bin = glb.subarray(28 + n);
  expect([glb.readUInt32LE(20 + n), glb.toString("latin1", 24 + n, 28 + n), g.buffers[0]!.byteLength]).toEqual([bin.length, "BIN\0", bin.length]);
  const values = (i: number): number[][] => {
    const a = g.accessors[i]!;
    const w = a.type === "VEC3" ? 3 : 2;
    const at = g.bufferViews[a.bufferView]!.byteOffset;
    return Array.from({ length: a.count }, (_, k) => Array.from({ length: w }, (_, c) => bin.readFloatLE(at + (k * w + c) * 4)));
  };
  const parent = new Map(g.nodes.flatMap((x, i) => (x.children ?? []).map((c): [number, number] => [c, i])));
  /** A point on a node, in mm in the model. */
  const world = (i: number | undefined, p: number[]): number[] => {
    if (i === undefined) return p.map((v) => v * 1000);
    const { rotation: r, translation: t = [0, 0, 0] } = g.nodes[i]!;
    let q = p;
    if (r) {
      const [x, y, z, w] = r;
      const c = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
      const u = c([x, y, z], p).map((v) => 2 * v);
      const e = c([x, y, z], u);
      q = p.map((v, k) => v + w * u[k]! + e[k]!);
    }
    return world(parent.get(i), q.map((v, k) => v + t[k]!));
  };
  const node = (name: string) => g.nodes.findIndex((x) => x.name === name);
  const pieces = (name: string) =>
    g.meshes[g.nodes[node(name)]!.mesh!]!.primitives.map((p) => ({
      ...g.materials[p.material]!,
      at: values(p.attributes.POSITION!),
      points: values(p.attributes.POSITION!).map((q) => world(node(name), q)),
      normals: values(p.attributes.NORMAL!),
      uv: values(p.attributes.TEXCOORD_0!),
      fade: p.attributes.TEXCOORD_1 === undefined ? null : values(p.attributes.TEXCOORD_1),
    }));
  const box = (name: string) => {
    const all = pieces(name).flatMap((p) => p.points);
    return [0, 1, 2].map((k) => [Math.min(...all.map((q) => q[k]!)), Math.max(...all.map((q) => q[k]!))].map((v) => Math.round(v * 100) / 100 || 0));
  };
  return { g, node, pieces, box, parent };
}

describe("the Blender file", () => {
  it("has every part where it is in the model, at true size, each under a name of its own", () => {
    const f = blenderFile(design());
    const r = read(f.glb);
    expect(r.box("Side")).toEqual([[0, 18], [0, 700], [0, 400]]);
    expect(r.box("Side (side_r)")).toEqual([[582, 600], [0, 700], [0, 400]]);
    expect(r.box("Door")).toEqual([[20, 580], [20, 390], [400, 418]]);
    // A glTF file is in metres, with y up.
    expect(r.g.accessors[r.g.meshes[r.g.nodes[r.node("Base")]!.mesh!]!.primitives[0]!.attributes.POSITION!]!.max).toEqual([expect.closeTo(0.282, 6), expect.closeTo(0.009, 6), expect.closeTo(0.2, 6)]);
    const names = r.g.nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    const used = r.g.materials.map((m) => m.name);
    expect(new Set(used).size).toBe(used.length);
    expect(r.g.nodes[r.node("Side")]!.extras).toEqual({ kind: "part", id: "side_l", size_mm: [18, 400, 700], material: "18 mm birch ply", thickness_mm: 18, grain_along: "Z" });
  });

  it("closes each solid, facing out, with the cuts it has in the 3D view", () => {
    const r = read(blenderFile(design()).glb);
    const volume = (name: string) => {
      const q = r.pieces(name).flatMap((p) => p.at);
      let v = 0;
      for (let i = 0; i < q.length; i += 3) {
        const [a, b, c] = [q[i]!, q[i + 1]!, q[i + 2]!];
        v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
      }
      return v * 1e9;
    };
    expect(volume("Side")).toBeCloseTo(18 * 700 * 400, -1);
    expect(volume("Side (side_r)")).toBeCloseTo(18 * 700 * 350, -1);
    expect(Math.abs(volume("Base") / (18 * (564 * 400 - Math.PI * 900)) - 1)).toBeLessThan(1e-4);
    for (const n of ["Side", "Base", "Side (side_r)"])
      for (const p of r.pieces(n))
        for (let i = 0; i < p.at.length; i += 3) {
          const [a, b, c] = [p.at[i]!, p.at[i + 1]!, p.at[i + 2]!];
          const [u, w] = [b.map((v, k) => v - a[k]!), c.map((v, k) => v - a[k]!)];
          const turn = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
          expect(turn.reduce((s, v, k) => s + v * p.normals[i]![k]!, 0)).toBeGreaterThan(0);
        }
  });

  it("gives faces, cut edges and end grain their own materials", () => {
    const r = read(blenderFile(design()).glb);
    const names = (part: string) => r.pieces(part).map((p) => p.name).sort();
    // Plywood shows its plies all round, a hole's wall included. Solid timber has end grain at two ends.
    expect(names("Base")).toEqual(["Base: edge", "Base: face"]);
    expect(names("Top")).toEqual(["Top: edge", "Top: end grain", "Top: face"]);
    for (const p of r.pieces("Base")) for (const n of p.normals) expect(Math.abs(n[1]!) > 0.99).toBe(p.name === "Base: face");
    for (const p of r.pieces("Top").filter((x) => x.name === "Top: end grain")) for (const n of p.normals) expect(Math.abs(n[0]!)).toBe(1);
    expect(r.pieces("Base")[0]!.extras).toMatchObject({ surface: "face", timber: expect.stringMatching(/birch/i) });
  });

  it("lays a photo of the timber along the grain at true size, and its plies through the thickness", () => {
    const r = read(blenderFile(design()).glb);
    const [face, edge] = ["Side: face", "Side: edge"].map((n) => r.pieces("Side").find((p) => p.name === n)!);
    // The side's grain runs up, and it's 0.4 m deep and 18 mm thick.
    face!.uv.forEach((uv, i) => expect(uv).toEqual([expect.closeTo(face!.points[i]![1]! / 1000, 5), expect.closeTo(face!.points[i]![2]! / 1000, 5)]));
    edge!.uv.forEach((uv, i) => {
      expect(uv[1]).toBeCloseTo(edge!.points[i]![0]! / 1000, 5);
      const long = Math.abs(edge!.normals[i]![1]!) < 0.5;
      expect(uv[0]).toBeCloseTo(edge!.points[i]![long ? 1 : 2]! / 1000, 5);
    });
  });

  it("runs a photo round a hole at true size, with no jump from one side to the next", () => {
    const r = read(blenderFile(design()).glb);
    const edge = r.pieces("Base").find((p) => p.name === "Base: edge")!;
    // A 60 mm hole in the base, at 300 across and 200 deep.
    const hole = edge.points.map((q, i) => ({ q, u: edge.uv[i]![0]!, n: edge.normals[i]! })).filter(({ q }) => Math.hypot(q[0]! - 300, q[2]! - 200) < 31);
    expect(hole.length).toBeGreaterThan(100);
    let round = 0;
    const steps: number[] = [];
    for (let i = 0; i < hole.length; i += 6) {
      const side = hole.slice(i, i + 6);
      const us = side.map((c) => c.u);
      const wide = Math.max(...side.flatMap((a) => side.map((b) => Math.hypot(a.q[0]! - b.q[0]!, a.q[2]! - b.q[2]!))));
      expect((Math.max(...us) - Math.min(...us)) * 1000).toBeCloseTo(wide, 2);
      round += wide;
      if (i) steps.push(Math.min(...side.flatMap((a) => hole.slice(i - 6, i).map((b) => Math.abs(a.u - b.u)))));
    }
    expect(round).toBeCloseTo(Math.PI * 60, 0);
    for (const s of steps) expect(s).toBeLessThan(1e-6);
  });

  it("darkens the wood of end grain and of a fibreboard's edge, but not the pigment over it", () => {
    const top = (finish?: string) => read(blenderFile(design(...(finish ? [{ op: "set_finish", targets: ["top"], finish } as unknown as Op] : []))).glb).pieces("Top");
    const colour = (finish: string | undefined, surface: string) => top(finish).find((p) => p.extras.surface === surface)!.pbrMetallicRoughness.baseColorFactor;
    const share = (finish?: string) => colour(finish, "end grain")[0]! / colour(finish, "face")[0]!;
    expect(share()).toBeCloseTo(0.9, 1);
    expect(share("natur")).toBeCloseTo(0.78, 1);
    // Mostly pigment, so the end grain is close to the face.
    expect(share("osby")).toBeGreaterThan(0.95);
    const mdf = read(
      blenderFile(applyOps(emptyDesign("Board"), [{ op: "define_material", id: "mdf18", name: "18 mm MDF", kind: "sheet", thickness_mm: 18, grained: false, species: "mdf" } as Op, panel("lid", "Lid", "mdf18", "y", "x", { x: [0, 300], y: [0, 18], z: [0, 200] })])).glb,
    ).pieces("Lid");
    const [face, edge] = ["face", "edge"].map((s) => mdf.find((p) => p.extras.surface === s)!.pbrMetallicRoughness.baseColorFactor[0]!);
    expect(edge! / face!).toBeCloseTo(0.86, 1);
  });

  it("keeps names apart when a prop is called after a part's material, and tidies stray spaces", () => {
    const made = design(panel("odd", "TV: face", "ply18", "z", "x", { x: [50, 90], y: [1100, 1140], z: [150, 168] }, { decor: true }), panel("tv2", "TV ", "ply18", "z", "x", { x: [150, 190], y: [1100, 1140], z: [150, 168] }), panel("tv3", "TV", "ply18", "z", "x", { x: [250, 290], y: [1100, 1140], z: [150, 168] }));
    const r = read(blenderFile(made).glb);
    expect(new Set(r.g.materials.map((m) => m.name)).size).toBe(r.g.materials.length);
    expect(r.node("TV (tv2)")).toBeGreaterThan(0);
  });

  it("carries the finish on each face, and a fade as its own colours", () => {
    const made = design({ op: "set_finish", targets: ["door"], fade: { colours: ["amsterdam", "white_3040"], towards: "top" } } as unknown as Op);
    const r = read(blenderFile(made).glb);
    const door = r.pieces("Door").find((p) => p.name === "Door: face")!;
    expect(door.pbrMetallicRoughness.baseColorTexture).toEqual({ index: 0, texCoord: 1 });
    // The fade runs from the door's bottom to its top.
    door.points.forEach((q, i) => expect(door.fade![i]![0]).toBeCloseTo((q[1]! - 20) / 370, 5));
    expect(r.g.textures).toHaveLength(1);
    expect(r.pieces("Side")[0]!.pbrMetallicRoughness.baseColorTexture).toBeUndefined();

    // One face of its own colour has a material named for it, beside the other faces'.
    const one = read(blenderFile(design({ op: "set_finish", targets: ["door.front"], finish: "amsterdam" } as unknown as Op)).glb);
    expect(one.pieces("Door").map((p) => p.name).sort()).toEqual(["Door: edge", "Door: face, back", "Door: face, front"]);
    const colour = (n: string) => one.pieces("Door").find((p) => p.name === n)!.pbrMetallicRoughness.baseColorFactor;
    expect(colour("Door: face, front")).not.toEqual(colour("Door: face, back"));
  });

  it("puts a prop and a piece of hardware in as objects of their own", () => {
    const f = blenderFile(design());
    const r = read(f.glb);
    expect(f.objects.find((o) => o.name === "TV")).toEqual({ name: "TV", kind: "prop", materials: ["TV"] });
    expect(r.pieces("TV")).toHaveLength(1);
    expect(r.pieces("TV")[0]!.pbrMetallicRoughness.baseColorFactor.slice(0, 3)).toEqual(toLinear("#bdbdbd"));
    expect(r.box("AcmeCo slide")).toEqual([[18, 30], [440, 480], [40, 390]]);
    expect(r.pieces("AcmeCo slide")[0]!.pbrMetallicRoughness.metallicFactor).toBe(1);
    // Hardware with no model of its own has nothing to show.
    expect(r.node("AcmeCo hinge")).toBe(-1);
  });

  it("opens the drawers and doors just where the 3D view does, and hangs each so it can still move", () => {
    const made = design();
    const d = derive(made);
    const items = whatOpens(d);
    expect(items.map((i) => i.kind).sort()).toEqual(["door", "drawer"]);
    for (const amount of [0, 0.4, 1]) {
      const r = read(blenderFile(made, { which: "all", amount }).glb);
      const poses = openPoses(items, openAmounts(items, items.map((i) => i.id), amount)).parts;
      for (const [name, id] of [["Door", "door"], ["Drawer front", "front"], ["Drawer side", "box_l"], ["Side", "side_l"]] as const) {
        const { min, max } = d.byId.get(id)!.nominal;
        const corners = [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z): Vec3 => (poses.has(id) ? placed(poses.get(id)!, [x, y, z]) : [x, y, z]))));
        const seen = r.pieces(name).flatMap((p) => p.points);
        for (const c of corners) expect(Math.min(...seen.map((q) => Math.hypot(...q.map((v, k) => v - c[k]!)))), `${name} at ${amount}`).toBeLessThan(0.01);
      }
    }
    const shut = read(blenderFile(made).glb);
    const under = (name: string) => shut.g.nodes[shut.parent.get(shut.node(name))!]!;
    expect(under("Drawer side")).toBe(under("Drawer front"));
    expect(under("Side").name).toBe("Fairhaven cabinet");
    expect(under("Door").extras).toMatchObject({ kind: "door", id: "door", opens: expect.stringMatching(/^Rotate -?90° about Z from shut$/) });
    // Blender's y runs away from the front, so a drawer comes out along -Y.
    expect(under("Drawer front").extras).toMatchObject({ kind: "drawer", opens: "Move -0.35 m along Y from shut" });
  });

  it("opens some by name, and says what there is when a name's wrong", () => {
    const shut = read(blenderFile(design()).glb).box("Door");
    const r = read(blenderFile(design(), { which: ["Drawer"], amount: 1 }).glb);
    expect(r.box("Door")).toEqual(shut);
    expect(r.box("Drawer front")[2]).toEqual([732, 750]);
    expect(() => blenderFile(design(), { which: ["lid"], amount: 1 })).toThrow(/Nothing that opens is called "lid". Pick from /);
    expect(() => blenderFile(emptyDesign("Empty"))).toThrow(OpError);
  });

  it("reads what to open from the address", () => {
    const ask = (q: string) => openAsked(new URLSearchParams(q));
    expect(ask("")).toBeNull();
    expect(ask("open=all")).toEqual({ which: "all", amount: 1 });
    expect(ask("open=a&open=b%232&amount=0.5")).toEqual({ which: ["a", "b#2"], amount: 0.5 });
    expect(ask("open=all&amount=0")).toBeNull();
    for (const q of ["amount=2", "open=all&amount=x", "amount="]) expect(() => ask(q), q).toThrow(/amount takes a number/);
  });

  it("is the same file each time, and says what's in it", () => {
    const [a, b] = [blenderFile(design()), blenderFile(design())];
    expect(a.glb.equals(b.glb)).toBe(true);
    const said = blenderSays("Fairhaven cabinet", a);
    expect(said).toContain("with 7 parts.");
    expect(said).toContain("Props: TV");
    expect(said).toContain("Hardware: AcmeCo slide");
  });
});
