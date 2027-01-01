// Finishes: what goes on the wood, and where. A finish is set on a
// material, a whole part or one face of a part. A face beats its part,
// and a part beats its material. Anything with no finish is raw timber.
//
// Linolie's Satin Wood Oil colours were sampled on 3 October 2026 from
// the photos on its product page, which all show the oil on Douglas fir.
// Each colour is split into two parts. A tint darkens the wood like a
// dye and lets the grain through. A pigment covers the wood, and `cover`
// says how much. How much grain shows in each photo sets the cover.
// `fitFinish` splits each photo into a tint and a pigment that add back
// up to it on the fir in Natur's photo, and on other species the result
// is an estimate, so order a wet sample before you commit. The tint and
// pigment below are its output: after changing a swatch or a cover, run
// `npx tsx scripts/fit-oil-colours.ts` to write them again.
//
// A finish can also fade from one colour to the next, or to bare timber. A
// fade is stored as one line of text, like any other finish, so history,
// undo and copies treat it the same. `Fade` says what's in it. Its colours
// go on in order, each over the last, and `layFilms` works out what shows
// through. A two-colour grain finish is stored the same way, and
// `GrainFinish` says what's in it.

import { SPECIES, speciesOf, type Species } from "./species.js";
import { FACE_AXIS, FACE_IS_MAX, FACES, type Design, type Face } from "./types.js";
import { AXIS_INDEX, type Box, type DerivedPart } from "./derive.js";
import { faceAreas } from "./profile.js";

export interface FinishColour {
  id: string;
  /** The number in the maker's colour card. */
  number?: number;
  name: string;
  /** The colour as the maker photographed it, on its palette's sample timber. */
  swatch?: string;
  /**
   * What the finish starts from: the timber darkened by oil (the usual), or
   * the bare timber, for finishes made to keep wood looking untreated.
   */
  base?: "oiled" | "raw";
  /** How shiny it dries. Satin unless it says otherwise. */
  sheen?: "matt" | "satin";
  /** A line on what it's for, when the name doesn't say. */
  note?: string;
  /** What its maker says must go over it on furniture. */
  topcoat?: string;
  /** How much of each of red, green and blue light the oil lets through, in linear light. */
  tint: [number, number, number];
  /** How much the pigment covers the wood, from 0 to 1. */
  cover: number;
  /** The covering pigment's colour. */
  pigment: string;
}

export interface FinishPalette {
  id: string;
  maker: string;
  name: string;
  url: string;
  /** Area one litre covers with the usual number of coats. */
  m2_per_litre: number;
  coats: number;
  /** The species its swatches were photographed on, when there are photos. */
  photographed_on?: string;
  /** Where its colours come from, in a sentence. */
  source: string;
  colours: FinishColour[];
}

/** Linolie's own coat for fixing its richest colours. */
const LAKPOLISH = "Linolie's Lakpolish";

