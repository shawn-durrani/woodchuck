// Colour variations of one design: the same piece in other finishes, to
// compare side by side. Each has a name and its own finishes, and shares
// everything else, so a size changed on one changes on them all.
//
// The one you're on is the design itself, with its finishes where they
// always are. So the drawings, the oil needed, history and undo need know
// nothing about variations. The others keep their finishes in the list.

import type { ColourVariation, Design } from "./types.js";

/** Few enough to stand in one row and still tell apart. */
export const MAX_VARIATIONS = 8;
export const MAX_VARIATION_NAME = 40;

export class VariationError extends Error {}

/** A variation as it stands, with its finishes wherever they're kept. */
export interface VariationNow {
  name: string;
  finishes: Record<string, string>;
  /** The one the design is on. */
  on: boolean;
}

type Coloured = Pick<Design, "finishes" | "variations" | "variation">;

/** Every variation in order, or none for a design with just the one set of colours. */
export function variationsOf(d: Coloured): VariationNow[] {
  return (d.variations ?? []).map((v) => {
    const on = v.name === d.variation;
    return { name: v.name, finishes: (on ? d.finishes : v.finishes) ?? {}, on };
  });
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The variation called this, whatever its capitals. */
export const variationNamed = (d: Coloured, name: string): VariationNow | undefined => variationsOf(d).find((v) => same(v.name, name.trim()));

/** A name tidied and checked, and free unless it's this variation's own. */
function checkName(all: readonly VariationNow[], raw: unknown, own?: string): string {
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > MAX_VARIATION_NAME) throw new VariationError(`Give the variation a name of 1 to ${MAX_VARIATION_NAME} characters`);
  if (all.some((v) => v.name !== own && same(v.name, name))) throw new VariationError(`There's already a variation called "${name}"`);
  return name;
}

/** The first of "Colours 1", "Colours 2" and so on that isn't taken. */
function freeName(all: readonly VariationNow[]): string {
  for (let n = all.length + 1; ; n++) if (!all.some((v) => same(v.name, `Colours ${n}`))) return `Colours ${n}`;
}

function find(all: readonly VariationNow[], name: unknown): VariationNow {
  const v = typeof name === "string" ? all.find((x) => same(x.name, name.trim())) : undefined;
  if (v) return v;
  throw new VariationError(all.length ? `There's no variation called "${String(name ?? "")}". There ${all.length > 1 ? "are" : "is"} ${all.map((x) => `"${x.name}"`).join(", ")}` : "This design has no colour variations yet. Add one first");
}

/** The design with this list of variations, on the one named. One on its own is just the design. */
function withVariations(d: Design, all: readonly { name: string; finishes: Record<string, string> }[], on: string): Design {
  const { finishes: _f, variations: _v, variation: _o, ...rest } = d;
  const now = all.find((v) => v.name === on)!.finishes;
  const out: Design = { ...rest, ...(Object.keys(now).length ? { finishes: now } : {}) };
  if (all.length < 2) return out;
  return {
    ...out,
    variations: all.map((v): ColourVariation => (v.name === on || !Object.keys(v.finishes).length ? { name: v.name } : { name: v.name, finishes: v.finishes })),
    variation: on,
  };
}

export const VARIATION_ACTIONS = ["add", "pick", "rename", "delete"] as const;
export type VariationAction = (typeof VARIATION_ACTIONS)[number];

/** What add, pick, rename and delete do. A change that isn't one gives back the same design. */
export function changeVariation(d: Design, op: { action: VariationAction; variation?: string; name?: string }): Design {
  const all = variationsOf(d);
  switch (op.action) {
    case "add": {
      // The first one added makes two, since the colours already there become a variation as well.
      const from = all.length ? all : [{ name: "Colours 1", finishes: d.finishes ?? {}, on: true }];
      if (from.length >= MAX_VARIATIONS) throw new VariationError(`A design holds up to ${MAX_VARIATIONS} colour variations. Delete one first`);
      const name = op.name === undefined ? freeName(from) : checkName(from, op.name);
      const copied = op.variation === undefined ? from.find((v) => v.on)! : find(from, op.variation);
      return withVariations(d, [...from, { name, finishes: { ...copied.finishes } }], name);
    }
    case "pick": {
      const v = find(all, op.variation);
      return v.on ? d : withVariations(d, all, v.name);
    }
    case "rename": {
      const v = find(all, op.variation);
      const name = checkName(all, op.name, v.name);
      if (name === v.name) return d;
      const next = all.map((x) => (x === v ? { ...x, name } : x));
      return withVariations(d, next, next.find((x) => x.on)!.name);
    }
    case "delete": {
      const v = find(all, op.variation);
      const at = all.indexOf(v);
      const left = all.filter((x) => x !== v);
      return withVariations(d, left, v.on ? left[Math.min(at, left.length - 1)]!.name : left.find((x) => x.on)!.name);
    }
    default:
      throw new VariationError(`action must be one of ${VARIATION_ACTIONS.join(", ")}`);
  }
}

/** Whether a design file's variations are in order, so a file from elsewhere can't bring a broken list. */
export function variationsHold(d: { variations?: unknown; variation?: unknown }): boolean {
  if (d.variations === undefined && d.variation === undefined) return true;
  const all = d.variations;
  if (!Array.isArray(all) || all.length < 2 || all.length > MAX_VARIATIONS) return false;
  const names = all.map((v) => (v && typeof v === "object" && typeof v.name === "string" ? v.name : ""));
  if (names.some((n) => !n || n.length > MAX_VARIATION_NAME || n !== n.replace(/\s+/g, " ").trim()) || new Set(names.map((n) => n.toLowerCase())).size !== names.length) return false;
  const held = (f: unknown) => f === undefined || (!!f && typeof f === "object" && !Array.isArray(f) && Object.values(f).every((x) => typeof x === "string"));
  return all.every((v) => held(v.finishes) && !(v.name === d.variation && v.finishes !== undefined)) && typeof d.variation === "string" && names.includes(d.variation);
}
