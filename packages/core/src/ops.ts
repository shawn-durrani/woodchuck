// Every change to a design is one of these operations, whether it comes
// from Claude, a mouse edit or the command line. Each one checks its input
// and either returns a new design or throws an OpError that says how to
// fix the call.

import { gapPartsOf, parse, refsOf, ExprError } from "./expr.js";
import { changeVariation, VariationError, type VariationAction } from "./variations.js";
import { derive, jointPartId, OVERALL, OVERALL_NAMES, partRefParts } from "./derive.js";
import { validateLibraryPart } from "./library.js";
import { PROP_FIELDS, propField } from "./propSource.js";
import { askedFinish, FinishError, finishesInside, parseFinishTarget } from "./finishes.js";
import { EXPOSED, finishExposed } from "./exposed.js";
import { SPECIES, SPECIES_IDS } from "./species.js";
import { DEFAULT_TRIM_MM } from "./layout.js";
import { DOMINO_PLAY_MM, DOMINO_SIZES, noDomino } from "./joints.js";
import {
  AXES,
  AXIS_FACES,
  FACE_AXIS,
  FACES,
  ID_PATTERN,
  JOINT_FAMILY,
  JOINT_TYPES,
  LOOSE_PIECES,
  type ArrayPattern,
  type Axis,
  type AxisSpec,
  type Bound,
  type Cutout,
  type Design,
  type EdgeBevel,
  type EdgeCut,
  type Face,
  type Hardware,
  type Joint,
  type JointType,
  type LoosePiece,
  type Material,
  type MaterialStock,
  type OwnedStock,
  type Panel,
  type PanelCut,
  type Param,
  type ParamUnit,
  type Plan,
  type Rule,
  type Severity,
  type StockSettings,
  type UnverifiedBox,
  emptyDesign,
  hasPartToBuy,
} from "./types.js";
import { RUNNER_TAG } from "./runners.js";
import { canStop } from "./joints.js";

export class OpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpError";
  }
}

export type Op =
  | ({ op: "set_param" } & Param)
  | { op: "delete_param"; name: string }
  | ({ op: "define_material" } & Material)
  | { op: "delete_material"; id: string }
  | ({ op: "add_panel" } & Panel)
  | ({ op: "update_panel"; id: string } & Partial<Omit<Panel, "id">>)
  | { op: "delete_part"; id: string }
  /** Adds or replaces a straight cut along one edge of a panel. `id` is the panel and `cut` names the cut. */
  | ({ op: "set_edge_cut"; id: string; cut: string } & Omit<EdgeCut, "id" | "kind">)
  /** Adds or replaces a rectangle or circle cut right through a panel, or part way into one of its broad faces. */
  | ({ op: "set_cutout"; id: string; cut: string } & Omit<Cutout, "id" | "kind">)
  /** Adds or replaces a bevel along an edge of a panel, off one of its broad faces. */
  | ({ op: "set_edge_bevel"; id: string; cut: string } & Omit<EdgeBevel, "id" | "kind">)
  | { op: "delete_cut"; id: string; cut: string }
  | ({ op: "add_joint" } & Joint)
  | { op: "delete_joint"; id: string }
  | ({ op: "set_array" } & ArrayPattern)
  | { op: "delete_array"; id: string }
  | ({ op: "set_hardware" } & Hardware)
  | { op: "delete_hardware"; id: string }
  | ({ op: "set_rule" } & Rule)
  | { op: "delete_rule"; id: string }
  | ({ op: "add_unverified_box" } & UnverifiedBox)
  | { op: "set_plan"; plan: Plan }
  | { op: "set_plan_status"; status: Plan["status"] }
  | { op: "set_finish"; targets: string[]; finish?: string | null; fade?: { colours: string[]; towards?: Face; at_pct?: number; soft_pct?: number; across?: "part" | "piece"; /** Settings for each colour, in order. */ each?: { from_pct?: number; to_pct?: number; soft_pct?: number; strength_pct?: number }[] }; grain?: { lines: string; between: string }; except?: string[]; /** The colour variation to finish, or the one it's on. */ variation?: string }
  /** Adds, picks, renames or deletes a colour variation. add copies the one it's on, or the one named, and moves to the copy. */
  | { op: "set_variation"; action: VariationAction; variation?: string; name?: string }
  | {
      op: "set_stock";
      /** null goes back to the default. */
      kerf_mm?: number | null;
      trim_mm?: number | null;
      /** The material that sheet_mm or lengths_mm is for. */
      material?: string;
      sheet_mm?: [number, number] | null;
      lengths_mm?: number[] | null;
      /** The widths solid timber comes in, to rip narrower parts from. */
      widths_mm?: number[] | null;
      /** Every board or sheet of this material you already have, replacing the list. */
      owned?: OwnedStock[] | null;
    }
  | { op: "rename_design"; name: string }
  | { op: "clear_design" };

export type OpName = Op["op"];

const PARAM_UNITS: ParamUnit[] = ["mm", "count", "kg", "deg", "none"];
const SEVERITIES: Severity[] = ["error", "warning"];

function need<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    throw new OpError(`${what} is required`);
  }
  return v;
}

function checkId(id: unknown, what: string): string {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new OpError(`${what} "${String(id)}" must start with a lowercase letter and use only a-z, 0-9 and _`);
  }
  return id;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T {
  if (!allowed.includes(v as T)) {
    throw new OpError(`${what} "${String(v)}" isn't allowed. Use one of: ${allowed.join(", ")}`);
  }
  return v as T;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function finite(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new OpError(`${what} must be a number`);
  return v;
}

/** JSON on one line, spaced the way the tools' own examples are. */
function showJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(showJson).join(", ")}]`;
  if (v !== null && typeof v === "object") {
    const fields = Object.entries(v).filter(([, x]) => x !== undefined);
    return `{${fields.map(([k, x]) => `${JSON.stringify(k)}: ${showJson(x)}`).join(", ")}}`;
  }
  return JSON.stringify(v);
}

/**
 * Two values the same as JSON, whatever order their fields come in. A field
 * set to undefined counts as left out.
 */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * An expression as an edit gives it. A JSON number reads as its digits, and
 * a number wrapped in one pair of matching quotes, such as "'20'", reads as
 * the number inside. Anything else stays as it came, so nothing looser gets
 * a meaning it wasn't given. Null means it isn't text or a number at all.
 */
export function exprInput(raw: unknown): string | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : null;
  if (typeof raw !== "string") return null;
  const quoted = /^\s*(["'])(-?(?:\d+\.?\d*|\.\d+))\1\s*$/.exec(raw);
  return quoted ? quoted[2]! : raw;
}

/**
 * The right shape for each field that takes a list or an object. A refusal
 * of the wrong shape quotes the example, so the next try can copy it.
 */
export const SHAPES = {
  sheet_sizes_mm: { rule: "must be a list of [length along the grain, width] pairs in mm", example: "[[2440, 1220]]" },
  sheet_mm: { rule: "must be [length along the grain, width] in mm", example: "[2440, 1220]" },
  lengths_mm: { rule: "must list 1 to 20 lengths in mm", example: "[2400, 3000, 3600]" },
  widths_mm: { rule: "must list 1 to 20 widths in mm", example: "[42, 66, 90]" },
  owned: { rule: "must list up to 50 sizes, each {length_mm, width_mm, qty}", example: '[{"length_mm": 2400, "width_mm": 90, "qty": 3}]' },
  tags: { rule: "must be a list of words", example: '["carcass", "drawer"]' },
  parts: { rule: "must list at least one part", example: '["shelf"]' },
  connects: { rule: "must list the parts it joins", example: '["side_l", "drawer_side_l"]' },
  spec: { rule: "must be an object of numbers and words", example: '{"load_kg": 30, "clearance_per_side_mm": 12.7}' },
  place: { rule: "must be an object of x, y and z expressions, and length_axis if the model turns", example: '{"x": "0", "y": "100", "z": "20", "length_axis": "z"}' },
  min_mm: { rule: "must be [x, y, z] in mm", example: "[0, 0, 0]" },
  max_mm: { rule: "must be [x, y, z] in mm", example: "[600, 720, 560]" },
  targets: { rule: 'must list what to finish: "piece:exposed", "material:<id>", "<part>" or "<part>.<face>"', example: '["material:ply18", "shelf", "shelf.front"]' },
  except: { rule: 'must list what to leave out: "facing:<face>", "<part>" or "<part>.<face>"', example: '["facing:back", "shelf.top"]' },
  stop: { rule: "must be an object of the edges the housing stops short of, each with how far in mm", example: '{"front": "10"}' },
} as const;

export type ShapeField = keyof typeof SHAPES;

/** A face to sit against on each axis, for examples. */
const EXAMPLE_FACE: Record<Axis, string> = { x: "left_side.right", y: "base.top", z: "back.front" };

/** A start or end on an axis, written both ways. */
const boundExample = (axis: Axis) => `{"at": "0"} or {"face": "${EXAMPLE_FACE[axis]}", "offset": "2"}`;

/** A span along an axis. On a thickness axis, one end alone. */
const spanExample = (thickness = false) => (thickness ? '{"start": {"at": "0"}}' : '{"start": {"at": "0"}, "size": "600"}');

/**
 * An example of a field's right shape, as "field": value, for a field that
 * takes a list or an object, such as a span or a bound. Undefined for a
 * plain value.
 */
export function fieldExample(field: string): string | undefined {
  if (Object.hasOwn(SHAPES, field)) return `"${field}": ${SHAPES[field as ShapeField].example}`;
  if (field === "x" || field === "y" || field === "z") return `"${field}": ${spanExample()}`;
  if (field === "start" || field === "end") return `"${field}": {"at": "0"}`;
  return undefined;
}

/** A refusal for a field whose value has the wrong shape, with the right one. */
function shapeError(field: ShapeField): OpError {
  return new OpError(`${field} ${SHAPES[field].rule}. Example: ${fieldExample(field)}`);
}

function checkExpr(raw: unknown, what: string): string {
  const src = exprInput(raw);
  if (src === null || src.trim() === "") throw new OpError(`${what} needs a number or a formula, such as "600" or "bay - 2 * 18"`);
  try {
    parse(src);
  } catch (e) {
    // The message names the expression too, which this one already quotes.
    const err = e as ExprError;
    const why = err.expr !== undefined && err.message.endsWith(` in "${err.expr}"`) ? err.message.slice(0, -` in "${err.expr}"`.length) : err.message;
    throw new OpError(`Couldn't read "${src}" for ${what}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`);
  }
  return src;
}

