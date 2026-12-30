// Which surfaces of a piece you can see from outside with its doors and
// drawers shut, so a finish can go on all of them in one step.
//
// Points on each face look out along a spread of directions. A face counts
// when enough of its points can see past every other part. A slit as narrow
// as the gap round a drawer front counts as shut, so a drawer's inside stays
// out. The edges of a part you can see count too, unless they're against
// another part, since bare timber would show in the gap beside them.

import { AXIS_INDEX, type Box, type DerivedPart } from "./derive.js";
import { FinishError, finishOn, parseFade, parseFinishTarget, RAW } from "./finishes.js";
import { partPrism } from "./profile.js";
import { pointInRegion, type Loop, type Pt } from "./shape.js";
import { FACE_AXIS, FACE_IS_MAX, FACES, type Axis, type Design, type Face } from "./types.js";

/** Gaps up to twice this wide count as shut. */
const SLIT_MM = 2;
/** A face with less clear space than this in front of it is in a gap, not in view. */
const CLEAR_MM = 40;
/** Parts this close touch. */
const TOUCH_MM = 0.6;
/** How far in from a face's edge its outer points sit, so a narrow lip is noticed. */
const INSET_MM = 5;
/** Points along each side of a face, besides the two near its edges. */
const POINTS = 8;
/** How many of a point's directions have to see out for it to be in view. */
const SEES = 3;
/** The share of a face's points that have to be in view. */
const IN_VIEW = 0.05;
/** An edge with this share of it against other parts is covered. */
const COVERED = 0.5;

type V3 = [number, number, number];
type Seen = Pick<DerivedPart, "id" | "nominal" | "box" | "profile" | "thickness_axis" | "grain_axis" | "tags" | "broken" | "decor" | "unverified">;

/** Directions out of a face, as how far they lean and which way: straight out, then rings leaning further. */
const LOOKS: [number, number, number][] = [[1, 0, 0]];
for (const lean of [10, 25, 45, 62, 76]) {
  for (let k = 0; k < 8; k++) {
    const [a, b] = [(lean * Math.PI) / 180, ((k + (lean === 45 ? 0.5 : 0)) * Math.PI) / 4];
    LOOKS.push([Math.cos(a), Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b)]);
  }
}

interface Blocker {
  id: string;
  box: Box;
  /** Set on a part with cuts, so you can see through its openings. */
  shape?: { u: 0 | 1 | 2; v: 0 | 1 | 2; loops: Loop[] };
}

/** Where a line enters and leaves a box grown by `grow`, or null when it misses. */
function through(b: Box, from: V3, dir: V3, grow: number): [number, number] | null {
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    const [lo, hi] = [b.min[i]! - grow, b.max[i]! + grow];
    const d = dir[i]!;
    if (Math.abs(d) < 1e-9) {
      if (from[i]! <= lo || from[i]! >= hi) return null;
      continue;
    }
    const [t0, t1] = [(lo - from[i]!) / d, (hi - from[i]!) / d];
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
    if (near >= far) return null;
  }
  return [near, far];
}

/** Whether a part's wood is in the way of a line, within `reach` mm along it. */
function blocks(b: Blocker, from: V3, dir: V3, grow: number, reach = Infinity): boolean {
  const hit = through(b.box, from, dir, grow);
  if (!hit || hit[0] > reach) return false;
  if (!b.shape) return true;
  // The way through a part with openings is clear when it's all opening.
  const { u, v, loops } = b.shape;
  const end = Math.min(hit[1], reach);
  return [0.1, 0.5, 0.9].some((k) => {
    const t = hit[0] + (end - hit[0]) * k;
    return pointInRegion([from[u]! + dir[u]! * t, from[v]! + dir[v]! * t], loops);
  });
}

/** Places along one side of a face: near each edge, and evenly between. */
function along(lo: number, hi: number): number[] {
  const size = hi - lo;
  if (size <= INSET_MM * 4) return [(lo + hi) / 2];
  const n = Math.min(POINTS, Math.max(2, Math.round(size / 40)));
  return [lo + INSET_MM, ...Array.from({ length: n }, (_, i) => lo + (size * (i + 0.5)) / n), hi - INSET_MM];
}

/** What each list of parts showed, since a drag asks again and again about the same one. */
const known = new WeakMap<readonly Seen[], readonly string[]>();

/** Every exposed face, as "part.face", in the parts' order. */
export function exposedFaces(parts: readonly Seen[]): readonly string[] {
  const was = known.get(parts);
  if (was) return was;
  const found = findExposed(parts);
  known.set(parts, found);
  return found;
}

