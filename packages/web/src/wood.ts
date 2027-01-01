// The wood the finished view draws. Each part is a solid block of timber:
// the grain is worked out from where a point sits in the board, not
// painted on, so the long faces show stripes and arches, and the ends show
// growth rings. Plywood shows its plies on the edges. Each face then gets
// its own finish: bare or oiled timber, a see-through tint and a covering
// pigment, as in @woodchuck/core's finishes.ts. A box finds each face by
// the way it points. A shaped part's geometry names the face each triangle
// counts as (shapeMesh.ts), so a sloped top takes the top's finish. A fade
// lays its colours over the wood in order, each as thick as it is at that
// point, as layFilms in finishes.ts does.

import * as THREE from "three";
import {
  FACES,
  FILM_LIGHT,
  LATE_SHARE,
  MAX_FADE_COLOURS,
  fadeFilms,
  fadeSpan,
  lookupFinish,
  parseFade,
  parseGrain,
  toLinear,
  type Axis,
  type Box,
  type Design,
  type DerivedPart,
  type FadeFilm,
  type Species,
  finishOn,
  speciesOf,
} from "@woodchuck/core";

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

/** What one colour looks like on the wood. */
export interface ColourLook {
  /** Start from the bare timber's colours rather than oiled ones. */
  raw: boolean;
  tint: [number, number, number];
  cover: number;
  pigment: [number, number, number];
  /** How rough the surface is: bare timber is dull, satin oil less so. */
  rough: number;
}

/** What one face looks like: one colour, a fade through several, or two in the grain. */
export interface FaceLook {
  /** In order for a fade. For the grain, the colour between the lines comes first and the lines' own second. */
  colours: ColourLook[];
  /** The second colour goes in the grain lines, rather than further along a fade. */
  grain?: true;
  /** How far along its fade a point is: a slope for each of x, y and z in the part's own space, then an offset. */
  along: [number, number, number, number];
  /** Where along the fade each colour goes, and how thickly. Empty for anything but a fade. */
  films: FadeFilm[];
}

export interface WoodLook {
  species: Species;
  faces: FaceLook[];
}

const BARE: ColourLook = { raw: true, tint: [1, 1, 1], cover: 0, pigment: [0, 0, 0], rough: 0.85 };

function colourLook(id: string | undefined): ColourLook {
  const f = id ? lookupFinish(id) : null;
  if (!f) return BARE;
  return {
    raw: f.colour.base === "raw",
    tint: f.colour.tint,
    cover: f.colour.cover,
    pigment: toLinear(f.colour.pigment),
    rough: f.colour.sheen === "matt" ? 0.75 : 0.55,
  };
}

/**
 * The species and the finish on each face of a part, in the order of FACES.
 * `piece` is the box round the whole piece, for a fade that runs over it.
 */
export function woodLookOf(design: Pick<Design, "materials" | "finishes">, p: DerivedPart, piece?: Box): WoodLook {
  const species = speciesOf(design.materials.find((m) => m.id === p.material));
  const faces = FACES.map((face): FaceLook => {
    const id = finishOn(design, p, face);
    const grain = parseGrain(id);
    if (grain) return { colours: [colourLook(grain.between), colourLook(grain.lines)], grain: true, along: [0, 0, 0, 0], films: [] };
    const fade = parseFade(id);
    if (!fade) return { colours: [colourLook(id)], along: [0, 0, 0, 0], films: [] };
    const { axis, from, to } = fadeSpan(fade, p, piece);
    const run = Math.abs(to - from) < 1e-6 ? 1 : to - from;
    // A part's mesh is centred on its box, and the fade is placed in the piece.
    const centre = (p.nominal.min[axis] + p.nominal.max[axis]) / 2;
    const along: FaceLook["along"] = [0, 0, 0, (centre - from) / run];
    along[axis] = 1 / run;
    return { colours: fade.colours.map(colourLook), along, films: fadeFilms(fade).map((r, i) => (lookupFinish(fade.colours[i]!) ? r : { ...r, strength: 0 })) };
  });
  return { species, faces };
}