/**
 * Names an expression uses must already exist, so mistakes show at once.
 * Only a rule may measure with gap_x, gap_y or gap_z, or read the whole
 * piece with overall.depth and the like, since the shapes and the whole
 * piece are worked out after every size.
 */
function checkRefs(d: Design, src: string, what: string, extraParts: string[] = [], rule = false) {
  const params = new Set(d.params.map((p) => p.name));
  const parts = new Set([...d.parts.map((p) => p.id), ...d.unverified.map((u) => u.id), ...extraParts]);
  const measured = gapPartsOf(src);
  if (measured.length && !rule) {
    throw new OpError(`${what} can't use gap_x, gap_y or gap_z. They measure the parts' shapes, which are worked out after every size, so only a rule can use them`);
  }
  for (const ref of measured) {
    const { source } = partRefParts(ref);
    if (!parts.has(source)) throw new OpError(`There's no part called "${source}" for ${what}, which measures to it. Check the name, or add the part first.`);
  }
  for (const name of refsOf(src)) {
    const dot = name.indexOf(".");
    if (dot < 0) {
      if (!params.has(name)) {
        const close = [...params].filter((p) => p.includes(name) || name.includes(p)).slice(0, 5);
        throw new OpError(
          `There's no size called "${name}" in ${what}. ${close.length ? `Did you mean ${close.join(" or ")}?` : "Pick one from Sizes, or ask Claude to add it as a parameter."}`,
        );
      }
      continue;
    }
    if (name.slice(0, dot) === OVERALL && !parts.has(OVERALL)) {
      if (!rule) throw new OpError(`${what} can't use ${name}. It measures the whole piece, which is worked out after every size, so only a rule or a plan's key size can use it`);
      if (!OVERALL_NAMES.includes(name.slice(dot + 1))) {
        throw new OpError(`"${name}" in ${what} isn't something the whole piece has. Use overall.width, overall.height, overall.depth or a face such as overall.top`);
      }
      continue;
    }
    const { source } = partRefParts(name.slice(0, dot));
    if (!parts.has(source)) {
      throw new OpError(`There's no part called "${source}" for ${what}, which uses ${name}. Check the name, or add the part first.`);
    }
  }
}

/** A bound on an axis. A part's own faces are allowed only for its cuts, which nothing reads back. */
function checkBound(d: Design, partId: string, axis: Axis, b: unknown, what: string, ownFaces = false): Bound {
  const shape = `${what} must be {"at": expression} or {"face": "part.face", "offset": expression}`;
  if (typeof b !== "object" || b === null || Array.isArray(b)) throw new OpError(`${shape}. Example: ${boundExample(axis)}`);
  const o = b as Record<string, unknown>;
  // A field left over would be dropped without a word, and move the part.
  const kept = "at" in o ? ["at"] : ["face", "offset"];
  const extra = Object.keys(o).filter((k) => !kept.includes(k) && o[k] !== undefined && o[k] !== null);
  if (extra.length) throw new OpError(`${shape}, so ${extra.join(" and ")} can't go with ${kept[0]}. Example: ${boundExample(axis)}`);
  if ("at" in o) {
    const at = checkExpr(o.at, what);
    checkRefs(d, at, what, [partId]);
    return { at };
  }
  if ("face" in o) {
    const face = o.face;
    if (typeof face !== "string" || !face.includes(".")) {
      throw new OpError(`${what}.face must look like "left_side.right"`);
    }
    const dot = face.lastIndexOf(".");
    const ref = face.slice(0, dot);
    const f = face.slice(dot + 1);
    oneOf(f, FACES, `${what} face`);
    if (FACE_AXIS[f as Face] !== axis) {
      const allowed = FACES.filter((x) => FACE_AXIS[x] === axis);
      throw new OpError(`${what} is on the ${axis} axis, so its face must be ${allowed.join(" or ")}, not ${f}`);
    }
    const { source } = partRefParts(ref);
    if (source === partId && !ownFaces) throw new OpError(`${what} can't refer to the part's own face`);
    if (source !== partId && !d.parts.some((p) => p.id === source) && !d.unverified.some((u) => u.id === source)) {
      throw new OpError(`There's no part called "${source}" for ${what}, which sits against ${face}. Check the name, or add the part first.`);
    }
    const out: Bound = { face };
    if (o.offset !== undefined && o.offset !== null && !(typeof o.offset === "string" && o.offset.trim() === "")) {
      const offset = checkExpr(o.offset, `${what} offset`);
      checkRefs(d, offset, what, [partId]);
      out.offset = offset;
    }
    return out;
  }
  throw new OpError(`${shape}. Example: ${boundExample(axis)}`);
}

const CUT_FIELDS = {
  edge: ["id", "kind", "edge", "start", "end", "start_along", "end_along", "note"],
  rect: ["id", "kind", "shape", "x", "y", "z", "radius", "depth", "side", "after_glue", "note"],
  circle: ["id", "kind", "shape", "centre", "diameter", "depth", "side", "after_glue", "note"],
  bevel: ["id", "kind", "edge", "side", "across", "down", "note"],
};

/** Each kind of cut in words, and the operation that sets it. */
const CUT_KINDS: Record<PanelCut["kind"], [name: string, op: string]> = {
  edge: ["an edge cut", "set_edge_cut"],
  cutout: ["a cutout", "set_cutout"],
  bevel: ["a bevel", "set_edge_bevel"],
};

const given = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

/** An expression in a cut. It may use its own part's sizes. */
function checkCutExpr(d: Design, partId: string, src: unknown, what: string): string {
  const expr = checkExpr(src, what);
  checkRefs(d, expr, what, [partId]);
  return expr;
}

/** An axis's span must be an object of start, end and size, and nothing else. */
function checkSpanShape(raw: unknown, what: string, thickness = false): AxisSpec {
  const example = `Example: ${spanExample(thickness)}`;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new OpError(`${what} must be an object of ${thickness ? "start or end" : "two of start, end and size"}. ${example}`);
  }
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !["start", "end", "size"].includes(k) && o[k] !== undefined && o[k] !== null);
  if (extra.length) throw new OpError(`${what} takes only start, end and size, not ${extra.join(", ")}. ${example}`);
  return raw as AxisSpec;
}

