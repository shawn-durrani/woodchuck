// Where each drawer slide goes, as sizes to mark out from the edges of the
// part it's fixed to: a cabinet side, a partition or a drawer's side.
//
// Every position comes from the slide's placed model. A part has one only
// where a model lies against its face, so a slide with no model, or one that
// stops short of the part, is listed as not set. The maker's figures are
// passed on by name. Screw holes come from those figures too, and only when
// they say both how high the line of holes is and how far back each one is.

import { roundCut } from "./cutlist.js";
import { AXIS_INDEX, type Box, type DerivedHardware, type DerivedPart, type DeriveResult } from "./derive.js";
import { fmt } from "./expr.js";
import { whatOpens } from "./open.js";
import { keepsOutline } from "./profile.js";
import { carriedBy } from "./slideCount.js";
import { insideConvex, segmentDistance, type Loop, type Pt } from "./shape.js";
import { runOf, standsAlong } from "./slides.js";
import { AXES, AXIS_FACES, type Axis, type Face } from "./types.js";

/** One slide on one part's face, in mm from that part's own edges, as it's cut. */
export interface SlidePlace {
  hardware: string;
  /** The slide's name, such as "Side-mount slide, 450 mm". */
  slide: string;
  /** From the part's bottom edge up to the slide's underside. */
  up_mm: number;
  /** From the part's front edge back to the slide's front end. Below 0, the slide stands past the edge. */
  back_mm: number;
  length_mm: number;
  height_mm: number;
  /** The drawer it carries, when Open can tell, such as "Drawer 2 of 5". */
  drawer?: string;
  /** Its screw holes, on a part of the cabinet, when the maker's figures give them. */
  holes?: SlideHoles;
}

/** A slide's screw holes on one part, in mm from that part's own edges. */
export interface SlideHoles {
  /** From the part's bottom edge up to the line of holes. */
  up_mm: number;
  /** From the part's front edge back to each hole. */
  back_mm: number[];
  /** Holes the maker adds for some screws, with the maker's own words for when, such as "with chipboard screws". */
  more?: { back_mm: number[]; when: string };
}

export interface SlidePart {
  part: string;
  /** The face it's fixed to, such as "right". */
  face: Face;
  /** The edge its distance back is from: the one the drawer comes out of. */
  front: Face;
  /** The part's own size there: front to back, and bottom to top. */
  deep_mm: number;
  high_mm: number;
  /** The part has cuts, so its edges may be cut away where the slide goes. */
  shaped: boolean;
  places: SlidePlace[];
}

export interface SlidesUnset {
  hardware: string[];
  slide: string;
  parts: string[];
  /** no model: it has no shape or place. apart: its model doesn't lie against these parts. */
  why: "no model" | "apart";
}

export interface SlidePositions {
  parts: SlidePart[];
  unset: SlidesUnset[];
  /** Each slide's own figures, in its spec's words. They're the maker's, and aren't measured from the design. */
  maker: { slide: string; figures: string[] }[];
}

/** How near a slide's model has to come to a part's face to be fixed to it. */
const TOUCH_MM = 1;
/** Two edges this near each other are the same edge. */
const SAME_MM = 0.05;

const lo = (b: Box, a: Axis) => b.min[AXIS_INDEX[a]];
const hi = (b: Box, a: Axis) => b.max[AXIS_INDEX[a]];
const shared = (a: Box, b: Box, x: Axis) => Math.min(hi(a, x), hi(b, x)) - Math.max(lo(a, x), lo(b, x));

/** Boxes that touch each other, as one slide each. */
function joinUp(boxes: Box[]): Box[] {
  const out: Box[] = [];
  for (const b of boxes) {
    let now = b;
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i]!;
      if (!AXES.every((a) => shared(now, o, a) >= -TOUCH_MM)) continue;
      now = { min: now.min.map((v, k) => Math.min(v, o.min[k]!)) as Box["min"], max: now.max.map((v, k) => Math.max(v, o.max[k]!)) as Box["max"] };
      out.splice(i, 1);
    }
    out.push(now);
  }
  return out;
}

const figuresOf = (h: DerivedHardware) =>
  Object.entries(h.spec)
    .filter(([k, v]) => k.endsWith("_mm") && v !== "")
    // Words, such as "36.5 with the clip", carry their own unit or need none.
    .map(([k, v]) => `${k.slice(0, -3).replace(/_/g, " ")} ${typeof v === "number" ? fmt(v) : v.trim()}${typeof v === "number" || /^[\d.,\s–×/-]+$/.test(v) ? " mm" : ""}`);