/** A key that changes whenever the look does, so materials update only then. */
export function lookKey(l: WoodLook): string {
  return `${l.species.id}|${l.faces
    .map((f) => `${f.grain ? "grain " : ""}${f.colours.map((c) => `${c.raw ? "raw" : "oiled"}:${c.tint.join(",")}:${c.cover}:${c.pigment.join(",")}:${c.rough}`).join(">")}@${f.along.join(",")}:${f.films.map((r) => `${r.from},${r.to},${r.soft},${r.strength}`).join(">")}`)
    .join("|")}`;
}

function seedOf(id: string): [number, number, number] {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const r = (k: number) => (((h >>> (k * 8)) & 255) / 255) * 2 - 1;
  return [r(0), r(1), r(2)];
}

// Value noise. The hash follows Inigo Quilez's "Value Noise 3D" (shadertoy.com/view/4sfGzS), MIT, copyright 2017 Inigo Quilez. See ACKNOWLEDGEMENTS.md.
const NOISE = /* glsl */ `
float wHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float wNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(wHash(i), wHash(i + vec3(1, 0, 0)), f.x), mix(wHash(i + vec3(0, 1, 0)), wHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(wHash(i + vec3(0, 0, 1)), wHash(i + vec3(1, 0, 1)), f.x), mix(wHash(i + vec3(0, 1, 1)), wHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float wFbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * wNoise(p); p *= 2.03; a *= 0.5; }
  return s;
}
`;

/** Faces times the most colours each can have. */
const SLOTS = FACES.length * MAX_FADE_COLOURS;

const FILM_LIGHT_GLSL = FILM_LIGHT.map((v) => v.toFixed(5)).join(", ");