const SATIN_WOOD_OIL: FinishColour[] = [
  { id: "wien", number: 1, name: "Wien", swatch: "#28312e", tint: [0.0336, 0.0487, 0.0433], cover: 0.3, pigment: "#284d52" },
  { id: "brighton", number: 2, name: "Brighton", swatch: "#54683c", tint: [0.1406, 0.2195, 0.0716], cover: 0.3, pigment: "#549d68" },
  { id: "osby", number: 3, name: "Øsby", swatch: "#c4b16b", tint: [1, 1, 1], cover: 0.902, pigment: "#c3b56e" },
  { id: "hanoi", number: 4, name: "Hanoi", swatch: "#969073", tint: [1, 1, 1], cover: 0.839, pigment: "#879279" },
  { id: "london", number: 5, name: "London", swatch: "#635646", tint: [0.3532, 0.3532, 0.3532], cover: 0.608, pigment: "#465852" },
  { id: "verona", number: 6, name: "Verona", swatch: "#6d8063", tint: [0.638, 0.9006, 0.5206], cover: 0.734, pigment: "#47806e" },
  { id: "haderslev", number: 7, name: "Haderslev", swatch: "#afb69c", tint: [1, 1, 1], cover: 0.86, pigment: "#a9bca5" },
  { id: "ella_o", number: 8, name: "Ella Ø", swatch: "#8e9c87", tint: [1, 1, 1], cover: 0.748, pigment: "#6ca295" },
  { id: "budapest", number: 9, name: "Budapest", swatch: "#768872", tint: [0.7005, 0.952, 0.6507], cover: 0.713, pigment: "#4e8a80" },
  { id: "mombasa", number: 10, name: "Mombasa", swatch: "#a19b8d", tint: [1, 1, 1], cover: 0.853, pigment: "#979e95" },
  { id: "nordkap", number: 11, name: "Nordkap", swatch: "#345951", tint: [0.0778, 0.2263, 0.1864], cover: 0.51, pigment: "#276a6b" },
  { id: "rio_de_janeiro", number: 12, name: "Rio de Janeiro", swatch: "#023d31", tint: [0.001, 0.074, 0.0487], cover: 0.3, pigment: "#025f56" },
  { id: "amsterdam", number: 13, name: "Amsterdam", swatch: "#2b3a3a", tint: [0.0383, 0.0671, 0.0671], cover: 0.3, pigment: "#2b5a65" },
  { id: "namche_bazar", number: 14, name: "Namche Bazar", swatch: "#8baaa1", tint: [1, 1, 1], cover: 0.832, pigment: "#77b0ac" },
  { id: "dublin", number: 15, name: "Dublin", swatch: "#1d1e22", tint: [0.0195, 0.0206, 0.0254], cover: 0.3, pigment: "#1d323f" },
  { id: "tokyo", number: 16, name: "Tokyo", swatch: "#14181c", tint: [0.0111, 0.0145, 0.0184], cover: 0.3, pigment: "#142935" },
  { id: "lissabon", number: 17, name: "Lissabon", swatch: "#222a2c", tint: [0.0254, 0.0367, 0.0399], cover: 0.3, pigment: "#22434f" },
  { id: "ankara", number: 18, name: "Ankara", swatch: "#295d6a", tint: [0.0639, 0.3155, 0.4155], cover: 0.615, pigment: "#1b6580" },
  { id: "athen", number: 19, name: "Athen", swatch: "#629aa0", tint: [0.6051, 1, 1], cover: 0.776, pigment: "#3d9fb0" },
  { id: "paris", number: 20, name: "Paris", swatch: "#162434", tint: [0.0127, 0.028, 0.0544], cover: 0.3, pigment: "#163a5b" },
  { id: "oslo", number: 21, name: "Oslo", swatch: "#c6c9c5", tint: [1, 1, 1], cover: 0.804, pigment: "#c3d5d7" },
  { id: "svinklov", number: 22, name: "Svinkløv", swatch: "#c6b4a5", tint: [1, 1, 1], cover: 0.769, pigment: "#c3bfb6" },
  { id: "ribe", number: 23, name: "Ribe", swatch: "#3f3e3a", tint: [0.0788, 0.0788, 0.0788], cover: 0.3, pigment: "#3f6064" },
  { id: "kyoto", number: 24, name: "Kyoto", swatch: "#302e34", tint: [0.0469, 0.0469, 0.0469], cover: 0.3, pigment: "#30485c" },
  { id: "tel_aviv", number: 25, name: "Tel Aviv", swatch: "#dcc6b6", tint: [1, 1, 1], cover: 0.629, pigment: "#e3e1da" },
  { id: "nuuk", number: 26, name: "Nuuk", swatch: "#dfc1a7", tint: [1, 1, 1], cover: 0.569, pigment: "#eae1cf" },
  { id: "thorshavn", number: 27, name: "Thorshavn", swatch: "#72645a", tint: [0.4104, 0.4104, 0.4104], cover: 0.545, pigment: "#566c70" },
  { id: "glasgow", number: 28, name: "Glasgow", swatch: "#666762", tint: [0.4213, 0.4301, 0.3873], cover: 0.65, pigment: "#466d73" },
  { id: "berlin", number: 29, name: "Berlin", swatch: "#4f4943", tint: [0.1675, 0.1675, 0.1675], cover: 0.482, pigment: "#3e575b" },
  { id: "gent", number: 30, name: "Gent", swatch: "#465a6e", tint: [0.1368, 0.2283, 0.3482], cover: 0.503, pigment: "#366c91" },
  { id: "helsinki", number: 31, name: "Helsinki", swatch: "#98b4bb", tint: [1, 1, 1], cover: 0.881, pigment: "#8eb9c4" },
  { id: "delft", number: 32, name: "Delft", swatch: "#242b44", tint: [0.028, 0.0383, 0.0916], cover: 0.3, pigment: "#244575", topcoat: LAKPOLISH, note: "On furniture it needs Linolie's Lakpolish over it, so the colour doesn't rub off" },
  { id: "blavand", number: 33, name: "Blåvand", swatch: "#739caf", tint: [1, 1, 1], cover: 0.867, pigment: "#599fb9" },
  { id: "aarhus", number: 34, name: "Aarhus", swatch: "#272834", tint: [0.0322, 0.0336, 0.0544], cover: 0.3, pigment: "#27405b" },
  { id: "toulouse", number: 35, name: "Toulouse", swatch: "#656879", tint: [0.4126, 0.4389, 0.6063], cover: 0.65, pigment: "#456e8e" },
  { id: "cairo", number: 36, name: "Cairo", swatch: "#939aac", tint: [1, 1, 1], cover: 0.839, pigment: "#839db8" },
  // Once spelt Mombai here. Saved designs hold the id, so that stays.
  { id: "mombai", number: 37, name: "Mumbai", swatch: "#322c2d", tint: [0.0506, 0.0506, 0.0506], cover: 0.3, pigment: "#32434f" },
  { id: "dubrovnik", number: 38, name: "Dubrovnik", swatch: "#b7a9b8", tint: [1, 1, 1], cover: 0.832, pigment: "#b1afc5" },
  { id: "floriana", number: 39, name: "Floriana", swatch: "#cb3b5e", tint: [1, 0.6225, 1], cover: 0.797, pigment: "#ca2362" },
  { id: "honolulu", number: 40, name: "Honolulu", swatch: "#3e2e2d", tint: [0.0764, 0.0764, 0.0764], cover: 0.3, pigment: "#3e3e4d" },
  { id: "prag", number: 41, name: "Prag", swatch: "#c3b5b6", tint: [1, 1, 1], cover: 0.867, pigment: "#c1bbc0" },
  { id: "katmandu", number: 42, name: "Katmandu", swatch: "#b89497", tint: [1, 1, 1], cover: 0.846, pigment: "#b396a0" },
  { id: "nice", number: 43, name: "Nice", swatch: "#dfb6a9", tint: [1, 1, 1], cover: 0.839, pigment: "#e2bdb4" },
  { id: "sofia", number: 44, name: "Sofia", swatch: "#836c68", tint: [1, 1, 1], cover: 0.797, pigment: "#63646e" },
  { id: "havana", number: 45, name: "Havana", swatch: "#cd978b", tint: [1, 1, 1], cover: 0.888, pigment: "#cd9991" },
  { id: "beijing", number: 46, name: "Beijing", swatch: "#bc5b44", tint: [1, 0.8467, 0.7746], cover: 0.643, pigment: "#b03e45" },
  { id: "moskva", number: 47, name: "Moskva", swatch: "#d5202e", tint: [1, 0.1192, 0.1923], cover: 0.65, pigment: "#d81334", topcoat: LAKPOLISH, note: "On furniture it needs Linolie's Lakpolish over it, so the colour doesn't rub off" },
  { id: "bilbao", number: 48, name: "Bilbao", swatch: "#964739", tint: [0.4835, 0.2573, 0.2165], cover: 0.3, pigment: "#964859" },
  { id: "lima", number: 49, name: "Lima", swatch: "#f4a984", tint: [1, 1, 1], cover: 0.846, pigment: "#faae8b" },
  { id: "rom", number: 50, name: "Rom", swatch: "#7a4237", tint: [0.3085, 0.2244, 0.2054], cover: 0.3, pigment: "#7a4256" },
  { id: "porto", number: 51, name: "Porto", swatch: "#593c34", tint: [0.1584, 0.1584, 0.1584], cover: 0.3, pigment: "#594654" },
  { id: "balmoral", number: 52, name: "Balmoral", swatch: "#382d28", tint: [0.0627, 0.0627, 0.0627], cover: 0.3, pigment: "#384045" },
  { id: "assisi", number: 53, name: "Assisi", swatch: "#ab897a", tint: [1, 1, 1], cover: 0.804, pigment: "#a08982" },
  { id: "nairobi", number: 54, name: "Nairobi", swatch: "#6e4f39", tint: [0.2472, 0.2472, 0.2472], cover: 0.3, pigment: "#6e6257" },
  { id: "horsens", number: 55, name: "Horsens", swatch: "#915938", tint: [0.4489, 0.4045, 0.3687], cover: 0.3, pigment: "#915b4b" },
  { id: "puerto_rico", number: 56, name: "Puerto Rico", swatch: "#936142", tint: [0.4626, 0.4626, 0.4626], cover: 0.3, pigment: "#93675b" },
  { id: "kobenhavn", number: 57, name: "København", swatch: "#795340", tint: [0.3031, 0.3031, 0.3031], cover: 0.3, pigment: "#796061" },
  { id: "pompeji", number: 58, name: "Pompeji", swatch: "#a34c34", tint: [0.5709, 0.2983, 0.2215], cover: 0.3, pigment: "#a64c4e" },
  { id: "new_delhi", number: 59, name: "New Delhi", swatch: "#bf7c56", tint: [1, 1, 1], cover: 0.748, pigment: "#b97859" },
  { id: "roussillon", number: 60, name: "Roussillon", swatch: "#bb7a34", tint: [1, 1, 1], cover: 0.762, pigment: "#b47629" },
  { id: "goteborg", number: 61, name: "Gøteborg", swatch: "#e8ae72", tint: [1, 1, 1], cover: 0.727, pigment: "#f0ba7d" },
  { id: "casablanca", number: 62, name: "Casablanca", swatch: "#ddb785", tint: [1, 1, 1], cover: 0.671, pigment: "#e3c998" },
  { id: "cusco", number: 63, name: "Cusco", swatch: "#d6b63e", tint: [1, 1, 1], cover: 0.594, pigment: "#dacf32" },
  { id: "reykjavik", number: 64, name: "Reykjavik", swatch: "#d2bc99", tint: [1, 1, 1], cover: 0.541, pigment: "#d4ddc0" },
  { id: "natur", name: "Natur", swatch: "#d0874c", tint: [1, 1, 1], cover: 0, pigment: "#000000" },
  { id: "dusseldorf", name: "Düsseldorf", swatch: "#16171a", tint: [0.0127, 0.0136, 0.0164], cover: 0.3, pigment: "#162832" },
  { id: "tokyo_lys", name: "Tokyo Lys", swatch: "#524a34", tint: [0.1338, 0.1338, 0.1338], cover: 0.3, pigment: "#526d55" },
  { id: "paris_lys", name: "Paris Lys", swatch: "#233d48", tint: [0.0266, 0.074, 0.1027], cover: 0.3, pigment: "#235f7b" },
];

