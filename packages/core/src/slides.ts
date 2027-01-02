// Whether a bought drawer slide suits the drawer and the cabinet it joins.
//
// It reads only what the design records: the slide's figures and the sides
// it connects. The maker's own drawer length or cabinet depth settles it
// when the spec gives one. Without one, the slide's length is held to the
// depth of the drawer box and of the cabinet side. Anything it can't be
// sure of passes in silence, since a false alarm here would hold back a
// good design.

import { AXIS_INDEX, type Box, type DeriveIssue, type DeriveResult, type DerivedHardware, type DerivedPart } from "./derive.js";
import { fmt } from "./expr.js";
import { whatOpens } from "./open.js";
import { AXES, type Axis } from "./types.js";

/**
 * How much longer than the drawer box a slide can be before it's flagged.
 * Blum's metric undermount runners are named 10 mm longer than their box.
 */
export const SLIDE_PAST_BOX_MM = 15;
/** How far a drawer can be from the maker's own figure. */
const MAKER_TOLERANCE_MM = 3;
const TOUCH = 0.5;
const ROUNDING = 1;

const at = (a: Axis) => AXIS_INDEX[a];
const span = (b: Box, a: Axis) => b.max[at(a)]! - b.min[at(a)]!;
const mid = (b: Box, a: Axis) => b.max[at(a)]! + b.min[at(a)]!;
const shared = (a: Box, b: Box, x: Axis) => Math.min(a.max[at(x)]!, b.max[at(x)]!) - Math.max(a.min[at(x)]!, b.min[at(x)]!);

