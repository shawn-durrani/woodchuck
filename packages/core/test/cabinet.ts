import type { Op } from "@woodchuck/core";
// An invented low cabinet: an open niche with a back beside a drawer, and a door in front of a closed bay.
export function cabinetOps(): Op[] {
  const at = (n: number) => ({ start: { at: String(n) } });
  const span = (n: number, size: number) => ({ start: { at: String(n) }, size: String(size) });
  const up = (id: string, x: number) => ({ op: "add_panel", id, name: id, material: "ply", thickness_axis: "x", grain_axis: "y", x: at(x), y: span(20, 480), z: span(0, 400) });
  const flat = (id: string, x: number, w: number, y: number, z = 0, d = 400) => ({ op: "add_panel", id, name: id, material: "ply", thickness_axis: "y", grain_axis: "x", x: span(x, w), y: at(y), z: span(z, d) });
  const face = (id: string, x: number, w: number, y: number, h: number, z: number) => ({ op: "add_panel", id, name: id, material: "ply", thickness_axis: "z", grain_axis: "x", x: span(x, w), y: span(y, h), z: at(z) });
  const side = (id: string, x: number) => ({ op: "add_panel", id, name: id, material: "ply", thickness_axis: "x", grain_axis: "z", x: at(x), y: span(320, 140), z: span(30, 370) });
  return [
    { op: "define_material", id: "ply", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true, species: "birch_ply" },
    { op: "define_material", id: "oak", name: "20 mm oak", kind: "solid", thickness_mm: 20, grained: true, species: "white_oak" },
    up("left", 0), up("mid", 418), up("right", 836),
    flat("base", 18, 818, 20), flat("top", -20, 894, 500, -20, 460), flat("shelf", 18, 400, 280),
    // The back closes everything in.
    face("back", 0, 854, 20, 480, -18),
    // The drawer sits above the shelf, with its front 3 mm clear all round and over the ends.
    face("drawer_front", 1, 424, 283, 214, 400), side("drawer_left", 31), side("drawer_right", 387), face("drawer_back", 49, 338, 320, 140, 30), flat("drawer_bottom", 49, 338, 322, 48, 352),
    // The door covers the right bay.
    { ...face("door", 429, 424, 21, 476, 400), material: "oak" },
  ] as unknown as Op[];
}