export const PALETTES: FinishPalette[] = [
  {
    id: "satin_wood_oil",
    maker: "Linolie & Pigment",
    name: "Satin Wood Oil",
    url: "https://linolie.dk/en/products/satin-wood-oil.lin10.020/",
    m2_per_litre: 10,
    coats: 2,
    photographed_on: "douglas_fir",
    source: "Sampled from Linolie's photos of each colour on Douglas fir",
    colours: SATIN_WOOD_OIL,
  },
  {
    // Osmo publishes no colour photos to sample, so these are modelled from
    // its descriptions: 3044 has 1.25% white, just enough to cancel the
    // darkening a clear oil gives; 3040 has 4% for a visible whitewash.
    id: "osmo_polyx",
    maker: "Osmo",
    name: "Polyx-Oil",
    url: "https://osmouk.com/faq/wood/polyx-oil-raw-3044-vs-tints-white-3040/",
    m2_per_litre: 12,
    coats: 2,
    source: "Modelled from Osmo's descriptions of how much white each one has",
    colours: [
      {
        id: "raw_3044",
        number: 3044,
        name: "Raw",
        tint: [1, 1, 1],
        cover: 0.06,
        pigment: "#f5f2ec",
        base: "raw",
        sheen: "matt",
        note: "Keeps pale timber looking bare, with a matt sheen",
      },
      {
        id: "white_3040",
        number: 3040,
        name: "White",
        tint: [1, 1, 1],
        cover: 0.2,
        pigment: "#f5f2ec",
        base: "raw",
        note: "A light, visible whitewash with a satin sheen",
      },
      { id: "clear_satin_3032", number: 3032, name: "Clear satin", tint: [1, 1, 1], cover: 0, pigment: "#000000", note: "Clear, so it darkens the timber like any oil" },
    ],
  },
];

/** Bare timber, with nothing on it. */
export const RAW = "raw";

export interface ResolvedFinish {
  palette: FinishPalette;
  colour: FinishColour;
}

/** "Ella Ø" becomes "ella_o", as the colour ids are written. */
function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/å/g, "a")
    .replace(/æ/g, "ae")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Turns what someone typed into a finish id: "raw", or "palette/colour".
 * The colour can be its name or its number. Returns null when it's unknown.
 */
export function normaliseFinish(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (s.startsWith(FADE)) return parseFade(s) ? s : null;
  if (s.startsWith(GRAIN)) return parseGrain(s) ? s : null;
  if (s === RAW || s === "none" || s === "unfinished") return RAW;
  const slash = s.indexOf("/");
  const key = slugify(slash < 0 ? s : s.slice(slash + 1));
  // Without a palette, the first one with that colour wins; Linolie comes first.
  const palettes = slash < 0 ? PALETTES : PALETTES.filter((p) => p.id === s.slice(0, slash));
  for (const palette of palettes) {
    const colour = palette.colours.find((c) => c.id === key || String(c.number) === key || slugify(c.name) === key);
    if (colour) return `${palette.id}/${colour.id}`;
  }
  return null;
}

export function lookupFinish(id: string): ResolvedFinish | null {
  const [paletteId, colourId] = id.split("/");
  const palette = PALETTES.find((p) => p.id === paletteId);
  const colour = palette?.colours.find((c) => c.id === colourId);
  return palette && colour ? { palette, colour } : null;
}

const FADE = "fade:";
const GRAIN = "grain:";

/** Bare timber or one colour from the cards, rather than a finish made of several. */
const isColour = (id: string) => id === RAW || lookupFinish(id) !== null;

/** The most colours one fade runs through. */
export const MAX_FADE_COLOURS = 4;

/** Where one colour of a fade goes, and how thickly. All are percentages, and the first three are of the fade's length. */
export interface FadeReach {
  /** Where it starts. From 0, it's on in full from the fade's start. */
  from_pct: number;
  /** Where it ends. To 100, it's on in full to the fade's end. */
  to_pct: number;
  /** How long each of its edges takes to come in or die away, centred on where it starts or ends. 0 is a hard line. */
  soft_pct: number;
  /** How thickly it goes on. 100 is the full colour on the card, and less lets more of what's under it through. */
  strength_pct: number;
}

