// The order to put a piece together in, worked out from its joints.
//
// It uses the exploded view's own rules, backwards. A part comes off when
// its joints let it slide and nothing is in its path, so put back in the
// other order, no part ever goes in after something that blocks it. The
// exploded view starts from the largest part. Here each build starts from
// whichever part needs the fewest groups, and lets the most parts join what's
// there already, so few have to stand on their own while the glue dries.
//
// Everything fixed goes together first. Loose shelves go in next, then the
// drawers, then the doors, each by a way that's clear of all that's there.
//
// A drawer, a door, or any set of joined parts with no joint to the rest is
// built on its own first, then goes in whole. Where joints hold each other
// every way there's no order, and the build says so instead of giving one.

import { AXIS_INDEX, type Box, type DerivedPart, type DeriveResult, type Vec3 } from "./derive.js";
import { inPath, jointRules, planLevel, wayKey, type Level, type Way } from "./explode.js";
import { fixingOf, heldPairs, listed, pairKey, takesGlue } from "./fixings.js";
import { fmt } from "./expr.js";
import { partAhead, whatOpens, type Openable } from "./open.js";
import { isRunner } from "./runners.js";
import { slidePositions } from "./slidePositions.js";
import type { Design } from "./types.js";

export interface AssemblyStep {
  /** Its number, counting on through every build. */
  n: number;
  /** What to put in, such as "Add Left side, from the left." */
  text: string;
  /** Glue, screws and what stays loose, a line each. */
  how: string[];
  parts: string[];
}

export interface AssemblyBuild {
  /** Such as "Drawer", or the design's own name for the last one. */
  name: string;
  /** How many to make the same way. */
  make: number;
  /** Every part that goes into it, copies included. */
  parts: string[];
  /** Empty when there's no safe order. */
  steps: AssemblyStep[];
  /** Why it has no safe order. */
  problem?: string;
}

export interface Assembly {
  /** In the order to make them. The whole piece is last. */
  builds: AssemblyBuild[];
  /** Parts left out because their size doesn't work out. */
  left_out: string[];
}

/** What holds a loose shelf up without fixing it. */
const RESTS_ON = /\b(shelf|shelves|pins?|pegs?|studs?)\b/i;
/** The ways something goes in once the rest is up, the easiest first. */
const INTO: Way[] = [
  { axis: "y", sign: 1 },
  { axis: "z", sign: 1 },
  { axis: "z", sign: -1 },
  { axis: "x", sign: 1 },
  { axis: "x", sign: -1 },
  { axis: "y", sign: -1 },
];
/** How many parts a build tries starting from, largest first. */
const STARTS = 12;
const FROM: Record<string, string> = { "x+": "right", "x-": "left", "y+": "above", "y-": "below", "z+": "front", "z-": "back" };
const fromSide = (w: Way) => ((s) => (w.axis === "y" ? `from ${s}` : `from the ${s}`))(FROM[wayKey(w)]!);

/** Parts that only rest in the piece, such as a shelf on pins: no joint or fixing holds them. */
export function looseParts(d: DeriveResult): string[] {
  const held = new Set([
    ...d.joints.flatMap((j) => [j.host, j.guest]),
    ...d.hardware.filter((h) => !RESTS_ON.test(`${h.kind} ${h.name}`.replace(/_/g, " "))).flatMap((h) => (new Set(h.connects).size > 1 ? h.connects : [])),
  ]);
  return d.parts.filter((p) => !p.broken && !p.decor && !held.has(p.id) && !isRunner(p)).map((p) => p.id);
}

const hull = (boxes: Box[]): Box => ({
  min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Vec3,
  max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Vec3,
});
const volume = (b: Box) => b.max.reduce((v, m, i) => v * Math.max(0, m - b.min[i]!), 1);
const middle = (b: Box, k: 0 | 1 | 2) => (b.min[k] + b.max[k]) / 2;

/** Something that goes in whole: one part, or a build made earlier. */
interface Unit {
  id: string;
  parts: DerivedPart[];
  nominal: Box;
  box: Box;
  /** Built on its own, such as a drawer. */
  built: boolean;
  opens?: Openable;
  /** What to call it in a step. */
  name: string;
}

