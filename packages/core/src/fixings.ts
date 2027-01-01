// The screws and dowels a design's own joints need, and what goes with them:
// where glue goes, where solid timber has to stay loose, and the finishes.
// The hardware list, the Make tab, the CSV and the chat all read this, so
// they give the same counts.
//
// Screws are counted from the fixings the joints place, so the list and the
// drilled holes agree. Dominos are on the hardware list already. The holes a
// slide or a hinge needs are its maker's, so they're named and never counted.

import { AXIS_INDEX, type Derived, type DerivedJoint, type DerivedPart, type DeriveResult } from "./derive.js";
import { fmt } from "./expr.js";
import { finishSchedule } from "./finishes.js";
import { whatOpens } from "./open.js";
import type { Design, JointType } from "./types.js";

export interface FixingRow {
  /** Such as "Countersunk screw, 4 × 55 mm", diameter by length. */
  name: string;
  kind: "countersunk screw" | "pocket screw" | "dowel";
  diameter_mm: number;
  length_mm: number;
  qty: number;
  /** The joints they're for. */
  joints: string[];
}

export interface FixingsList {
  rows: FixingRow[];
  /** Reminders to go with them: bought hardware's own screws, then glue, then finish. */
  notes: string[];
}

/** A solid board fixed over less of its width than this hardly moves. */
const MOVES_MM = 150;

const KINDS: Partial<Record<JointType, [FixingRow["kind"], string]>> = {
  screws: ["countersunk screw", "Countersunk screw"],
  pocket_screws: ["pocket screw", "Pocket screw"],
  dowels: ["dowel", "Dowel"],
};

const SCREWED: ReadonlySet<JointType> = new Set<JointType>(["screws", "pocket_screws"]);

/** Names in a sentence: "A", "A and B" or "A, B and C". */
export function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The fixings one joint places. */
export function fixingOf(j: DerivedJoint): Pick<FixingRow, "kind" | "diameter_mm" | "length_mm" | "qty"> | null {
  const kind = KINDS[j.type]?.[0];
  const rods = j.features.filter((f) => f.kind === "fastener");
  if (!kind || !rods.length) return null;
  const round = (v: number) => Math.round(v * 10) / 10;
  return { kind, diameter_mm: round(j.params.diameter ?? rods[0]!.diameter_mm ?? 4), length_mm: round(j.params.length ?? 30), qty: rods.length };
}

/**
 * What holds two joined parts. Each pair has one rule:
 *
 * - slides: one runs on the other, such as a drawer on its wooden runner. No glue.
 * - floats: a solid panel in grooves on all four edges. No glue, so it can move.
 * - slots: screwed to a solid board that has to move. No glue, and slotted holes.
 * - one place: glued at one spot across a solid board's grain.
 * - dry: no glue, as the solid board is glued somewhere else.
 * - screws: nothing but screws.
 * - glue: all the rest.
 */
export type Hold = "slides" | "floats" | "slots" | "one place" | "dry" | "screws" | "glue";

export interface HeldPair {
  host: string;
  guest: string;
  hold: Hold;
  /** The solid part that has to move, for the four that leave it room. */
  moves?: DerivedPart;
  /** Where the one place is, such as "at the front". */
  place?: string;
  /** A dry joint that holds its part in a groove all the same. */
  grooved?: boolean;
  /** Solid parts that have to move and that this joint still fixes, by its glue or its pins. */
  risky?: DerivedPart[];
  /** The solid part is pinned elsewhere, so this joint can't claim to let it move. */
  locked?: boolean;
}

/** What puts a pair in the map heldPairs gives, whichever way round it's asked. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** What holds a part in without glue, when it's on opposite edges. */
const CAPTURES: ReadonlySet<JointType> = new Set<JointType>(["groove", "dado", "dado_rabbet", "tongue"]);

/** Joints that fix a board across its grain with or without glue. */
const PINS: ReadonlySet<JointType> = new Set<JointType>(["dowels", "domino", "mortise_tenon"]);

