// What to cut and drill before the glue goes on, and what waits.
//
// The work falls into three. The fixed parts are cut, slotted and drilled
// while they're flat, since a drill or a joiner rarely fits once a cabinet
// stands. A drawer, a door or a loose shelf goes in an opening, so it waits
// until the fixed parts are together dry and the opening has been measured.
// A hole marked after_glue waits for the glue, such as one that runs through
// a joint and would break out before it.

import { looseParts } from "./assembly.js";
import type { CutList, CutRow } from "./cutlist.js";
import type { DeriveResult, DerivedPart } from "./derive.js";
import { fmt } from "./expr.js";
import { whatOpens } from "./open.js";
import type { SolvedRecess } from "./recess.js";
import { slidePositions } from "./slidePositions.js";

export interface StageRow {
  /** Its row on the cut list. */
  row: number;
  name: string;
  /** How many of that row are in this stage. */
  qty: number;
  parts: string[];
  /** What to cut and drill, such as "6 Domino mortises". */
  jobs: string[];
}

export interface Stages {
  /** The fixed parts, done while they're flat. */
  flat: StageRow[];
  /** The parts that go in an opening, cut once it's been measured. */
  measured: StageRow[];
  /** Holes that wait for the glue to dry. */
  glued: StageRow[];
}

/** Round recesses up to this across are holes to drill. A wider one, such as a hinge cup, keeps its own name. */
export const DRILLED_MM = 15;
export const isDrilled = (r: SolvedRecess): boolean => !!r.circle && r.circle.diameter_mm <= DRILLED_MM;

/** A note on one line, with nothing a page can't print. */
const plainNote = (note: string | undefined) => (note ?? "").replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF]/gu, " ").replace(/\s+/g, " ").trim();

/** A cut's note as one sentence, or nothing. */
export function noteSentence(note: string | undefined): string {
  const t = plainNote(note);
  if (!t) return "";
  const cut = t.length > 160 ? `${t.slice(0, 159).trimEnd()}…` : t;
  return `${cut[0]!.toUpperCase()}${cut.slice(1)}${/[.!?…]$/.test(cut) ? "" : "."}`;
}

const round = (n: number) => fmt(Math.round(n * 10) / 10);
/** A list split into groups with the same key, in the order each first comes. */
export function groupsOf<T>(list: readonly T[], key: (item: T) => string): T[][] {
  const out = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    const had = out.get(k);
    if (had) had.push(item);
    else out.set(k, [item]);
  }
  return [...out.values()];
}

/** A part's cuts and holes in a few words each. Its sheet has the sizes. */
function jobsOf(p: DerivedPart, slideHoles: number): string[] {
  const counts = new Map<string, number>();
  const add = (k: string, n = 1) => counts.set(k, (counts.get(k) ?? 0) + n);
  for (const m of p.machining) add(m.label.replace(/^domino/, "Domino"), /holes$/.test(m.label) ? Math.max(1, m.count ?? 1) : 1);
  for (const c of p.profile?.cuts ?? []) if (c.kind !== "recess") add(c.kind);
  for (const r of p.profile?.recesses ?? []) {
    if (r.after_glue) continue;
    const size = r.circle ? `Ø${round(r.circle.diameter_mm)} ` : "";
    const why = plainNote(r.note).replace(/\.$/, "");
    add(`${size}${isDrilled(r) ? "hole" : "recess"}|${round(r.depth_mm)} deep${why && why.length <= 60 ? `, ${why}` : ""}`);
  }
  if (slideHoles) add("screw holes for the drawer slides", slideHoles);
  return [...counts].map(([k, n]) => {
    const [what, more] = k.split(/\|(.*)/s) as [string, string | undefined];
    const many = n === 1 ? what.replace(/holes\b/, "hole") : /holes\b/.test(what) ? what : `${what}${/(s|ch)$/.test(what) ? "es" : "s"}`;
    return `${n} ${many}${more ? `, ${more}` : ""}`;
  });
}

/** What to do before the glue and after it. Null when nothing is fixed together. */
export function workStages(d: DeriveResult, list: CutList): Stages | null {
  if (!d.joints.length) return null;
  const waits = new Set([...whatOpens(d).flatMap((o) => o.parts), ...looseParts(d)]);
  const slides = slidePositions(d);
  const holes = new Map<string, number>();
  for (const s of slides?.parts ?? []) for (const x of s.places) holes.set(s.part, (holes.get(s.part) ?? 0) + (x.holes?.back_mm.length ?? 0));
  const rowOf = (row: CutRow, parts: string[], jobs: (p: DerivedPart) => string[]): StageRow[] => {
    // Parts on one row can have different holes to drill, so each set has its own line.
    const sets = new Map<string, StageRow>();
    for (const id of parts) {
      const did = jobs(d.byId.get(id)!);
      const had = sets.get(JSON.stringify(did));
      if (had) {
        had.parts.push(id);
        had.qty++;
      } else sets.set(JSON.stringify(did), { row: row.row, name: row.name, qty: 1, parts: [id], jobs: did });
    }
    return [...sets.values()];
  };
  const late = (p: DerivedPart) => (p.profile?.recesses ?? []).filter((r) => r.after_glue);
  const stage = (keep: (id: string) => boolean) =>
    list.rows.flatMap((row) => {
      const parts = row.parts.filter((id) => d.byId.has(id) && keep(id));
      return parts.length ? rowOf(row, parts, (p) => jobsOf(p, holes.get(p.id) ?? 0)) : [];
    });
  const flat = stage((id) => !waits.has(id));
  if (!flat.length) return null;
  return {
    flat,
    measured: stage((id) => waits.has(id)),
    glued: list.rows.flatMap((row) => {
      const parts = row.parts.filter((id) => d.byId.has(id) && late(d.byId.get(id)!).length);
      return parts.length
        ? rowOf(row, parts, (p) => groupsOf(late(p), (r) => JSON.stringify([r.circle?.diameter_mm, isDrilled(r), r.depth_mm, r.note])).map((all) => {
            const r = all[0]!;
            const what = isDrilled(r) ? "hole" : all.length > 1 ? "recesse" : "recess";
            return `${all.length} ${r.circle ? `Ø${round(r.circle.diameter_mm)} ` : ""}${what}${all.length > 1 ? "s" : ""}, ${round(r.depth_mm)} deep. ${noteSentence(r.note)}`.trim();
          }))
        : [];
    }),
  };
}