/** A size above 0 in mm, written as a number or as "450 mm". Null when it's anything else, such as a formula in words. */
function figure(v: number | string | undefined): number | null {
  const n = typeof v === "string" ? (/^\s*\d+(\.\d+)?\s*(mm)?\s*$/i.test(v) ? parseFloat(v) : NaN) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The names a spec gives the drawer's own length by. A longer name, such as drawer_bottom_recess_depth_mm, is some other size. */
const DRAWER_LENGTH = /^(?:(min|max)_)?(?:drawer|box|drawer_box)_(?:length|depth)(?:_(min|max))?_mm$/;
/** The names it gives the least cabinet depth by. One for an inset front, or a most, says something else. */
const CABINET_DEPTH = /^(?:min_)?(?:inside_|internal_)?(?:cabinet|carcass)_(?:inside_|internal_)?depth(?:_min)?_mm$/;

/** What the maker says a size has to be. Said with no figure, it gives one the check can't read. */
interface MakerSays {
  said: boolean;
  least?: number;
  most?: number;
  /** One length and no range, so the drawer is made to it. */
  exact?: number;
}

function makerSays(spec: DerivedHardware["spec"], names: RegExp): MakerSays {
  const out: MakerSays = { said: false };
  for (const [name, v] of Object.entries(spec)) {
    const m = names.exec(name);
    if (!m) continue;
    out.said = true;
    const n = figure(v);
    if (n === null) continue;
    const end = m[1] ?? m[2];
    if (end === "min") out.least = n;
    else if (end === "max") out.most = n;
    else out.exact = n;
  }
  return out;
}

/** The way a slide runs: along its model, or front to back when it has none. */
export function runOf(h: DerivedHardware): Axis {
  let best: { axis: Axis; mm: number } = { axis: "z", mm: 0 };
  for (const b of h.boxes) for (const axis of AXES) if (span(b, axis) > best.mm + ROUNDING) best = { axis, mm: span(b, axis) };
  return best.axis;
}

/** Whether a slide can screw to a part's side: a board standing on edge along the way the slide runs. */
export const standsAlong = (p: DerivedPart, axis: Axis): boolean => p.thickness_axis !== "y" && p.thickness_axis !== axis;

/** How far a side and the parts that carry on from it reach along an axis. */
function reach(side: DerivedPart, others: DerivedPart[], axis: Axis): number {
  const all = [side, ...others].map((p) => p.box);
  return Math.max(...all.map((b) => b.max[at(axis)]!)) - Math.min(...all.map((b) => b.min[at(axis)]!));
}

const wordsOf = (p: DerivedPart) => new Set([p.id, p.name, ...p.tags].join(" ").toLowerCase().split(/[^a-z]+/).map((w) => w.replace(/s$/, "")));
const INSIDE_A_DRAWER = ["divider", "partition", "spacer", "packer"];

/** Each slide that can't suit the drawer or the cabinet side it joins, in words that say what to change. */
export function slideChecks(d: DeriveResult): DeriveIssue[] {
  const slides = d.hardware.filter((h) => h.kind === "drawer_slide" && Object.keys(h.spec).length > 0);
  if (!slides.length) return [];
  const real = d.parts.filter((p) => !p.broken && !p.unverified && !p.decor);
  const byId = new Map(real.map((p) => [p.id, p]));
  const opens = whatOpens(d);
  const moves = new Set(opens.flatMap((o) => o.parts));
  const drawerOf = new Map(opens.filter((o) => o.kind === "drawer").flatMap((o) => o.parts.map((id) => [id, o.parts] as const)));

  /** Whether a part is one of its drawer's outer two, so a divider never counts as a side. */
  const outer = (p: DerivedPart) => {
    const across = p.thickness_axis;
    const beside = drawerOf.get(p.id)!.flatMap((id) => byId.get(id) ?? []).filter((q) => q.thickness_axis === across).map((q) => mid(q.box, across));
    const own = mid(p.box, across);
    return own <= Math.min(...beside) + ROUNDING || own >= Math.max(...beside) - ROUNDING;
  };
  const isDrawerSide = (p: DerivedPart, known: boolean) => {
    const words = wordsOf(p);
    if (INSIDE_A_DRAWER.some((w) => words.has(w))) return false;
    return known ? drawerOf.has(p.id) && outer(p) : words.has("drawer") && words.has("side");
  };
  const joinedTo = (p: DerivedPart) => d.joints.flatMap((j) => (j.host === p.id ? (byId.get(j.guest) ?? []) : j.guest === p.id ? (byId.get(j.host) ?? []) : []));

  /**
   * The parts that can make a drawer box deeper than its side: what's joined
   * to it, since a front and back can run past the sides. Until both ends
   * are joined, any board that touches it across the end counts too.
   */
  const boxWith = (p: DerivedPart, axis: Axis) => {
    const joined = joinedTo(p);
    if (joined.filter((q) => q.thickness_axis === axis).length >= 2) return joined;
    return [...joined, ...real.filter((q) => q !== p && q.thickness_axis === axis && AXES.every((a) => shared(p.box, q.box, a) > -TOUCH))];
  };
  /** Packing beside a cabinet side, and a post or a frame in line with it, carry a slide too. */
  const cabinetWith = (p: DerivedPart, axis: Axis) =>
    real.filter((q) => {
      if (q === p || moves.has(q.id)) return false;
      if (AXES.every((a) => a === axis || shared(p.box, q.box, a) > ROUNDING)) return true;
      return q.thickness_axis === p.thickness_axis && AXES.every((a) => shared(p.box, q.box, a) > (a === p.thickness_axis ? -TOUCH : ROUNDING));
    });

  const out: DeriveIssue[] = [];
  for (const h of slides) {
    const axis = runOf(h);
    const ends = [...new Set(h.connects)].flatMap((id) => byId.get(id) ?? []);
    // A slide screws to a board standing on edge along its run. What else it's recorded against, such as a bottom, gives it no length.
    const sides = ends.filter((p) => standsAlong(p, axis));
    const known = ends.some((p) => drawerOf.has(p.id));
    const length = figure(h.spec.length_mm) ?? figure(h.spec.nominal_length_mm);
    const name = `${h.name} (${h.id})`;
    const flag = (message: string, part: string) => out.push({ severity: "warning", code: "slide_misfit", message, parts: [part], names: [h.name], of: h.id });
    const shortest = (ps: DerivedPart[], others: (p: DerivedPart, axis: Axis) => DerivedPart[]) =>
      ps.map((p) => ({ p, mm: reach(p, others(p, axis), axis) })).sort((x, y) => x.mm - y.mm)[0];

    const box = shortest(sides.filter((p) => isDrawerSide(p, known)), boxWith);
    if (!box) continue;
    const maker = makerSays(h.spec, DRAWER_LENGTH);
    const is = (mm: number) => `but the drawer box at ${box.p.id} is ${fmt(mm)} mm deep`;
    const least = maker.least ?? maker.exact;
    const most = maker.most ?? maker.exact;
    // A front can count towards the box or not, so the box is too long only when its side alone is.
    const sideOnly = span(box.p.nominal, axis);
    if (least !== undefined && box.mm < least - MAKER_TOLERANCE_MM) {
      flag(`${name} takes a drawer ${maker.exact === least ? "" : "at least "}${fmt(least)} mm long by the maker's figures, ${is(box.mm)}. Use a shorter slide or a deeper drawer`, box.p.id);
    } else if (most !== undefined && sideOnly > most + MAKER_TOLERANCE_MM) {
      flag(`${name} takes a drawer ${maker.exact === most ? "" : "up to "}${fmt(most)} mm long by the maker's figures, ${is(sideOnly)}. Use a longer slide or a shallower drawer`, box.p.id);
    } else if (!maker.said && length !== null && length > box.mm + SLIDE_PAST_BOX_MM) {
      flag(`${name} is ${fmt(length)} mm long, ${is(box.mm)}. Use a shorter slide or a deeper drawer. If the maker gives a drawer length for it, record that in its spec as drawer_length_mm`, box.p.id);
    }

    // The cabinet's side is one that stays put, stands taller than the drawer's and isn't called part of a drawer. Short of that, it could be a loose side of the box.
    const cabinetSides = known ? sides.filter((p) => !moves.has(p.id) && !wordsOf(p).has("drawer") && span(p.box, "y") > span(box.p.box, "y") + ROUNDING) : [];
    const cabinet = shortest(cabinetSides, cabinetWith);
    if (!cabinet) continue;
    const needs = makerSays(h.spec, CABINET_DEPTH);
    const deep = `but the cabinet is ${fmt(cabinet.mm)} mm deep at ${cabinet.p.id}`;
    if (needs.exact !== undefined && cabinet.mm < needs.exact - ROUNDING) flag(`${name} needs a cabinet at least ${fmt(needs.exact)} mm deep by the maker's figures, ${deep}. Use a shorter slide or a deeper cabinet`, cabinet.p.id);
    else if (!needs.said && length !== null && length > cabinet.mm + ROUNDING) flag(`${name} is ${fmt(length)} mm long, ${deep}. Use a shorter slide or a deeper cabinet`, cabinet.p.id);
  }
  return out;
}