/** A cutout's span on one axis: two of start, end and size, like a part's own. */
function checkCutSpan(d: Design, partId: string, a: Axis, raw: unknown, what: string): AxisSpec {
  if (raw === undefined || raw === null) throw new OpError(`${what} needs two of start, end and size`);
  const spec = checkSpanShape(raw, what);
  const clean: AxisSpec = {};
  if (given(spec.start)) clean.start = checkBound(d, partId, a, spec.start, `${what}.start`, true);
  if (given(spec.end)) clean.end = checkBound(d, partId, a, spec.end, `${what}.end`, true);
  if (given(spec.size)) clean.size = checkCutExpr(d, partId, spec.size, `${what}.size`);
  const count = [clean.start, clean.end, clean.size].filter((x) => x !== undefined).length;
  if (count !== 2) throw new OpError(`${what} needs two of start, end and size, but it has ${count}. ${count > 2 ? "Clear one of them" : "Fill in one more"}.`);
  return clean;
}

/**
 * One cut on a panel, checked against the panel's axes. Every position is a
 * bound and every size an expression, held to the same rules as a part's.
 */
function checkCut(d: Design, p: Pick<Panel, "id" | "thickness_axis">, raw: unknown): PanelCut {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new OpError(`Each cut on ${p.id} must be an object`);
  const c = raw as Record<string, unknown>;
  const id = checkId(c.id, "Cut id");
  const what = `${p.id} cut ${id}`;
  const faceAxes = AXES.filter((a) => a !== p.thickness_axis);
  const only = (fields: string[], kind: string) => {
    const extra = Object.keys(c).filter((k) => !fields.includes(k) && c[k] !== undefined);
    if (extra.length) throw new OpError(`${extra.join(", ")} ${extra.length === 1 ? "isn't a field" : "aren't fields"} of ${kind}. Its fields: ${fields.filter((f) => f !== "kind" && f !== "id").join(", ")}`);
  };
  if (c.kind === "edge") {
    only(CUT_FIELDS.edge, "an edge cut");
    const edge = oneOf(c.edge, FACES, `${what} edge`);
    const axis = FACE_AXIS[edge];
    if (axis === p.thickness_axis) {
      const edges = faceAxes.flatMap((a) => AXIS_FACES[a]);
      throw new OpError(`${what} can't take wood from the ${edge} face, which is a broad face of ${p.id}. Pick one of its edges: ${edges.join(", ")}`);
    }
    const run = faceAxes.find((a) => a !== axis)!;
    if (!given(c.start) || !given(c.end)) throw new OpError(`${what} needs start and end: where its new edge sits on ${axis} at each end of its run`);
    const cut: EdgeCut = {
      id,
      kind: "edge",
      edge,
      start: checkBound(d, p.id, axis, c.start, `${what} start`, true),
      end: checkBound(d, p.id, axis, c.end, `${what} end`, true),
    };
    if (given(c.start_along)) cut.start_along = checkBound(d, p.id, run, c.start_along, `${what} start_along`, true);
    if (given(c.end_along)) cut.end_along = checkBound(d, p.id, run, c.end_along, `${what} end_along`, true);
    if (given(c.note)) cut.note = String(c.note);
    return cut;
  }
  if (c.kind === "bevel") {
    only(CUT_FIELDS.bevel, "a bevel");
    const edges = faceAxes.flatMap((a) => AXIS_FACES[a]);
    const broad = AXIS_FACES[p.thickness_axis];
    const edge = oneOf(c.edge, FACES, `${what} edge`);
    if (FACE_AXIS[edge] === p.thickness_axis) {
      throw new OpError(`${what} can't run along the ${edge} face, which is a broad face of ${p.id}. Pick one of its edges: ${edges.join(", ")}`);
    }
    const side = oneOf(c.side, FACES, `${what} side`);
    if (FACE_AXIS[side] !== p.thickness_axis) {
      throw new OpError(`${what} can't come off the ${side} side, which is an edge of ${p.id}. Its side is a broad face: ${broad.join(" or ")}`);
    }
    if (!given(c.across) || !given(c.down)) {
      throw new OpError(`${what} needs across and down: how far it goes into the thickness, and how far it reaches over the ${side} face from the ${edge} edge, both in mm`);
    }
    const cut: EdgeBevel = {
      id,
      kind: "bevel",
      edge,
      side,
      across: checkCutExpr(d, p.id, c.across, `${what} across`),
      down: checkCutExpr(d, p.id, c.down, `${what} down`),
    };
    if (given(c.note)) cut.note = String(c.note);
    return cut;
  }
  if (c.kind !== "cutout") throw new OpError(`${what} kind must be "edge", "cutout" or "bevel"`);
  const shape = oneOf(c.shape, ["rect", "circle"] as const, `${what} shape`);
  if (given(c[p.thickness_axis]) || (typeof c.centre === "object" && c.centre !== null && given((c.centre as Record<string, unknown>)[p.thickness_axis]))) {
    throw new OpError(
      given(c.depth)
        ? `${what} is placed on the ${faceAxes.join(" and ")} axes of ${p.id}, and ${p.thickness_axis} is its thickness axis. Its depth and side say how far it goes that way`
        : `${what} goes right through ${p.id}, and ${p.thickness_axis} is its thickness axis. Give it only ${faceAxes.join(" and ")}`,
    );
  }
  const cut: Cutout = { id, kind: "cutout", shape };
  if (shape === "rect") {
    only(CUT_FIELDS.rect, "a rect cutout");
    for (const a of faceAxes) cut[a] = checkCutSpan(d, p.id, a, c[a], `${what}.${a}`);
    if (given(c.radius)) cut.radius = checkCutExpr(d, p.id, c.radius, `${what} radius`);
  } else {
    only(CUT_FIELDS.circle, "a circle cutout");
    const centre = c.centre;
    if (typeof centre !== "object" || centre === null || Array.isArray(centre)) {
      throw new OpError(`${what} needs a centre, such as {"${faceAxes[0]}": {"at": "100"}, "${faceAxes[1]}": {"face": "${p.id}.${AXIS_FACES[faceAxes[1]!][0]}", "offset": "80"}}`);
    }
    const extra = Object.keys(centre).filter((k) => !faceAxes.includes(k as Axis));
    if (extra.length) throw new OpError(`${what} centre takes only ${faceAxes.join(" and ")}, not ${extra.join(", ")}`);
    cut.centre = {};
    for (const a of faceAxes) {
      const b = (centre as Record<string, unknown>)[a];
      if (!given(b)) throw new OpError(`${what} centre needs ${a}`);
      cut.centre[a] = checkBound(d, p.id, a, b, `${what} centre.${a}`, true);
    }
    if (!given(c.diameter)) throw new OpError(`${what} needs a diameter`);
    cut.diameter = checkCutExpr(d, p.id, c.diameter, `${what} diameter`);
  }
  if (given(c.depth) || given(c.side)) {
    const broad = AXIS_FACES[p.thickness_axis];
    if (!given(c.side)) throw new OpError(`${what} has a depth, so it needs a side: the broad face it's cut from, ${broad.join(" or ")}`);
    if (!given(c.depth)) throw new OpError(`${what} has a side, so it needs a depth: how far in from that face it goes, in mm. Leave both out to cut right through`);
    const side = oneOf(c.side, FACES, `${what} side`);
    if (FACE_AXIS[side] !== p.thickness_axis) {
      throw new OpError(`${what} can't be cut in from the ${side} side, which is an edge of ${p.id}. Its side is a broad face: ${broad.join(" or ")}`);
    }
    cut.depth = checkCutExpr(d, p.id, c.depth, `${what} depth`);
    cut.side = side;
  }
  if (given(c.after_glue) && c.after_glue !== false) {
    if (c.after_glue !== true) throw new OpError(`${what} after_glue must be true or false`);
    if (cut.depth === undefined) throw new OpError(`${what} goes right through, and after_glue is only for a recess. Give it a depth and a side, or leave after_glue out`);
    cut.after_glue = true;
  }
  if (given(c.note)) cut.note = String(c.note);
  return cut;
}

/** The axes a cut is drawn on, which have to be the panel's face axes. */
function cutStranded(c: PanelCut, thickness: Axis): string | null {
  if (c.kind === "bevel") return FACE_AXIS[c.side] === thickness ? null : `comes off its ${c.side} face`;
  if (c.kind === "edge") {
    if (FACE_AXIS[c.edge] === thickness) return `takes wood from its ${c.edge} face`;
    if (c.start_along || c.end_along) return "is placed along its old run";
    return null;
  }
  if (c.side && FACE_AXIS[c.side] !== thickness) return `is cut into its ${c.side} face`;
  const axes = c.shape === "rect" ? AXES.filter((a) => c[a] !== undefined) : (Object.keys(c.centre ?? {}) as Axis[]);
  return axes.includes(thickness) ? `is drawn on ${axes.join(" and ")}` : null;
}

/**
 * Why a part's thickness axis was refused, with the span to send instead in
 * the caller's own values. The material sets the size there, so a start and
 * an end can't both be kept without one of them meaning something else.
 */
