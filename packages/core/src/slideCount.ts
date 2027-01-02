// How many drawers the bought slides carry, and whether the quantity listed
// suits them. A design records slides in more than one honest way: an item
// for each side, one item counted in pairs, or one counted in single runners.
// So a count is only ever held against both readings, pairs and singles, and
// is wrong when it's neither.
//
// The drawers are the ones whatOpens finds. When the design doesn't say enough
// to be sure of them, there's no count, no note and no warning: a wrong
// warning on a good design costs more than a missed one.

import type { DerivedHardware, DerivedJoint, DerivedPart, DeriveIssue } from "./derive.js";
import { AXIS_INDEX } from "./derive.js";
import { fmt } from "./expr.js";
import { whatOpens, type Openable } from "./open.js";
import { AXES } from "./types.js";

interface SlideDesign {
  parts: readonly DerivedPart[];
  joints: readonly DerivedJoint[];
  hardware: readonly DerivedHardware[];
}

/** A hardware item's spec in words, as the hardware list gives it. */
export const specText = (h: Pick<DerivedHardware, "spec">): string =>
  Object.entries(h.spec)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");

/** What puts two hardware items on one row of the hardware list. */
export const hardwareKey = (h: Pick<DerivedHardware, "kind" | "name" | "spec">): string => `${h.kind}|${h.name}|${specText(h)}`;

/** Slides counted together: they share a drawer, an item or a row of the list. */
interface SlideCount {
  items: { h: DerivedHardware; drawers: string[] }[];
  /** The front's part id of each drawer they carry. */
  drawers: string[];
  /** The quantity the hardware list comes to. */
  total: number;
  /** Runners a drawer takes: two, or one in the centre. */
  per: 1 | 2;
  /** What the total counts, or null when it suits neither. */
  reads: "pairs" | "singles" | null;
}

/** A drawer box is wider than this. Anything thinner is one side of a drawer that isn't joined up yet. */
const THIN_MM = 45;
const plain = (s: string) => s.replace(/[_-]+/g, " ");
/** A pack holds more than its quantity says, and a clip or a bracket isn't a slide. */
const UNSURE = /\b(packs?|packets?|cartons?|bulk|(box|bag|kit|set)s? of|\d+ ?(pairs|prs?|pcs|pieces)|clips?|brackets?|locks?|locking|spacers?|dampers?|screws?|catch(es)?)\b/i;
const DRAWER_WORD = /\b(drawers?|trays?)\b/i;
const SAYS_PAIR = /\b(pairs?|set)\b/i;
const SAYS_SINGLE = /\b(left|right|single|(per|each|one) side)\b/i;

function centred(h: DerivedHardware): boolean {
  const mount = /\bcent(re|er) ?(mount|guide|slide|runner)/i;
  return mount.test(plain(h.name)) || Object.entries(h.spec).some(([k, v]) => mount.test(plain(String(v))) || (/^(mount(ing)?|position)(_(type|style|position))?$/i.test(k) && /^cent(re|er)(d|ed)?$/i.test(String(v).trim())));
}

/** Links that join keys into sets. */
function sets() {
  const up = new Map<string, string>();
  const find = (k: string): string => {
    const next = up.get(k) ?? k;
    return next === k ? k : find(next);
  };
  return { find, join: (a: string, b: string) => void up.set(find(a), find(b)) };
}

/** The drawers a slide carries. Between a drawer and the tray in it, a slide carries the tray. */
export function carriedBy(h: Pick<DerivedHardware, "connects">, drawers: readonly Openable[]): Openable[] {
  const touched = drawers.filter((o) => h.connects.some((id) => o.parts.includes(id)));
  const fixed = h.connects.some((id) => !drawers.some((o) => o.parts.includes(id)));
  return touched.filter((o) => fixed || !touched.some((t) => t.on === o.id));
}