/** A finish that runs from one colour to the next, over each part or the whole piece. */
export interface Fade {
  /** Two to four finish ids, in the order they go on, so a later one lies over an earlier. "raw" is bare timber, which puts nothing on. */
  colours: string[];
  /** The face the fade ends up at, so "bottom" runs down. */
  towards: Face;
  /** Where the middle of an even change sits, as a percentage of the way from the start. */
  at_pct: number;
  /** How much of the length an even change takes, as a percentage. 0 is a hard line. */
  soft_pct: number;
  /** Runs over each part's own length, or over the whole piece as one. */
  across: "part" | "piece";
  /** Each colour's own settings, in the order of the colours. Without them the colours spread evenly, by at_pct and soft_pct. */
  each?: FadeReach[];
}

/** The least an even fade through three or four colours can take, so the ones between its ends always show. */
export const MIN_SOFT_THROUGH_PCT = 10;

/** What a fade takes when it isn't told: an even change over the whole length, going down. */
export const FADE_DEFAULTS = { towards: "bottom", at_pct: 50, soft_pct: 100 } as const;

/** Why a finish was refused, in words for whoever asked for it. */
export class FinishError extends Error {}

/**
 * Turns a fade someone asked for into the finish id it's stored as. Its
 * colours can be names or numbers, as anywhere else. `across` is what it
 * runs over when it doesn't say.
 */
export function fadeFinish(input: unknown, across: Fade["across"] = "part"): string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new FinishError('A fade must be an object, such as {"colours": ["moskva", "gent"], "towards": "bottom"}');
  const f = input as Partial<Record<keyof Fade, unknown>>;
  if (!Array.isArray(f.colours) || f.colours.length < 2 || f.colours.length > MAX_FADE_COLOURS) throw new FinishError(`A fade needs 2 to ${MAX_FADE_COLOURS} colours, in order, with "raw" for bare timber`);
  const colours = f.colours.map((c) => {
    const id = normaliseFinish(String(c));
    if (!id || !isColour(id)) throw new FinishError(`"${String(c)}" isn't a colour a fade can use. Give a colour's name or number, or "raw"`);
    return id;
  });
  if (colours.every((c) => c === colours[0])) throw new FinishError("A fade needs at least two different colours");
  const towards = f.towards ?? FADE_DEFAULTS.towards;
  if (!FACES.includes(towards as Face)) throw new FinishError(`A fade runs towards one of ${FACES.join(", ")}`);
  const pct = (v: unknown, name: string, fallback: number) => {
    const n = v ?? fallback;
    if (typeof n !== "number" || !(n >= 0 && n <= 100)) throw new FinishError(`A fade's ${name} must be from 0 to 100`);
    return Math.round(n);
  };
  const soft = Math.max(pct(f.soft_pct, "soft_pct", FADE_DEFAULTS.soft_pct), colours.length > 2 ? MIN_SOFT_THROUGH_PCT : 0);
  const over = f.across ?? across;
  if (over !== "part" && over !== "piece") throw new FinishError('A fade goes across each "part" or the whole "piece"');
  const at = pct(f.at_pct, "at_pct", FADE_DEFAULTS.at_pct);
  const list = colours.join(">");
  if (f.each === undefined || f.each === null) return `${FADE}${over}:${String(towards)}:${at}:${soft}:${list}`;
  if (!Array.isArray(f.each) || f.each.length !== colours.length) throw new FinishError("A fade's each needs one entry for each of its colours, in the same order");
  // What a colour leaves out is where an even spread would put it.
  const even = evenEach({ colours, at_pct: at, soft_pct: soft });
  const each = f.each.map((e: unknown, i) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw new FinishError('Each entry in a fade\'s each must be an object, such as {"from_pct": 20, "to_pct": 70}');
    const given = e as Partial<Record<keyof FadeReach, unknown>>;
    const r = Object.fromEntries(REACH.map((k) => [k, pct(given[k], k, even[i]![k])])) as unknown as FadeReach;
    if (r.to_pct <= r.from_pct) throw new FinishError(`Colour ${i + 1} of the fade has to end after it starts, so its to_pct must be above its from_pct`);
    return r;
  });
  return `${FADE}${over}:${String(towards)}:${EACH}:${each.map((r) => REACH.map((k) => r[k]).join(",")).join(">")}:${list}`;
}

const REACH = ["from_pct", "to_pct", "soft_pct", "strength_pct"] as const;

/** Stands where an even fade's at_pct would, when each colour has settings of its own. */
const EACH = "each";

/**
 * An even fade as settings on each colour, to start changing them from. They
 * are whole numbers inside the fade, so an edge that ran partly off an end,
 * or fell between two, moves a little. Only a colour that was on in full at
 * an end starts from 0 or ends at 100, since those mean just that.
 */
export function evenEach(f: Pick<Fade, "colours" | "at_pct" | "soft_pct">): FadeReach[] {
  const inside = (v: number) => Math.round(Math.min(Math.max(v * 100, 1), 99));
  return evenFilms(f).map(({ from, to, soft }) => {
    const reach = (from_pct: number, to_pct: number, soft_pct = Math.round(soft * 100)): FadeReach => ({ from_pct, to_pct, soft_pct, strength_pct: 100 });
    // A colour that lies wholly off one end keeps the least sliver there.
    if (to + soft / 2 <= 0) return reach(0, 1, 0);
    if (from - soft / 2 >= 1) return reach(99, 100, 0);
    const start = from + soft / 2 <= 0 ? 0 : inside(from);
    const end = to - soft / 2 >= 1 ? 100 : inside(to);
    if (end > start) return reach(start, end);
    return start > 1 ? reach(start - 1, start) : reach(start, start + 1);
  });
}

/** Reads a stored fade back, or null when the finish isn't one. */
export function parseFade(id: string | undefined): Fade | null {
  if (!id?.startsWith(FADE)) return null;
  const [across, towards, at, soft, list, ...rest] = id.slice(FADE.length).split(":");
  if (list === undefined || rest.length) return null;
  const fade: Fade = { colours: list.split(">"), towards: towards as Face, at_pct: FADE_DEFAULTS.at_pct, soft_pct: FADE_DEFAULTS.soft_pct, across: across as Fade["across"] };
  if (at === EACH) {
    const each = soft!.split(">").map((r) => r.split(","));
    if (each.some((r) => r.length !== REACH.length || r.some((v) => !/^\d+$/.test(v)))) return null;
    fade.each = each.map((r) => Object.fromEntries(REACH.map((k, i) => [k, Number(r[i])])) as unknown as FadeReach);
  } else {
    if (!/^\d+$/.test(at!) || !/^\d+$/.test(soft!)) return null;
    fade.at_pct = Number(at);
    fade.soft_pct = Number(soft);
  }
  try {
    // Written the one way it can be, so the same fade is always the same text.
    return fadeFinish(fade) === id ? fade : null;
  } catch {
    return null;
  }
}

