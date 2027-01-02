// What Show me does so you can see the parts it's about. Framing them isn't
// enough when a door, a drawer front or the side of the cabinet stands in
// front. This works out the gentlest help that shows each one: turn the view
// to a side that shows it, then open the drawer or the door it's in or
// behind, then make what's still in front see-through. A part already in
// sight gets no help. It looks along straight lines from points all over a
// part to the camera, and past it, so zooming out never hides the part
// again. Kept free of three.js and the page, so the tests can hold it.

import {
  AXES,
  AXIS_INDEX,
  openPoses,
  partPrism,
  placed,
  placedBox,
  pointInRegion,
  unplaced,
  withNeeds,
  type Box,
  type DerivedHardware,
  type DerivedPart,
  type Openable,
  type Pose,
  type Prism,
  type Vec3,
} from "@woodchuck/core";
import { standOff } from "./autofit";

/** How much of what a side shows of a part has to be clear for the part to count as seen. */
export const SEEN = 0.35;
/** A side that shows less of a part than this, next to its broadest view, shows only a sliver. */
const SLIVER = 0.02;
/** A line that passes through less wood than this, in millimetres, only grazes it. */
const GRAZE = 0.1;
/** How steeply a turned view looks down, in degrees: as you're looking now, or from higher up, to see into a drawer. */
const HIGH = 55;
const STEEP = 80;
/** With more parts than this, they're framed as they are, since a search would hold the window up. */
export const MANY = 40;
/** How many of the drawers and doors in the way are tried. */
const TRIES = 4;

/** The piece as you've left it: what's open, how far it's pulled apart, and what you can already see through. */
export interface Scene {
  /** The parts that are drawn. */
  parts: readonly DerivedPart[];
  hardware: readonly Pick<DerivedHardware, "id" | "boxes">[];
  /** Boxes that can't be opened or seen through, such as the pieces beside it in a row. */
  beside?: readonly Box[];
  items: readonly Openable[];
  /** How far open you have each one. */
  goal: ReadonlyMap<string, number>;
  /** Whether drawers and doors can open now. Pulled apart, they can't. */
  canOpen: boolean;
  /** Where each part and piece of hardware sits while the piece is pulled apart. */
  apart?: { part: (id: string) => Pose | null; hardware: (id: string) => Pose | null };
  /** A part you can already see through. */
  clear?: (id: string) => boolean;
}

/** Where you're looking from. */
export interface From {
  /** From the parts towards the camera. */
  way: Vec3;
  /** Where the camera ends up, framing a box from a direction. */
  eye: (way: Vec3, box: Box) => Vec3;
  /** The camera stays as it is, as when another chat has just set it. */
  hold?: boolean;
}

/** The help that shows the parts. */
export interface Help {
  /** Which way to look from, when the view has to turn. */
  way: Vec3 | null;
  /** The drawers and doors to open, by id. */
  open: string[];
  /** What to make see-through, by id. */
  parts: string[];
  hardware: string[];
}

/** What you've opened, with what the help opens all the way out. */
export function openedToo(items: readonly Openable[], goal: ReadonlyMap<string, number>, ids: readonly string[]): ReadonlyMap<string, number> {
  const more = ids.filter((id) => items.some((i) => i.id === id));
  return more.length ? new Map([...goal, ...more.map((id) => [id, 1] as const)]) : goal;
}