function thicknessRefusal(d: Design, p: Panel, a: Axis, spec: AxisSpec): string {
  const m = d.materials.find((x) => x.id === p.material)!;
  const gave = (["start", "end", "size"] as const).filter((k) => spec[k] !== undefined);
  const head =
    `${p.id}.${a} is the thickness axis, so its size is the ${m.thickness_mm} mm thickness of material ${m.id}, and it takes exactly one of start or end. ` +
    `It was given ${gave.length ? gave.join(" and ") : "neither"}.`;
  const send = spec.start ? { start: spec.start } : spec.end ? { end: spec.end } : { start: { at: "0" } };
  const instead = `Send ${showJson({ [a]: send })}${spec.start && spec.end ? `, or ${showJson({ [a]: { end: spec.end } })} to place it by its ${AXIS_FACES[a][1]} face` : ""}.`;
  return `${head} ${instead} For another thickness, give the part a material that thick`;
}

function checkPanel(d: Design, p: Panel, before?: Panel): Panel {
  checkId(p.id, "Part id");
  need(p.name, "name");
  if (!d.materials.some((m) => m.id === p.material)) {
    const known = d.materials.map((m) => m.id);
    throw new OpError(`Material "${p.material}" doesn't exist. ${known.length ? `Materials: ${known.join(", ")}` : "Define one with define_material first"}`);
  }
  const thickness_axis = oneOf(p.thickness_axis, AXES, "thickness_axis");
  const grain_axis = oneOf(p.grain_axis, AXES, "grain_axis");
  if (thickness_axis === grain_axis) throw new OpError("grain_axis must differ from thickness_axis");
  const out: Panel = { id: p.id, name: p.name, material: p.material, thickness_axis, grain_axis, x: {}, y: {}, z: {} };
  for (const a of AXES) {
    const what = `${p.id}.${a}`;
    const spec = checkSpanShape(p[a] ?? {}, what, a === thickness_axis);
    const clean: AxisSpec = {};
    if (spec.start !== undefined && spec.start !== null) clean.start = checkBound(d, p.id, a, spec.start, `${what}.start`);
    if (spec.end !== undefined && spec.end !== null) clean.end = checkBound(d, p.id, a, spec.end, `${what}.end`);
    if (spec.size !== undefined && spec.size !== null && !(typeof spec.size === "string" && spec.size.trim() === "")) {
      clean.size = checkExpr(spec.size, `${what}.size`);
      // A part may use its own thickness; a real loop is caught when it's worked out.
      checkRefs(d, clean.size, `${what}.size`, [p.id]);
    }
    const given = [clean.start, clean.end, clean.size].filter((x) => x !== undefined).length;
    if (a === thickness_axis) {
      if (given !== 1 || clean.size !== undefined) throw new OpError(thicknessRefusal(d, p, a, clean));
    } else if (given !== 2) {
      throw new OpError(`${what} needs two of start, end and size, but it has ${given}. ${given > 2 ? "Clear one of them" : "Fill in one more"}.`);
    }
    out[a] = clean;
  }
  if (p.tags !== undefined) {
    if (!Array.isArray(p.tags) || p.tags.some((t) => typeof t !== "string")) throw shapeError("tags");
    out.tags = p.tags;
  }
  if (p.decor) out.decor = true;
  for (const f of PROP_FIELDS) {
    let v: string | undefined;
    try {
      v = propField(f, p[f]);
    } catch (e) {
      throw new OpError((e as Error).message);
    }
    if (v === undefined) continue;
    if (p.decor) out[f] = v;
    // A prop made into a real part drops what it was. Anything new is refused.
    else if (v !== before?.[f]) throw new OpError(`${f} is only for a prop, a part with decor set to true`);
  }
  if (p.note) out.note = p.note;
  if (p.cuts !== undefined && p.cuts !== null) {
    if (!Array.isArray(p.cuts)) throw new OpError("cuts must be a list");
    if (before && before.thickness_axis !== thickness_axis) {
      for (const c of p.cuts) {
        const why = typeof c === "object" && c !== null ? cutStranded(c, thickness_axis) : null;
        if (why) {
          throw new OpError(
            `Turning ${p.id} so its thickness runs along ${thickness_axis} would strand cut ${c.id}, which ${why}. Delete the cut first, or set it again once the part is turned`,
          );
        }
      }
    }
    const cuts = p.cuts.map((c) => checkCut(d, out, c));
    const ids = cuts.map((c) => c.id);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice) throw new OpError(`${p.id} has two cuts called ${twice}. Give each its own id`);
    if (cuts.length) out.cuts = cuts;
  }
  return out;
}

function panelFor(d: Design, id: unknown): Panel {
  const p = d.parts.find((x) => x.id === id);
  if (p) return p;
  if (d.unverified.some((u) => u.id === id)) throw new OpError(`${String(id)} is a stand-in box, which can't be cut. Replace it with a panel first`);
  throw new OpError(`There's no panel "${String(id)}"${typeof id === "string" && id.includes("#") ? ". Name the original part: its copies repeat its cuts" : ""}`);
}

/** Every position and size a cut uses, for finding what it depends on. */
function cutRefs(c: PanelCut): { bounds: Bound[]; exprs: string[] } {
  if (c.kind === "edge") return { bounds: [c.start, c.end, c.start_along, c.end_along].filter((b): b is Bound => !!b), exprs: [] };
  if (c.kind === "bevel") return { bounds: [], exprs: [c.across, c.down] };
  const spans = AXES.map((a) => c[a]).filter((s): s is AxisSpec => !!s);
  return {
    bounds: [...spans.flatMap((s) => [s.start, s.end]), ...Object.values(c.centre ?? {})].filter((b): b is Bound => !!b),
    exprs: [...spans.map((s) => s.size), c.radius, c.diameter, c.depth].filter((e): e is string => !!e),
  };
}

function usedBy(d: Design, name: string, isPart: boolean): string[] {
  const hits: string[] = [];
  const uses = (src: string | undefined) => {
    if (!src) return false;
    try {
      if (isPart && gapPartsOf(src).some((r) => partRefParts(r).source === name)) return true;
      return refsOf(src).some((r) => (isPart ? partRefParts(r.split(".")[0]!).source === name : r === name));
    } catch {
      return false;
    }
  };
  const boundUses = (b: Bound | undefined) =>
    !!b && ("at" in b ? uses(b.at) : (isPart && partRefParts(b.face.slice(0, b.face.lastIndexOf("."))).source === name) || uses(b.offset));
  for (const p of d.params) if (uses(p.expr)) hits.push(`parameter ${p.name}`);
  for (const p of d.parts) {
    if (p.id === name) continue;
    if (AXES.some((a) => boundUses(p[a].start) || boundUses(p[a].end) || uses(p[a].size))) hits.push(`part ${p.id}`);
    for (const c of p.cuts ?? []) {
      const { bounds, exprs } = cutRefs(c);
      if (bounds.some(boundUses) || exprs.some(uses)) hits.push(`cut ${c.id} on ${p.id}`);
    }
  }
  for (const r of d.rules) if (uses(r.expr)) hits.push(`rule ${r.id}`);
  for (const a of d.arrays) if (uses(a.count) || uses(a.pitch)) hits.push(`array ${a.id}`);
  for (const j of d.joints) if (uses(j.depth) || uses(j.fit) || Object.values(j.stop ?? {}).some(uses)) hits.push(`joint ${j.id}`);
  return hits;
}

function upsert<T>(list: T[], item: T, same: (x: T) => boolean): T[] {
  const i = list.findIndex(same);
  if (i < 0) return [...list, item];
  const out = [...list];
  out[i] = item;
  return out;
}

/** A new part can't be called overall, since overall.depth and the like read the whole piece. */
function notOverall(id: unknown) {
  if (id === OVERALL) throw new OpError(`Part id "${OVERALL}" is kept for the whole piece, which rules read as overall.width, overall.height and overall.depth. Pick another id`);
}

function partExists(d: Design, id: string): boolean {
  return d.parts.some((p) => p.id === id) || d.unverified.some((u) => u.id === id);
}

function checkPartRef(d: Design, ref: unknown, what: string): string {
  if (typeof ref !== "string") throw new OpError(`${what} must be a part id`);
  const { source } = partRefParts(ref);
  if (!partExists(d, source)) throw new OpError(`${what} "${ref}" isn't a part`);
  if (ref !== source) throw new OpError(`${what} must name the original part "${source}". Array copies repeat its joints automatically`);
  return ref;
}

