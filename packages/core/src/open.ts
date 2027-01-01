// Works out what in a piece is made to open, and where it goes, for Open in
// the 3D view. It reads only what the design already records: the slides,
// hinges and wooden runners, and the parts they connect.
//
// Parts joined to each other move as one group. A slide or a runner between
// two groups makes one of them a drawer, and a hinge makes one a door. The
// group that stays is the body: the one that takes up the most room, or the
// flat cabinet side a slide is fixed to. Everything else opens from there
// outwards, so a tray on slides inside a drawer goes along with the drawer.
//
// A drawer slides along its slide, away from what's in its way, as far as
// the slide lets it and never further than its own depth. A door turns away
// from the piece about the outer corner of its hinged edge, where the faces
// of an inset door and its frame part, so the door clears the frame. A lid
// turns where it meets the box. What's in front of a drawer or a door has to
// open first.
//
// Anything it can't tell opens nothing: a hinge between parts that are also
// joined, a slide with one end missing, or a part whose size doesn't work
// out. Kept free of three.js so the tests can hold it.

import { AXIS_INDEX, type Box, type DerivedHardware, type DerivedJoint, type DerivedPart, type Vec3 } from "./derive.js";
import { partPrism } from "./profile.js";
import { isRunner, runnerRides } from "./runners.js";
import { prismGap } from "./shape.js";
import { AXES, type Axis } from "./types.js";

/** Where a part sits once something has opened: turned about the origin, then moved. */
export interface Pose {
  /** A rotation, as three rows of three. Left out when it only slides. */
  turn?: readonly number[];
  move_mm: Vec3;
}

export interface Openable {
  /** Its front's part id, such as the drawer's front or the door. */
  id: string;
  kind: "drawer" | "door";
  /** What to call it, such as "Top drawer" or "Drawer 2 of 5". */
  label: string;
  /** Every part that moves with it. */
  parts: string[];
  /** Hardware whose model moves with it, such as a handle or a hinge. */
  hardware: string[];
  /** How far a drawer slides. */
  slide_mm?: Vec3;
  /** How a door turns: about a line along an axis, by the right-hand rule. */
  swing?: { axis: Axis; about_mm: Vec3; degrees: number };
  /** What has to open first, by id: what's in front of it, and what carries it. */
  needs: string[];
  /** The drawer or door it's fixed to and moves with, when it isn't the body. */
  on?: string;
}

interface OpenDesign {
  parts: readonly DerivedPart[];
  joints: readonly DerivedJoint[];
  hardware: readonly DerivedHardware[];
}

/** How far a door swings when its hinge doesn't say, in degrees. */
export const DOOR_ANGLE = 90;
/** The least and most a hinge's own angle can ask for. */
export const DOOR_ANGLES = { min: 30, max: 180 } as const;
/** How much of its depth a drawer comes out when nothing says, as on wooden runners, which have to keep hold of it. */
export const DRAWER_SHARE = 0.75;
/** A slide's figures that say how far it lets a drawer out, the best first. */
const TRAVEL_SPECS = ["travel_mm", "length_mm", "nominal_length_mm"] as const;

const EPS = 0.01;
/** Parts this close are touching. */
const TOUCH = 0.5;
/** How far two parts must line up before one is in the other's way. */
const IN_WAY = 1;
/** A group no thicker than this is a flat panel, such as a door or a cabinet side. */
const FLAT_MM = 45;
/** How far outside a door or a drawer something fixed to it can reach, such as a handle. */
const REACH_MM = 60;
/** How near a door a hinge's model has to be to be that door's. */
const HINGE_NEAR_MM = 60;

const at = (a: Axis) => AXIS_INDEX[a];
const span = (b: Box, a: Axis) => b.max[at(a)]! - b.min[at(a)]!;
const mid = (b: Box, a: Axis) => (b.max[at(a)]! + b.min[at(a)]!) / 2;
const room = (b: Box) => AXES.reduce((v, a) => v * Math.max(span(b, a), 0), 1);
const vec = (f: (a: Axis) => number) => AXES.map(f) as Vec3;

function hull(boxes: readonly Box[]): Box {
  return { min: vec((a) => Math.min(...boxes.map((b) => b.min[at(a)]!))), max: vec((a) => Math.max(...boxes.map((b) => b.max[at(a)]!))) };
}
/** How much two boxes share along an axis. Below 0, it's the gap between them. */
const shared = (a: Box, b: Box, x: Axis) => Math.min(a.max[at(x)]!, b.max[at(x)]!) - Math.max(a.min[at(x)]!, b.min[at(x)]!);
const linedUp = (a: Box, b: Box, axis: Axis) => AXES.every((x) => x === axis || shared(a, b, x) > IN_WAY);
/** The clear distance from a box to another ahead of it, or null when that one isn't in its way. */
function ahead(a: Box, b: Box, axis: Axis, sign: 1 | -1): number | null {
  if (!linedUp(a, b, axis)) return null;
  const gap = sign > 0 ? b.min[at(axis)]! - a.max[at(axis)]! : a.min[at(axis)]! - b.max[at(axis)]!;
  return gap >= -EPS ? Math.max(gap, 0) : null;
}
/** The same, between parts. A hole in a part, such as a face frame's opening, isn't in the way. */
export function partAhead(a: DerivedPart, b: DerivedPart, axis: Axis, sign: 1 | -1): number | null {
  const gap = ahead(a.nominal, b.nominal, axis, sign);
  if (gap === null || (!a.profile && !b.profile)) return gap;
  return prismGap(partPrism(a, "seen"), partPrism(b, "seen"), axis, EPS) === null ? null : gap;
}