function findExposed(parts: readonly Seen[]): string[] {
  const real = parts.filter((p) => !p.broken && !p.decor);
  const blockers: Blocker[] = real.map((p) => {
    if (!p.profile) return { id: p.id, box: p.nominal };
    const s = partPrism(p as DerivedPart, "seen");
    return { id: p.id, box: p.nominal, shape: { u: AXIS_INDEX[s.u] as 0 | 1 | 2, v: AXIS_INDEX[s.v] as 0 | 1 | 2, loops: s.loops } };
  });
  const own = new Map(blockers.map((b) => [b.id, b]));
  // What stands on the floor hides its underside, unless the piece hangs on a wall.
  const hangs = real.some((p) => p.tags.includes("wall_mounted"));
  const floor = real.reduce((v, p) => Math.min(v, p.nominal.min[1]!), Infinity);
  const out: string[] = [];
  for (const p of real) {
    if (p.unverified) continue;
    const others = blockers.filter((b) => b.id !== p.id);
    const self = own.get(p.id)!;
    const inView = new Set<Face>();
    const covered = new Set<Face>();
    for (const face of FACES) {
      if (face === "bottom" && !hangs && p.nominal.min[1]! - floor < 1) {
        covered.add(face);
        continue;
      }
      const axis = AXIS_INDEX[FACE_AXIS[face]];
      const sign = FACE_IS_MAX[face] ? 1 : -1;
      const [a, b] = ([0, 1, 2] as const).filter((i) => i !== axis) as [0 | 1 | 2, 0 | 1 | 2];
      const at = (FACE_IS_MAX[face] ? p.nominal.max : p.nominal.min)[axis]! + sign * 0.1;
      const out3 = (n: number, x: number, y: number): V3 => {
        const v: V3 = [0, 0, 0];
        v[axis] = n;
        v[a] = x;
        v[b] = y;
        return v;
      };
      const straight = out3(sign, 0, 0);
      const spots: V3[] = [];
      for (const x of along(p.nominal.min[a]!, p.nominal.max[a]!)) {
        for (const y of along(p.nominal.min[b]!, p.nominal.max[b]!)) {
          const spot = out3(at, x, y);
          // A broad face has no wood where it's cut away.
          if (self.shape && FACE_AXIS[face] === p.thickness_axis && !pointInRegion([spot[self.shape.u], spot[self.shape.v]] as Pt, self.shape.loops)) continue;
          spots.push(spot);
        }
      }
      // Only what reaches past the face can hide it, and only what's over it can touch it or crowd it.
      const ahead = others.filter((o) => (sign > 0 ? o.box.max[axis]! + SLIT_MM > at : o.box.min[axis]! - SLIT_MM < at));
      const over = ahead.filter((o) => [a, b].every((k) => o.box.min[k]! < p.nominal.max[k]! && o.box.max[k]! > p.nominal.min[k]!));
      let touching = 0;
      let seen = 0;
      for (const from of spots) {
        if (over.some((o) => blocks(o, from, straight, 0, TOUCH_MM))) {
          touching++;
          continue;
        }
        if (over.some((o) => blocks(o, from, straight, 0, CLEAR_MM))) continue;
        let clear = 0;
        for (let k = 0; k < LOOKS.length && clear < SEES && clear + LOOKS.length - k >= SEES; k++) {
          const [n, s, t] = LOOKS[k]!;
          const dir = out3(sign * n, s, t);
          const hit = ahead.findIndex((o) => blocks(o, from, dir, SLIT_MM));
          if (hit < 0) clear++;
          // The part that hid this line most likely hides the next, so it's tried first.
          else if (hit > 0) ahead.unshift(...ahead.splice(hit, 1));
        }
        if (clear >= SEES && ++seen / spots.length >= IN_VIEW) break;
      }
      if (spots.length && seen / spots.length >= IN_VIEW) inView.add(face);
      else if (touching / spots.length >= COVERED) covered.add(face);
    }
    const broad = (f: Face) => FACE_AXIS[f] === (p.thickness_axis as Axis);
    const shows = FACES.some((f) => broad(f) && inView.has(f));
    for (const face of FACES) if (inView.has(face) || (shows && !broad(face) && !covered.has(face))) out.push(`${p.id}.${face}`);
  }
  return out;
}

/** The finish target that means every exposed surface, whatever its material. */
export const EXPOSED = "piece:exposed";
const FACING = "facing:";

/** How each part is written in the design's finishes. An array's original is #1, so its copies keep theirs. */
function namesOf(parts: readonly Pick<DerivedPart, "id" | "source" | "copy">[]): (p: Pick<DerivedPart, "id">) => string {
  const arrayed = new Set(parts.filter((p) => p.copy > 1).map((p) => p.source));
  return (p) => (arrayed.has(p.id) ? `${p.id}#1` : p.id);
}

type Placed = Seen & Pick<DerivedPart, "source" | "copy" | "material">;

/** The most things one call can leave out. */
const MAX_LEFT = 2000;