const WOOD = /* glsl */ `
uniform vec3 uL; uniform vec3 uW; uniform vec3 uT;
uniform vec3 uSize; uniform vec3 uSeed;
uniform vec3 uEarly; uniform vec3 uLate; uniform vec3 uRawEarly; uniform vec3 uRawLate;
uniform float uRing; uniform float uWave; uniform float uPores; uniform float uPly; uniform float uFibre; uniform float uHold;
// Each face has ${MAX_FADE_COLOURS} slots, one for each colour. Tint carries how much the pigment covers, and pigment whether the wood starts bare.
uniform vec4 uTint[${SLOTS}]; uniform vec4 uPigment[${SLOTS}]; uniform float uRough[${SLOTS}];
// Where along a fade each slot's colour starts and ends, how long its edges are and how thick it is.
uniform vec4 uFilm[${SLOTS}];
// How many colours each face has, or -1 for two in the grain.
uniform vec4 uAlong[6]; uniform float uCount[6];
// Whether this face has two colours in its grain, how much of the grain lines' own colour shows at this point, set as the wood is worked out,
// and how far one pixel steps across the board, in mm.
bool wInGrain = false; float wLines = 0.0; vec2 wStepX = vec2(0.0); vec2 wStepY = vec2(0.0);
varying vec3 vWoodPos;
varying vec3 vWoodNormal;
${NOISE}
vec3 woodColour(vec3 g, bool edge, bool endGrain, vec3 early, vec3 lateC, float endDark) {
  float fibre = wNoise(vec3(g.x * 0.03, g.y * 1.3, g.z * 1.3) + uSeed * 37.0);
  if (uFibre > 0.5) {
    wLines = 0.0;
    float speck = wNoise(g * 1.7 + uSeed * 9.0);
    return early * (0.95 + 0.08 * speck) * (edge ? 0.86 : 1.0);
  }
  if (uPly > 0.0 && edge) {
    // Plies alternate along and across the grain, with a glue line between.
    float z = (g.z + uSize.z * 0.5) / uPly;
    float odd = mod(floor(z), 2.0);
    float f = fract(z);
    float glue = 1.0 - smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.9, 1.0, f));
    // Every other ply shows its end grain, which drinks the colour in.
    wLines = odd * 0.6;
    return mix(early, lateC, 0.3 + 0.35 * odd) * (0.92 + 0.1 * fibre) * (1.0 - 0.3 * glue);
  }
  // A flat-sawn board: the heart of the tree runs along the grain, below the board.
  vec2 pith = vec2(uSeed.x * uSize.y * 0.6, -(uSize.z * 0.5 + 60.0 + (uSeed.y + 1.0) * 70.0 + uRing * 10.0));
  float wob = (wFbm(vec3(g.x * 0.0035, g.y * 0.012, g.z * 0.012) + uSeed * 10.0) - 0.5) * uWave * uRing * 7.0;
  float r = length(vec2(g.y, g.z) - pith) + wob;
  float ring = fract(r / uRing);
  // Early wood darkens into late wood, which stops sharply at the next ring.
  float late = smoothstep(0.5, 0.88, ring) * (1.0 - smoothstep(0.96, 1.0, ring));
  vec3 c = mix(early, lateC, late);
  c *= 0.94 + 0.12 * fibre;
  float pore = smoothstep(0.75, 0.92, wNoise(vec3(g.x * 0.12, g.y * 3.5, g.z * 3.5) + uSeed * 13.0));
  c *= 1.0 - uPores * 0.4 * pore;
  if (wInGrain) {
    // Lines too fine for the pixels settle to their average share, so they don't shimmer. The share runs in streaks, as it does on a real board seen from across the room.
    vec2 radial = normalize(vec2(g.y, g.z) - pith);
    float fine = smoothstep(0.3, 0.75, (abs(dot(radial, wStepX)) + abs(dot(radial, wStepY))) / uRing);
    // End grain is dots rather than streaks, so there it stays at the average.
    float streak = endGrain ? 0.5 : smoothstep(0.25, 0.75, wNoise(vec3(g.x * 0.005, g.y * 0.14, g.z * 0.14) + uSeed * 17.0));
    // A little is left on the flats where the sanding missed.
    float missed = 0.3 * smoothstep(0.55, 0.75, wFbm(vec3(g.x * 0.006, g.y * 0.02, g.z * 0.02) + uSeed * 21.0));
    wLines = max(max(mix(late, ${2 * LATE_SHARE} * streak, fine), pore * uPores * (1.0 - smoothstep(0.15, 0.6, length(wStepX) + length(wStepY)))), missed);
  }
  // End grain soaks up more oil, so it reads darker; bare, a little darker.
  if (endGrain) c *= endDark;
  return c;
}
// The wood with the colour in one slot on it.
vec3 finished(int slot, vec3 g, bool edge, bool endGrain) {
  vec4 tint = uTint[slot]; vec4 pigment = uPigment[slot];
  bool bare = pigment.w > 0.5;
  vec3 wood = woodColour(g, edge, endGrain, bare ? uRawEarly : uEarly, bare ? uRawLate : uLate, bare ? 0.9 : 0.78);
  return wood * tint.rgb * (1.0 - tint.w) + pigment.rgb * tint.w;
}
float pastEdge(float along, float at, float soft) {
  return soft < 0.000001 ? step(at, along) : smoothstep(0.0, 1.0, (along - at) / soft + 0.5);
}
// The wood with a fade's colours laid over it in order, and how rough that leaves it. layFilms in finishes.ts says how.
vec3 faded(int first, int count, float along, vec3 g, bool edge, bool endGrain, out float rough) {
  float on[${MAX_FADE_COLOURS}];
  float all = 0.0; float dry = 1.0;
  for (int i = 0; i < count; i++) {
    vec4 film = uFilm[first + i];
    on[i] = film.w > 0.0 ? pastEdge(along, film.x, film.z) * (1.0 - pastEdge(along, film.y, film.z)) : 0.0;
    all += on[i];
    if (uPigment[first + i].w < 0.5) dry -= on[i] * film.w;
  }
  all = min(all, 1.0); dry = max(dry, 0.0);
  vec3 wood = vec3(1.0); vec3 colour = vec3(0.0);
  for (int i = 0; i < count; i++) {
    if (on[i] <= 0.0) continue;
    vec4 tint = uTint[first + i];
    float strength = uFilm[first + i].w;
    vec3 whole = clamp(1.0 - strength * (1.0 - tint.rgb * (1.0 - tint.w)), ${FILM_LIGHT_GLSL});
    vec3 through = pow(1.0 - all * (1.0 - whole), vec3(on[i] / all));
    wood *= through;
    colour = colour * through + uPigment[first + i].rgb * tint.w * strength * (1.0 - through) / (1.0 - whole);
  }
  // The films share the surface, the last ones on first, and what's left is bare.
  float left = 1.0; rough = 0.0;
  for (int i = count - 1; i >= 0; i--) {
    float part = min(left, on[i] * uFilm[first + i].w);
    rough += part * uRough[first + i];
    left -= part;
  }
  rough += left * ${BARE.rough};
  // The wood is worked out once, from as much bare and as much oiled timber as shows.
  vec3 bare = min(vec3(dry), wood) * (endGrain ? 0.9 : 1.0);
  vec3 oiled = max(wood - dry, 0.0) * (endGrain ? 0.78 : 1.0);
  return woodColour(g, edge, endGrain, uRawEarly * bare + uEarly * oiled, uRawLate * bare + uLate * oiled, 1.0) + colour;
}
`;