const allMoves = (l: Level): number => l.moves.reduce((n, m) => n + (m.set.length > 1 ? 1 : 0) + (m.child ? allMoves(m.child) : 0), 0);
const allLocked = (l: Level): number => l.locked.length + l.moves.reduce((n, m) => n + (m.child ? allLocked(m.child) : 0), 0);

/** How to put the piece together. Null when there aren't two parts to join. */
export function assemblyOrder(design: Design, d: DeriveResult): Assembly | null {
  const live = d.parts.filter((p) => !p.broken && !p.decor);
  if (live.length < 2) return null;
  const byId = new Map(live.map((p) => [p.id, p]));
  const nameOf = (p: DerivedPart) => d.byId.get(p.source)?.name ?? p.name;
  const joints = d.joints.filter((j) => byId.has(j.host) && byId.has(j.guest));
  const pairs = heldPairs(design, d);

  /** Ids joined into sets. */
  const sets = (links: [string, string][]) => {
    const of = new Map(live.map((p) => [p.id, p.id]));
    const find = (id: string): string => (of.get(id) === id ? id : find(of.get(id)!));
    for (const [a, b] of links) of.set(find(a), find(b));
    const out = new Map<string, DerivedPart[]>();
    for (const p of live) out.set(find(p.id), [...(out.get(find(p.id)) ?? []), p]);
    return [...out.values()];
  };
  const opens = whatOpens(d);
  const slidePlaces = slidePositions(d);
  /** The step that marks out the slides, done while the parts that carry them are still flat on the bench. Null when none of these do. */
  const markSlides = (parts: DerivedPart[], units: Unit[]): Omit<AssemblyStep, "n"> | null => {
    if (!slidePlaces) return null;
    const carry = parts.filter((p) => slidePlaces.parts.some((x) => x.part === p.id));
    // A cabinet can be missing from a slide's record, so a drawer it carries in this build counts too.
    const unset = slidePlaces.unset.some(
      (u) => parts.some((p) => u.parts.includes(p.id)) || d.hardware.some((h) => u.hardware.includes(h.id) && units.some((x) => x.opens?.kind === "drawer" && x.parts.some((p) => h.connects.includes(p.id)))),
    );
    if (!carry.length && !unset) return null;
    const names = new Map<string, number>();
    for (const p of carry) names.set(nameOf(p), (names.get(nameOf(p)) ?? 0) + 1);
    const where = unset ? "the parts that carry the slides" : listed([...names].map(([name, n]) => (n > 1 ? `${name} × ${n}` : name)));
    const how = carry.length ? ["See the slide positions sheet.", ...(unset ? ["Where it gives no position, take it from the maker's sheet."] : [])] : ["Their positions aren't set in the design. Take them from the maker's sheet."];
    return { text: `Mark and drill the slide screw holes in ${where}, while ${!unset && carry.length === 1 ? "it's" : "they're"} flat.`, how, parts: [] };
  };
  // A runner let into a cabinet side and a drawer side is part of the cabinet, so its joints don't make the two one.
  const opensOf = (id: string) => opens.find((o) => o.parts.includes(id));
  /** Where a drawer runs on a runner, the two part along the drawer's way out, whatever the groove's own way is. */
  const runs = joints.filter((j) => opensOf(j.host) !== opensOf(j.guest));
  // Slides come apart, so a drawer goes in by its own way out and not by what its slide holds.
  const rules = jointRules(byId, joints.filter((j) => !runs.includes(j)), []);
  const ridden = new Set(runs.flatMap((j) => [`${j.host}|${j.guest}`, `${j.guest}|${j.host}`]));
  const links = joints.filter((j) => opensOf(j.host) === opensOf(j.guest)).map((j): [string, string] => [j.host, j.guest]);
  const together = sets([...links, ...opens.flatMap((o) => o.parts.filter((id) => byId.has(id)).map((id, _i, all): [string, string] => [all[0]!, id]))]);
  const still = together.filter((ps) => !ps.some((p) => opensOf(p.id)));
  const main = (still.length ? still : together).reduce((a, b) => (volume(hull(b.map((p) => p.nominal))) > volume(hull(a.map((p) => p.nominal))) + 0.01 ? b : a));
  const unitOf = (ps: DerivedPart[], built: boolean): Unit => {
    const item = built ? opensOf(ps[0]!.id) : undefined;
    const names = [...new Set(ps.map(nameOf))];
    const name = item ? item.label.replace(/ \d+ of \d+$/, "") : names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : listed(names);
    return { id: ps[0]!.id, parts: ps, nominal: hull(ps.map((p) => p.nominal)), box: hull(ps.map((p) => p.box)), built, name, ...(item ? { opens: item } : {}) };
  };

  /** Whether one part stops another going a way: a joint that doesn't open that way, or wood in its path. */
  const stops = (p: DerivedPart, q: DerivedPart, w: Way): boolean => {
    const ways = rules.get(p.id)?.get(q.id);
    if (ways) return !ways.has(wayKey(w));
    if (ridden.has(`${p.id}|${q.id}`)) {
      const by = (opensOf(p.id) ?? opensOf(q.id))?.slide_mm;
      return !by || !by[AXIS_INDEX[w.axis]];
    }
    if (!inPath(p.box, q.box, w)) return false;
    // A hole, such as a face frame's opening, isn't in the way.
    return (!p.profile && !q.profile) || partAhead(p, q, w.axis, w.sign) !== null;
  };

  const builds: (AssemblyBuild & { key: string })[] = [];
  let groups = 0;

  /** The glue, screws and loose parts where these parts meet what's in already. */
  const howTo = (adding: DerivedPart[], placed: Set<string>): string[] => {
    const said = new Set<string>();
    const mine = new Set(adding.map((p) => p.id));
    const many = new Set(adding.map((p) => p.source)).size > 1;
    const glue = new Map<string, Set<string>>();
    const counts = new Map<string, number>();
    const slots = new Map<string, Set<string>>();
    const dry = new Map<string, Set<string>>();
    const apart = new Map<string, Set<string>>();
    const risky = new Set<string>();
    const locked = new Set<string>();
    /** Why, unless pins elsewhere stop the board moving anyway. */
    const so = (what: string, why: string) => (locked.has(what) ? "." : why);
    const once = new Map<string, Set<string>>();
    const floats = new Map<string, Set<string>>();
    const put = (to: Map<string, Set<string>>, k: string, v: string) => to.set(k, (to.get(k) ?? new Set()).add(v));
    for (const j of joints) {
      if (mine.has(j.host) === mine.has(j.guest) || !(placed.has(j.host) || placed.has(j.guest))) continue;
      const [own, other] = mine.has(j.host) ? [j.host, j.guest] : [j.guest, j.host];
      const [ownName, otherName] = [nameOf(byId.get(own)!), nameOf(byId.get(other)!)];
      const fix = fixingOf(j);
      const [host, guest] = [nameOf(byId.get(j.host)!), nameOf(byId.get(j.guest)!)];
      const size = fix && `${fmt(fix.diameter_mm)} × ${fmt(fix.length_mm)}`;
      const count = (text: string, n: number) => counts.set(text, (counts.get(text) ?? 0) + n);
      if (fix?.kind === "countersunk screw") count(`screw, ${size}, through ${host} into ${guest}`, fix.qty);
      if (fix?.kind === "pocket screw") count(`pocket screw, ${size}, from ${guest} into ${host}`, fix.qty);
      if (fix?.kind === "dowel") count(`dowel, ${size}, between ${host} and ${guest}`, fix.qty);
      if (j.type === "domino") count(`Domino, ${fmt(j.params.thickness ?? 0)} × ${fmt(j.params.length ?? 0)}, between ${host} and ${guest}`, j.features.filter((f) => f.kind === "tongue").length);
      // One line for each pair, however many joints it has.
      const pair = pairs.get(pairKey(j.host, j.guest))!;
      if (said.has(pairKey(j.host, j.guest))) continue;
      said.add(pairKey(j.host, j.guest));
      if (pair.hold === "glue") put(glue, many ? ownName : "it", otherName);
      for (const p of pair.risky ?? []) risky.add(nameOf(p));
      if (pair.locked && pair.moves) locked.add(nameOf(pair.moves));
      if (pair.hold === "glue" || !pair.moves) continue;
      const against = nameOf(byId.get(pair.moves.id === own ? other : own)!);
      if (pair.hold === "floats") put(floats, nameOf(pair.moves), against);
      else if (pair.hold === "slots") put(slots, nameOf(pair.moves), against);
      else if (pair.hold === "one place") put(once, `${nameOf(pair.moves)}|${pair.place}`, against);
      else if (pair.grooved) {
        if (pair.locked) locked.add(nameOf(byId.get(pair.guest)!));
        put(dry, nameOf(byId.get(pair.guest)!), nameOf(byId.get(pair.host)!));
      }
      else put(apart, nameOf(pair.moves), against);
    }
    return [
      ...[...glue].map(([what, to]) => `Glue ${what} to ${listed([...to])}.`),
      ...[...counts].filter(([, n]) => n > 0).map(([text, n]) => `${n} ${n === 1 ? text : text.replace(/^(pocket screw|screw|dowel|Domino)/, "$1s")}.`),
      ...[...floats].map(([what, into]) => `Leave ${what} loose in ${listed([...into])}, with no glue, so the solid timber can move.`),
      ...[...slots].map(([what, to]) => `Don't glue ${what} to ${listed([...to]).replace(/ and (?=[^,]*$)/, " or ")}. Slot the screw holes across its grain${so(what, ", so the solid timber can move.")}`),
      ...[...dry].map(([what, to]) => `Leave ${what} dry in the groove in ${listed([...to])}${so(what, ", so it can move.")}`),
      ...[...apart].map(([what, to]) => `Don't glue ${what} to ${listed([...to]).replace(/ and (?=[^,]*$)/, " or ")}. Hold it with ${locked.has(what) ? "" : "something that lets it move, such as "}buttons or slotted screws.`),
      ...[...once].map(([k, to]) => [...k.split("|"), listed([...to])]).map(([what, place, to]) => `Glue ${what} to ${to} in one place only, ${place}${so(what!, ", so the solid timber can move across its grain.")}`),
      ...(risky.size ? [`${listed([...risky])} ${risky.size > 1 ? "are solid and move across their" : "is solid and moves across its"} grain, so check this joint can take it before you glue.`] : []),
    ];
  };

  /** What holds something no joint does. */
  const heldBy = (u: Unit, placed: Set<string>): string[] => {
    const ids = new Set(u.parts.map((p) => p.id));
    const hw = d.hardware.filter((h) => h.connects.some((id) => ids.has(id)) && h.connects.some((id) => placed.has(id)));
    if (u.opens?.kind === "door") return ["Hang it on its hinges, as the maker's sheet says."];
    if (u.opens?.kind === "drawer") return [hw.some((h) => h.kind === "drawer_slide") ? "It runs on its slides." : "It slides on its runners, with no glue."];
    const names = [...new Set(hw.map((h) => h.name))];
    if (names.length) return [`Fix it with ${listed(names)}.`];
    const later = (a: string, b: string) => ids.has(a) !== ids.has(b) && !placed.has(ids.has(a) ? b : a);
    if (joints.some((j) => !ridden.has(`${j.host}|${j.guest}`) && later(j.host, j.guest)) || d.hardware.some((h) => h.connects.some((a) => h.connects.some((b) => ids.has(a) && later(a, b)))))
      return ["It's held once the parts that join it go on."];
    return u.parts.some(isRunner) ? ["Fix it in place for the drawer to run on. The design has no joint that holds it."] : ["No joint in the design holds it. It rests in place."];
  };

  /** Works out one build and everything it needs made first. */
  const build = (units: Unit[], name: string, sorted = false): void => {
    const boxes = new Map(units.map((u) => [u.id, u]));
    const parts = units.flatMap((u) => u.parts.map((p) => p.id));
    const memo = new Map<string, string[]>();
    const blockers = (id: string, w: Way): string[] => {
      const key = `${id}|${wayKey(w)}`;
      const had = memo.get(key);
      if (had) return had;
      const u = boxes.get(id)!;
      const out = units.filter((v) => v !== u && u.parts.some((p) => v.parts.some((q) => stops(p, q, w)))).map((v) => v.id);
      memo.set(key, out);
      return out;
    };
    const unitWith = new Map(units.flatMap((u) => u.parts.map((p) => [p.id, u.id] as const)));
    const near = new Map<string, { to: string; glued: boolean }[]>();
    for (const j of joints) {
      const [a, b] = [unitWith.get(j.host), unitWith.get(j.guest)];
      if (!a || !b || a === b) continue;
      const glued = takesGlue(pairs.get(pairKey(j.host, j.guest)));
      near.set(a, [...(near.get(a) ?? []), { to: b, glued }]);
      near.set(b, [...(near.get(b) ?? []), { to: a, glued }]);
    }
    const joinedTo = (id: string) => near.get(id) ?? [];
    const problemIs = (problem: string) => builds.push({ name, make: 1, parts, steps: [], problem, key: key(problem) });
    const key = (rest: unknown) => JSON.stringify([name, units.flatMap((u) => u.parts.map((p) => p.source)).sort(), rest]);

    // What goes in once everything fixed is up. A shelf with no joint that can't come out again counts as fixed.
    const held = (u: Unit) => {
      const ids = new Set(u.parts.map((p) => p.id));
      return (
        u.parts.some(isRunner) ||
        joints.some((j) => ids.has(j.host) !== ids.has(j.guest) && !ridden.has(`${j.host}|${j.guest}`) && unitWith.has(j.host) && unitWith.has(j.guest)) ||
        d.hardware.some((h) => !RESTS_ON.test(`${h.kind} ${h.name}`.replace(/_/g, " ")) && h.connects.some((id) => ids.has(id)) && h.connects.some((id) => !ids.has(id) && unitWith.has(id)))
      );
    };
    const opening = sorted ? [] : units.filter((u) => u.opens);
    let loose = sorted ? [] : units.filter((u) => !u.opens && !held(u));
    let fixed = units.filter((u) => !opening.includes(u) && !loose.includes(u));
    if (!fixed.length) {
      const base = (loose.length ? loose : opening).reduce((a, b) => (volume(b.nominal) > volume(a.nominal) + 0.01 ? b : a));
      fixed = [base];
      loose = loose.filter((u) => u !== base);
    }
    /** Takes these off one at a time, each clear of everything left. Put back the other way round, nothing is in the way. */
    const takeOff = (these: Unit[], rest: Unit[]) => {
      const left = these.toSorted((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : middle(b.nominal, 1) - middle(a.nominal, 1) || middle(b.nominal, 0) - middle(a.nominal, 0)));
      const off: { unit: Unit; way: Way }[] = [];
      for (let went = true; went; ) {
        went = false;
        for (const u of left) {
          const by = u.opens?.on ? undefined : u.opens?.slide_mm;
          const there = new Set([...rest, ...left].filter((v) => v !== u).map((v) => v.id));
          const way = INTO.find((w) => (!by || by[AXIS_INDEX[w.axis]]! * w.sign > 0) && !blockers(u.id, w).some((id) => there.has(id)));
          if (!way) continue;
          off.push({ unit: u, way });
          left.splice(left.indexOf(u), 1);
          went = true;
          break;
        }
      }
      return { off, stuck: left };
    };
    const resting = takeOff(loose, fixed);
    fixed.push(...resting.stuck);
    const shelves = resting.off.map((x) => x.unit);
    const [drawers, doors] = [opening.filter((u) => u.opens!.kind === "drawer" && !fixed.includes(u)), opening.filter((u) => u.opens!.kind === "door" && !fixed.includes(u))];
    const doorsOff = takeOff(doors, [...fixed, ...shelves, ...drawers]);
    const drawersOff = takeOff(drawers, [...fixed, ...shelves]);
    const stuck = [...drawersOff.stuck, ...doorsOff.stuck];
    if (stuck.length) {
      const inWay = new Set(
        stuck.flatMap((u) => {
          const by = u.opens?.on ? undefined : u.opens?.slide_mm;
          return INTO.filter((w) => (by ? by[AXIS_INDEX[w.axis]]! * w.sign > 0 : w.axis === "z" && w.sign > 0)).flatMap((w) => blockers(u.id, w)).map((id) => boxes.get(id)!.name);
        }),
      );
      const names = [...new Set(stuck.map((u) => u.name))];
      problemIs(`No safe order was found for this. ${listed(names)} can't go in once the rest is together${inWay.size ? `, since ${listed([...inWay])} ${inWay.size > 1 ? "are" : "is"} in the way` : ""}. Check what's in front of ${stuck.length > 1 ? "them" : "it"} before you glue anything.`);
      return;
    }
    const later = [...resting.off.toReversed(), ...drawersOff.off.toReversed(), ...doorsOff.off.toReversed()];

    const solo = fixed.filter((u) => !u.built);
    const plans = (solo.length ? solo : fixed)
      .toSorted((a, b) => volume(b.nominal) - volume(a.nominal))
      .slice(0, STARTS)
      .map((u) => planLevel(fixed.map((x) => x.id), boxes, blockers, u.id));
    /** The moves back in order. Any order within a round is safe, since each part there is clear of all the rest, so those that join what's in already go first, glued ones before screwed ones. */
    const backIn = (l: Level) => {
      const inside = [l.root];
      const out: { move: Level["moves"][number]; joined: boolean }[] = [];
      const left = [...l.moves];
      const at = (m: Level["moves"][number]) => hull(m.set.map((id) => boxes.get(id)!.nominal));
      while (left.length) {
        const round = Math.max(...left.map((m) => m.round));
        const rank = (m: Level["moves"][number]) => {
          const held = m.set.flatMap((id) => joinedTo(id).filter((x) => inside.includes(x.to)));
          return [held.length ? 0 : 1, held.some((x) => x.glued) ? 0 : 1, middle(at(m), 1), middle(at(m), 0)];
        };
        const next = left
          .filter((m) => m.round === round)
          .map((m) => ({ m, r: rank(m) }))
          .reduce((a, b) => {
            const k = a.r.findIndex((v, i) => Math.abs(v - b.r[i]!) > 1e-6);
            return k >= 0 && b.r[k]! < a.r[k]! ? b : a;
          });
        left.splice(left.indexOf(next.m), 1);
        inside.push(...next.m.set);
        out.push({ move: next.m, joined: next.r[0] === 0 });
      }
      return out;
    };
    const score = (l: Level) => [allLocked(l), allMoves(l), backIn(l).filter((x) => !x.joined).length, Math.round(middle(boxes.get(l.root)!.nominal, 1)), -volume(boxes.get(l.root)!.nominal)];
    const plan = plans.reduce((a, b) => {
      const [x, y] = [score(a), score(b)];
      const k = x.findIndex((v, i) => Math.abs(v - y[i]!) > 1e-6);
      return k >= 0 && y[k]! < x[k]! ? b : a;
    });
    if (plan.locked.length) {
      const held = [...new Set(plan.locked.flat().flatMap((id) => boxes.get(id)!.name))];
      problemIs(`No safe order was found for this. ${listed(held)} hold or block each other, so none of them can go in last in a straight line. Try it dry, and check these joints, before you glue anything.`);
      return;
    }
    // A set that has to go in as one is a build of its own first.
    const whole = new Map<string, Unit>();
    for (const m of plan.moves) {
      if (m.set.length < 2) continue;
      const inner = m.set.map((id) => boxes.get(id)!);
      const u: Unit = { ...unitOf(inner.flatMap((x) => x.parts), false), built: true, name: `Group ${String.fromCharCode(65 + groups++)}` };
      whole.set(m.set.join(), u);
      build(inner, `${u.name}: ${unitOf(inner.flatMap((x) => x.parts), false).name}`, true);
    }
    const first = boxes.get(plan.root)!;
    const placed = new Set(first.parts.map((p) => p.id));
    const marking = markSlides(units.filter((u) => !(u.built && u.parts.length > 1)).flatMap((u) => u.parts).filter((p) => !plan.moves.some((m) => m.set.length > 1 && m.set.some((id) => boxes.get(id)!.parts.includes(p)))), units);
    const steps: Omit<AssemblyStep, "n">[] = [...(marking ? [marking] : []), { text: `Start with ${first.name}.`, how: [], parts: [...placed] }];
    const kinds: string[] = steps.map(() => "");
    const order = [
      ...backIn(plan).map(({ move: m }) => ({ way: m.way, round: m.round, unit: m.set.length > 1 ? whole.get(m.set.join())! : boxes.get(m.set[0]!)! })),
      ...later.map((x) => ({ ...x, round: 0 })),
    ];
    let slides = false;
    for (const { unit: u, way, round } of order) {
      if (!slides && u.opens?.kind === "drawer" && d.hardware.some((h) => h.kind === "drawer_slide" && h.connects.some((id) => u.parts.some((p) => p.id === id)))) {
        slides = true;
        steps.push({ text: "Fix the drawer slides to the sides and to the drawers.", how: [slidePlaces?.parts.length ? "See the slide positions sheet." : "Follow the maker's sheet."], parts: [] });
        kinds.push("");
      }
      const how = howTo(u.parts, placed);
      if (!how.length) how.push(...heldBy(u, placed));
      for (const p of u.parts) placed.add(p.id);
      // Copies that go in the same way share a step.
      const kind = JSON.stringify([round, wayKey(way), u.name, u.parts.map((p) => p.source).sort(), how]);
      const last = steps[steps.length - 1]!;
      const from = u.opens?.kind === "door" ? "" : `, ${fromSide(way)}`;
      if (kinds[kinds.length - 1] === kind) {
        last.parts.push(...u.parts.map((p) => p.id));
        const n = last.parts.length / u.parts.length;
        last.text = `Add ${u.name} × ${n}${from}.`;
        last.how = [...(how.length ? [`Each: ${how[0]![0]!.toLowerCase()}${how[0]!.slice(1)}`] : []), ...how.slice(1)];
        continue;
      }
      steps.push({ text: `Add ${u.name}${from}.`, how, parts: u.parts.map((p) => p.id) });
      kinds.push(kind);
    }
    // Holes that wait for the glue, in the build that makes the part's last joint.
    const joinedIn = (p: DerivedPart, among: DerivedPart[]) =>
      d.joints
        .flatMap((j) => (j.host === p.id ? [j.guest] : j.guest === p.id ? [j.host] : []))
        .every((id) => among.some((q) => q.id === id) || (d.byId.get(id)?.broken ?? true));
    const here = units.flatMap((u) => u.parts);
    const due = units.flatMap((u) => u.parts.filter((p) => p.profile?.recesses?.some((r) => r.after_glue) && joinedIn(p, here) && !(u.parts.length > 1 && joinedIn(p, u.parts))));
    const last = [...new Set(due.map(nameOf))];
    if (last.length) steps.push({ text: `Once the glue is dry, drill ${listed(last)}.`, how: [`${last.length > 1 ? "Their sheets say" : "Its sheet says"} which holes wait for the glue.`], parts: [] });
    builds.push({ name, make: 1, parts, steps: steps.map((s) => ({ n: 0, ...s })), key: key(steps.map((s) => [s.text, s.how])) });
  };

  const itemOf = (ps: DerivedPart[]) => opensOf(ps.find((p) => opensOf(p.id))?.id ?? "");
  /** One set's units: its parts, and whatever rides on it, such as a tray in a drawer, built first. */
  const unitsOf = (ps: DerivedPart[]): Unit[] => {
    const item = itemOf(ps);
    const on = item ? together.filter((o) => o !== ps && itemOf(o)?.on === item.id) : [];
    return [...ps.map((p) => ({ ...unitOf([p], false), name: nameOf(p) })), ...on.map(make)];
  };
  const make = (ps: DerivedPart[]): Unit => {
    const inner = unitsOf(ps);
    const u = { ...unitOf(ps, true), ...(inner.length > ps.length ? { parts: inner.flatMap((x) => x.parts), nominal: hull(inner.map((x) => x.nominal)), box: hull(inner.map((x) => x.box)) } : {}) };
    if (inner.length > 1) build(inner, u.name);
    return u;
  };
  const units: Unit[] = [];
  for (const ps of together) {
    if (ps === main) units.push(...unitsOf(ps));
    else if (itemOf(ps)?.on) continue;
    else units.push(...(ps.length > 1 || itemOf(ps) ? [make(ps)] : unitsOf(ps)));
  }
  if (units.length > 1) build(units, design.name);

  // The same build made more than once is told once.
  const same = new Map<string, AssemblyBuild>();
  for (const { key, ...b } of builds) {
    const had = same.get(key);
    if (had) {
      had.make++;
      had.parts.push(...b.parts);
      b.steps.forEach((s, i) => had.steps[i]!.parts.push(...s.parts));
    } else same.set(key, b);
  }
  let n = 0;
  for (const b of same.values()) for (const s of b.steps) s.n = ++n;
  return { builds: [...same.values()], left_out: d.parts.filter((p) => p.broken && !p.decor).map((p) => p.id) };
}