// A comma needs a space after it, since "37,5" may be one number.
const NUMBERS = String.raw`\d+(?:\.\d+)?(?:\s*,\s+\d+(?:\.\d+)?)*`;
const HOLES = new RegExp(String.raw`^(${NUMBERS})(?:\s*;\s*plus (${NUMBERS}) (with [a-z][a-z ]{0,40}))?$`, "i");

/**
 * The maker's screw holes: how high the line of them is above the slide's
 * underside, and how far back each is from its front end. Null unless both
 * are there and read plainly, such as "37, 69, 261; plus 19, 243 with
 * chipboard screws", since a guessed hole is worse than none.
 */
function makersHoles(h: DerivedHardware): { high: number; back: number[]; more?: { back: number[]; when: string } } | null {
  const first = (...keys: string[]) => keys.map((k) => h.spec[k]).find((v) => v !== undefined && v !== "");
  const high = Number(first("screw_line_height_mm", "screw_line_above_runner_underside_mm"));
  const read = HOLES.exec(String(first("screw_holes_from_front_mm", "runner_screw_holes_from_front_mm") ?? "").trim());
  if (!Number.isFinite(high) || high <= 0 || !read) return null;
  const list = (t: string) => t.split(",").map(Number).sort((a, b) => a - b);
  const back = list(read[1]!);
  const more = read[2] ? list(read[2]) : [];
  const all = [...back, ...more];
  if (all.some((x) => x <= 0) || new Set(all).size < all.length) return null;
  return { high, back, ...(more.length ? { more: { back: more, when: read[3]!.toLowerCase() } } : {}) };
}

/** How near a slide's screw can come to the side of a recess, and the least wood it needs in front of one cut from the other face. */
const SCREW_CLEAR_MM = 5;
const SCREW_DEEP_MM = 16;

/** Whether a part has sound wood for a line of screws: its outline is its blank's, and none of them meets a recess. */
function woodFor(p: DerivedPart, face: Face, along: Axis, out: number, up: number, back: number[]): boolean {
  const pr = p.profile;
  if (!pr?.cuts.length) return true;
  if (pr.cuts.some((c) => c.kind !== "recess")) return false;
  const thick = hi(p.nominal, p.thickness_axis) - lo(p.nominal, p.thickness_axis);
  const spots = back.map((x): Pt => {
    const at = { y: lo(p.box, "y") + up, [along]: out > 0 ? hi(p.box, along) - x : lo(p.box, along) + x } as Record<Axis, number>;
    return [at[pr.u] - lo(p.nominal, pr.u), at[pr.v] - lo(p.nominal, pr.v)];
  });
  const clear = (q: Pt, loop: Loop) => insideConvex(q, loop) <= 0 && loop.every((c, i) => segmentDistance(q, q, c, loop[(i + 1) % loop.length]!) >= SCREW_CLEAR_MM);
  return (pr.recesses ?? []).every((r) => (r.side !== face && thick - r.depth_mm >= SCREW_DEEP_MM) || spots.every((q) => clear(q, r.points_mm)));
}