/** One colour in the grain lines, and another on the timber between them. */
export interface GrainFinish {
  lines: string;
  between: string;
}

/** Turns a two-colour grain finish someone asked for into the finish id it's stored as. */
export function grainFinish(input: unknown): string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new FinishError('A grain finish must be an object, such as {"lines": "delft", "between": "moskva"}');
  const g = input as Partial<Record<keyof GrainFinish, unknown>>;
  const one = (v: unknown, where: string) => {
    if (v === undefined || v === null) throw new FinishError(`A grain finish needs a colour for ${where}`);
    const id = normaliseFinish(String(v));
    if (!id || !isColour(id)) throw new FinishError(`"${String(v)}" isn't a colour a grain finish can use. Give a colour's name or number, or "raw"`);
    return id;
  };
  const lines = one(g.lines, "lines, the grain lines");
  const between = one(g.between, "between, the timber between them");
  if (lines === between) throw new FinishError("A grain finish needs two different colours");
  return `${GRAIN}${lines}>${between}`;
}

/** Reads a stored two-colour grain finish back, or null when the finish isn't one. */
export function parseGrain(id: string | undefined): GrainFinish | null {
  if (!id?.startsWith(GRAIN)) return null;
  const [lines, between, ...rest] = id.slice(GRAIN.length).split(">");
  if (!lines || !between || rest.length || lines === between) return null;
  return isColour(lines) && isColour(between) ? { lines, between } : null;
}

/** A finish as asked for: one colour, a fade or two colours in the grain. Null clears it. */
export interface FinishAsk {
  finish?: unknown;
  fade?: unknown;
  grain?: unknown;
}

/**
 * The finish id for what someone asked for, or null to clear it. Exactly one
 * of the three has to be there. A material is usually the whole piece, so a
 * fade on one, or on every exposed surface, runs over the piece as one
 * unless it says.
 */
export function askedFinish(ask: FinishAsk, targets: unknown[]): string | null {
  const given = (["finish", "fade", "grain"] as const).filter((k) => ask[k] !== undefined && !(k !== "finish" && ask[k] === null));
  // null beside a fade or a grain finish says nothing more.
  const what = given.length > 1 && ask.finish === null ? given.filter((k) => k !== "finish") : given;
  if (what.length !== 1) throw new FinishError(what.length ? "Give one of finish, fade or grain, not several" : "Give finish for one colour, fade for one that runs into another, or grain for one in the grain lines and one between");
  if (what[0] === "fade") return fadeFinish(ask.fade, targets.some((t) => /^(material|piece):/.test(String(t))) ? "piece" : "part");
  if (what[0] === "grain") return grainFinish(ask.grain);
  if (ask.finish === null || String(ask.finish).trim() === "") return null;
  const id = normaliseFinish(String(ask.finish));
  if (id) return id;
  const cards = PALETTES.map((p) => `"${p.id}/<colour>" from the ${p.maker} ${p.name} card`).join(" or ");
  throw new FinishError(`Finish "${String(ask.finish)}" isn't known. Use "raw", or ${cards}, with a colour name or number`);
}

/** What to expect of two colours in this timber's grain, when they won't be bold. */
export function grainNote(s: Species): string | null {
  if (s.grain_hold === 0) return `${s.name} has no grain lines to hold a colour, so only the one between them shows`;
  if (s.grain_hold < 0.45) return `${s.name} has a mild grain, so expect the lines to be faint`;
  return null;
}

/** Where one colour's film runs along a fade, as shares of the length, and how thick it is, where 1 is a full coat. */
export interface FadeFilm {
  from: number;
  to: number;
  soft: number;
  strength: number;
}

/** Far enough off a fade's end that a film which starts or stops there never thins on it. The shader takes it as a number too. */
const OFF_END = 100;

/** An even fade's films. Each thins out just as the next comes in, and a soft one near an end runs off it. */
function evenFilms(f: Pick<Fade, "colours" | "at_pct" | "soft_pct">): FadeFilm[] {
  const changes = f.colours.length - 1;
  const soft = f.soft_pct / 100 / changes;
  const edge = (i: number) => f.at_pct / 100 + soft * (i - (changes - 1) / 2);
  return f.colours.map((_, i) => ({ from: i === 0 ? -OFF_END : edge(i - 1), to: i === changes ? OFF_END : edge(i), soft, strength: 1 }));
}

/** A fade's films, in the order they go on. */
export function fadeFilms(f: Fade): FadeFilm[] {
  if (!f.each) return evenFilms(f);
  return f.each.map((r) => ({ from: r.from_pct === 0 ? -OFF_END : r.from_pct / 100, to: r.to_pct === 100 ? OFF_END : r.to_pct / 100, soft: r.soft_pct / 100, strength: r.strength_pct / 100 }));
}

/** How far past an edge a place is: 0 before it, 1 after it, easing between so no line shows. */
function pastEdge(along: number, at: number, soft: number): number {
  if (soft < 1e-6) return along < at ? 0 : 1;
  const x = Math.min(Math.max((along - at) / soft + 0.5, 0), 1);
  return x * x * (3 - 2 * x);
}

/** How much of each colour's film is on at a place along a fade, from 0 at its start to 1 at its end, before its strength. An even fade's add up to 1. */
function filmsOn(f: Fade, along: number): number[] {
  return fadeFilms(f).map((r) => pastEdge(along, r.from, r.soft) * (1 - pastEdge(along, r.to, r.soft)));
}

/** How thickly each colour is on at a place along a fade, where 1 is a full coat. Colours that overlap can add up to more. */
export function fadeAmounts(f: Fade, along: number): number[] {
  const films = fadeFilms(f);
  return filmsOn(f, along).map((on, i) => on * films[i]!.strength);
}

/** Steps a soft edge is drawn in, in a gradient. */
const EDGE_STEPS = 10;

/**
 * The stops a gradient needs to draw a fade: where each goes, and the place
 * along the fade to take its colour from. The two differ only at a hard
 * edge, which has one stop from each side of it.
 */
export function fadeStops(f: Fade): { offset: number; along: number }[] {
  const stops = new Map<string, { offset: number; along: number }>();
  const add = (offset: number, along = offset) => offset >= 0 && offset <= 1 && stops.set(along.toFixed(7), { offset, along });
  for (const r of fadeFilms(f)) {
    for (const edge of [r.from, r.to]) {
      if (r.soft < 1e-6) [-1e-6, 1e-6].forEach((side) => add(edge, edge + side));
      else for (let i = 0; i <= EDGE_STEPS; i++) add(edge + r.soft * (i / EDGE_STEPS - 0.5));
    }
  }
  add(0);
  add(1);
  return [...stops.values()].sort((a, b) => a.along - b.along);
}