/** Something that can stand in the way. */
interface Solid {
  /** A part's id, or a piece of hardware's. Null can't be opened or seen through. */
  id: string | null;
  hardware: boolean;
  /** Its box as it's made, and where that sits now. */
  box: Box;
  pose: Pose | null;
  around: Box;
  /** Its outline, when its cuts shape it. */
  prism: Prism | null;
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const turnOnly = (pose: Pose | null): Pose | null => (pose?.turn ? { turn: pose.turn, move_mm: [0, 0, 0] } : null);

export function hull(boxes: readonly Box[]): Box {
  return { min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Vec3, max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Vec3 };
}

/** Where every part and piece of hardware sits with these open. */
function posesOf(scene: Scene, goal: ReadonlyMap<string, number>) {
  if (scene.apart) return scene.apart;
  const p = openPoses(scene.items, goal);
  return { part: (id: string) => p.parts.get(id) ?? null, hardware: (id: string) => p.hardware.get(id) ?? null };
}

/** The boxes round some parts where they sit now, for framing them. */
export function boxesNow(scene: Scene, ids: ReadonlySet<string>, open: readonly string[] = []): Box[] {
  const at = posesOf(scene, openedToo(scene.items, scene.goal, open));
  return scene.parts.filter((p) => ids.has(p.id)).map((p) => {
    const pose = at.part(p.id);
    return pose ? placedBox(pose, p.nominal) : p.nominal;
  });
}

function solidsOf(scene: Scene, goal: ReadonlyMap<string, number>): Solid[] {
  const at = posesOf(scene, goal);
  const make = (id: string | null, hardware: boolean, box: Box, pose: Pose | null, prism: Prism | null = null): Solid => ({ id, hardware, box, pose, around: pose ? placedBox(pose, box) : box, prism });
  return [
    ...scene.parts.map((p) => make(p.id, false, p.nominal, at.part(p.id), p.profile ? partPrism(p, "seen") : null)),
    ...scene.hardware.flatMap((h) => h.boxes.map((b) => make(h.id, true, b, at.hardware(h.id)))),
    ...(scene.beside ?? []).map((b) => make(null, false, b, null)),
  ];
}

/** The stretch of a line inside a box, as distances along it, or null when it misses or only grazes it. */
function through(b: Box, p: Vec3, d: Vec3): [number, number] | null {
  let from = 0;
  let to = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]!) < 1e-9) {
      if (p[k]! <= b.min[k]! || p[k]! >= b.max[k]!) return null;
      continue;
    }
    const a = (b.min[k]! - p[k]!) / d[k]!;
    const c = (b.max[k]! - p[k]!) / d[k]!;
    from = Math.max(from, Math.min(a, c));
    to = Math.min(to, Math.max(a, c));
    if (to - from <= GRAZE) return null;
  }
  return [from, to];
}

/** Whether a line from a point meets a solid's wood. A hole in it, or a corner cut away, is clear. */
function blocks(s: Solid, p: Vec3, d: Vec3): boolean {
  if (!through(s.around, p, d)) return false;
  if (!s.prism && !s.pose?.turn) return true;
  const q = s.pose ? unplaced(s.pose, p) : p;
  const spin = turnOnly(s.pose);
  const e = spin ? unplaced(spin, d) : d;
  const inside = through(s.box, q, e);
  if (!inside || !s.prism) return !!inside;
  const [u, v] = [AXIS_INDEX[s.prism.u], AXIS_INDEX[s.prism.v]];
  // Where the line crosses the outline, seen square on to the broad face.
  const stops = [...inside];
  for (const loop of s.prism.loops) {
    for (let i = 0; i < loop.length; i++) {
      const [a, b] = [loop[i]!, loop[(i + 1) % loop.length]!];
      const [x, y] = [b[0] - a[0], b[1] - a[1]];
      const across = e[u]! * y - e[v]! * x;
      if (Math.abs(across) < 1e-9) continue;
      const t = ((a[0] - q[u]!) * y - (a[1] - q[v]!) * x) / across;
      const along = ((a[0] - q[u]!) * e[v]! - (a[1] - q[v]!) * e[u]!) / across;
      if (along >= 0 && along <= 1 && t > inside[0] && t < inside[1]) stops.push(t);
    }
  }
  stops.sort((m, n) => m - n);
  for (let i = 1; i < stops.length; i++) {
    if (stops[i]! - stops[i - 1]! <= GRAZE) continue;
    const t = (stops[i]! + stops[i - 1]!) / 2;
    if (pointInRegion([q[u]! + e[u]! * t, q[v]! + e[v]! * t], s.prism.loops)) return true;
  }
  return false;
}

/** One part from one place: how much of it that side could show, and what's in front of each bit. */
interface Sight {
  /** The side shows more than a sliver of it. */
  broad: boolean;
  total: number;
  bits: { size: number; behind: Solid[] }[];
}