/** Where every drawer slide in the piece goes. Null when it has none. */
export function slidePositions(d: DeriveResult): SlidePositions | null {
  const slides = d.hardware.filter((h) => h.kind === "drawer_slide");
  if (!slides.length) return null;
  const live = d.parts.filter((p) => !p.broken && !p.decor);
  const drawers = whatOpens(d).filter((o) => o.kind === "drawer");
  const joined = new Set(d.joints.flatMap((j) => [j.host, j.guest]));
  const moving = new Set(drawers.flatMap((o) => o.parts));
  const parts = new Map<string, SlidePart>();
  const unset = new Map<string, SlidesUnset>();
  const skip = (h: DerivedHardware, why: SlidesUnset["why"], ids: string[]) => {
    const key = `${why}|${h.name}`;
    const row = unset.get(key) ?? { hardware: [], slide: h.name, parts: [], why };
    unset.set(key, row);
    row.hardware.push(h.id);
    row.parts.push(...ids.filter((id) => !row.parts.includes(id)));
  };
  const apart: { h: DerivedHardware; rest: DerivedPart[]; fixed: number }[] = [];
  for (const h of slides) {
    const connected = h.connects.flatMap((id) => live.find((p) => p.id === id) ?? []);
    if (!h.boxes.length) {
      skip(h, "no model", connected.filter((p) => standsAlong(p, runOf(h))).map((p) => p.id));
      continue;
    }
    const along = runOf(h);
    const drawer = carriedBy(h, drawers)[0];
    const out = (drawer?.slide_mm?.[AXIS_INDEX[along]] ?? 1) < 0 ? -1 : 1;
    const fixedTo = new Set<string>();
    const onCabinet: { row: SlidePart; place: SlidePlace; up: number; back: number; box: Box; on: DerivedPart }[] = [];
    for (const p of live) {
      if (!standsAlong(p, along)) continue;
      const t = p.thickness_axis;
      for (const high of [false, true]) {
        const against = h.boxes.filter(
          (b) => Math.abs(high ? lo(b, t) - hi(p.nominal, t) : hi(b, t) - lo(p.nominal, t)) <= TOUCH_MM && shared(b, p.nominal, along) > TOUCH_MM && shared(b, p.nominal, "y") > TOUCH_MM,
        );
        for (const b of joinUp(against)) {
          fixedTo.add(p.id);
          const key = `${p.id}|${high}|${along}|${out}`;
          const row = parts.get(key) ?? {
            part: p.id,
            face: AXIS_FACES[t][high ? 1 : 0],
            front: AXIS_FACES[along][out > 0 ? 1 : 0],
            deep_mm: roundCut(hi(p.box, along) - lo(p.box, along)),
            high_mm: roundCut(hi(p.box, "y") - lo(p.box, "y")),
            shaped: !!p.profile && !keepsOutline(p),
            places: [],
          };
          parts.set(key, row);
          const up = lo(b, "y") - lo(p.box, "y");
          const back = out > 0 ? hi(p.box, along) - hi(b, along) : lo(b, along) - lo(p.box, along);
          const place: SlidePlace = {
            hardware: h.id,
            slide: h.name,
            up_mm: roundCut(up),
            back_mm: roundCut(back),
            length_mm: roundCut(hi(b, along) - lo(b, along)),
            height_mm: roundCut(hi(b, "y") - lo(b, "y")),
            ...(drawer ? { drawer: drawer.label } : {}),
          };
          row.places.push(place);
          if (drawer && !moving.has(p.id)) onCabinet.push({ row, place, up, back, box: b, on: p });
        }
      }
    }
    // The maker's holes are for the cabinet, and are measured from the whole
    // slide. So they're given only where one part of the cabinet carries it,
    // by a box that reaches the slide's own underside and front end. A part
    // with a slope, a cutout or a bevel gets none, and neither does one with a
    // recess a hole would meet, since the wood there is gone or thin.
    // Nor does one joined to nothing, which may be a drawer's side still to be joined.
    const maker = makersHoles(h);
    const [only, ...others] = onCabinet;
    const fixed = connected.filter((p) => standsAlong(p, along) && !moving.has(p.id)).length;
    if (maker && only && !others.length && fixed <= 1 && joined.has(only.row.part)) {
      const { row, box } = only;
      const whole = h.boxes.every((b) => lo(b, "y") >= lo(box, "y") - SAME_MM && (out > 0 ? hi(b, along) <= hi(box, along) + SAME_MM : lo(b, along) >= lo(box, along) - SAME_MM));
      const long = Math.max(...h.boxes.map((b) => hi(b, along))) - Math.min(...h.boxes.map((b) => lo(b, along)));
      const up = roundCut(only.up + maker.high);
      const all = [...maker.back, ...(maker.more?.back ?? [])];
      if (whole && up > 0 && up < row.high_mm && all.every((x) => x < long && only.back + x > 0 && only.back + x < row.deep_mm) && woodFor(only.on, row.face, along, out, up, all.map((x) => only.back + x))) {
        const from = (list: number[]) => list.map((x) => roundCut(only.back + x));
        only.place.holes = { up_mm: up, back_mm: from(maker.back), ...(maker.more ? { more: { back_mm: from(maker.more.back), when: maker.more.when } } : {}) };
      }
    }
    const rest = connected.filter((p) => standsAlong(p, along) && !fixedTo.has(p.id));
    apart.push({ h, rest, fixed: fixedTo.size });
  }
  // An array's later slides still name the first one's cabinet side. They're fixed to the partition beside them, so that side isn't missing one.
  const has = (h: DerivedHardware, p: DerivedPart) => [...parts.values()].some((x) => x.part === p.id && x.places.some((s) => slides.find((o) => o.id === s.hardware)?.source === h.source));
  for (const { h, rest, fixed } of apart) {
    const missing = rest.filter((p) => !(fixed > 1 && has(h, p)));
    if (missing.length || !fixed) skip(h, "apart", missing.map((p) => p.id));
  }
  for (const p of parts.values()) p.places.sort((a, b) => a.up_mm - b.up_mm || a.back_mm - b.back_mm);
  const maker = [...new Map(slides.map((h) => [h.name, { slide: h.name, figures: figuresOf(h) }])).values()].filter((m) => m.figures.length);
  return { parts: [...parts.values()], unset: [...unset.values()], maker };
}