/**
 * A joint's host or guest: a part, or one item of an array, such as shelf#2,
 * or shelf#1 for the original alone. A joint on the original repeats on every
 * copy, and one that names an item joins that item alone.
 */
function checkJointEnd(d: Design, ref: unknown, what: string): string {
  if (typeof ref !== "string" || !ref.includes("#")) return checkPartRef(d, ref, what);
  const m = /^([a-z][a-z0-9_]*)#([1-9]\d*)$/.exec(ref);
  if (!m) throw new OpError(`${what} "${ref}" isn't a part. Name a part, or one copy of an array, such as shelf#2`);
  const source = m[1]!;
  if (!partExists(d, source)) throw new OpError(`${what} "${ref}" isn't a part: there's no part "${source}"`);
  const arr = d.arrays.find((a) => a.parts.includes(source));
  if (!arr) throw new OpError(`${what} "${ref}" names a copy, but ${source} isn't in an array. Name ${source} itself`);
  if (m[2] === "1") return ref;
  const r = derive(d);
  if (r.byId.has(ref)) return ref;
  const count = r.parts.filter((p) => p.source === source).length;
  const copies = count > 1 ? `its copies run from ${source}#2 to ${source}#${count}` : "it has no copies";
  throw new OpError(`${what} "${ref}" doesn't exist: array ${arr.id} has ${count} ${count === 1 ? "item" : "items"}, so ${copies}. Name ${source}#1 for the original alone`);
}

/** Drops finishes whose target matches, so nothing points at a deleted part or material. */
function withoutFinishes(d: Design, drop: (target: string) => boolean): Design {
  const trim = (f: Record<string, string>) => Object.fromEntries(Object.entries(f).filter(([t]) => !drop(t)));
  // The colour variations it isn't on point at the same parts and materials.
  if (d.variations) d = { ...d, variations: d.variations.map((v) => (v.finishes ? { ...v, finishes: trim(v.finishes) } : v)) };
  if (!d.finishes) return d;
  const kept = trim(d.finishes);
  const out: Design = { ...d, finishes: kept };
  if (!Object.keys(kept).length) delete out.finishes;
  return out;
}

/** Sets the stock settings, leaving out anything empty so the file stays tidy. */
function withStock(d: Design, stock: StockSettings): Design {
  const s: StockSettings = {};
  if (stock.kerf_mm !== undefined) s.kerf_mm = stock.kerf_mm;
  if (stock.trim_mm !== undefined) s.trim_mm = stock.trim_mm;
  const materials = Object.fromEntries(Object.entries(stock.materials ?? {}).filter(([, m]) => m?.sheet_mm || m?.lengths_mm || m?.widths_mm || m?.owned));
  if (Object.keys(materials).length) s.materials = materials;
  const out: Design = { ...d, stock: s };
  if (!Object.keys(s).length) delete out.stock;
  return out;
}

/** Drops a material's stock once the material is gone or has changed kind. */
function withoutStock(d: Design, id: string): Design {
  if (!d.stock?.materials?.[id]) return d;
  const materials = Object.fromEntries(Object.entries(d.stock.materials).filter(([k]) => k !== id));
  return withStock(d, { ...d.stock, materials });
}

/** The stock you have, checked, with boards of one size merged into one line, longest first. */
function ownedStock(v: unknown, m: Material): OwnedStock[] {
  if (!Array.isArray(v) || v.length > 50) throw shapeError("owned");
  const bySize = new Map<string, OwnedStock>();
  for (const o of v) {
    if (!o || typeof o !== "object") throw shapeError("owned");
    const { length_mm, width_mm, qty } = o as Record<string, unknown>;
    if (!isNumber(length_mm) || !isNumber(width_mm)) throw shapeError("owned");
    const n = qty === undefined ? 1 : qty;
    if (!isNumber(n) || !Number.isInteger(n) || n < 1 || n > 200) throw new OpError("Each owned entry's qty must be a whole number from 1 to 200");
    if (length_mm <= 0 || length_mm > 12000 || width_mm <= 0 || width_mm > (m.kind === "sheet" ? 10000 : 1000)) {
      throw new OpError(`Each owned ${m.kind === "sheet" ? "sheet" : "board"} needs a length above 0 and up to 12000 mm, and a width above 0 and up to ${m.kind === "sheet" ? 10000 : 1000} mm`);
    }
    const key = `${length_mm}|${width_mm}`;
    const had = bySize.get(key);
    if (had) had.qty += n;
    else bySize.set(key, { length_mm, width_mm, qty: n });
  }
  return [...bySize.values()].sort((a, b) => b.length_mm - a.length_mm || b.width_mm - a.width_mm);
}

function checkStock(d: Design, op: Extract<Op, { op: "set_stock" }>): Design {
  const forMaterial = op.sheet_mm !== undefined || op.lengths_mm !== undefined || op.widths_mm !== undefined || op.owned !== undefined;
  if (op.material === undefined && forMaterial) {
    throw new OpError("Say which material the stock is for, with material");
  }
  if (op.kerf_mm === undefined && op.trim_mm === undefined && op.material === undefined) {
    throw new OpError("set_stock needs kerf_mm, trim_mm, or a material with sheet_mm, lengths_mm, widths_mm or owned");
  }
  const next: StockSettings = { ...d.stock, materials: { ...d.stock?.materials } };
  const upTo = (v: unknown, what: string, max: number) => {
    const n = finite(v, what);
    if (n < 0 || n > max) throw new OpError(`${what} must be from 0 to ${max} mm`);
    return n;
  };
  if (op.kerf_mm === null) delete next.kerf_mm;
  else if (op.kerf_mm !== undefined) next.kerf_mm = upTo(op.kerf_mm, "kerf_mm", 20);
  if (op.trim_mm === null) delete next.trim_mm;
  else if (op.trim_mm !== undefined) next.trim_mm = upTo(op.trim_mm, "trim_mm", 100);
  if (op.material === undefined) return withStock(d, next);
  const m = d.materials.find((x) => x.id === op.material);
  if (!m) throw new OpError(`There's no material "${String(op.material)}"`);
  if (!forMaterial) throw new OpError(`Give sheet_mm, lengths_mm, widths_mm or owned for ${m.id}, or null for the default`);
  if (m.kind === "sheet" && op.lengths_mm !== undefined) throw new OpError(`${m.id} is sheet goods, so give sheet_mm as [length along the grain, width]`);
  if (m.kind === "sheet" && op.widths_mm !== undefined) throw new OpError(`${m.id} is sheet goods, so give sheet_mm as [length along the grain, width]. widths_mm is for solid timber`);
  if (m.kind === "solid" && op.sheet_mm !== undefined) throw new OpError(`${m.id} is solid timber, so give lengths_mm, such as [2400, 3000, 3600]`);
  // Each field given replaces that field only, and null clears it.
  const own: MaterialStock = { ...next.materials![m.id] };
  if (op.sheet_mm === null) delete own.sheet_mm;
  else if (op.sheet_mm !== undefined) {
    const s = op.sheet_mm;
    if (!Array.isArray(s) || s.length !== 2 || !s.every(isNumber)) throw shapeError("sheet_mm");
    const sheet: [number, number] = [s[0], s[1]];
    const trim = next.trim_mm ?? DEFAULT_TRIM_MM;
    if (sheet.some((v) => v <= 2 * trim || v > 10000)) {
      throw new OpError(`Each side of sheet_mm must be more than twice the ${trim} mm trim, and at most 10000 mm`);
    }
    own.sheet_mm = sheet;
  }
  if (op.lengths_mm === null) delete own.lengths_mm;
  else if (op.lengths_mm !== undefined) {
    const ls = op.lengths_mm;
    if (!Array.isArray(ls) || ls.length === 0 || ls.length > 20 || !ls.every(isNumber)) throw shapeError("lengths_mm");
    if (ls.some((v) => v <= 0 || v > 12000)) throw new OpError("Each length must be above 0 and at most 12000 mm");
    own.lengths_mm = [...new Set(ls)].sort((a, b) => a - b);
  }
  if (op.widths_mm === null) delete own.widths_mm;
  else if (op.widths_mm !== undefined) {
    const ws = op.widths_mm;
    if (!Array.isArray(ws) || ws.length === 0 || ws.length > 20 || !ws.every(isNumber)) throw shapeError("widths_mm");
    if (ws.some((v) => v <= 0 || v > 1000)) throw new OpError("Each width must be above 0 and at most 1000 mm");
    own.widths_mm = [...new Set(ws)].sort((a, b) => a - b);
  }
  if (op.owned === null || (Array.isArray(op.owned) && op.owned.length === 0)) delete own.owned;
  else if (op.owned !== undefined) own.owned = ownedStock(op.owned, m);
  if (Object.keys(own).length) next.materials![m.id] = own;
  else delete next.materials![m.id];
  return withStock(d, next);
}