function sightOf(target: Solid, solids: readonly Solid[], eye: Vec3, grid: number): Sight {
  const { box, pose, prism } = target;
  const size = [0, 1, 2].map((k) => box.max[k]! - box.min[k]!) as Vec3;
  const own = pose ? unplaced(pose, eye) : eye;
  const longest = Math.max(...size, 1);
  const count = (mm: number) => Math.max(2, Math.ceil((grid * mm) / longest));
  const bits: Sight["bits"] = [];
  let total = 0;
  for (const axis of AXES) {
    const k = AXIS_INDEX[axis];
    const side = own[k]! > box.max[k]! ? 1 : own[k]! < box.min[k]! ? -1 : 0;
    if (!side) continue;
    const [i, j] = [(k + 1) % 3, (k + 2) % 3];
    const [m, n] = [count(size[i]!), count(size[j]!)];
    const area = (size[i]! * size[j]!) / (m * n);
    for (let a = 0; a < m; a++) {
      for (let b = 0; b < n; b++) {
        const p = [0, 0, 0] as Vec3;
        p[k] = side > 0 ? box.max[k]! : box.min[k]!;
        p[i] = box.min[i]! + (size[i]! * (a + 0.5)) / m;
        p[j] = box.min[j]! + (size[j]! * (b + 0.5)) / n;
        // Where a cut has taken the wood, there's nothing to see.
        if (prism) {
          const q = [...p] as Vec3;
          q[k] = q[k]! - side * 0.5;
          if (!pointInRegion([q[AXIS_INDEX[prism.u]]!, q[AXIS_INDEX[prism.v]]!], prism.loops)) continue;
        }
        const way = unit(minus(own, p));
        const shows = area * Math.abs(way[k]!);
        const [at, d] = pose ? [placed(pose, p), pose.turn ? placed(turnOnly(pose)!, way) : way] : [p, way];
        total += shows;
        bits.push({ size: shows, behind: solids.filter((s) => s !== target && blocks(s, at, d)) });
      }
    }
  }
  const broadest = Math.hypot(size[0] * size[1], size[1] * size[2], size[0] * size[2]);
  return { broad: total >= broadest * SLIVER, total, bits };
}

/** How much of what this side shows of the part is clear, with these see-through. */
function share(s: Sight, clear: ReadonlySet<string>): number {
  if (!s.total) return 0;
  return s.bits.reduce((v, b) => v + (b.behind.every((o) => isClear(o, clear)) ? b.size : 0), 0) / s.total;
}
const keyOf = (s: Solid) => `${s.hardware ? "h" : "p"}:${s.id}`;
const isClear = (s: Solid, clear: ReadonlySet<string>) => s.id !== null && clear.has(keyOf(s));
const seen = (all: readonly Sight[], clear: ReadonlySet<string>) => all.every((s) => s.broad && share(s, clear) >= SEEN);

/** The fewest things to make see-through so each part is seen: whatever hides the most goes first, and then any that turn out not to matter stay solid. */
function fadeFor(all: readonly Sight[], already: ReadonlySet<string>, named: ReadonlySet<string>): { fade: Set<string>; worst: number } {
  const clear = new Set(already);
  const fade = new Set<string>();
  for (;;) {
    const hides = new Map<string, number>();
    for (const s of all) {
      if (share(s, clear) >= SEEN) continue;
      for (const b of s.bits) {
        const left = b.behind.filter((o) => !isClear(o, clear));
        if (left.some((o) => o.id === null)) continue;
        for (const o of new Set(left.map(keyOf))) hides.set(o, (hides.get(o) ?? 0) + b.size / s.total / left.length);
      }
    }
    if (!hides.size) break;
    // One of the parts you asked for goes see-through last.
    const mine = (k: string) => (named.has(k.slice(2)) && k[0] === "p" ? 1 : 0);
    const [next] = [...hides].reduce((x, y) => (mine(y[0]) - mine(x[0]) || x[1] - y[1]) < 0 ? y : x);
    clear.add(next);
    fade.add(next);
  }
  const worst = () => Math.min(...all.map((s) => (s.broad ? 1 : 0.5) * Math.min(1, share(s, clear) / SEEN)));
  const reached = worst();
  for (const k of [...fade]) {
    clear.delete(k);
    if (worst() < reached) clear.add(k);
    else fade.delete(k);
  }
  return { fade, worst: reached };
}

/** How many points across a part are looked at, fewer as there are more parts. */
const gridFor = (many: number) => (many > 20 ? 2 : many > 4 ? 3 : 5);
const clearNow = (scene: Scene) => new Set(scene.parts.filter((p) => scene.clear?.(p.id)).map((p) => `p:${p.id}`));

/** Whether each of these parts is in sight from where the camera is now. It looks once, and searches for nothing. */
export function inSight(scene: Scene, ids: readonly string[], eye: Vec3): boolean {
  const named = new Set(ids);
  const solids = solidsOf(scene, scene.goal);
  const sights = solids.filter((s) => s.id !== null && !s.hardware && named.has(s.id)).map((t) => sightOf(t, solids, eye, gridFor(named.size)));
  return seen(sights, clearNow(scene));
}