/** What holds each pair of joined parts, by pairKey. */
export function heldPairs(design: Pick<Design, "materials">, d: Pick<DeriveResult, "parts" | "joints" | "hardware">): Map<string, HeldPair> {
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  const solids = new Set(design.materials.filter((m) => m.kind === "solid").map((m) => m.id));
  const solid = (p: DerivedPart) => solids.has(p.material);
  const home = new Map(whatOpens(d).flatMap((o) => o.parts.map((id) => [id, o.id] as const)));
  const middle = (b: DerivedPart, i: number) => (b.nominal.min[i]! + b.nominal.max[i]!) / 2;
  /** The edges of a part that sit in a groove, such as "x-" and "x+". */
  const edges = (p: DerivedPart) =>
    new Set(d.joints.flatMap((j) => (j.guest === p.id && j.axis && byId.has(j.host) && CAPTURES.has(j.type) ? [`${j.axis}${middle(byId.get(j.host)!, AXIS_INDEX[j.axis]) > middle(p, AXIS_INDEX[j.axis]) ? "+" : "-"}`] : [])));
  const captured = (p: DerivedPart) => ((e) => ["x", "y", "z"].some((a) => e.has(`${a}-`) && e.has(`${a}+`)))(edges(p));
  /** In a groove on all four edges and held by nothing else, as a frame holds its panel. */
  const framed = (p: DerivedPart) => d.joints.every((j) => j.host !== p.id && (j.guest !== p.id || CAPTURES.has(j.type))) && edges(p).size === 4;

  const pairs = new Map<string, HeldPair & { types: JointType[] }>();
  for (const j of d.joints) {
    if (!byId.has(j.host) || !byId.has(j.guest)) continue;
    const key = pairKey(j.host, j.guest);
    const pair = pairs.get(key) ?? { host: j.host, guest: j.guest, hold: "glue", types: [] };
    pair.types.push(j.type);
    pairs.set(key, pair);
  }
  const screwed = (h: { types: JointType[] }) => h.types.some((t) => SCREWED.has(t));
  for (const h of pairs.values()) {
    const panel = [h.host, h.guest].map((id) => byId.get(id)!).find((p) => solid(p) && framed(p));
    if (home.get(h.host) !== home.get(h.guest)) h.hold = "slides";
    else if (panel) Object.assign(h, { hold: "floats", moves: panel });
    // A butt joint beside screws only says where the two meet.
    else if (screwed(h) && h.types.every((t) => SCREWED.has(t) || t === "butt")) h.hold = "screws";
  }

  // A solid board can only be fixed hard over a short part of its width, whatever
  // it's joined to. So all its fixed places are looked at together.
  for (const p of d.parts.filter(solid)) {
    const i = AXIS_INDEX[p.width_axis];
    const fixed = [...pairs.values()]
      .filter((h) => (h.host === p.id || h.guest === p.id) && (h.hold === "glue" || h.hold === "one place" || h.hold === "screws"))
      .map((h) => {
        const q = byId.get(h.host === p.id ? h.guest : h.host)!;
        const clamp = (v: number) => Math.min(p.nominal.max[i]!, Math.max(p.nominal.min[i]!, v));
        const [from, to] = [clamp(q.nominal.min[i]!), clamp(q.nominal.max[i]!)];
        // Timber whose width runs the same way moves with the board.
        return { h, from, to, name: q.name, pinned: h.types.some((t) => PINS.has(t)), along: solid(q) && q.width_axis === p.width_axis };
      });
    // A frame's stiles don't move with its panel, as the rails hold them apart.
    const still = fixed.some((f) => !f.along);
    const holds = fixed.filter((f) => !f.along || (still && f.from === f.to && f.h.guest === p.id && f.h.types.some((t) => CAPTURES.has(t))));
    if (!holds.length || Math.max(...holds.map((f) => f.to)) - Math.min(...holds.map((f) => f.from)) < MOVES_MM) continue;

    const pins = holds.filter((f) => f.pinned);
    const locked = pins.length > 0 && Math.max(...pins.map((f) => f.to)) - Math.min(...pins.map((f) => f.from)) >= MOVES_MM;
    for (const f of holds) {
      if (locked) f.h.locked = true;
      if (locked && f.pinned) f.h.risky = [...(f.h.risky ?? []), p];
      if (screwed(f.h) && !f.pinned) Object.assign(f.h, { hold: "slots", moves: p });
    }
    const glued = holds.filter((f) => f.pinned || !screwed(f.h));
    if (!glued.length) continue;
    const widest = glued.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
    const reach = MOVES_MM - 0.1;
    const lowest = Math.min(...glued.map((f) => f.from));
    const front = Math.max(...glued.map((f) => f.to));
    const centre = (widest.from + widest.to) / 2;
    const pin = locked ? undefined : pins[0];
    // Pins fix the board where they are, so the glue goes there too. Otherwise keep the front
    // or the bottom edge flush. Across the piece, glue the middle, so it moves evenly.
    const [low, high, place] = pin
      ? [Math.min(...pins.map((f) => f.from)), Math.min(...pins.map((f) => f.from)) + reach, `level with ${pin.name}`]
      : p.width_axis === "z"
        ? [front - reach, front, "at the front"]
        : p.width_axis === "x" && widest.to - widest.from >= MOVES_MM
          ? [centre - reach / 2, centre + reach / 2, "in the middle"]
          : [lowest, lowest + reach, p.width_axis === "x" ? "at the left" : "at the bottom"];
    const loose = !pins.length && p.width_axis === "x" && widest.to - widest.from < MOVES_MM && captured(p);
    for (const f of glued) {
      if (f.to - f.from >= MOVES_MM || (!f.pinned && f.to >= low && f.from <= high && (f.from < low || f.to > high)))
        Object.assign(f.h, { hold: loose ? "dry" : "one place", moves: f.h.moves ?? p, place: f.h.place ? `${f.h.place} and ${place}` : place });
      else if (!f.pinned && (loose || f.to < low || f.from > high)) Object.assign(f.h, { hold: "dry", moves: p, place: undefined });
    }
  }
  const held = (id: string) => captured(byId.get(id)!) || [...pairs.values()].some((h) => (h.host === id || h.guest === id) && ["glue", "one place", "slots", "screws"].includes(h.hold));
  for (const h of pairs.values()) if (h.hold === "dry") h.grooved = h.types.some((t) => CAPTURES.has(t)) && held(h.guest);
  // Nothing is left unheld to let a board move. Only a board lying on the parts, such as a top, suits buttons.
  const lies = (h: HeldPair) => h.hold === "floats" || h.grooved || h.moves?.thickness_axis === "y";
  const dry = [...pairs.values()].filter((h) => h.hold === "dry" || h.hold === "floats");
  for (const h of [...dry.filter((x) => !lies(x)), ...dry.filter(lies)]) if (!lies(h) || !held(h.host) || !held(h.guest)) Object.assign(h, { hold: "glue", risky: [h.moves!], grooved: undefined });
  return new Map([...pairs].map(([key, { types: _, ...h }]) => [key, h]));
}

