// The rooms the Finished look shows a piece in: where the walls stand, where
// the light comes from, and how brightly it falls. Free of the 3D library,
// so the tests can hold it. Every length is in millimetres.
//
// A light here is a real one with a size: a window, a lampshade, a ceiling
// panel or a tube. The view draws it as many small lights, one place on it
// after another, and the average gives the soft shadows a real one casts.
// Light that has bounced off the room comes evenly from all round, by the
// sum an integrating sphere uses.

import type { Box, Stands, Vec3 } from "@woodchuck/core";
import type { Lighting } from "./lighting";

/** A window, panel or tube: a flat light, its middle, half its width and height as arrows, and the way it faces. */
export interface FlatLight {
  kind: "flat";
  at: Vec3;
  u: Vec3;
  v: Vec3;
  facing: Vec3;
  strength: number;
}
/** A lampshade, a tube of glowing cloth standing up. */
export interface Shade {
  kind: "shade";
  at: Vec3;
  radius: number;
  half_height: number;
  strength: number;
}
export type RoomLight = FlatLight | Shade;

export interface Room {
  min: Vec3;
  max: Vec3;
  /** The middle of the piece, which the lights are measured to. */
  centre: Vec3;
  wall: Vec3;
  floor: Vec3;
  ceiling: Vec3;
  /** The colour of the light. */
  tint: Vec3;
  lights: RoomLight[];
  /** Brightness of the light that has bounced off the room, by colour, as a fraction that shows a colour just as it is. */
  bounce: Vec3;
}

interface Surfaces {
  wall: Vec3;
  floor: Vec3;
  tint: Vec3;
  /** How bright the best lit faces are. 1 shows a colour just as it is. */
  target: number;
}

const CEILING: Vec3 = [0.8, 0.8, 0.79];
const SURFACES: Record<Lighting, Surfaces> = {
  daylight: { wall: [0.72, 0.71, 0.68], floor: [0.34, 0.27, 0.2], tint: [0.98, 1, 1.04], target: 1 },
  // Eyes adjust to lamplight, so it's drawn warm but not orange.
  evening: { wall: [0.68, 0.67, 0.64], floor: [0.3, 0.25, 0.2], tint: [1.1, 0.985, 0.83], target: 0.85 },
  workshop: { wall: [0.74, 0.74, 0.72], floor: [0.36, 0.35, 0.33], tint: [1.05, 0.99, 0.9], target: 1.05 },
};

/** A room at least this big, in millimetres, and bigger round a bigger piece. */
const ROOM = { width: 4200, depth: 4200, height: 2500 } as const;
/** A room to walk round a piece in, as wide and deep as this or bigger, with this much floor past each end and side of it. */
const FREE = { across: 6000, clear: 2200 } as const;
/** The gap from the wall behind the piece. */
const BEHIND = 30;
/** Wider than this, such as a row of pieces, and the light runs its whole length, so each piece gets as much. */
export const LONG_ROW = 2600;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Vec3) => Math.sqrt(dot(a, a));
const areaOf = (l: RoomLight) => (l.kind === "flat" ? 4 * size(l.u) * size(l.v) : 4 * Math.PI * l.radius * l.half_height);

/**
 * The room round a piece that stands on its floor or hangs above it, against its back wall.
 * away turns the room about, for a look at the back of the piece, so the
 * wall you're looking through is never the one it stands against.
 */
export function roomFor(lighting: Lighting, piece: Box, away = false, stands: Stands = "wall"): Room {
  if (stands === "free") return freeRoom(lighting, piece);
  const s = SURFACES[lighting];
  const centre = piece.min.map((v, i) => (v + piece.max[i]!) / 2) as Vec3;
  const long = piece.max[0] - piece.min[0] > LONG_ROW;
  const halfWidth = Math.max(ROOM.width / 2, (piece.max[0] - piece.min[0]) / 2 + 1000);
  const depth = Math.max(ROOM.depth, piece.max[2] - piece.min[2] + 2200);
  // The floor is at 0, so a cabinet hung on a wall hangs. Parts pulled apart below it take it down with them.
  const y0 = Math.min(0, piece.min[1]);
  const height = Math.max(ROOM.height, piece.max[1] - y0 + 500);
  const top = y0 + height;
  // Worked out as if the back wall were behind the piece, and turned about at the end.
  const back = piece.min[2] - BEHIND;
  const reach = long ? halfWidth - 500 : 0;
  const strips = (strength: number) => [700, 2100].map((z) => flat([centre[0], top - 60, back + z], [reach || 900, 0, 0], [0, 0, 60], [0, -1, 0], strength));
  let lights: RoomLight[];
  if (lighting === "workshop") lights = strips(1);
  else if (lighting === "daylight") {
    // A window to the left, or along the wall you stand at when a row needs even light.
    lights = [long ? flat([centre[0], y0 + 1500, back + depth - 10], [reach, 0, 0], [0, 700, 0], [0, 0, -1]) : flat([centre[0] - halfWidth + 10, y0 + 1500, back + depth * 0.36], [0, 0, 900], [0, 700, 0], [1, 0, 0])];
  } else if (long) lights = strips(1);
  else {
    lights = [
      { kind: "shade", at: [Math.max(piece.min[0] - 420, centre[0] - halfWidth + 220), y0 + Math.max(1350, piece.max[1] - y0 + 300), back + 300], radius: 170, half_height: 130, strength: 1 },
      flat([centre[0] + 500, top - 10, back + Math.min(2600, depth - 400)], [130, 0, 0], [0, 0, 130], [0, -1, 0], 1.6),
    ];
  }
  const room = fitOut(s, piece, [centre[0] - halfWidth, y0, back], [centre[0] + halfWidth, top, back + depth], lights);
  return away ? turnedAbout(room) : room;
}