const RAD = Math.PI / 180;

/** The ways to look from, the one you have first and then the nearest turn. None look up from under the floor. */
export function waysFrom(way: Vec3): { way: Vec3; turn: number }[] {
  const now = unit(way);
  const up = Math.asin(now[1]) / RAD;
  const round = Math.abs(up) > STEEP ? 35 : Math.atan2(now[0], now[2]) / RAD;
  const level = Math.abs(up) > 70 ? 30 : Math.max(up, 15);
  const at = (r: number, u: number): Vec3 => [Math.sin(r * RAD) * Math.cos(u * RAD), Math.sin(u * RAD), Math.cos(r * RAD) * Math.cos(u * RAD)];
  const out = [level, Math.max(level, HIGH)].flatMap((u) => [0, 45, -45, 90, -90, 135, -135, 180].map((r) => at(round + r, u)));
  const turned = [...out, at(round, STEEP)].map((w) => ({ way: w, turn: Math.round(Math.acos(Math.min(1, dot(now, w))) / RAD) }));
  // Between two as near, the one nearer the front.
  return [{ way: now, turn: 0 }, ...turned.filter((t) => t.turn > 2).sort((a, b) => a.turn - b.turn || b.way[2] - a.way[2])];
}

/**
 * The gentlest help that shows every one of these parts, or null when
 * they're already in sight. With no way to show them all, it's the help
 * that shows the most.
 */
export function helpToSee(scene: Scene, ids: readonly string[], from: From): Help | null {
  const named = new Set(ids);
  if (named.size > MANY) return null;
  const grid = gridFor(named.size);
  const ways = from.hold ? [{ way: from.way, turn: 0 }] : waysFrom(from.way);
  const already = clearNow(scene);

  /** What you'd see of each part with these open, from each way in turn. */
  const look = (open: readonly string[]) => {
    const goal = openedToo(scene.items, scene.goal, open);
    const solids = solidsOf(scene, goal);
    const targets = solids.filter((s) => s.id !== null && !s.hardware && named.has(s.id));
    const box = targets.length ? hull(targets.map((t) => t.around)) : null;
    const made = new Map<number, Sight[]>();
    return (i: number): Sight[] => {
      if (!box) return [];
      if (!made.has(i)) made.set(i, targets.map((t) => sightOf(t, solids, from.eye(ways[i]!.way, box), grid)));
      return made.get(i)!;
    };
  };
  const result = (i: number, open: string[] = [], fade: Iterable<string> = []): Help => {
    const keys = [...fade];
    const of = (kind: string) => keys.filter((k) => k[0] === kind).map((k) => k.slice(2));
    return { way: i ? ways[i]!.way : null, open, parts: of("p"), hardware: of("h") };
  };

  const shut = look([]);
  if (!shut(0).length || seen(shut(0), already)) return null;
  // Turn to a side that shows them.
  for (let i = 1; i < ways.length; i++) if (seen(shut(i), already)) return result(i);

  // Open what they're in, or what's in front of them, the fewest first.
  const sets: string[][] = [];
  if (scene.canOpen && scene.items.length) {
    const fresh = (wanted: readonly string[]) => withNeeds(scene.items, wanted).filter((id) => (scene.goal.get(id) ?? 0) < 1);
    const inside = scene.items.filter((i) => i.parts.some((p) => named.has(p))).map((i) => i.id);
    const hides = new Map<string, number>();
    ways.forEach((_, i) => {
      for (const s of shut(i)) for (const b of s.bits) for (const o of b.behind) if (o.id && !o.hardware) hides.set(o.id, (hides.get(o.id) ?? 0) + b.size / s.total);
    });
    const front = scene.items
      .map((i) => ({ id: i.id, by: i.parts.reduce((v, p) => v + (hides.get(p) ?? 0), 0) }))
      .filter((x) => x.by > 0 && !inside.includes(x.id))
      .sort((a, b) => b.by - a.by)
      .slice(0, TRIES)
      .map((x) => x.id);
    const all = [inside, ...front.map((f) => [f]), ...front.map((f) => [...inside, f]), [...inside, ...front]].map(fresh).filter((s) => s.length);
    sets.push(...new Map(all.map((s) => [s.join("\n"), s])).values());
    sets.sort((a, b) => a.length - b.length);
  }
  const opened = sets.map(look);
  for (let k = 0; k < sets.length; k++) for (let i = 0; i < ways.length; i++) if (seen(opened[k]!(i), already)) return result(i, sets[k]);

  // See through what's still in front, as little of it as will do.
  let best: { help: Help; rank: number[] } | null = null;
  [[], ...sets].forEach((open, k) => {
    const sights = k ? opened[k - 1]! : shut;
    ways.forEach((w, i) => {
      const { fade, worst } = fadeFor(sights(i), already, named);
      const rank = [-worst, fade.size, open.length, w.turn];
      const d = best ? rank.findIndex((v, n) => Math.abs(v - best!.rank[n]!) > 1e-9) : 0;
      if (d >= 0 && (!best || rank[d]! < best.rank[d]!)) best = { help: result(i, open, fade), rank };
    });
  });
  const { help } = best!;
  return help.way || help.open.length || help.parts.length || help.hardware.length ? help : null;
}