/** Whether a pair's rule puts glue in it. */
export const takesGlue = (h: HeldPair | undefined): boolean => h?.hold === "glue" || h?.hold === "one place";

const MAKERS: Record<string, string> = { drawer_slide: "slides", hinge: "hinges", handle: "handles", leg: "legs" };

/** Every screw and dowel the design's joints drill for, by size, and the reminders that go with them. */
export function fixingsList(design: Design, derived: Derived): FixingsList {
  const d = { ...derived, byId: new Map(derived.parts.map((p) => [p.id, p])) };
  const rows = new Map<string, FixingRow>();
  const real = (id: string) => ((p) => !!p && !p.broken && !p.decor)(d.byId.get(id));
  const joints = d.joints.filter((j) => real(j.host) && real(j.guest));
  for (const j of joints) {
    const f = fixingOf(j);
    if (!f) continue;
    const name = `${KINDS[j.type]![1]}, ${fmt(f.diameter_mm)} × ${fmt(f.length_mm)} mm`;
    const row = rows.get(name);
    if (row) {
      row.qty += f.qty;
      row.joints.push(j.id);
    } else rows.set(name, { name, ...f, joints: [j.id] });
  }
  const order = Object.values(KINDS).map(([k]) => k);
  const notes: string[] = [];
  const bought = [...new Set(d.hardware.filter((h) => h.kind !== "fixing").map((h) => MAKERS[h.kind] ?? "other hardware"))];
  if (bought.length) notes.push(`Screws for the ${listed(bought)}: see the maker's sheet. They aren't counted here.`);
  const pairs = heldPairs(design, d);
  if (joints.some((j) => takesGlue(pairs.get(pairKey(j.host, j.guest))))) notes.push("Wood glue, for the glued joints.");
  const finishes = finishSchedule(design, d.parts);
  if (finishes.length) notes.push(`Finish: ${finishes.map((f) => `${f.label}, about ${fmt(f.litres)} L${f.topcoat ? ` with ${f.topcoat} over it` : ""}`).join("; ")}.`);
  return { rows: [...rows.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.diameter_mm - b.diameter_mm || a.length_mm - b.length_mm), notes };
}