/** The slides of a design, counted against the drawers they carry. Empty when it can't be worked out. */
function slideCounts(d: SlideDesign): SlideCount[] {
  const slides = d.hardware.filter((h) => h.kind === "drawer_slide");
  if (!slides.length) return [];
  const live = new Map(d.parts.filter((p) => !p.broken).map((p) => [p.id, p]));
  const drawers = whatOpens(d).filter((o) => o.kind === "drawer");
  const drawerOf = new Map(drawers.flatMap((o) => o.parts.map((id): [string, Openable] => [id, o])));

  const items: SlideCount["items"] = [];
  const carriers = new Set<string>();
  const carcass = new Set<string>();
  for (const h of slides) {
    if (!Number.isInteger(h.qty) || h.qty < 1 || h.connects.some((id) => !live.has(id))) return [];
    if (UNSURE.test(plain(h.name)) || Object.entries(h.spec).some(([k, v]) => /\b(packs?|packets?|cartons?|bulk)\b/i.test(plain(`${k} ${v}`)))) return [];
    const fixed = h.connects.filter((id) => !drawerOf.has(id));
    for (const id of fixed) carcass.add(id);
    const carried = carriedBy(h, drawers);
    if (!carried.length) return [];
    for (const o of carried) carriers.add(o.id);
    items.push({ h, drawers: carried.map((o) => o.id) });
  }

  // A drawer side that isn't joined to the rest of its box would count as a drawer of its own.
  for (const o of drawers) {
    if (!carriers.has(o.id) || !o.slide_mm) continue;
    const across = o.slide_mm[AXIS_INDEX.x] ? "z" : "x";
    const i = AXIS_INDEX[across];
    const boxes = o.parts.map((id) => live.get(id)!.nominal);
    if (Math.max(...boxes.map((b) => b.max[i])) - Math.min(...boxes.map((b) => b.min[i])) <= THIN_MM) return [];
  }

  // So would one drawer stand for several, when the others aren't on any slide yet.
  const joined = sets();
  for (const j of d.joints) joined.join(j.host, j.guest);
  const fixedTo = new Set([...carcass].map(joined.find));
  for (const p of live.values()) {
    if (p.decor || drawerOf.has(p.id) || carcass.has(p.id) || fixedTo.has(joined.find(p.id))) continue;
    if ([p.id, p.name, ...p.tags].some((s) => DRAWER_WORD.test(plain(s)))) return [];
  }

  const together = sets();
  for (const { h, drawers: on } of items) for (const k of [`item ${h.source}`, ...on.map((id) => `drawer ${id}`)]) together.join(`row ${hardwareKey(h)}`, k);
  const groups = new Map<string, SlideCount["items"]>();
  for (const it of items) {
    const k = together.find(`row ${hardwareKey(it.h)}`);
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  return [...groups.values()].flatMap((mine): SlideCount[] => {
    const centre = mine.filter((i) => centred(i.h)).length;
    if (centre && centre < mine.length) return [];
    const per = centre ? 1 : 2;
    const on = [...new Set(mine.flatMap((i) => i.drawers))];
    const total = mine.reduce((t, i) => t + i.h.qty, 0);
    const reads = total === on.length * per ? "singles" : total === on.length ? "pairs" : null;
    return [{ items: mine, drawers: on, total, per, reads }];
  });
}

const count = (n: number, noun: string) => `${fmt(n)} ${noun}${n === 1 ? "" : "s"}`;

/**
 * What each row of slides on the hardware list comes to, by hardwareKey, such
 * as "3 pairs (6 runners), for 3 drawers". Every list that shows hardware says
 * this. When the quantity doesn't suit, or the name says it counts something
 * else, it says what the drawers need.
 */
export function slideNotes(d: SlideDesign): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of slideCounts(d)) {
    const rows = new Map<string, SlideCount["items"]>();
    for (const i of c.items) rows.set(hardwareKey(i.h), [...(rows.get(hardwareKey(i.h)) ?? []), i]);
    const n = c.drawers.length;
    const names = c.items.map((i) => i.h.name);
    const odds = c.per === 2 && (c.reads === "singles" ? names.some((s) => SAYS_PAIR.test(s)) : names.some((s) => SAYS_SINGLE.test(s)));
    for (const [key, mine] of rows) {
      const qty = mine.reduce((t, i) => t + i.h.qty, 0);
      const on = new Set(mine.flatMap((i) => i.drawers)).size;
      if (!c.reads || odds) {
        const need = c.per === 1 ? count(n, "runner") : `${count(n, "pair")} (${count(2 * n, "runner")})`;
        out.set(key, `${count(n, "drawer")} ${n === 1 ? "needs" : "need"} ${need}${rows.size > 1 ? " in all" : ""}`);
      } else if (c.reads === "pairs") {
        if (qty === on) out.set(key, `${count(qty, "pair")} (${count(2 * qty, "runner")}), for ${count(on, "drawer")}`);
      } else if (qty === on * c.per) {
        out.set(key, `${count(qty, "runner")}${c.per === 2 ? ` (${count(on, "pair")})` : ""}, for ${count(on, "drawer")}`);
      } else if (qty === on && on > 1) {
        // A row of one runner for one drawer says all there is already.
        out.set(key, `${count(qty, "runner")}, 1 for each of ${count(on, "drawer")}`);
      }
    }
  }
  return out;
}

/** A warning for slides whose quantity is neither the pairs nor the single runners their drawers take. */
export function slideCountChecks(d: SlideDesign): DeriveIssue[] {
  return slideCounts(d).flatMap((c): DeriveIssue[] => {
    if (c.reads) return [];
    const n = c.drawers.length;
    const sources = [...new Map(c.items.map((i) => [i.h.source, i.h])).values()];
    const named = sources.slice(0, 4).map((h) => `${h.name} (${h.source})`);
    if (sources.length > 4) named.push(`${sources.length - 4} more`);
    const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : named[0]!;
    const found = `The hardware list has ${fmt(c.total)} of ${who}, for ${count(n, "drawer")}.`;
    // An item that repeats with its drawer in an array has the quantity for one.
    const each = sources.length === 1 && c.items.length > 1 && c.items.length === n;
    const [pairs, singles] = each ? [1, 2] : [n, 2 * n];
    const set = sources.length > 1 ? "Make them come to" : each ? "It repeats with its drawer, so set its qty to" : "Set its qty to";
    const fix =
      c.per === 1
        ? `Each drawer takes one centre-mount slide. ${set} ${pairs}`
        : `That's neither ${count(n, "pair")} nor ${count(2 * n, "single runner")}. ${set} ${pairs} to count in pairs, or ${singles} to count single runners`;
    return [{ severity: "warning", code: "slide_count", message: `${found} ${fix}`, parts: c.drawers, names: sources.slice(0, 4).map((h) => h.name) }];
  });
}