/** Where the camera sits to frame a box from a direction. */
export function eyeFor(way: Vec3, box: Box, lens: { fov: number; aspect: number }): Vec3 {
  const far = standOff(Math.hypot(...minus(box.max, box.min)) / 2, lens.fov, lens.aspect);
  const d = unit(way);
  return [0, 1, 2].map((k) => (box.min[k]! + box.max[k]!) / 2 + d[k]! * far) as Vec3;
}

/** What you've picked and how the view is set, for working out whether Show me's help stays. */
export interface Now {
  /** The parts picked, whole or by a face. */
  picked: readonly string[];
  /** That pick was made on the model itself, by a click, a tap or a box. */
  onModel: boolean;
  /** The view's own settings, as one string: Open, Explode, See-through and the like. */
  view: string;
  /** Every part the design has. */
  parts: ReadonlySet<string>;
}

/** Whether Show me's help stays, what it's for from now on, and whether the camera goes back once it ends. */
export type Stays = { keep: true; picked: readonly string[] } | { keep: false; back: boolean };

/**
 * A pick on the model is part of looking at what was shown, so the help
 * stays for it. Clearing the pick, or picking from a list, is moving on:
 * the help ends and the camera goes back. Changing the view's own settings
 * ends it where you are. A part the design has lost is let go of.
 */
export function helpStays(help: { picked: readonly string[]; view: string }, now: Now): Stays {
  const left = help.picked.filter((id) => now.parts.has(id));
  const movedOn = !now.picked.length || (!now.onModel && (!left.length || !left.every((id) => now.picked.includes(id))));
  if (movedOn) return { keep: false, back: true };
  if (help.view !== now.view) return { keep: false, back: false };
  return { keep: true, picked: now.onModel ? now.picked : left.length < help.picked.length ? left : help.picked };
}

/** Whether the camera moves to frame the parts. Show me always does, unless the camera is held. Another chat's highlight leaves parts you can already see alone. */
export function framesThem(ask: { hold: boolean; onlyIfHidden: boolean; count: number; inSight: () => boolean; offScreen: () => boolean }): boolean {
  if (ask.hold) return false;
  return !ask.onlyIfHidden || ask.count > MANY || ask.offScreen() || !ask.inSight();
}

/**
 * What a frame does to the place your camera is kept for you. Show me keeps
 * the first one you had. Following Claude, live or in Show me how, holds on
 * to it while the camera moves. Any other frame lets it go.
 */
export function placeKept(frame: { lend: boolean; following: boolean; has: boolean }): "keep" | "take" | "drop" {
  if (frame.has && (frame.lend || frame.following)) return "keep";
  return frame.lend ? "take" : "drop";
}

/**
 * What to give back once following Claude is over. Your own pick comes back
 * if the one following made still stands. The view comes back with it, and
 * also when that pick's parts have gone. A pick made since stays as it is.
 */
export function whenFollowingEnds<P extends { selection: string[]; faces: string[] }>(before: P, followed: string, now: P): { pick: P | null; view: boolean } {
  const stands = !now.faces.length && now.selection.join("\n") === followed;
  return { pick: stands ? before : null, view: stands || (!now.selection.length && !now.faces.length) };
}

const join = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** What the help did, in a few words: what's open, what's see-through. Null when it only turned the view. */
export function helpWords(opened: readonly string[], through: readonly string[]): string | null {
  const few = (xs: readonly string[]) => (xs.length > 2 ? `${xs.length} parts` : join(xs));
  const bits = [...(opened.length ? [`opened ${join(opened)}`] : []), ...(through.length ? [`made ${few(through)} see-through`] : [])];
  return bits.length ? join(bits) : null;
}