const flat = (at: Vec3, u: Vec3, v: Vec3, facing: Vec3, strength = 1): FlatLight => ({ kind: "flat", at, u, v, facing, strength });

/**
 * A room with the piece in the middle of it. Its lights come in pairs, one
 * across the piece from the other, so the back is lit just as the front is
 * and one end as the other. It needs no turning about: it holds still as
 * you walk round.
 */
function freeRoom(lighting: Lighting, piece: Box): Room {
  const centre = piece.min.map((v, i) => (v + piece.max[i]!) / 2) as Vec3;
  const [x, , z] = centre;
  const half = (k: 0 | 2) => Math.max(FREE.across / 2, (piece.max[k] - piece.min[k]) / 2 + FREE.clear);
  const [halfWidth, halfDepth] = [half(0), half(2)];
  const long = piece.max[0] - piece.min[0] > LONG_ROW;
  const reach = halfWidth - 500;
  const y0 = Math.min(0, piece.min[1]);
  const top = y0 + Math.max(ROOM.height, piece.max[1] - y0 + 500);
  /** The same light again, across the piece from the first. */
  const pair = (l: RoomLight): RoomLight[] => {
    const at: Vec3 = [2 * x - l.at[0], l.at[1], 2 * z - l.at[2]];
    return [l, l.kind === "flat" ? { ...l, at, facing: [-l.facing[0], l.facing[1], -l.facing[2]] } : { ...l, at }];
  };
  const tubes = (out: number, along: number) => pair(flat([x, top - 60, z + out], [along, 0, 0], [0, 0, 60], [0, -1, 0]));
  const lights =
    lighting === "workshop"
      ? tubes(halfDepth - 1100, long ? reach : 2200)
      : lighting === "daylight"
        ? pair(long ? flat([x, y0 + 1500, z + halfDepth - 10], [reach, 0, 0], [0, 700, 0], [0, 0, -1]) : flat([x - halfWidth + 10, y0 + 1500, z + 1400], [0, 0, 1300], [0, 700, 0], [1, 0, 0]))
        : long
          ? tubes(halfDepth - 1100, reach)
          : pair({ kind: "shade", at: [piece.min[0] - 500, y0 + Math.max(1350, piece.max[1] - y0 + 300), piece.max[2] + 900], radius: 170, half_height: 130, strength: 1 });
  return fitOut(SURFACES[lighting], piece, [x - halfWidth, y0, z - halfDepth], [x + halfWidth, top, z + halfDepth], lights);
}

/** The room between two corners with its lights in, as bright as the piece needs. */
function fitOut(s: Surfaces, piece: Box, min: Vec3, max: Vec3, lights: RoomLight[]): Room {
  const centre = piece.min.map((v, i) => (v + piece.max[i]!) / 2) as Vec3;
  const [w, height, depth] = min.map((v, i) => max[i]! - v) as Vec3;
  const ends = w * depth;
  const sides = 2 * (w * height + height * depth);
  const area = 2 * ends + sides;
  const flux = lights.reduce((sum, l) => sum + l.strength * areaOf(l), 0);
  const bounce = [0, 1, 2].map((i) => {
    const mean = (s.floor[i]! * ends + CEILING[i]! * ends + s.wall[i]! * sides) / area;
    return flux / (area * (1 - mean));
  }) as Vec3;
  const room: Room = {
    min,
    max,
    centre,
    wall: s.wall,
    floor: s.floor,
    ceiling: CEILING,
    tint: s.tint,
    lights,
    bounce,
  };
  // The camera's exposure, as a photographer would set it: by the light on the piece, wherever you look from.
  const k = s.target / bestLit(room, piece);
  for (const l of room.lights) l.strength *= k;
  room.bounce = room.bounce.map((v) => v * k) as Vec3;
  return room;
}