/** Reads what to leave out, a part, one face or everything facing one way, as a test of a face. Throws for one that names nothing. */
function leftOut(except: readonly string[], parts: readonly Placed[]): (p: Placed, face: Face) => boolean {
  const all = new Set(except);
  if (all.size > MAX_LEFT) throw new FinishError(`That leaves out ${all.size} things, and the most is ${MAX_LEFT}. Name whole parts or sides instead`);
  const names = new Set(parts.flatMap((p) => [p.id, p.source, ...(p.copy === 1 ? [`${p.source}#1`] : [])]));
  for (const e of all) {
    if (e.startsWith(FACING)) {
      if (!FACES.includes(e.slice(FACING.length) as Face)) throw new FinishError(`"${e}" must face one of ${FACES.join(", ")}, such as "facing:back"`);
      continue;
    }
    const t = parseFinishTarget(e);
    if (!t || t.kind === "material" || e.includes(":")) throw new FinishError(`"${e}" can't be left out. Give "<part>", "<part>.<face>" or "facing:<face>"`);
    if (!names.has(t.part)) throw new FinishError(`There's no part "${t.part}" to leave out`);
  }
  return (p, face) =>
    all.has(`${FACING}${face}`) || [p.id, p.source, ...(p.copy === 1 ? [`${p.source}#1`] : [])].some((n) => all.has(n) || all.has(`${n}.${face}`));
}

const overPiece = (id: string) => parseFade(id)?.across === "piece";

/**
 * Puts a finish on every exposed surface but those left out, or with null
 * takes it off them. It replaces any fade over the whole piece, so a new
 * direction leaves nothing of the old one behind. A surface left out keeps
 * the finish it has, unless that's the one being put on. Then it goes back
 * to its part's or material's, or to bare timber.
 */
export function finishExposed(design: Pick<Design, "finishes">, parts: readonly Placed[], finish: string | null, except: readonly string[] = []): Record<string, string> {
  const exposed = new Set(exposedFaces(parts));
  if (!exposed.size) throw new FinishError("The design has no parts to finish yet");
  const left = leftOut(except, parts);
  const next = Object.fromEntries(Object.entries(design.finishes ?? {}).filter(([, id]) => !overPiece(id)));
  const name = namesOf(parts);
  // Write each face the one way its part is written now, since a part can have gained or lost its copies since.
  const shared = new Set<string>();
  for (const p of parts) {
    for (const face of FACES) {
      const [own, all, first] = [`${name(p)}.${face}`, `${p.source}.${face}`, `${p.source}#1.${face}`];
      const now = (p.copy === 1 ? next[first] : next[own]) ?? next[all];
      if (now === undefined) continue;
      if (own === all) delete next[first];
      else shared.add(all);
      next[own] = now;
    }
  }
  for (const key of shared) delete next[key];
  for (const p of parts) {
    for (const face of FACES) {
      const key = `${name(p)}.${face}`;
      if (left(p, face)) {
        if (finish === null || finishOn({ finishes: next }, p, face) !== finish) continue;
        delete next[key];
        if (finishOn({ finishes: next }, p, face) === finish) next[key] = RAW;
      } else if (exposed.has(`${p.id}.${face}`)) {
        delete next[key];
        if (finish) next[key] = finish;
      }
    }
  }
  return next;
}

/** A finish that went on every exposed surface, and the surfaces taken off it. */
export interface Cover {
  finish: string;
  /** Exposed faces it's on, as "part.face". */
  on: string[];
  /** Exposed faces it isn't on. */
  off: string[];
  /** Faces it was added to that aren't exposed. */
  extra: string[];
}

/**
 * The finish covering the exposed surfaces, read back off the design, or
 * null when nothing does. It has to be set face by face. A fade over the
 * whole piece always counts, and so does `known`, a finish you put on them
 * just now. Anything else has to be on at least half of them.
 */
export function coverOf(design: Pick<Design, "finishes">, parts: readonly Placed[], exposed: readonly string[], known?: string): Cover | null {
  const open = new Set(exposed);
  const found = new Map<string, Cover>();
  const name = namesOf(parts);
  // A key on an array's original covers its copies too.
  const own = (p: Placed, f: Face) => (p.copy === 1 ? design.finishes?.[`${p.source}#1.${f}`] : undefined) ?? design.finishes?.[`${name(p)}.${f}`] ?? design.finishes?.[`${p.source}.${f}`];
  for (const p of parts) {
    for (const f of FACES) {
      const finish = own(p, f);
      if (!finish || finish === RAW) continue;
      const c = found.get(finish) ?? { finish, on: [], off: [], extra: [] };
      (open.has(`${p.id}.${f}`) ? c.on : c.extra).push(`${p.id}.${f}`);
      found.set(finish, c);
    }
  }
  const best = [...found.values()].filter((c) => c.on.length && (overPiece(c.finish) || c.finish === known || c.on.length * 2 >= exposed.length)).sort((x, y) => Number(y.finish === known) - Number(x.finish === known) || y.on.length - x.on.length)[0];
  if (!best) return null;
  const on = new Set(best.on);
  return { ...best, off: exposed.filter((k) => !on.has(k)) };
}