/** The box round the whole piece, which a fade over the piece runs across. Decor and stand-ins don't count. */
export function pieceBox(parts: Pick<DerivedPart, "nominal" | "broken" | "decor" | "unverified">[]): Box | undefined {
  const real = parts.filter((p) => !p.broken && !p.decor && !p.unverified);
  if (!real.length) return undefined;
  const end = (side: "min" | "max", pick: (...n: number[]) => number) => [0, 1, 2].map((i) => real.reduce((v, p) => pick(v, p.nominal[side][i]!), real[0]!.nominal[side][i]!)) as Box["min"];
  return { min: end("min", Math.min), max: end("max", Math.max) };
}

/** Where a fade starts and ends on a part, as positions in mm along its axis. */
export function fadeSpan(f: Fade, p: Pick<DerivedPart, "nominal">, piece?: Box): { axis: 0 | 1 | 2; from: number; to: number } {
  const box = f.across === "piece" && piece ? piece : p.nominal;
  const axis = AXIS_INDEX[FACE_AXIS[f.towards]] as 0 | 1 | 2;
  const [lo, hi] = [box.min[axis], box.max[axis]];
  return FACE_IS_MAX[f.towards] ? { axis, from: lo, to: hi } : { axis, from: hi, to: lo };
}

/** How many places along a face stand for all of it, for its average colour and its oil. */
const FADE_SAMPLES = 40;

/**
 * Places along a fade that cover one face of a part: many along its length,
 * or the one place for a face square to it. `at` is a point on the face, for
 * a ledge or a pocket's floor that sits inside the part.
 */
function fadePlaces(f: Fade, p: Pick<DerivedPart, "nominal">, face: Face, piece?: Box, at?: readonly number[]): number[] {
  const { axis, from, to } = fadeSpan(f, p, piece);
  const place = (c: number) => (Math.abs(to - from) < 1e-9 ? 0 : (c - from) / (to - from));
  const [lo, hi] = [p.nominal.min[axis], p.nominal.max[axis]];
  if (AXIS_INDEX[FACE_AXIS[face]] === axis) return [place(at ? at[axis]! : FACE_IS_MAX[face] ? hi : lo)];
  return Array.from({ length: FADE_SAMPLES }, (_, i) => place(lo + ((hi - lo) * (i + 0.5)) / FADE_SAMPLES));
}

/** How much of each colour a set of places along a fade takes, where 1 is a full coat over all of them. */
function fadeCoats(f: Fade, places: number[]): number[] {
  const at = places.map((t) => fadeAmounts(f, t));
  return f.colours.map((_, i) => at.reduce((s, a) => s + a[i]!, 0) / places.length);
}

const TOWARDS: Record<Face, string> = { top: "going up", bottom: "going down", left: "going left", right: "going right", front: "going forward", back: "going back" };

/** One colour of a fade with settings of its own, such as "30 Gent from 40 to 100% with 20% soft edges". */
function reachLabel(name: string, r: FadeReach): string {
  return `${name} from ${r.from_pct} to ${r.to_pct}% with ${r.soft_pct === 0 ? "hard" : `${r.soft_pct}% soft`} edges${r.strength_pct === 100 ? "" : ` at ${r.strength_pct}% strength`}`;
}

/** "13 Amsterdam", "Raw timber", "a fade from 47 Moskva to 30 Gent, going down" or "32 Delft in the grain and 47 Moskva between". */
export function finishLabel(id: string | undefined): string {
  if (!id || id === RAW) return "Raw timber";
  const name = (c: string) => (c === RAW ? "bare timber" : finishLabel(c));
  const grain = parseGrain(id);
  if (grain) return `${name(grain.lines)} in the grain and ${name(grain.between)} between`;
  const fade = parseFade(id);
  if (fade) {
    const names = fade.colours.map(name);
    const way = `${TOWARDS[fade.towards]}${fade.across === "piece" ? " over the whole piece" : ""}`;
    if (fade.each) return `a fade ${way}, laid on in order: ${names.map((n, i) => (fade.colours[i] === RAW ? n : reachLabel(n, fade.each![i]!))).join(", then ")}`;
    const middle = names.length > 2 ? ` through ${names.slice(1, -1).join(" and ")}` : "";
    return `a fade from ${names[0]}${middle} to ${names.at(-1)}, ${way}`;
  }
  const f = lookupFinish(id);
  if (!f) return id;
  const label = `${f.colour.number ? `${f.colour.number} ` : ""}${f.colour.name}`;
  return f.palette === PALETTES[0] ? label : `${f.palette.maker} ${label}`;
}

/** Where a finish can go: "material:pine", "shelf", "shelf#2" or "shelf.front". */
export type FinishTarget =
  | { kind: "material"; material: string }
  | { kind: "part"; part: string }
  | { kind: "face"; part: string; face: Face };

export function parseFinishTarget(s: string): FinishTarget | null {
  if (s.startsWith("material:")) {
    const material = s.slice("material:".length);
    return material ? { kind: "material", material } : null;
  }
  const dot = s.lastIndexOf(".");
  if (dot < 0) return s ? { kind: "part", part: s } : null;
  const face = s.slice(dot + 1) as Face;
  if (!FACES.includes(face)) return null;
  return { kind: "face", part: s.slice(0, dot), face };
}

/**
 * Finishes set on single pieces or faces whose part is in one of these
 * materials. A finish on the whole material doesn't show through them.
 */
export function finishesWithin(design: Pick<Design, "finishes" | "parts">, materials: string[]): string[] {
  const inMaterial = new Set(design.parts.filter((p) => materials.includes(p.material)).map((p) => p.id));
  return Object.keys(design.finishes ?? {}).filter((key) => {
    const t = parseFinishTarget(key);
    return !!t && t.kind !== "material" && inMaterial.has(t.part.split("#")[0]!);
  });
}

/**
 * Finishes set more closely inside a target, which would hide a new colour
 * on it: everything set on a material's pieces and faces, a piece's own
 * faces, and for an array's original part, its copies too.
 */