/**
 * Applies one operation. One that leaves the design as it was, such as a
 * parameter set to the value it has, hands back the design itself, so the
 * caller can tell that nothing changed.
 */
export function applyOp(d: Design, op: Op): Design {
  const next = change(d, op);
  return next !== d && sameJson(next, d) ? d : next;
}

/**
 * An add under an id that's taken. The same definition again changes
 * nothing, so a list of edits sent a second time runs on past it. Any other
 * definition is refused, and the refusal shows the one that's there, so
 * Claude can change that instead. Fields in ignore are left out of both.
 */
function readd<T extends { id: string }>(d: Design, kind: string, existing: T, check: () => T, ignore: string[], instead: string): Design {
  let given: Record<string, unknown> | null = null;
  try {
    given = check();
  } catch (e) {
    // A definition that's refused can't be the one that's there.
    if (!(e instanceof OpError)) throw e;
  }
  const kept = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([k, x]) => !ignore.includes(k) && x !== undefined));
  const there = kept(existing);
  if (given && sameJson(kept(given), there)) return d;
  const fields = given ? [...new Set([...Object.keys(there), ...Object.keys(kept(given))])] : [];
  const differs = fields.filter((k) => !sameJson(there[k], given![k]));
  const { id: _id, ...shown } = there;
  throw new OpError(`${kind} "${existing.id}" already exists${differs.length ? `, and this one differs in ${differs.join(", ")}` : ""}. It's ${showJson(shown)}. ${instead}`);
}

/**
 * A Domino's thickness and length, when they're plain numbers, have to be a
 * tenon Festool makes, and its fit one of the DF 500's widths. One given as
 * an expression is checked once it's worked out, with the joint's other
 * checks.
 */
function checkDomino(j: Joint) {
  const plain = (v: string | undefined) => (v !== undefined && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : undefined);
  const t = plain(j.thickness);
  const l = plain(j.length);
  if (!DOMINO_SIZES.some((s) => (t === undefined || s.thickness_mm === t) && (l === undefined || s.length_mm === l))) throw new OpError(noDomino(t, l));
  const fit = plain(j.fit);
  if (fit !== undefined && !DOMINO_PLAY_MM.includes(fit)) {
    throw new OpError(`A Domino's fit is the joiner's width setting for the loose piece's mortises: 6 or 10 for play along the joint, or 0 for tight in both pieces, not ${fit}`);
  }
}

/** A joint, checked. Its sizes are optional: the joint library fills in usual proportions. */
function checkJoint(d: Design, op: Extract<Op, { op: "add_joint" }>): Joint {
  const id = checkId(op.id, "Joint id");
  const type = oneOf(op.type, JOINT_TYPES, "Joint type");
  const host = checkJointEnd(d, op.host, "host");
  const guest = checkJointEnd(d, op.guest, "guest");
  if (jointPartId(host) === jointPartId(guest)) throw new OpError("host and guest must be different parts");
  const j: Joint = { id, type, host, guest };
  for (const f of ["depth", "fit", "thickness", "shoulder", "diameter", "length", "finger", "width"] as const) {
    const v: unknown = op[f];
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) continue;
    j[f] = checkExpr(v, `the ${f} of joint ${id}`);
    checkRefs(d, j[f]!, `the ${f} of joint ${id}`);
  }
  if (op.count !== undefined) {
    const count = finite(op.count, "count");
    if (!Number.isInteger(count) || count < 1) throw new OpError("count must be a whole number of 1 or more");
    j.count = count;
  }
  const family = JOINT_FAMILY[type];
  if (type === "domino") checkDomino(j);
  const misplaced = (["thickness", "shoulder"] as const).filter((f) => j[f] !== undefined && family !== "inset" && !(f === "thickness" && type === "domino"));
  if (misplaced.length) {
    const where = misplaced.includes("shoulder") ? "tongue, dado_rabbet and mortise_tenon" : "tongue, dado_rabbet, mortise_tenon and domino";
    throw new OpError(`${misplaced.join(" and ")} only ${misplaced.length === 1 ? "applies" : "apply"} to ${where} joints`);
  }
  if (j.finger !== undefined && type !== "box_joint") throw new OpError("finger only applies to box_joint");
  if (j.width !== undefined && type !== "groove") throw new OpError("width only applies to groove. A housing is cut as wide as its guest, plus any fit");
  if (j.width !== undefined && j.fit !== undefined) throw new OpError("Give a groove its width or its fit, not both. The width is what the cutter makes, and fit is the play over the panel");
  const stop = checkStop(d, op.stop as unknown, id, type);
  if (stop) j.stop = stop;
  const loose = checkLoose(op.loose as unknown, type);
  if (loose) j.loose = loose;
  if (op.note) j.note = op.note;
  return j;
}

/**
 * A Domino's loose piece, checked: the host or the guest, whose mortises
 * take the fit as play. Only a Domino joint has one. The host is the
 * default, so it's kept as no field at all, and a joint sent again with it
 * written out or left out is the same joint.
 */
function checkLoose(raw: unknown, type: JointType): LoosePiece | undefined {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return undefined;
  if (type !== "domino") throw new OpError(`loose only applies to domino joints, not ${type}`);
  if (!LOOSE_PIECES.includes(raw as LoosePiece)) {
    throw new OpError(`loose names the piece whose Domino mortises get the play, "host" or "guest", not ${JSON.stringify(raw)}`);
  }
  return raw === "guest" ? "guest" : undefined;
}

/**
 * A housing's stops, checked: an edge the housing stops short of, with how
 * far, for one or both of the two edges it runs between. Which two those
 * are depends on where the parts sit, so derive checks that. An empty stop
 * is no stop.
 */
function checkStop(d: Design, raw: unknown, id: string, type: JointType): Joint["stop"] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw shapeError("stop");
  const given = Object.entries(raw as Record<string, unknown>).filter(([, v]) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === ""));
  if (!given.length) return undefined;
  const unknown = given.map(([k]) => k).filter((k) => !(FACES as readonly string[]).includes(k));
  if (unknown.length) {
    throw new OpError(`stop takes the edges a housing stops short of, from ${FACES.join(", ")}, not ${unknown.map((k) => `"${k}"`).join(" or ")}. Example: ${fieldExample("stop")}`);
  }
  if (!canStop(type)) throw new OpError(`stop only applies to dado, groove, rabbet and dado_rabbet joints, not ${type}`);
  const faces = FACES.filter((f) => given.some(([k]) => k === f));
  if (new Set(faces.map((f) => FACE_AXIS[f])).size > 1) {
    throw new OpError(`A housing runs between two edges, so it stops short of the back and the front, the bottom and the top, or the left and the right, not the ${faces.join(" and the ")}`);
  }
  const out: Partial<Record<Face, string>> = {};
  for (const f of faces) {
    const what = `the ${f} stop of joint ${id}`;
    out[f] = checkExpr((raw as Record<string, unknown>)[f], what);
    checkRefs(d, out[f]!, what);
  }
  return out;
}

/** A stand-in box, checked. */
function checkBox(op: Extract<Op, { op: "add_unverified_box" }>): UnverifiedBox {
  const id = checkId(op.id, "Part id");
  const corner = (v: unknown, field: "min_mm" | "max_mm") => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(isNumber)) throw shapeError(field);
    return [...v] as [number, number, number];
  };
  const min = corner(op.min_mm, "min_mm");
  const max = corner(op.max_mm, "max_mm");
  if (min.some((v, i) => v >= max[i]!)) throw new OpError("Each min_mm value must be below its max_mm value");
  const u: UnverifiedBox = { id, name: need(op.name, "name"), min_mm: min, max_mm: max, reason: need(op.reason, "reason") };
  if (op.request_id) u.request_id = op.request_id;
  return u;
}

