// An invented cabinet for Alex in Fairhaven, with something hidden in every
// way a part can be: in a closed drawer on slides, behind a door, in a tray
// that slides out of a drawer behind that door, and a wooden runner let
// into the side. Every size is made up, and round.

import type { Op } from "@woodchuck/core";

type Spot = [number, number];
const at = ([from, size]: Spot) => ({ start: { at: String(from) }, size: String(size) });

const board = (thickness: "x" | "y" | "z", grain: "x" | "y" | "z") => (id: string, name: string, x: Spot, y: Spot, z: Spot): Op => {
  const spots = { x, y, z };
  const spec = (a: "x" | "y" | "z") => (a === thickness ? { start: { at: String(spots[a][0]) } } : at(spots[a]));
  return { op: "add_panel", id, name, material: `ply${spots[thickness][1]}`, thickness_axis: thickness, grain_axis: grain, x: spec("x"), y: spec("y"), z: spec("z") } as Op;
};
const up = board("x", "y");
const side = board("x", "z");
const flat = board("y", "x");
const face = board("z", "x");

/** A drawer box 340 mm deep, open at the top, with its front over the cabinet's edges. */
const drawer = (id: string, name: string, [x, w]: Spot, [y, h]: Spot, front: [x: Spot, y: Spot]): Op[] => [
  side(`${id}_left`, `${name} side, left`, [x, 12], [y, h], [40, 340]),
  side(`${id}_right`, `${name} side, right`, [x + w - 12, 12], [y, h], [40, 340]),
  face(`${id}_back`, `${name} back`, [x + 12, w - 24], [y, h], [40, 12]),
  flat(`${id}_bottom`, `${name} bottom`, [x + 12, w - 24], [y, 12], [52, 328]),
  face(`${id}_front`, `${name} front`, front[0], front[1], [380, 18]),
  ...["left", "right", "back", "bottom"].map((p): Op => ({ op: "add_joint", id: `${id}_${p}_j`, type: "butt", host: p === "back" ? `${id}_left` : `${id}_front`, guest: `${id}_${p}` }) as Op),
];

const ply = (t: number): Op => ({ op: "define_material", id: `ply${t}`, name: `${t} mm ply`, kind: "sheet", thickness_mm: t, grained: true }) as Op;
const hardware = (id: string, kind: string, connects: string[], spec: Record<string, number> = {}): Op => ({ op: "set_hardware", id, kind, name: `AcmeCo ${id.replaceAll("_", " ")}`, connects, spec }) as Op;
const fixed = (host: string, guest: string): Op => ({ op: "add_joint", id: `${guest}_${host}`, type: "butt", host, guest }) as Op;

export const HIDEAWAY_OPS: Op[] = [
  ...[6, 12, 18].map(ply),
  up("left", "Left side", [0, 18], [0, 700], [0, 380]),
  up("middle", "Middle", [441, 18], [18, 664], [6, 374]),
  up("right", "Right side", [882, 18], [0, 700], [0, 380]),
  flat("base", "Base", [18, 864], [0, 18], [0, 380]),
  flat("top", "Top", [18, 864], [682, 18], [0, 380]),
  face("back", "Back", [18, 864], [18, 664], [0, 6]),
  ...["left", "right", "middle", "back"].map((g) => fixed("base", g)),
  fixed("left", "top"),
  // On the left, two drawers on slides, the top one with a divider in it.
  ...drawer("upper", "Top drawer", [31, 397], [500, 120], [[2, 446], [482, 216]]),
  face("divider", "Divider", [43, 373], [512, 80], [200, 12]),
  fixed("upper_bottom", "divider"),
  ...drawer("lower", "Bottom drawer", [31, 397], [60, 300], [[2, 446], [2, 476]]),
  hardware("upper_slide_l", "drawer_slide", ["left", "upper_left"], { travel_mm: 320 }),
  hardware("upper_slide_r", "drawer_slide", ["middle", "upper_right"], { travel_mm: 320 }),
  // The bottom one rides on a wooden runner each side.
  ...([["left", 18], ["middle", 411]] as const).flatMap(([s, x]) => [{ ...flat(`runner_${s}`, `Runner, ${s}`, [x, 30], [48, 12], [6, 370]), grain_axis: "z", tags: ["runner"] } as Op, fixed(s, `runner_${s}`)]),
  // On the right, a door, with a shelf and a drawer behind it, and a tray on slides in that drawer.
  face("door", "Door", [452, 446], [2, 696], [398, 18]),
  hardware("hinges", "hinge", ["right", "door"], { cup_mm: 35 }),
  flat("shelf", "Shelf", [459, 423], [420, 18], [6, 340]),
  fixed("right", "shelf"),
  ...drawer("inner", "Inner drawer", [472, 397], [60, 300], [[461, 419], [40, 340]]),
  ...["middle", "right"].map((s, i) => hardware(`inner_slide_${i}`, "drawer_slide", [s, i ? "inner_right" : "inner_left"], { travel_mm: 320 })),
  flat("tray", "Tray", [485, 371], [250, 12], [60, 300]),
  hardware("tray_slide", "drawer_slide", ["inner_left", "tray"], { travel_mm: 200 }),
  flat("pad", "Pad", [500, 200], [72, 12], [80, 200]),
  fixed("inner_bottom", "pad"),
];

/** A piece of a hundred parts: a wall of pigeonholes, with a back and a front over all of it. */
export const PIGEONHOLE_OPS: Op[] = [
  ply(18),
  ...Array.from({ length: 10 }, (_, i) => flat(`row_${i}`, `Row ${i + 1}`, [0, 2000], [i * 200, 18], [0, 300])),
  ...Array.from({ length: 9 }, (_, r) => Array.from({ length: 10 }, (_, c) => up(`post_${r}_${c}`, `Post ${r + 1} ${c + 1}`, [c * 200, 18], [r * 200 + 18, 182], [0, 300]))).flat(),
  face("back", "Back", [0, 2000], [0, 1818], [-18, 18]),
  face("front", "Front", [0, 2000], [0, 1818], [300, 18]),
];