export function finishesInside(design: Pick<Design, "finishes" | "parts">, target: string): string[] {
  const t = parseFinishTarget(target);
  if (!t || t.kind === "face") return [];
  if (t.kind === "material") return finishesWithin(design, [t.material]);
  const wholeArray = !t.part.includes("#");
  return Object.keys(design.finishes ?? {}).filter((key) => {
    if (key === target) return false;
    const k = parseFinishTarget(key);
    if (!k || k.kind === "material") return false;
    return wholeArray ? k.part.split("#")[0] === t.part : k.part === t.part;
  });
}

/**
 * The finish on one face of a derived part, or undefined when it's raw.
 * An array's original part id covers all its copies; "shelf#2" is one copy
 * and "shelf#1" is the original alone.
 */
export function finishOn(design: Pick<Design, "finishes">, p: Pick<DerivedPart, "id" | "source" | "copy" | "material">, face: Face): string | undefined {
  const f = design.finishes;
  if (!f) return undefined;
  const one = p.copy === 1 ? `${p.source}#1` : p.id;
  const id = f[`${one}.${face}`] ?? f[`${p.source}.${face}`] ?? f[one] ?? f[p.source] ?? f[`material:${p.material}`];
  return id === RAW ? undefined : id;
}

// Colour arithmetic happens in linear light, as the eye adds light.
export function toLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}