function change(d: Design, op: Op): Design {
  switch (op.op) {
    case "set_param": {
      const name = checkId(op.name, "Parameter name");
      const expr = checkExpr(op.expr, `parameter ${name}`);
      checkRefs(d, expr, `parameter ${name}`);
      const unit = oneOf(op.unit ?? "mm", PARAM_UNITS, "unit");
      const p: Param = { name, expr, unit };
      if (op.min !== undefined) p.min = finite(op.min, "min");
      if (op.max !== undefined) p.max = finite(op.max, "max");
      if (op.step !== undefined) p.step = finite(op.step, "step");
      if (op.note) p.note = op.note;
      const existing = d.params.find((x) => x.name === name);
      if (existing && op.min === undefined && existing.min !== undefined) p.min = existing.min;
      if (existing && op.max === undefined && existing.max !== undefined) p.max = existing.max;
      if (existing && op.step === undefined && existing.step !== undefined) p.step = existing.step;
      if (existing && !op.note && existing.note) p.note = existing.note;
      return { ...d, params: upsert(d.params, p, (x) => x.name === name) };
    }
    case "delete_param": {
      if (!d.params.some((p) => p.name === op.name)) throw new OpError(`There's no parameter "${op.name}"`);
      const users = usedBy(d, op.name, false);
      if (users.length) throw new OpError(`Parameter ${op.name} is still used by ${users.join(", ")}`);
      return { ...d, params: d.params.filter((p) => p.name !== op.name) };
    }
    case "define_material": {
      const id = checkId(op.id, "Material id");
      const m: Material = {
        id,
        name: need(op.name, "name"),
        kind: oneOf(op.kind, ["sheet", "solid"] as const, "kind"),
        thickness_mm: finite(op.thickness_mm, "thickness_mm"),
        grained: !!op.grained,
      };
      if (m.thickness_mm <= 0) throw new OpError("thickness_mm must be above 0");
      if (op.nominal_thickness_mm !== undefined) m.nominal_thickness_mm = finite(op.nominal_thickness_mm, "nominal_thickness_mm");
      if (op.sheet_sizes_mm !== undefined) {
        const sizes: unknown = op.sheet_sizes_mm;
        if (!Array.isArray(sizes) || sizes.some((s) => !Array.isArray(s) || s.length !== 2 || !s.every(isNumber))) throw shapeError("sheet_sizes_mm");
        m.sheet_sizes_mm = sizes.map(([l, w]) => [l, w] as [number, number]);
      }
      if (op.board_max_length_mm !== undefined) m.board_max_length_mm = finite(op.board_max_length_mm, "board_max_length_mm");
      if (op.board_max_width_mm !== undefined) m.board_max_width_mm = finite(op.board_max_width_mm, "board_max_width_mm");
      if (op.species !== undefined && op.species !== null && op.species !== "") {
        const species = String(op.species);
        if (!SPECIES[species]) throw new OpError(`Species "${species}" isn't known. Use one of: ${SPECIES_IDS.join(", ")}`);
        m.species = species;
      } else if (op.species === undefined) {
        // Redefining a material keeps its species unless told otherwise.
        const old = d.materials.find((x) => x.id === id)?.species;
        if (old) m.species = old;
      }
      if (op.note) m.note = op.note;
      const next = { ...d, materials: upsert(d.materials, m, (x) => x.id === id) };
      // Sheet sizes don't apply to solid timber, nor lengths to sheets.
      return d.materials.some((x) => x.id === id && x.kind !== m.kind) ? withoutStock(next, id) : next;
    }
    case "delete_material": {
      const users = d.parts.filter((p) => p.material === op.id).map((p) => p.id);
      if (users.length) throw new OpError(`Material ${op.id} is still used by ${users.join(", ")}`);
      return withoutStock(
        withoutFinishes({ ...d, materials: d.materials.filter((m) => m.id !== op.id) }, (t) => t === `material:${op.id}`),
        op.id,
      );
    }
    case "add_panel": {
      const { op: _op, ...rest } = op;
      const existing = d.parts.find((p) => p.id === rest.id);
      if (!existing) notOverall(rest.id);
      // add_panel brings no cuts of its own, so cuts made since don't count against it.
      if (existing) return readd(d, "Part", existing, () => checkPanel(d, rest as Panel), rest.cuts === undefined ? ["cuts"] : [], "Use update_panel to change it, or pick a new id");
      if (partExists(d, rest.id)) throw new OpError(`Part "${rest.id}" already exists as a stand-in box. delete_part it first to replace it, or pick a new id`);
      const p = checkPanel(d, rest as Panel);
      return { ...d, parts: [...d.parts, p] };
    }
    case "update_panel": {
      const cur = d.parts.find((p) => p.id === op.id);
      if (!cur) throw new OpError(`There's no panel "${op.id}"`);
      const { op: _op, ...patch } = op;
      const merged = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Panel;
      const p = checkPanel(d, merged, cur);
      return { ...d, parts: d.parts.map((x) => (x.id === op.id ? p : x)) };
    }
    case "set_edge_cut":
    case "set_cutout":
    case "set_edge_bevel": {
      const panel = panelFor(d, op.id);
      const kind = op.op === "set_edge_cut" ? "edge" : op.op === "set_cutout" ? "cutout" : "bevel";
      const { op: _op, id: _id, cut: cutId, ...fields } = op as Record<string, unknown>;
      const cut = checkCut(d, panel, { ...fields, id: cutId, kind });
      const old = panel.cuts?.find((c) => c.id === cut.id);
      if (old && old.kind !== cut.kind) {
        const [name, tool] = CUT_KINDS[old.kind];
        throw new OpError(`${panel.id} already has ${name} called ${cut.id}. Change it with ${tool}, or delete_cut it first`);
      }
      const next = checkPanel(d, { ...panel, cuts: upsert(panel.cuts ?? [], cut, (c) => c.id === cut.id) });
      return { ...d, parts: d.parts.map((x) => (x.id === panel.id ? next : x)) };
    }
    case "delete_cut": {
      const panel = panelFor(d, op.id);
      if (!panel.cuts?.some((c) => c.id === op.cut)) {
        const ids = (panel.cuts ?? []).map((c) => c.id);
        throw new OpError(`${panel.id} has no cut "${String(op.cut)}". ${ids.length ? `Its cuts: ${ids.join(", ")}` : "It has no cuts"}`);
      }
      const next: Panel = { ...panel, cuts: panel.cuts.filter((c) => c.id !== op.cut) };
      if (!next.cuts!.length) delete next.cuts;
      return { ...d, parts: d.parts.map((x) => (x.id === panel.id ? next : x)) };
    }
    case "delete_part": {
      if (!partExists(d, op.id)) throw new OpError(`There's no part "${op.id}"`);
      const users = usedBy(d, op.id, true);
      if (users.length) throw new OpError(`${op.id} is still used by ${users.join(", ")}. Change those first`);
      return withoutFinishes({
        ...d,
        parts: d.parts.filter((p) => p.id !== op.id),
        unverified: d.unverified.filter((u) => u.id !== op.id),
        // A joint on one of its copies, such as shelf#2, goes with it.
        joints: d.joints.filter((j) => partRefParts(j.host).source !== op.id && partRefParts(j.guest).source !== op.id),
        arrays: d.arrays
          .map((a) => ({ ...a, parts: a.parts.filter((p) => p !== op.id) }))
          .filter((a) => a.parts.length > 0),
        hardware: d.hardware
          .map((h) => ({ ...h, connects: h.connects.filter((c) => c !== op.id) }))
          .filter((h) => h.connects.length > 0),
      }, (t) => {
        const target = parseFinishTarget(t);
        return !!target && target.kind !== "material" && partRefParts(target.part).source === op.id;
      });
    }
    case "add_joint": {
      const existing = d.joints.find((j) => j.id === op.id);
      if (existing) return readd(d, "Joint", existing, () => checkJoint(d, op), [], "To change it, delete_joint it and add it again, or pick a new id");
      return { ...d, joints: [...d.joints, checkJoint(d, op)] };
    }
    case "delete_joint": {
      if (!d.joints.some((j) => j.id === op.id)) throw new OpError(`There's no joint "${op.id}"`);
      return { ...d, joints: d.joints.filter((j) => j.id !== op.id) };
    }
    case "set_array": {
      const id = checkId(op.id, "Array id");
      if (!Array.isArray(op.parts) || op.parts.length === 0 || op.parts.some((p) => typeof p !== "string")) throw shapeError("parts");
      for (const p of op.parts) {
        if (!d.parts.some((x) => x.id === p)) throw new OpError(`Array part "${p}" isn't a panel`);
        const other = d.arrays.find((a) => a.id !== id && a.parts.includes(p));
        if (other) throw new OpError(`${p} is already in array ${other.id}. A part can be in one array`);
      }
      const a: ArrayPattern = {
        id,
        parts: op.parts,
        axis: oneOf(op.axis, AXES, "axis"),
        count: checkExpr(op.count, `the count of array ${id}`),
        pitch: checkExpr(op.pitch, `the pitch of array ${id}`),
      };
      checkRefs(d, a.count, `the count of array ${id}`);
      checkRefs(d, a.pitch, `the pitch of array ${id}`);
      return { ...d, arrays: upsert(d.arrays, a, (x) => x.id === id) };
    }
    case "delete_array": {
      if (!d.arrays.some((a) => a.id === op.id)) throw new OpError(`There's no array "${op.id}"`);
      return { ...d, arrays: d.arrays.filter((a) => a.id !== op.id) };
    }
    case "set_hardware": {
      const id = checkId(op.id, "Hardware id");
      if (!Array.isArray(op.connects) || op.connects.length === 0) throw shapeError("connects");
      const connects = op.connects.map((c) => checkPartRef(d, c, "connects"));
      const qty = op.qty === undefined ? 1 : finite(op.qty, "qty");
      const h: Hardware = { id, kind: need(op.kind, "kind"), name: need(op.name, "name"), connects, qty };
      if (op.spec) {
        const spec: unknown = op.spec;
        if (typeof spec !== "object" || Array.isArray(spec) || Object.values(spec as object).some((v) => typeof v !== "number" && typeof v !== "string")) throw shapeError("spec");
        h.spec = op.spec;
      }
      if (op.library_part) h.library_part = String(op.library_part);
      if (op.shape !== undefined) {
        try {
          h.shape = validateLibraryPart({ id: "check", name: "check", kind: "other", sources: [{ note: "check" }], specs: {}, shape: op.shape }).shape;
        } catch (e) {
          throw new OpError((e as Error).message);
        }
      }
      if (op.place !== undefined) {
        if (!h.shape) throw new OpError("place needs a model: give library_part or shape");
        const pl: unknown = op.place;
        if (typeof pl !== "object" || pl === null || Array.isArray(pl) || Object.keys(pl).some((k) => !["x", "y", "z", "length_axis"].includes(k))) throw shapeError("place");
        const given = pl as Record<string, unknown>;
        const place: NonNullable<Hardware["place"]> = { x: "", y: "", z: "" };
        for (const a of AXES) {
          place[a] = checkExpr(given[a], `place.${a} of ${id}`);
          checkRefs(d, place[a], `place.${a} of ${id}`);
        }
        if (given.length_axis !== undefined) place.length_axis = oneOf(given.length_axis, AXES, "place.length_axis");
        h.place = place;
      }
      if (op.on_floor) h.on_floor = true;
      if (op.note) h.note = op.note;
      // A placeholder such as wax glides would read as a line to buy.
      if (!hasPartToBuy(h)) {
        throw new OpError(
          `${h.name} (${id}) names nothing to buy: it has no library_part and no spec. Hardware is only what you buy, so give library_part, or the maker's figures in spec, such as {"length_mm": 450}. ` +
            `Wooden runners and glides are timber: add each with add_panel, tagged ${RUNNER_TAG}, and the drawer slides on it with no hardware`,
        );
      }
      return { ...d, hardware: upsert(d.hardware, h, (x) => x.id === id) };
    }
    case "delete_hardware": {
      if (!d.hardware.some((h) => h.id === op.id)) throw new OpError(`There's no hardware "${op.id}"`);
      return { ...d, hardware: d.hardware.filter((h) => h.id !== op.id) };
    }
    case "set_rule": {
      const id = checkId(op.id, "Rule id");
      const expr = checkExpr(op.expr, `rule ${id}`);
      checkRefs(d, expr, `rule ${id}`, [], true);
      const r: Rule = { id, expr, severity: oneOf(op.severity ?? "error", SEVERITIES, "severity"), message: need(op.message, "message") };
      return { ...d, rules: upsert(d.rules, r, (x) => x.id === id) };
    }
    case "delete_rule": {
      if (!d.rules.some((r) => r.id === op.id)) throw new OpError(`There's no rule "${op.id}"`);
      return { ...d, rules: d.rules.filter((r) => r.id !== op.id) };
    }
    case "add_unverified_box": {
      const existing = d.unverified.find((u) => u.id === op.id);
      if (existing) return readd(d, "Stand-in box", existing, () => checkBox(op), [], "To change it, delete_part it and add it again, or pick a new id");
      if (partExists(d, op.id)) throw new OpError(`Part "${op.id}" already exists as a panel. Pick a new id`);
      notOverall(op.id);
      return { ...d, unverified: [...d.unverified, checkBox(op)] };
    }
    case "set_plan": {
      const p = op.plan;
      need(p?.summary, "plan.summary");
      const key_dims = (p.key_dims ?? []).map((dim) => ({ ...dim, expr: checkExpr(dim.expr, `plan dimension "${dim.label}"`) }));
      for (const dim of key_dims) finite(dim.expected_mm, `plan dimension "${dim.label}" expected_mm`);
      return {
        ...d,
        plan: {
          status: "proposed",
          summary: p.summary,
          parts: p.parts ?? [],
          key_dims,
          joints: p.joints ?? [],
          assumptions: p.assumptions ?? [],
        },
      };
    }
    case "set_plan_status": {
      if (!d.plan) throw new OpError("There's no plan yet");
      return { ...d, plan: { ...d.plan, status: oneOf(op.status, ["proposed", "approved", "changes_requested"] as const, "status") } };
    }
    case "set_finish": {
      if (!Array.isArray(op.targets) || op.targets.length === 0) throw shapeError("targets");
      if (op.variation !== undefined) {
        // Named, so it lands there even if someone has moved to another since it was asked for.
        const { variation, ...rest } = op;
        try {
          const on = d.variation;
          const there = changeVariation(d, { action: "pick", variation });
          const done = applyOp(there, rest);
          return there === d ? done : changeVariation(done, { action: "pick", variation: on! });
        } catch (e) {
          throw e instanceof VariationError ? new OpError(e.message) : e;
        }
      }
      let finish: string | null;
      try {
        finish = askedFinish(op, op.targets);
      } catch (e) {
        throw e instanceof FinishError ? new OpError(e.message) : e;
      }
      let next = { ...(d.finishes ?? {}) };
      const every = op.targets.includes(EXPOSED);
      const except = op.except ?? [];
      if (!Array.isArray(except)) throw shapeError("except");
      if (except.length && !every) throw new OpError(`except only goes with the target "${EXPOSED}"`);
      // A colour on a material or a whole piece covers everything in it, so
      // colours set inside it give way. Set the broad colour first, then any
      // exceptions.
      if (finish) {
        for (const raw of op.targets) for (const key of finishesInside(d, String(raw))) delete next[key];
      }
      if (every) {
        const broad = op.targets.find((t) => t !== EXPOSED && parseFinishTarget(String(t))?.kind !== "face");
        if (broad !== undefined) throw new OpError(`Only single faces, such as "shelf.top", go with the target "${EXPOSED}", and "${String(broad)}" isn't one. Finish it in its own step`);
        try {
          next = finishExposed({ finishes: next }, derive(d).parts, finish, except.map(String));
        } catch (e) {
          throw e instanceof FinishError ? new OpError(e.message) : e;
        }
      }
      for (const raw of op.targets) {
        if (raw === EXPOSED) continue;
        const t = parseFinishTarget(String(raw));
        if (!t) throw new OpError(`Target "${String(raw)}" must be "${EXPOSED}", "material:<id>", "<part>" or "<part>.<face>", with a face of ${FACES.join(", ")}`);
        if (t.kind === "material" && !d.materials.some((m) => m.id === t.material)) throw new OpError(`There's no material "${t.material}"`);
        if (t.kind !== "material") {
          const { source } = partRefParts(t.part);
          if (!partExists(d, source)) throw new OpError(`There's no part "${source}"`);
        }
        if (finish) next[String(raw)] = finish;
        else delete next[String(raw)];
      }
      const out: Design = { ...d, finishes: next };
      if (!Object.keys(next).length) delete out.finishes;
      return out;
    }
    case "set_variation":
      try {
        return changeVariation(d, op);
      } catch (e) {
        throw e instanceof VariationError ? new OpError(e.message) : e;
      }
    case "set_stock":
      return checkStock(d, op);
    case "rename_design":
      return { ...d, name: need(op.name, "name") };
    case "clear_design":
      return { ...emptyDesign(d.name) };
    default: {
      const unknown = (op as { op: string }).op;
      throw new OpError(`Unknown operation "${unknown}"`);
    }
  }
}

/** Applies operations in order. Nothing changes unless all of them succeed. */
export function applyOps(d: Design, ops: Op[]): Design {
  let cur = d;
  ops.forEach((op, i) => {
    try {
      cur = applyOp(cur, op);
    } catch (e) {
      if (e instanceof OpError && ops.length > 1) throw new OpError(`Operation ${i + 1} (${op.op}): ${e.message}`);
      throw e;
    }
  });
  return cur;
}