const FRAGMENT_MAIN = /* glsl */ `
  vec3 wn = normalize(vWoodNormal);
#ifdef WOOD_FACES
  int wFace = int(vWoodFace + 0.5);
#else
  vec3 an = abs(wn);
  int wAxis = an.x > an.y && an.x > an.z ? 0 : (an.y > an.z ? 1 : 2);
  float wSign = wAxis == 0 ? wn.x : (wAxis == 1 ? wn.y : wn.z);
  int wFace = wAxis * 2 + (wSign > 0.0 ? 1 : 0);
#endif
  vec3 g = vec3(dot(vWoodPos, uL), dot(vWoodPos, uW), dot(vWoodPos, uT));
  bool endGrain = abs(dot(wn, uL)) > 0.5;
  // A bevel leans into the thickness and shows the plies, so anything that is not flat on a broad face is an edge.
  bool edge = abs(dot(wn, uT)) < 0.99;
  vec2 wBoard = vec2(dot(vWoodPos, uW), dot(vWoodPos, uT));
  wStepX = dFdx(wBoard); wStepY = dFdy(wBoard);
  int wSlot = wFace * ${MAX_FADE_COLOURS};
  float wCount = uCount[wFace];
  wInGrain = wCount < 0.0;
  vec3 wood; float fRough = uRough[wSlot];
  if (wCount > 1.5) {
    wood = faded(wSlot, int(wCount + 0.5), dot(uAlong[wFace], vec4(vWoodPos, 1.0)), g, edge, endGrain, fRough);
  } else {
    wood = finished(wSlot, g, edge, endGrain);
    float held = wInGrain ? wLines * uHold : 0.0;
    if (held > 0.0) {
      wood = mix(wood, finished(wSlot + 1, g, edge, endGrain), held);
      fRough = mix(fRough, uRough[wSlot + 1], held);
    }
  }
  diffuseColor.rgb = wood;
`;

/**
 * A standard three.js material with the wood worked into it, so lights and
 * shadows still apply. With faces set, each face's finish follows the
 * geometry's aFace attribute, which a shaped part's geometry has.
 */