export function toHex(rgb: readonly number[]): string {
  return (
    "#" +
    rgb
      .map((l) => {
        const c = Math.min(Math.max(l, 0), 1);
        const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
        return Math.round(s * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

/** Share of each ring that's late wood, on average. The 3D view draws the same mix. */
export const LATE_SHARE = 0.3;

function ringAverage(early: string, late: string): [number, number, number] {
  const e = toLinear(early);
  const l = toLinear(late);
  return e.map((v, i) => v * (1 - LATE_SHARE) + l[i]! * LATE_SHARE) as [number, number, number];
}

/** A species' average colour with clear oil on it. */
export function oiledColour(s: Species): [number, number, number] {
  return ringAverage(s.early, s.late);
}

/** A species' average colour bare, as it comes off the planer. */
export function rawColour(s: Species): [number, number, number] {
  return ringAverage(s.raw_early, s.raw_late);
}

function luminance(rgb: readonly number[]): number {
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

/**
 * The share of every channel of a photo that the pigment supplies at
 * least. These are pigment oils, so some colour sits on top whatever the
 * timber.
 */
export const PIGMENT_FLOOR = 0.3;

/** Steps between a clear tint and one in the photo's own colour, for `fitFinish`. */
const LEAN_STEPS = 20;

/**
 * Splits a colour photographed on a sample timber into a see-through tint
 * and a covering pigment that add back up to the photo on that timber.
 * `cover` is how much the pigment covers, from how much grain the photo
 * shows, and `sample` is the timber in the same light with clear oil.
 *
 * The tint is clear, or leans toward the photo's own colour, and never
 * away from it. A tint that leant away from the sample timber, say blue
 * against Douglas fir's orange, would cancel the fir in the photo and then
 * cast that colour onto any paler timber. The pigment keeps at least
 * `PIGMENT_FLOOR` of every channel. Within those limits the fit lets as
 * much light as it can through the timber, so the grain shows as much as
 * the photo allows.
 */
export function fitFinish(swatch: string, cover: number, sample: string): { tint: [number, number, number]; pigment: string } {
  if (!(cover > 0 && cover <= 1)) throw new Error("cover must be above 0 and at most 1; a colour with no pigment is the sample itself");
  const s = toLinear(swatch);
  const f = toLinear(sample);
  const top = Math.max(...s);
  let best: { tint: number[]; through: number } = { tint: [0, 0, 0], through: -1 };
  for (let step = 0; step <= LEAN_STEPS; step++) {
    // 0 is a clear tint, the same in every channel; 1 is the photo's own balance.
    const lean = step / LEAN_STEPS;
    const shape = s.map((v) => (top > 0 ? (v / top) ** lean : 1));
    // The strongest tint that still leaves the pigment its share of every channel.
    const scale = Math.min(
      ...shape.map((v, i) => (v > 0 && f[i]! > 0 ? ((1 - PIGMENT_FLOOR) * s[i]!) / (f[i]! * v * (1 - cover)) : Infinity)),
    );
    const tint = shape.map((v) => Math.min(1, scale * v));
    const through = luminance(f.map((v, i) => v * tint[i]!));
    if (through > best.through + 1e-12) best = { tint, through };
  }
  const tint = best.tint.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number];
  const pigment = toHex(s.map((v, i) => (v - f[i]! * tint[i]! * (1 - cover)) / cover));
  return { tint, pigment };
}

/** One colour of wood with a finish on it, in linear light. */
export function applyFinish(wood: readonly number[], f: FinishColour): [number, number, number] {
  const p = toLinear(f.pigment);
  return wood.map((w, i) => w * f.tint[i]! * (1 - f.cover) + p[i]! * f.cover) as [number, number, number];
}

/** The average colour of a species with one colour on it, in linear light. */
function finishedLight(s: Species, id: string | undefined): [number, number, number] {
  const f = id ? lookupFinish(id) : null;
  if (!f) return rawColour(s);
  return applyFinish(f.colour.base === "raw" ? rawColour(s) : oiledColour(s), f.colour);
}

/** One of a timber's own two colours with a finish on it, in linear light. */
function onWood(s: Species, id: string, wood: "early" | "late"): [number, number, number] {
  const f = lookupFinish(id);
  if (!f) return toLinear(s[`raw_${wood}`]);
  return applyFinish(toLinear(f.colour.base === "raw" ? s[`raw_${wood}`] : s[wood]), f.colour);
}

/**
 * How a two-colour grain finish looks on a timber: its lines, the wood
 * between them, and the average. The lines are the late wood, and take their
 * own colour only as far as the timber holds it. The 3D view draws the same.
 */
export function grainColours(s: Species, g: GrainFinish): { lines: string; between: string; average: string } {
  const between = onWood(s, g.between, "early");
  const under = onWood(s, g.between, "late");
  const lines = onWood(s, g.lines, "late").map((v, i) => v * s.grain_hold + under[i]! * (1 - s.grain_hold));
  return { lines: toHex(lines), between: toHex(between), average: toHex(between.map((v, i) => v * (1 - LATE_SHARE) + lines[i]! * LATE_SHARE)) };
}

/** The least and the most light a film is taken to let through, so the sums below never divide by nothing. */
export const FILM_LIGHT = [1e-5, 0.999] as const;

/** One colour laid on a timber. */
export interface Film {
  colour: string;
  /** How much of it is on here, from 0 to 1. Less than 1 is an edge, where it dies away. */
  on: number;
  /** How strong the whole film is, where 1 is the colour as the card has it. */
  strength: number;
}

/**
 * A timber with several colours laid over each other, in linear light. Each
 * is a see-through film: it lets a share of the light from below through,
 * and adds its pigment's own colour. One that's fully on gives what
 * `applyFinish` would on whatever is under it. A film at half strength, or
 * halfway out to bare timber, looks halfway.
 *
 * Where one colour's edge meets another's, each is a thinner film. Together
 * they cover the wood as well as one whole film does, so no pale line shows
 * between them, and the later one tints the earlier. Oil wets the wood it's
 * on, which darkens it. The 3D view's shader works out the same.
 */
export function layFilms(s: Species, films: Film[]): [number, number, number] {
  const laid = films.flatMap((f) => {
    const c = lookupFinish(f.colour)?.colour;
    return c && f.on > 0 && f.strength > 0 ? [{ ...f, c, pigment: toLinear(c.pigment) }] : [];
  });
  const on = Math.min(1, laid.reduce((sum, f) => sum + f.on, 0));
  const dry = 1 - Math.min(1, laid.reduce((sum, f) => sum + (f.c.base === "raw" ? 0 : f.on * f.strength), 0));
  const [raw, oiled] = [rawColour(s), oiledColour(s)];
  return [0, 1, 2].map((i) => {
    let wood = 1;
    let colour = 0;
    for (const f of laid) {
      const whole = Math.min(Math.max(1 - f.strength * (1 - f.c.tint[i]! * (1 - f.c.cover)), FILM_LIGHT[0]), FILM_LIGHT[1]);
      const through = (1 - on * (1 - whole)) ** (f.on / on);
      wood *= through;
      colour = colour * through + (f.pigment[i]! * f.c.cover * f.strength * (1 - through)) / (1 - whole);
    }
    return raw[i]! * Math.min(dry, wood) + oiled[i]! * Math.max(wood - dry, 0) + colour;
  }) as [number, number, number];
}

/** The average of a fade's colour on a timber over some places along it. */
function fadeAverage(s: Species, f: Fade, places: number[]): string {
  const films = fadeFilms(f);
  const lights = places.map((t) => {
    const on = filmsOn(f, t);
    return layFilms(s, f.colours.map((colour, i) => ({ colour, on: on[i]!, strength: films[i]!.strength })));
  });
  return toHex([0, 1, 2].map((i) => lights.reduce((sum, l) => sum + l[i]!, 0) / lights.length));
}

/** A fade's colour on a timber at a place along it, from 0 at its start to 1 at its end. */
export function fadeColour(s: Species, f: Fade, along: number): string {
  return fadeAverage(s, f, [along]);
}

/** The average colour of a species with a finish on it, as a hex colour. A fade gives the average along its length. */
export function finishedColour(speciesId: string | undefined, finishId: string | undefined): string {
  const s = SPECIES[speciesId ?? ""] ?? SPECIES.douglas_fir!;
  if (!finishId || finishId === RAW) return toHex(rawColour(s));
  const grain = parseGrain(finishId);
  if (grain) return grainColours(s, grain).average;
  const fade = parseFade(finishId);
  if (fade) return fadeAverage(s, fade, Array.from({ length: FADE_SAMPLES }, (_, i) => (i + 0.5) / FADE_SAMPLES));
  return toHex(lookupFinish(finishId) ? finishedLight(s, finishId) : oiledColour(s));
}

/**
 * One face of a part as a single flat colour, as the Finished look draws
 * it without its grain: the timber's average, bare or oiled, with that
 * face's finish on it. A finish the cards don't know shows as bare timber,
 * as it does in the 3D view. A fade gives its average over the face.
 */
export function finishedFaceColour(
  design: Pick<Design, "materials" | "finishes">,
  p: Pick<DerivedPart, "id" | "source" | "copy" | "material" | "nominal">,
  face: Face,
  piece?: Box,
  at?: readonly number[],
): string {
  const s = speciesOf(design.materials.find((m) => m.id === p.material));
  const id = finishOn(design, p, face);
  const grain = parseGrain(id);
  if (grain) return grainColours(s, grain).average;
  const fade = parseFade(id);
  if (fade) return fadeAverage(s, fade, fadePlaces(fade, p, face, piece, at));
  return toHex(finishedLight(s, id));
}

export interface FinishUse {
  finish: string;
  label: string;
  area_m2: number;
  /** Oil needed for the usual coats, rounded up to the next 0.05 L. */
  litres: number;
  /** What its maker says must go over it on furniture. */
  topcoat?: string;
}

/**
 * How much of each finish the design needs, counting every face it's on. A
 * part with cuts counts the faces its cuts leave, and a box counts its six
 * rectangles. A fade counts each of its colours by how much of the face it
 * covers and how thickly, and its bare timber takes none. Two colours in the grain each
 * go over the whole face, since the first is sanded back off the flats.
 */
export function finishSchedule(design: Design, parts: DerivedPart[]): FinishUse[] {
  const area = new Map<string, number>();
  const piece = pieceBox(parts);
  const add = (p: DerivedPart, face: Face, m2: number) => {
    const id = finishOn(design, p, face);
    if (!id) return;
    const fade = parseFade(id);
    const grain = parseGrain(id);
    const colours = fade?.colours ?? (grain ? [grain.lines, grain.between] : [id]);
    const coats = fade ? fadeCoats(fade, fadePlaces(fade, p, face, piece)) : colours.map(() => 1);
    colours.forEach((c, i) => {
      if (c !== RAW && coats[i]! > 0) area.set(c, (area.get(c) ?? 0) + m2 * coats[i]!);
    });
  };
  for (const p of parts) {
    if (p.broken || p.decor || p.unverified) continue;
    if (p.profile) {
      const faces = faceAreas(p);
      for (const face of FACES) add(p, face, faces[face] / 1e6);
      continue;
    }
    const size = p.nominal.max.map((v, i) => v - p.nominal.min[i]!);
    FACES.forEach((face, k) => {
      const axis = Math.floor(k / 2);
      const [a, b] = [0, 1, 2].filter((i) => i !== axis);
      add(p, face, (size[a!]! * size[b!]!) / 1e6);
    });
  }
  return [...area]
    .map(([finish, m2]) => {
      const found = lookupFinish(finish);
      const rate = found?.palette.m2_per_litre ?? 10;
      const topcoat = found?.colour.topcoat;
      return { finish, label: finishLabel(finish), area_m2: Math.round(m2 * 100) / 100, litres: Math.ceil((m2 / rate) * 20) / 20, ...(topcoat && { topcoat }) };
    })
    .sort((a, b) => b.area_m2 - a.area_m2);
}