/** Links that join ids into groups. */
function grouping(ids: Iterable<string>) {
  const up = new Map([...ids].map((id) => [id, id]));
  const find = (id: string): string => {
    let r = id;
    while (up.get(r) !== r) r = up.get(r)!;
    up.set(id, r);
    return r;
  };
  return {
    find,
    join: (a: string, b: string) => {
      if (up.has(a) && up.has(b)) up.set(find(a), find(b));
    },
  };
}

interface Group {
  id: string;
  parts: DerivedPart[];
  box: Box;
}

/** A slide, a runner or a hinge between two groups. from is set when only the other one can move. */
interface Link {
  a: string;
  b: string;
  kind: "drawer" | "door";
  hw?: DerivedHardware;
  from?: string;
}

const OPENS = new Set(["drawer", "door", "lid", "flap", "tray", "leaf"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).flatMap((w) => [w, w.replace(/s$/, "")]);
/** Most of a group is called a door, a drawer or the like. */
function namedToOpen(g: Group): boolean {
  const volume = (ps: DerivedPart[]) => ps.reduce((v, p) => v + room(p.nominal), 0);
  return volume(g.parts.filter((p) => [p.id, p.name, ...p.tags].some((s) => words(s).some((w) => OPENS.has(w))))) > volume(g.parts) / 2;
}

const flat = (g: Group) => Math.min(...AXES.map((a) => span(g.box, a))) <= FLAT_MM;
/** A flat panel standing up, as a cabinet side does. A pull-out shelf lies down. */
const upright = (g: Group) => flat(g) && span(g.box, "y") > FLAT_MM;
const touching = (a: Group, b: Group) => a.parts.some((p) => b.parts.some((q) => AXES.every((x) => shared(p.nominal, q.nominal, x) >= -TOUCH)));

/** Which groups stay and which open from which, for one set of groups that slides and hinges link together. */
function sortOut(groups: Group[], links: Link[]): Map<string, Group> {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const rides = new Set(links.filter((l) => l.from).map((l) => (l.from === l.a ? l.b : l.a)));
  const slid = new Set(links.filter((l) => l.kind === "drawer").flatMap((l) => [l.a, l.b]));
  // What stays: a part tagged as fixed, then a side a slide is on, then the group that takes up the most room.
  const rank = (g: Group): number[] => [
    g.parts.some((p) => p.tags.includes("wall_mounted") || p.tags.includes("fixed")) ? 0 : 1,
    rides.has(g.id) ? 1 : 0,
    slid.has(g.id) && upright(g) ? 0 : 1,
    flat(g) ? 1 : 0,
    flat(g) && namedToOpen(g) ? 1 : 0,
    -room(g.box),
  ];
  const ranked = groups
    .map((g) => ({ g, r: rank(g) }))
    .sort((x, y) => {
      const k = x.r.findIndex((v, i) => Math.abs(v - y.r[i]!) > EPS);
      return k < 0 ? (x.g.id < y.g.id ? -1 : 1) : x.r[k]! - y.r[k]!;
    });
  const body = ranked[0]!.g;
  // The rest of a carcass that isn't joined up yet stays too: other sides with slides, and flat parts that touch the body.
  const stays = new Set([body.id]);
  if (flat(body)) {
    for (const g of groups) if (slid.has(g.id) && upright(g) && !rides.has(g.id) && !namedToOpen(g)) stays.add(g.id);
    if (groups.some(namedToOpen)) {
      for (let grew = true; grew; ) {
        grew = false;
        for (const g of groups) {
          if (stays.has(g.id) || !flat(g) || namedToOpen(g) || rides.has(g.id)) continue;
          if (![...stays].some((id) => touching(byId.get(id)!, g))) continue;
          stays.add(g.id);
          grew = true;
        }
      }
    }
  }
  const parents = new Map<string, Group>();
  let edge = [...stays];
  while (edge.length) {
    const next: string[] = [];
    for (const id of edge) {
      for (const l of links) {
        const other = l.a === id ? l.b : l.b === id ? l.a : null;
        if (!other || stays.has(other) || parents.has(other) || (l.from && l.from !== id)) continue;
        parents.set(other, byId.get(id)!);
        next.push(other);
      }
    }
    edge = next;
  }
  return parents;
}

/** A figure from a hardware's spec, when it's a number above 0. */
function figure(h: DerivedHardware, names: readonly string[]): number | null {
  for (const n of names) {
    const v = Number(h.spec[n]);
    if (h.spec[n] !== undefined && h.spec[n] !== "" && Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

/** A drawer's way out and how far it goes. */
function slideOf(g: Group, links: Link[], others: DerivedPart[], stays: Box): Vec3 {
  // A slide's model runs along its length. With no model it's front to back, as a runner is.
  const models = links.flatMap((l) => l.hw?.boxes ?? []);
  const longest = models.reduce<{ axis: Axis; mm: number } | null>((best, b) => {
    const axis = AXES.reduce((x, y) => (span(b, y) > span(b, x) + EPS ? y : x));
    return !best || span(b, axis) > best.mm ? { axis, mm: span(b, axis) } : best;
  }, null);
  const axis = longest?.axis ?? "z";
  const depth = span(g.box, axis);
  // Out is the way with less in front of it, then the side of the piece it's nearer, then the front.
  const inWay = (sign: 1 | -1) => others.filter((o) => g.parts.some((p) => (partAhead(p, o, axis, sign) ?? Infinity) < depth)).length;
  const [plus, minus] = [inWay(1), inWay(-1)];
  const off = mid(g.box, axis) - mid(stays, axis);
  const sign = plus !== minus ? (plus < minus ? 1 : -1) : off < -EPS ? -1 : 1;
  const lets = links.flatMap((l) => (l.hw ? (figure(l.hw, TRAVEL_SPECS) ?? []) : []));
  const travel = Math.min(depth, lets.length ? Math.min(...lets) : (longest?.mm ?? depth * DRAWER_SHARE));
  return vec((a) => (a === axis ? sign * travel : 0));
}

/** How far a point is from a box. */
const reach = (p: Vec3, b: Box) => Math.hypot(...p.map((v, k) => Math.max(b.min[k]! - v, v - b.max[k]!, 0)));

/** A door's hinged edge, and how it turns about it. */
function swingOf(g: Group, links: Link[], others: DerivedPart[], stays: DerivedPart[]): { swing: NonNullable<Openable["swing"]>; out: { axis: Axis; sign: 1 | -1 }; edge: { axis: Axis; sign: 1 | -1 } } {
  // It's as thin as most of its wood is.
  const thin = AXES.map((a) => ({ a, v: g.parts.filter((p) => p.thickness_axis === a).reduce((v, p) => v + room(p.nominal), 0) })).reduce((x, y) => (y.v > x.v ? y : x)).a;
  // Out is away from the nearest wood behind it, then the side of the piece it's nearer, then the front or the top.
  const nearest = (sign: 1 | -1) => Math.min(Infinity, ...others.flatMap((o) => g.parts.map((p) => partAhead(p, o, thin, sign) ?? Infinity)));
  const [plus, minus] = [nearest(1), nearest(-1)];
  const off = mid(g.box, thin) - mid(hull(stays.map((p) => p.nominal)), thin);
  const out = plus !== minus ? (plus > minus ? 1 : -1) : off < -EPS ? -1 : 1;

  // The hinged edge is the one nearest the hinges, and failing that the part they're fixed to.
  const hinges = links.flatMap((l) => (l.hw ? [l.hw] : []));
  const near: Box = { min: g.box.min.map((v) => v - HINGE_NEAR_MM) as Vec3, max: g.box.max.map((v) => v + HINGE_NEAR_MM) as Vec3 };
  const models = hinges.flatMap((h) => h.boxes).filter((b) => AXES.every((a) => shared(b, near, a) > 0));
  const holds = new Set(hinges.flatMap((h) => h.connects));
  const holders = stays.filter((p) => holds.has(p.id));
  // Doors hinge at a side before the top or bottom, and lids at the back.
  const sides: Axis[] = thin === "y" ? ["z", "x"] : thin === "z" ? ["x", "y"] : ["z", "y"];
  const edges = sides.flatMap((axis) => ([-1, 1] as const).map((sign) => ({ axis, sign })));
  const cost = (e: (typeof edges)[number]) => {
    const line = sides.find((a) => a !== e.axis)!;
    const pos = e.sign > 0 ? g.box.max[at(e.axis)]! : g.box.min[at(e.axis)]!;
    const byModel = models.length ? models.reduce((v, b) => v + Math.abs(mid(b, e.axis) - pos), 0) / models.length : 0;
    const along = [0, 0.25, 0.5, 0.75, 1].map((k) => vec((a) => (a === e.axis ? pos : a === line ? g.box.min[at(a)]! + k * span(g.box, a) : mid(g.box, a))));
    const byHolder = holders.length ? Math.min(...holders.map((p) => along.reduce((v, q) => v + reach(q, p.nominal), 0) / along.length)) : 0;
    return byModel + byHolder * (models.length ? 0.25 : 1);
  };
  const edge = edges.map((e) => ({ e, c: cost(e) })).reduce((x, y) => (y.c < x.c - EPS ? y : x)).e;
  const line = sides.find((a) => a !== edge.axis)!;
  const pos = edge.sign > 0 ? g.box.max[at(edge.axis)]! : g.box.min[at(edge.axis)]!;
  // The outer corner is on the parts at the hinged edge, so a handle that sticks out doesn't move it.
  const atEdge = g.parts.filter((p) => Math.abs((edge.sign > 0 ? p.nominal.max : p.nominal.min)[at(edge.axis)]! - pos) < IN_WAY);
  const face = out > 0 ? Math.max(...atEdge.map((p) => p.nominal.max[at(thin)]!)) : Math.min(...atEdge.map((p) => p.nominal.min[at(thin)]!));
  let about = vec((a) => (a === edge.axis ? pos : a === thin ? face : g.box.min[at(a)]!));
  // By the right-hand rule a turn takes the first of the other two axes, in order, towards the second.
  const inOrder = (at(line) + 1) % 3 === at(edge.axis) ? 1 : -1;
  const way = inOrder * -edge.sign * out;
  const asked = hinges.flatMap((h) => figure(h, ["opening_angle_deg"]) ?? []);
  let degrees = Math.min(DOOR_ANGLES.max, Math.max(DOOR_ANGLES.min, asked.length ? Math.min(...asked) : DOOR_ANGLE));
  const hits = (from: Vec3, d: number) => {
    const pose = turned({ axis: line, about_mm: from, degrees: way * Math.min(d, degrees) });
    return g.parts.some((p) => stays.some((q) => runsInto(p.nominal, pose, line, q.nominal)));
  };
  // A lid on top of a box turns where it meets the box, so it stands on the back edge instead of over it. One set in between the sides can't.
  if (thin === "y" && out > 0) {
    const under = vec((a) => (a === "y" ? Math.min(...atEdge.map((p) => p.nominal.min[1])) : about[at(a)]!));
    if (![15, 30, 45, 60, 75, 90].some((d) => hits(under, d))) about = under;
  }
  // Past square, a door can come round into the piece, such as one set back between its sides. It stops short of that.
  for (let d = DOOR_ANGLE + 5; d < degrees + 5; d += 5) {
    if (hits(about, d)) degrees = d - 5;
  }
  return { swing: { axis: line, about_mm: about, degrees: way * degrees }, out: { axis: thin, sign: out }, edge };
}

/** Whether a box turned about an axis overlaps another by more than a hair. */
function runsInto(b: Box, pose: Pose, axis: Axis, other: Box): boolean {
  if (shared(b, other, axis) <= IN_WAY) return false;
  const [u, v] = AXES.filter((a) => a !== axis) as [Axis, Axis];
  const corners = (x: Box, p: Pose | null) =>
    [x.min[at(u)]!, x.max[at(u)]!].flatMap((cu) =>
      [x.min[at(v)]!, x.max[at(v)]!].map((cv) => {
        const c = vec((a) => (a === u ? cu : a === v ? cv : x.min[at(a)]!));
        const q = p ? placed(p, c) : c;
        return [q[at(u)]!, q[at(v)]!] as const;
      }),
    );
  const [s, t] = [corners(b, pose), corners(other, null)];
  const dir = [pose.turn![at(u) * 3 + at(u)]!, pose.turn![at(v) * 3 + at(u)]!] as const;
  return [[1, 0], [0, 1], dir, [-dir[1], dir[0]]].every((n) => {
    const on = (ps: (readonly [number, number])[]) => ps.map((p) => p[0] * n[0]! + p[1] * n[1]!);
    return Math.min(Math.max(...on(s)), Math.max(...on(t))) - Math.max(Math.min(...on(s)), Math.min(...on(t))) > IN_WAY;
  });
}

const TITLES = { drawer: "Drawer", door: "Door", lid: "Lid", flap: "Flap" } as const;
/** Words that name a piece of a drawer or a door rather than the whole of it. */
const PIECE = /(^|\s+)(false|applied|box|front|face|panel|stile|rail|side|back|bottom)$/i;

/** What to call it, from its front's name: "Top drawer front" is the "Top drawer". */
function titleOf(name: string, what: keyof typeof TITLES): string {
  const [head = "", ...rest] = name.trim().split(/\s*,\s*/);
  const opens = (s: string) => words(s).some((w) => OPENS.has(w));
  let s = head;
  while (PIECE.test(s) && (opens(s) || /(front|face|panel|false|applied|box)$/i.test(s))) s = s.replace(PIECE, "");
  const cut = s !== head;
  // "Drawer side, left" says which side, which means nothing once it's the drawer.
  const tail = rest.length && !/\bside$/i.test(head) ? `, ${rest.join(", ")}` : "";
  if (!s || (!opens(s) && !cut && what === "drawer")) return `${TITLES[what]}${tail}`;
  if (!opens(s) && cut) s = `${s} ${what}`;
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${tail}`;
}

/** Everything in a piece that opens, from the top down and left to right. */
export function whatOpens(d: OpenDesign): Openable[] {
  const live = new Map(d.parts.filter((p) => !p.broken).map((p) => [p.id, p]));
  const movers = d.hardware.filter((h) => h.kind === "drawer_slide" || h.kind === "hinge");
  const rides = runnerRides(d, (p) => partPrism(p, "cut"));
  if (!movers.length && !rides.length) return [];

  // Joined parts move as one. A runner is only fixed to what doesn't slide on it.
  const joined = grouping(live.keys());
  const runnerIds = new Set(rides.map((r) => r.runner.id));
  for (const j of d.joints) if (!runnerIds.has(j.host) && !runnerIds.has(j.guest)) joined.join(j.host, j.guest);
  const riding: { runner: string; rider: string }[] = [];
  for (const r of rides) {
    const hosts = r.housings.map((j) => j.host);
    let holds = d.joints.filter((j) => j.host === r.runner.id || (j.guest === r.runner.id && !hosts.includes(j.host))).map((j) => (j.guest === r.runner.id ? j.host : j.guest));
    if (!holds.length && r.resting.length) {
      // A shelf let into its sides, with a drawer resting on it: the housings hold it up.
      holds = hosts;
    } else if (!holds.length && new Set(hosts.map(joined.find)).size > 1) {
      // Let into a cabinet side and a drawer side both, it's glued to the bigger of the two.
      const size = (id: string) => room(hull([...live.values()].filter((p) => joined.find(p.id) === joined.find(id)).map((p) => p.nominal)));
      holds = [hosts.reduce((x, y) => (size(y) > size(x) + EPS ? y : x))];
    }
    for (const id of holds) joined.join(r.runner.id, id);
    for (const rider of [...hosts, ...r.resting]) riding.push({ runner: r.runner.id, rider });
  }

  const groupMap = new Map<string, DerivedPart[]>();
  for (const p of live.values()) groupMap.set(joined.find(p.id), [...(groupMap.get(joined.find(p.id)) ?? []), p]);
  const groups = new Map([...groupMap].map(([id, parts]): [string, Group] => [id, { id, parts, box: hull(parts.map((p) => p.nominal)) }]));

  const links: Link[] = [];
  for (const h of movers) {
    const ends = [...new Set(h.connects.filter((id) => live.has(id)).map(joined.find))];
    for (let i = 0; i < ends.length; i++) for (let k = i + 1; k < ends.length; k++) links.push({ a: ends[i]!, b: ends[k]!, kind: h.kind === "hinge" ? "door" : "drawer", hw: h });
  }
  for (const r of riding) {
    const [a, b] = [joined.find(r.runner), joined.find(r.rider)];
    if (a !== b) links.push({ a, b, kind: "drawer", from: a });
  }
  if (!links.length) return [];

  // Each set of groups the links reach has its own body.
  const sets = grouping(links.flatMap((l) => [l.a, l.b]));
  for (const l of links) sets.join(l.a, l.b);
  const parents = new Map<string, Group>();
  for (const root of new Set(links.map((l) => sets.find(l.a)))) {
    const mine = links.filter((l) => sets.find(l.a) === root);
    for (const [id, g] of sortOut([...new Set(mine.flatMap((l) => [l.a, l.b]))].map((id) => groups.get(id)!), mine)) parents.set(id, g);
  }
  if (!parents.size) return [];

  // Loose parts go along: a front or a handle that only hardware fixes there, and what lies in a drawer.
  const linked = new Set(links.flatMap((l) => [l.a, l.b]));
  const carried = new Map([...parents.keys()].map((id): [string, Group] => [id, { ...groups.get(id)!, parts: [...groups.get(id)!.parts] }]));
  const taken = new Set<string>();
  const moving = new Set(movers.map((h) => h.id));
  for (const u of groups.values()) {
    if (linked.has(u.id) || u.parts.some(isRunner)) continue;
    const fixedBy = d.hardware.filter((h) => !moving.has(h.id) && h.connects.some((id) => live.has(id) && joined.find(id) === u.id));
    const ends = new Set(fixedBy.flatMap((h) => h.connects.filter((id) => live.has(id)).map(joined.find)).filter((id) => id !== u.id));
    const [only] = ends;
    const within = (b: Box, by: number) => AXES.every((a) => u.box.min[at(a)]! >= b.min[at(a)]! - by && u.box.max[at(a)]! <= b.max[at(a)]! + by);
    const own = ends.size === 1 ? carried.get(only!) : undefined;
    if (own) {
      // A handle sits near it, and a drawer's front lies flat on its box. A catch's other half on the cabinet does neither.
      const [face] = u.parts;
      const lies = flat(u) && face!.thickness_axis !== "y" && own.parts.some((q) => q.thickness_axis === face!.thickness_axis && touching(u, { ...own, parts: [q] }));
      if (within(own.box, REACH_MM) || lies) {
        own.parts.push(...u.parts);
        taken.add(u.id);
      }
      continue;
    }
    if (ends.size) continue;
    for (const [id, g] of carried) {
      const b = groups.get(id)!.box;
      const kind = links.some((l) => l.kind === "drawer" && (l.a === id || l.b === id)) ? "drawer" : "door";
      // What's in a drawer can stand up past its sides.
      const lying = kind === "drawer" && AXES.every((a) => (a === "y" ? u.box.min[1] >= b.min[1] - EPS && u.box.min[1] < b.max[1] : u.box.min[at(a)]! >= b.min[at(a)]! - EPS && u.box.max[at(a)]! <= b.max[at(a)]! + EPS));
      if (!lying && !within(b, EPS)) continue;
      g.parts.push(...u.parts);
      taken.add(u.id);
      break;
    }
  }

  const opens = new Set([...carried.values()].flatMap((g) => g.parts.map((p) => p.id)));
  const still = [...live.values()].filter((p) => !opens.has(p.id) && !p.decor);
  interface Draft {
    item: Openable;
    group: string;
    parent: string;
    front: DerivedPart;
    what: keyof typeof TITLES;
    /** The way out, and how far ahead of it something would be in its way. */
    way: { axis: Axis; sign: 1 | -1; mm: number };
  }
  const drafts: Draft[] = [];
  for (const [id, parent] of parents) {
    const g = carried.get(id)!;
    const whole: Group = { ...g, box: hull(g.parts.map((p) => p.nominal)) };
    // What it opens from: every group that stays, or the drawer or door that carries it.
    const base = parents.has(parent.id) ? carried.get(parent.id)!.parts : still.length ? still : parent.parts;
    const mine = links.filter((l) => (l.a === id || l.b === id) && l.from !== id && (l.a === parent.id || l.b === parent.id || !parents.has(l.a === id ? l.b : l.a)));
    const slides = mine.filter((l) => l.kind === "drawer");
    const ids = g.parts.map((p) => p.id).sort();
    const shell = { label: "", parts: ids, hardware: [], needs: [] };
    if (slides.length) {
      const by = slideOf(groups.get(id)!, slides, base, hull(base.map((p) => p.nominal)));
      const axis = AXES.find((a) => by[at(a)] !== 0) ?? "z";
      const sign = by[at(axis)]! < 0 ? -1 : 1;
      // The front is the outermost board across the way it slides.
      const edge = (p: DerivedPart) => (sign > 0 ? p.nominal.max[at(axis)]! : -p.nominal.min[at(axis)]!);
      const score = (p: DerivedPart) => [p.decor ? 0 : 1, p.thickness_axis === axis ? 1 : 0, edge(p), room(p.nominal)];
      const front = g.parts.reduce((x, y) => {
        const [sx, sy] = [score(x), score(y)];
        const k = sx.findIndex((v, i) => Math.abs(v - sy[i]!) > EPS);
        return k >= 0 && sy[k]! > sx[k]! ? y : x;
      });
      drafts.push({ item: { ...shell, id: front.id, kind: "drawer", slide_mm: by }, group: id, parent: parent.id, front, what: "drawer", way: { axis, sign, mm: Math.abs(by[at(axis)]!) } });
    } else {
      const { swing, out, edge } = swingOf(whole, mine, [...live.values()].filter((p) => !p.decor && !ids.includes(p.id)), base);
      const front = g.parts.filter((p) => !p.decor).reduce((x, y) => (room(y.nominal) > room(x.nominal) + EPS ? y : x), g.parts[0]!);
      const what = out.axis === "y" ? "lid" : edge.axis === "y" ? "flap" : "door";
      drafts.push({ item: { ...shell, id: front.id, kind: "door", swing }, group: id, parent: parent.id, front, what, way: { ...out, mm: span(whole.box, edge.axis) } });
    }
  }

  // Top down, then left to right, so they read as you look at the piece.
  drafts.sort((x, y) => {
    const [p, q] = [x.front.nominal, y.front.nominal];
    const up = mid(q, "y") - mid(p, "y");
    return Math.abs(up) > 10 ? up : mid(p, "x") - mid(q, "x") || mid(q, "z") - mid(p, "z") || (x.item.id < y.item.id ? -1 : 1);
  });

  // A copy in an array reads by its original's name, and any that still share a name are numbered.
  for (const t of drafts) t.item.label = titleOf(live.get(t.front.source)?.name ?? t.front.name, t.what);
  const same = new Map<string, Draft[]>();
  for (const t of drafts) same.set(t.item.label, [...(same.get(t.item.label) ?? []), t]);
  for (const [label, all] of same) {
    if (all.length < 2) continue;
    const copies = new Set(all.map((t) => t.front.source)).size === 1;
    const order = copies ? [...all].sort((x, y) => x.front.copy - y.front.copy) : all;
    order.forEach((t, i) => (t.item.label = `${label} ${i + 1} of ${all.length}`));
  }

  const byGroup = new Map(drafts.map((t) => [t.group, t]));
  const reaches = (from: Draft, to: Draft, seen = new Set<Draft>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return from.item.needs.some((n) => reaches(drafts.find((t) => t.item.id === n)!, to, seen));
  };
  const needs = (t: Draft, first: Draft) => {
    // Two that are in each other's way open as they are, since neither can go first.
    if (!t.item.needs.includes(first.item.id) && !reaches(first, t)) t.item.needs.push(first.item.id);
  };
  for (const t of drafts) {
    const on = byGroup.get(t.parent);
    if (!on) continue;
    t.item.on = on.item.id;
    needs(t, on);
  }
  for (const t of drafts) {
    const mine = carried.get(t.group)!.parts;
    for (const o of drafts) {
      if (o === t || o.parent === t.group) continue;
      const { axis, sign, mm } = t.way;
      if (carried.get(o.group)!.parts.some((q) => !q.decor && mine.some((p) => (partAhead(p, q, axis, sign) ?? Infinity) < mm))) needs(t, o);
    }
  }

  // Hardware on what opens goes with it. Slides and mounting plates stay, and a hinge goes with its door.
  const homeOf = new Map(drafts.flatMap((t) => t.item.parts.map((id) => [id, t] as const)));
  for (const h of d.hardware) {
    const ends = new Set(h.connects.filter((id) => live.has(id)).map((id) => homeOf.get(id)));
    const [first] = ends;
    if (ends.size === 1) first?.item.hardware.push(h.id);
    else if (h.kind === "hinge") [...ends].reduce<Draft | undefined>((x, y) => (!y ? x : !x || x.item.id === y.item.on ? y : x), undefined)?.item.hardware.push(h.id);
    else {
      // Between a drawer and the tray on it, a slide stays with the drawer.
      const carrier = [...ends].find((t) => t && [...ends].every((o) => o === t || o?.item.on === t.item.id));
      carrier?.item.hardware.push(h.id);
    }
  }
  return drafts.map((t) => t.item);
}

/** Why nothing in a piece opens, in plain words. */
export function whyNothingOpens(d: OpenDesign): string {
  const says = d.hardware.some((h) => h.kind === "drawer_slide" || h.kind === "hinge") || d.parts.some(isRunner);
  return says
    ? "The slides, runners and hinges in this design don't say what opens yet. Each one has to connect a drawer or a door to a part that stays, with no joint between the two."
    : "Nothing here opens yet: the design has no drawer slides, wooden runners or hinges.";
}

/** These, and everything that has to be open for them to be. Ids that don't open are left out. */
export function withNeeds(items: readonly Openable[], ids: Iterable<string>): string[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = new Set<string>();
  const add = (id: string) => {
    if (out.has(id) || !byId.has(id)) return;
    out.add(id);
    byId.get(id)!.needs.forEach(add);
  };
  for (const id of ids) add(id);
  return items.filter((i) => out.has(i.id)).map((i) => i.id);
}

/** What's still open once these close: what they were in front of, or carried, closes too. */
export function withoutThese(items: readonly Openable[], open: Iterable<string>, ids: Iterable<string>): string[] {
  const shut = new Set(ids);
  return [...withNeeds(items, open)].filter((id) => !withNeeds(items, [id]).some((n) => shut.has(n)));
}

/**
 * How far open each one is, from 0 to 1, with the slider at an amount. A
 * drawer behind a door waits for the door, so the two share the slider: the
 * door opens over the first half and the drawer over the second.
 */
export function openAmounts(items: readonly Openable[], open: Iterable<string>, amount: number): Map<string, number> {
  const set = new Set(withNeeds(items, open));
  const byId = new Map(items.map((i) => [i.id, i]));
  const before = (id: string): number => Math.max(0, ...byId.get(id)!.needs.map((n) => 1 + before(n)));
  const behind = (id: string): number => Math.max(0, ...items.filter((i) => set.has(i.id) && i.needs.includes(id)).map((i) => 1 + behind(i.id)));
  const out = new Map<string, number>();
  for (const id of set) {
    const k = Math.min(1, Math.max(0, amount * (before(id) + 1 + behind(id)) - before(id)));
    if (k > 0) out.set(id, k);
  }
  return out;
}

/**
 * One step of a glide towards the amounts asked for. A drawer moves only
 * while the door in front of it is fully open, and the door closes only
 * once the drawer is home.
 */
export function stepOpen(items: readonly Openable[], shown: ReadonlyMap<string, number>, goal: ReadonlyMap<string, number>, step: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of items) {
    const now = shown.get(i.id) ?? 0;
    const want = goal.get(i.id) ?? 0;
    const waits = want > now ? i.needs.some((n) => (shown.get(n) ?? 0) < 1) : items.some((o) => o.needs.includes(i.id) && (shown.get(o.id) ?? 0) > 0);
    const next = waits ? now : want > now ? Math.min(want, now + step) : Math.max(want, now - step);
    if (next > 0) out.set(i.id, next);
  }
  return out;
}

/** A turn about a line, as a pose. */
function turned(s: { axis: Axis; about_mm: Vec3; degrees: number }): Pose {
  const r = (s.degrees * Math.PI) / 180;
  const [c, n] = [Math.cos(r), Math.sin(r)];
  const k = at(s.axis);
  const [i, j] = [(k + 1) % 3, (k + 2) % 3];
  const turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  turn[i * 3 + i] = turn[j * 3 + j] = c;
  turn[j * 3 + i] = n;
  turn[i * 3 + j] = -n;
  const at0 = placed({ turn, move_mm: [0, 0, 0] }, s.about_mm);
  return { turn, move_mm: s.about_mm.map((v, x) => v - at0[x]!) as Vec3 };
}

/** Where a point on a part goes in a pose. */
export function placed(pose: Pose, p: Vec3): Vec3 {
  const t = pose.turn;
  return [0, 1, 2].map((k) => (t ? t[k * 3]! * p[0] + t[k * 3 + 1]! * p[1] + t[k * 3 + 2]! * p[2] : p[k]!) + pose.move_mm[k]!) as Vec3;
}

/** Where a point seen in a pose is on the part in its own place. */
export function unplaced(pose: Pose, p: Vec3): Vec3 {
  const q = p.map((v, k) => v - pose.move_mm[k]!) as Vec3;
  const t = pose.turn;
  // A rotation's inverse is its transpose.
  return t ? ([0, 1, 2].map((k) => t[k]! * q[0] + t[k + 3]! * q[1] + t[k + 6]! * q[2]) as Vec3) : q;
}

/** The box round a part's own box in a pose. */
export function placedBox(pose: Pose, b: Box): Box {
  const corners = [b.min[0], b.max[0]].flatMap((x) => [b.min[1], b.max[1]].flatMap((y) => [b.min[2], b.max[2]].map((z) => placed(pose, [x, y, z]))));
  return { min: [0, 1, 2].map((k) => Math.min(...corners.map((c) => c[k]!))) as Vec3, max: [0, 1, 2].map((k) => Math.max(...corners.map((c) => c[k]!))) as Vec3 };
}

/** One pose after another. */
function after(first: Pose, then: Pose): Pose {
  const move_mm = placed(then, first.move_mm);
  const [a, b] = [then.turn, first.turn];
  if (!a || !b) return a || b ? { turn: (a ?? b)!, move_mm } : { move_mm };
  return { turn: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[c + 3]! + a[r * 3 + 2]! * b[c + 6]!)), move_mm };
}

/** Where every open part, and the hardware on it, sits. Anything not here is in its own place. */
export function openPoses(items: readonly Openable[], amounts: ReadonlyMap<string, number>): { parts: Map<string, Pose>; hardware: Map<string, Pose> } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const poseOf = (i: Openable): Pose | null => {
    const k = amounts.get(i.id) ?? 0;
    const own = k <= 0 ? null : i.swing ? turned({ ...i.swing, degrees: i.swing.degrees * k }) : { move_mm: (i.slide_mm ?? [0, 0, 0]).map((v) => v * k) as Vec3 };
    const on = i.on ? byId.get(i.on) : undefined;
    const under = on ? poseOf(on) : null;
    return own && under ? after(own, under) : (own ?? under);
  };
  const parts = new Map<string, Pose>();
  const hardware = new Map<string, Pose>();
  for (const i of items) {
    const pose = poseOf(i);
    if (!pose) continue;
    for (const id of i.parts) parts.set(id, pose);
    for (const id of i.hardware) hardware.set(id, pose);
  }
  return { parts, hardware };
}

/** The one a name or an id means, such as "top drawer" or its front's part id. Any part of it counts. */
export function openableNamed(items: readonly Openable[], ref: string): Openable | null {
  const s = ref.trim().toLowerCase();
  return items.find((i) => i.id.toLowerCase() === s) ?? items.find((i) => i.label.toLowerCase() === s) ?? items.find((i) => i.parts.some((p) => p.toLowerCase() === s)) ?? null;
}

/** What's open in the window: which ones, and how far the slider is along. Null with Open off. */
export interface OpenNow {
  amount: number;
  ids: string[];
}

/**
 * What's open after a request to open or close some, or all. Sent twice, it
 * ends in the same place. Closing the last one puts Open away.
 */
export function openAfter(items: readonly Openable[], now: OpenNow | null, amount: number, which?: readonly string[]): OpenNow | null {
  const had = now?.ids ?? [];
  if (amount > 0) {
    const ids = withNeeds(items, which ? [...had, ...which] : items.map((i) => i.id));
    return ids.length ? { amount, ids } : null;
  }
  const ids = which ? withoutThese(items, had, which) : [];
  return now && ids.length ? { amount: now.amount, ids } : null;
}