export function makeWoodMaterial(faces = false): THREE.MeshStandardMaterial {
  const uniforms = {
    uL: { value: new THREE.Vector3(1, 0, 0) },
    uW: { value: new THREE.Vector3(0, 0, 1) },
    uT: { value: new THREE.Vector3(0, 1, 0) },
    uSize: { value: new THREE.Vector3(1, 1, 1) },
    uSeed: { value: new THREE.Vector3() },
    uEarly: { value: new THREE.Vector3(0.7, 0.4, 0.2) },
    uLate: { value: new THREE.Vector3(0.5, 0.25, 0.1) },
    uRawEarly: { value: new THREE.Vector3(0.8, 0.7, 0.55) },
    uRawLate: { value: new THREE.Vector3(0.65, 0.5, 0.35) },
    uRing: { value: 5 },
    uWave: { value: 0.3 },
    uPores: { value: 0 },
    uPly: { value: 0 },
    uFibre: { value: 0 },
    uHold: { value: 0 },
    uRough: { value: Array.from({ length: SLOTS }, () => 0.85) },
    uTint: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(1, 1, 1, 0)) },
    uPigment: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 0, 0, 1)) },
    uAlong: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
    uFilm: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 1, 0, 0)) },
    uCount: { value: Array.from({ length: 6 }, () => 1) },
  };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
  m.userData.uniforms = uniforms;
  // Kept beside three.js's own defines, such as STANDARD, which the shader needs.
  if (faces) m.defines = { ...m.defines, WOOD_FACES: "" };
  const face = faces ? { declare: "\nattribute float aFace;\nvarying float vWoodFace;", set: "\nvWoodFace = aFace;", read: "\nvarying float vWoodFace;" } : { declare: "", set: "", read: "" };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWoodPos;\nvarying vec3 vWoodNormal;${face.declare}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvWoodPos = position;\nvWoodNormal = normal;${face.set}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>${face.read}\n${WOOD}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${FRAGMENT_MAIN}`)
      // Oil leaves a satin sheen; bare timber is dull.
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = fRough;");
  };
  m.customProgramCacheKey = () => (faces ? "woodchuck-wood-faces" : "woodchuck-wood");
  return m;
}

/** Points a wood material at one part: its size, grain direction, species and finishes. */
export function setWood(m: THREE.MeshStandardMaterial, p: DerivedPart, look: WoodLook) {
  const u = m.userData.uniforms as ReturnType<typeof makeWoodMaterial>["userData"]["uniforms"];
  const size = p.nominal.max.map((v, i) => v - p.nominal.min[i]!);
  const idx = { x: 0, y: 1, z: 2 } as const;
  u.uL.value.copy(AXIS_VEC[p.grain_axis]);
  u.uW.value.copy(AXIS_VEC[p.width_axis]);
  u.uT.value.copy(AXIS_VEC[p.thickness_axis]);
  u.uSize.value.set(size[idx[p.grain_axis]]!, size[idx[p.width_axis]]!, size[idx[p.thickness_axis]]!);
  u.uSeed.value.set(...seedOf(p.id));
  const s = look.species;
  u.uEarly.value.set(...toLinear(s.early));
  u.uLate.value.set(...toLinear(s.late));
  u.uRawEarly.value.set(...toLinear(s.raw_early));
  u.uRawLate.value.set(...toLinear(s.raw_late));
  u.uRing.value = s.ring_mm;
  u.uWave.value = s.wave;
  u.uPores.value = s.pores;
  u.uPly.value = s.ply_mm ?? 0;
  u.uHold.value = s.grain_hold;
  u.uFibre.value = s.kind === "fibreboard" ? 1 : 0;
  // The view watches this, since a uniform changes with nothing else to show for it.
  m.userData.changed = ((m.userData.changed as number | undefined) ?? 0) + 1;
  look.faces.forEach((f, i) => {
    u.uAlong.value[i]!.set(...f.along);
    u.uCount.value[i] = f.grain ? -1 : f.colours.length;
    f.colours.forEach((c, k) => {
      const slot = i * MAX_FADE_COLOURS + k;
      const r = f.films[k];
      if (r) u.uFilm.value[slot]!.set(r.from, r.to, r.soft, r.strength);
      u.uRough.value[slot] = c.rough;
      u.uTint.value[slot]!.set(...c.tint, c.cover);
      u.uPigment.value[slot]!.set(...c.pigment, c.raw ? 1 : 0);
    });
  });
}