function turnedAbout(r: Room): Room {
  const z = 2 * r.centre[2];
  const flip = (v: Vec3): Vec3 => [v[0], v[1], z - v[2]];
  return {
    ...r,
    min: [r.min[0], r.min[1], z - r.max[2]],
    max: [r.max[0], r.max[1], z - r.min[2]],
    lights: r.lights.map((l) => (l.kind === "flat" ? { ...l, at: flip(l.at), facing: [l.facing[0], l.facing[1], -l.facing[2]] } : { ...l, at: flip(l.at) })),
  };
}

/** How brightly a face with nothing in its way is lit, by its middle and the way it points. */
export function litAt(room: Room, at: Vec3, facing: Vec3): number {
  let sum = 0;
  const N = 16;
  for (const l of room.lights) {
    for (let i = 0; i < N; i++) {
      const p = pointOn(l, ((i % 4) + 0.5) / 4, (Math.floor(i / 4) + 0.5) / 4);
      const to: Vec3 = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
      const d = Math.max(size(to), 1);
      const from = l.kind === "flat" ? Math.max(0, -dot(to, l.facing) / d) : 1 / Math.PI;
      sum += (l.strength * areaOf(l) * from * Math.max(0, dot(to, facing) / d)) / (Math.PI * d * d) / N;
    }
  }
  const rho = (c: Vec3) => (c[0] + c[1] + c[2]) / 3;
  const round = (facing[1] > 0.5 ? (rho(room.ceiling) + rho(room.wall)) / 2 : (rho(room.wall) * 3 + rho(room.floor)) / 4);
  return sum + round * rho(room.bounce);
}

/** The brighter of the faces you'd look at, meeting the next one half way. */
function bestLit(room: Room, piece: Box): number {
  const [x, y, z] = room.centre;
  const lit = [
    litAt(room, [x, y, piece.max[2]], [0, 0, 1]),
    litAt(room, [x, piece.max[1], z], [0, 1, 0]),
    Math.max(litAt(room, [piece.min[0], y, z], [-1, 0, 0]), litAt(room, [piece.max[0], y, z], [1, 0, 0])),
  ].toSorted((a, b) => b - a);
  return Math.max(1e-9, (lit[0]! + lit[1]!) / 2);
}

/** A place on a light, by two numbers from 0 to 1, just clear of it. */
export function pointOn(l: RoomLight, a: number, b: number): Vec3 {
  if (l.kind === "shade") {
    const t = a * 2 * Math.PI;
    return [l.at[0] + Math.cos(t) * l.radius, l.at[1] + (2 * b - 1) * l.half_height, l.at[2] + Math.sin(t) * l.radius];
  }
  return l.at.map((v, i) => v + (2 * a - 1) * l.u[i]! + (2 * b - 1) * l.v[i]! + 20 * l.facing[i]!) as Vec3;
}

/** How strong one small light at that place is, standing in for a share of the whole light. */
export function pointStrength(l: RoomLight, at: Vec3, centre: Vec3, share: number): number {
  if (l.kind === "shade") return (l.strength * areaOf(l) * share) / Math.PI;
  const to = centre.map((v, i) => v - at[i]!) as Vec3;
  return l.strength * areaOf(l) * Math.max(0, dot(to, l.facing) / Math.max(size(to), 1)) * share;
}

/**
 * Numbers from 0 to 1 in pairs, the same every time. However many are
 * taken, they're spread evenly, so the picture can stop whenever it has to.
 */
export function spreadPair(i: number, shift = 0): [number, number] {
  return [(0.5 + shift + i * 0.7548776662466927) % 1, (0.5 + shift + i * 0.5698402909980532) % 1];
}

/** A direction all round, and the colour of what the light coming from there last bounced off. */
export function bounceFrom(room: Room, i: number): { way: Vec3; colour: Vec3 } {
  const [a, b] = spreadPair(i, 0.25);
  const y = 1 - 2 * a;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const t = 2 * Math.PI * b;
  const off = y > 0.6 ? room.ceiling : y < -0.35 ? room.floor : room.wall;
  return { way: [r * Math.cos(t), y, r * Math.sin(t)], colour: off.map((v, k) => v * room.bounce[k]! * room.tint[k]!) as Vec3 };
}
