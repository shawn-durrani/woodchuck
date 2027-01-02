// The open design as one GLB file, which Blender and most other 3D programs
// import with nothing added. Sizes are true: a GLB is in metres with y up,
// as the model is, and Blender turns it to its own z up.
//
// Each part is an object with its own materials: one for its broad faces,
// one for its cut edges and one for solid timber's end grain, so a real
// photo of plywood's plies can go on the edges alone. A part with different
// finishes on different faces has a material for each. The colours are the
// Finished look's, flat, and a fade comes as a small picture of its colours.
//
// The first set of texture coordinates is in metres, along the grain then
// across it, and from one broad face to the other on an edge. So a photo of
// timber lies the right way at its true size. The second places a fade.
//
// What opens hangs off a point of its own: a drawer slides from it and a
// door turns about it, so each can still be moved in Blender.
//
// A piece lined up with a room photo brings the photo's camera, beside the
// piece and not on it, so moving the piece leaves the camera where it was.

import { crc32, deflateSync } from "node:zlib";
import { PerspectiveCamera, ShapeUtils, Vector2 } from "three";
import {
  AXES,
  applyFinish,
  AXIS_INDEX,
  derive,
  fadeColour,
  fadeSpan,
  FACES,
  finishLabel,
  finishOn,
  grainColours,
  lookupFinish,
  oiledColour,
  OpError,
  openableNamed,
  openAmounts,
  parseFade,
  parseGrain,
  pieceBox,
  propSource,
  rawColour,
  solidTriangles,
  speciesOf,
  toHex,
  toLinear,
  whatOpens,
  whyNothingOpens,
  type Axis,
  type Box,
  type DerivedHardware,
  type DerivedPart,
  type Design,
  type Face,
  type Fade,
  type Openable,
  type PhotoCamera,
  type Pt,
  type Species,
  type Triangle,
  type Vec3,
} from "@woodchuck/core";

const MM = 1 / 1000;
/** How many colours a fade's picture holds from end to end, so a hard edge stays hard. */
const FADE_PIXELS = 1024;
/** What a prop and a stand-in look like in the app. */
const PROP_COLOUR = "#bdbdbd";
const STAND_IN_COLOUR = "#f0a24a";
const METAL_COLOUR = "#8d9299";
/** End grain soaks up more oil, so its wood shows darker under the finish, and so do fibreboard's cut edges. The Finished look does the same. */
const DARKER = { "end grain": { raw: 0.9, oiled: 0.78 }, fibre: { raw: 0.86, oiled: 0.86 } };
/** The most triangles a file holds, at about 120 bytes each, so an endless array can't tie up the app. */
const MAX_TRIANGLES = 1_500_000;
/** How near and far a photo's camera sees, in metres. */
const SEES = { znear: 0.01, zfar: 1000 };
/** Two sides of a cut that turn less than this from one to the next are one curve, as the cosine of 30°. */
const CURVE = Math.cos(Math.PI / 6);

type Json = Record<string, unknown>;
/** Which cut of the wood a triangle shows. */
type Surface = "face" | "edge" | "end grain";

/** What to have open: everything, or some by name or id, and how far from 0 to 1. */
export interface OpenAsk {
  which: "all" | readonly string[];
  amount: number;
}

/** Reads what to open from an address, such as open=all or open=door_l&open=top_front&amount=0.5. */
export function openAsked(q: URLSearchParams): OpenAsk | null {
  const named = q.getAll("open").filter((s) => s.trim());
  const given = q.get("amount");
  const amount = given === null ? 1 : Number(given);
  if (given !== null && (!given.trim() || !Number.isFinite(amount) || amount < 0 || amount > 1)) throw new OpError("amount takes a number from 0, shut, to 1, fully open");
  if (!named.length || amount === 0) return null;
  return { which: named.includes("all") ? "all" : named, amount };
}

/** How far open each drawer and door is, with what's in front of it opened first. */
function amountsOf(items: readonly Openable[], ask: OpenAsk | null, why: () => string): Map<string, number> {
  if (!ask) return new Map();
  if (!items.length) throw new OpError(why());
  if (ask.which === "all") return openAmounts(items, items.map((i) => i.id), ask.amount);
  const ids = ask.which.map((n) => {
    const i = openableNamed(items, n);
    if (!i) throw new OpError(`Nothing that opens is called "${n}". Pick from ${items.map((x) => x.label).join(", ")}`);
    return i.id;
  });
  return openAmounts(items, ids, ask.amount);
}

/** A picture one pixel high, as a PNG. */
function stripPng(pixels: readonly string[]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(pixels.length, 0);
  head.writeUInt32BE(1, 4);
  // Eight bits a channel, red, green and blue.
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(pixels.map((h) => h.slice(1)).join(""), "hex")]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(row)), chunk("IEND", Buffer.alloc(0))]);
}

/** The parts of a GLB as they're gathered: its lists, and the bytes they point into. */
class Glb {
  readonly nodes: Json[] = [];
  private readonly meshes: Json[] = [];
  private readonly materials: Json[] = [];
  private readonly accessors: Json[] = [];
  private readonly views: Json[] = [];
  private readonly images: Json[] = [];
  private readonly cameras: Json[] = [];
  /** What stands on its own in the scene, by node. The first is the design. */
  private readonly roots: number[] = [0];
  private readonly bytes: Buffer[] = [];
  private size = 0;

  private view(data: Buffer, more: Json = {}): number {
    this.views.push({ buffer: 0, byteOffset: this.size, byteLength: data.length, ...more });
    const pad = (4 - (data.length % 4)) % 4;
    this.bytes.push(data, Buffer.alloc(pad));
    this.size += data.length + pad;
    return this.views.length - 1;
  }
  private accessor(values: number[], width: 2 | 3, bounds = false): number {
    const a = Float32Array.from(values);
    const count = a.length / width;
    const ends = (pick: (x: number, y: number) => number) => Array.from({ length: width }, (_, k) => {
      let v = a[k]!;
      for (let i = 1; i < count; i++) v = pick(v, a[i * width + k]!);
      return v;
    });
    // 34962 marks the bytes as vertices, and 5126 as 32-bit floats.
    const bufferView = this.view(Buffer.from(a.buffer), { target: 34962 });
    this.accessors.push({ bufferView, componentType: 5126, count, type: width === 2 ? "VEC2" : "VEC3", ...(bounds ? { min: ends(Math.min), max: ends(Math.max) } : {}) });
    return this.accessors.length - 1;
  }
  texture(png: Buffer): number {
    this.images.push({ bufferView: this.view(png), mimeType: "image/png" });
    return this.images.length - 1;
  }
  material(m: Json): number {
    this.materials.push(m);
    return this.materials.length - 1;
  }
  mesh(name: string, pieces: { material: number; position: number[]; normal: number[]; uv: number[]; fade?: number[] }[]): number {
    this.meshes.push({
      name,
      primitives: pieces.map((g) => ({
        attributes: {
          POSITION: this.accessor(g.position, 3, true),
          NORMAL: this.accessor(g.normal, 3),
          TEXCOORD_0: this.accessor(g.uv, 2),
          ...(g.fade ? { TEXCOORD_1: this.accessor(g.fade, 2) } : {}),
        },
        material: g.material,
      })),
    });
    return this.meshes.length - 1;
  }
  /** Adds a camera beside the design. */
  camera(n: Json, c: Json) {
    this.cameras.push(c);
    this.roots.push(this.node({ ...n, camera: this.cameras.length - 1 }));
  }
  /** Adds an object, under another when it has one. */
  node(n: Json, under?: number): number {
    this.nodes.push(n);
    const at = this.nodes.length - 1;
    if (under !== undefined) ((this.nodes[under]!.children ??= []) as number[]).push(at);
    return at;
  }
  write(scene: string): Buffer {
    const json: Json = {
      asset: { version: "2.0", generator: "Woodchuck" },
      scene: 0,
      scenes: [{ name: scene, nodes: this.roots }],
      nodes: this.nodes,
      cameras: this.cameras,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.views,
      buffers: [{ byteLength: this.size }],
      // A fade stops at its ends rather than starting again. 9729 blends between its pixels, and 33071 holds the last one.
      ...(this.images.length ? { images: this.images, samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }], textures: this.images.map((_, source) => ({ source, sampler: 0 })) } : {}),
    };
    // An empty list isn't allowed, so a design with nothing to show leaves it out.
    for (const k of Object.keys(json)) if (Array.isArray(json[k]) && !(json[k] as unknown[]).length) delete json[k];
    if (!this.size) delete json.buffers;
    const text = Buffer.from(JSON.stringify(json));
    const chunk = (type: string, data: Buffer, fill: number) => {
      const body = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, fill)]);
      const head = Buffer.alloc(8);
      head.writeUInt32LE(body.length, 0);
      head.write(type, 4, "latin1");
      return Buffer.concat([head, body]);
    };
    const chunks = [chunk("JSON", text, 0x20), ...(this.size ? [chunk("BIN\0", Buffer.concat(this.bytes), 0)] : [])];
    const head = Buffer.alloc(12);
    head.write("glTF", 0, "latin1");
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(12 + chunks.reduce((n, c) => n + c.length, 0), 8);
    return Buffer.concat([head, ...chunks]);
  }
}

const centreOf = (b: Box): Vec3 => b.min.map((v, k) => (v + b.max[k]!) / 2) as Vec3;
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const metres = (v: Vec3) => v.map((x) => x * MM) as Vec3;

/** A box as triangles, as a part with no cuts is. */
function boxTriangles(b: Box): Triangle[] {
  return AXES.flatMap((axis, k) =>
    [b.min, b.max].flatMap((end, max): Triangle[] => {
      const [i, j] = [(k + 1) % 3, (k + 2) % 3];
      const at = (x: number, y: number): Vec3 => {
        const q = [0, 0, 0] as Vec3;
        q[k] = end[k]!;
        q[i] = x;
        q[j] = y;
        return q;
      };
      const [x0, x1, y0, y1] = [b.min[i]!, b.max[i]!, b.min[j]!, b.max[j]!];
      const [p, q, r, s] = max ? [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)] : [at(x0, y0), at(x0, y1), at(x1, y1), at(x1, y0)];
      const normal = [0, 0, 0] as Vec3;
      normal[k] = max ? 1 : -1;
      const face = FACES[AXIS_INDEX[axis] * 2 + max]!;
      return [
        { corners: [p, q, r], normal, face },
        { corners: [p, r, s], normal, face },
      ];
    }),
  );
}

const flat = (l: Pt[]) => l.map((q) => new Vector2(q[0], q[1]));
const trianglesOf = (p: DerivedPart): Triangle[] => solidTriangles(p, (o, holes) => ShapeUtils.triangulateShape(flat(o), holes.map(flat))) ?? boxTriangles(p.nominal);

/**
 * What a triangle shows, as the Finished look reads it: anything that isn't
 * flat on a broad face is an edge, and solid timber cut across its grain is
 * end grain. Plywood shows its plies all round.
 */
function surfaceOf(p: DerivedPart, kind: Species["kind"], n: Vec3): Surface {
  if (Math.abs(n[AXIS_INDEX[p.thickness_axis]]!) >= 0.99) return "face";
  return kind === "solid" && Math.abs(n[AXIS_INDEX[p.grain_axis]]!) > 0.5 ? "end grain" : "edge";
}

/**
 * Where each corner of a part's triangles falls on a photo of the timber, in
 * metres: along the grain and across it on a face, and along the edge and
 * through the thickness on an edge. Round a curve, each side carries on from
 * the last, so the photo runs on without a jump.
 */
function grainPoints(p: DerivedPart, triangles: readonly Triangle[]): Pt[][] {
  const [g, w, t] = [AXIS_INDEX[p.grain_axis], AXIS_INDEX[p.width_axis], AXIS_INDEX[p.thickness_axis]];
  const from = (q: Vec3, k: number) => q[k]! - p.nominal.min[k]!;
  const spot = (q: Vec3) => `${q[g]},${q[w]}`;
  let last: { n: Vec3; start: number; at: Map<string, number> } | null = null;
  return triangles.map(({ corners, normal: n }) => {
    if (Math.abs(n[t]!) >= 0.99) return corners.map((q): Pt => [from(q, g) * MM, from(q, w) * MM]);
    // The way along the edge, square to its normal and the thickness.
    const long = Math.hypot(n[g]!, n[w]!);
    const way = [-n[w]! / long, n[g]! / long];
    const sign = (Math.abs(way[0]!) >= Math.abs(way[1]!) ? way[0]! : way[1]!) < 0 ? -1 : 1;
    const along = (q: Vec3) => sign * (from(q, g) * way[0]! + from(q, w) * way[1]!);
    if (!last || last.n !== n) {
      let start = 0;
      if (last && last.n[g]! * n[g]! + last.n[w]! * n[w]! + last.n[t]! * n[t]! > CURVE) {
        const shared = corners.find((q) => last!.at.has(spot(q)));
        if (shared) start = last.at.get(spot(shared))! - along(shared);
      }
      last = { n, start, at: new Map() };
    }
    return corners.map((q): Pt => {
      const u = along(q) + last!.start;
      last!.at.set(spot(q), u);
      return [u * MM, from(q, t) * MM];
    });
  });
}

/** The timber with its wood darker, before any finish goes on. */
function darker(s: Species, by: { raw: number; oiled: number }): Species {
  const dim = (hex: string, k: number) => toHex(toLinear(hex).map((v) => v * k));
  return { ...s, early: dim(s.early, by.oiled), late: dim(s.late, by.oiled), raw_early: dim(s.raw_early, by.raw), raw_late: dim(s.raw_late, by.raw) };
}

/** One finish on one timber as a flat colour. A finish the cards don't know is bare timber, as in the 3D view. */
function flatColour(s: Species, id: string | undefined): readonly number[] {
  const grain = parseGrain(id);
  if (grain) return toLinear(grainColours(s, grain).average);
  const f = id ? lookupFinish(id) : null;
  return f ? applyFinish(f.colour.base === "raw" ? rawColour(s) : oiledColour(s), f.colour) : rawColour(s);
}

/** Names that are each used once, since Blender numbers a name it meets twice. The second gets its id. */
function namer(): (name: string, id: string) => string {
  const used = new Set<string>();
  return (name, id) => {
    const plain = name.trim() || id;
    const tries = [plain, `${plain} (${id})`];
    let n = 2;
    while (used.has(tries[0]!)) {
      tries.shift();
      if (!tries.length) tries.push(`${plain} (${id}) ${n++}`);
    }
    used.add(tries[0]!);
    return tries[0]!;
  };
}

/** One object in the file, for saying what's in it. */
export interface BlenderObject {
  name: string;
  kind: "part" | "stand-in" | "prop" | "hardware" | "drawer" | "door";
  materials: string[];
}

export interface BlenderFile {
  glb: Buffer;
  objects: BlenderObject[];
  /** The room photo's camera, when it carries one: its name, and the photo's size. */
  camera?: { name: string; width_px: number; height_px: number };
}

/** A door's turn or a drawer's slide, in Blender's own axes, for the object it hangs off. */
function opensBy(i: Openable): string {
  // Blender's y runs away from the front, and its z is up.
  if (i.swing) {
    const { axis, degrees } = i.swing;
    return `Rotate ${Math.round(axis === "z" ? -degrees : degrees)}° about ${{ x: "X", y: "Z", z: "Y" }[axis]} from shut`;
  }
  const [x, y, z] = metres(i.slide_mm ?? [0, 0, 0]);
  const moves = ([["X", x], ["Y", -z], ["Z", y]] as const).filter(([, v]) => Math.abs(v) > 1e-6).map(([a, v]) => `${Math.round(v * 10000) / 10000} m along ${a}`);
  return `Move ${moves.join(" and ") || "nothing"} from shut`;
}

/** The design as a GLB, with what's asked for open, the camera of a room photo it's lined up with, and a list of the objects in it. */
export function blenderFile(design: Design, ask: OpenAsk | null = null, photo: PhotoCamera | null = null): BlenderFile {
  const d = derive(design);
  const live = d.parts.filter((p) => !p.broken);
  if (!live.length) throw new OpError(d.parts.length ? "There's nothing to send, since none of the parts' sizes work out yet. The Check tab says why" : "There's nothing to send yet, since the design has no parts");
  const piece = pieceBox(live);
  const items = whatOpens(d);
  const amounts = amountsOf(items, ask, () => whyNothingOpens(d));
  const out = new Glb();
  const objects: BlenderObject[] = [];
  const nameOf = namer();
  const materialName = namer();
  let triangles = 0;
  const counted = (list: Triangle[]) => {
    triangles += list.length;
    if (triangles > MAX_TRIANGLES) throw new OpError("This design has too many cuts and copies for one Blender file");
    return list;
  };
  const root = out.node({ name: nameOf(design.name, "design"), extras: { kind: "design" } });

  // What opens, each hanging off the drawer or door that carries it. Shut, it sits at its hinge, or the middle of a drawer's front.
  const hangs = new Map<string, { node: number; at: Vec3 }>();
  const hang = (i: Openable): { node: number; at: Vec3 } => {
    const had = hangs.get(i.id);
    if (had) return had;
    const on = items.find((x) => x.id === i.on);
    const under = on ? hang(on) : { node: root, at: [0, 0, 0] as Vec3 };
    const front = d.byId.get(i.id);
    const at = i.swing?.about_mm ?? (front && !front.broken ? centreOf(front.nominal) : ([0, 0, 0] as Vec3));
    const k = amounts.get(i.id) ?? 0;
    const move = (i.slide_mm ?? [0, 0, 0]).map((v) => v * k) as Vec3;
    const from = minus(at, under.at);
    const turn = i.swing && k > 0 ? { rotation: quaternion(i.swing.axis, i.swing.degrees * k) } : {};
    const name = nameOf(`${i.label} (opens)`, i.id);
    const node = out.node({ name, translation: metres([from[0] + move[0], from[1] + move[1], from[2] + move[2]]), ...turn, extras: { kind: i.kind, id: i.id, opens: opensBy(i) } }, under.node);
    objects.push({ name, kind: i.kind, materials: [] });
    const made = { node, at };
    hangs.set(i.id, made);
    return made;
  };
  const still = { node: root, at: [0, 0, 0] as Vec3 };
  const carrier = (id: string, list: "parts" | "hardware") => {
    const i = items.findLast((x) => x[list].includes(id));
    return i ? hang(i) : still;
  };
  for (const i of items) hang(i);

  /** Each fade's colours on each timber, made once. */
  const fades = new Map<string, number>();
  const fadePicture = (species: Species, id: string, fade: Fade) => {
    const key = `${species.raw_early}|${species.early}|${species.raw_late}|${species.late}|${id}`;
    const made = fades.get(key) ?? out.texture(stripPng(Array.from({ length: FADE_PIXELS }, (_, i) => fadeColour(species, fade, (i + 0.5) / FADE_PIXELS))));
    fades.set(key, made);
    return made;
  };

  const add = (name: string, kind: BlenderObject["kind"], at: Vec3, under: { node: number; at: Vec3 }, mesh: number, materials: string[], extras: Json) => {
    out.node({ name, mesh, translation: metres(minus(at, under.at)), extras: { kind, ...extras } }, under.node);
    objects.push({ name, kind, materials });
  };
  const plain = (name: string, colour: string, metal: boolean) =>
    out.material({ name, pbrMetallicRoughness: { baseColorFactor: [...toLinear(colour), 1], metallicFactor: metal ? 1 : 0, roughnessFactor: metal ? 0.35 : 0.6 } });

  for (const p of live) {
    const name = nameOf(p.name, p.id);
    const material = design.materials.find((m) => m.id === p.material);
    const species = speciesOf(material);
    const at = centreOf(p.nominal);
    const size = minus(p.nominal.max, p.nominal.min);
    const dull = p.decor || p.unverified;
    // A material for each surface and finish, in the order they're met.
    const groups = new Map<string, { surface: Surface; finish: string | undefined; faces: Set<Face>; position: number[]; normal: number[]; uv: number[]; fade: number[] }>();
    const cut = counted(trianglesOf(p));
    const spots = grainPoints(p, cut);
    cut.forEach((t, i) => {
      const surface = dull ? "face" : surfaceOf(p, species.kind, t.normal);
      const finish = dull ? undefined : finishOn(design, p, t.face);
      const key = `${surface}|${finish ?? ""}`;
      const g = groups.get(key) ?? { surface, finish, faces: new Set<Face>(), position: [], normal: [], uv: [], fade: [] };
      groups.set(key, g);
      g.faces.add(t.face);
      const fade = parseFade(finish);
      const span = fade ? fadeSpan(fade, p, piece) : null;
      t.corners.forEach((q, k) => {
        g.position.push(...metres(minus(q, at)));
        g.normal.push(...t.normal);
        g.uv.push(...spots[i]![k]!);
        if (span) g.fade.push(Math.abs(span.to - span.from) < 1e-6 ? 0 : (q[span.axis]! - span.from) / (span.to - span.from), 0.5);
      });
    });
    const all = [...groups.values()];
    const names: string[] = [];
    const pieces = all.map((g) => {
      if (dull) {
        names.push(materialName(name, p.id));
        return { material: plain(names.at(-1)!, p.decor ? PROP_COLOUR : STAND_IN_COLOUR, false), position: g.position, normal: g.normal, uv: g.uv };
      }
      const alone = all.filter((x) => x.surface === g.surface).length === 1;
      const called = materialName(`${name}: ${g.surface}${alone ? "" : `, ${[...g.faces].join(" and ")}`}`, p.id);
      names.push(called);
      const found = g.finish ? lookupFinish(g.finish) : null;
      const fade = parseFade(g.finish);
      const grain = parseGrain(g.finish);
      const wood = g.surface === "end grain" ? darker(species, DARKER["end grain"]) : g.surface === "edge" && species.kind === "fibreboard" ? darker(species, DARKER.fibre) : species;
      const rough = !g.finish || (!found && !fade && !grain) ? 0.85 : found?.colour.sheen === "matt" ? 0.75 : 0.55;
      const base = fade ? { baseColorTexture: { index: fadePicture(wood, g.finish!, fade), texCoord: 1 } } : { baseColorFactor: [...flatColour(wood, g.finish).map((v) => Math.min(1, v)), 1] };
      return {
        material: out.material({
          name: called,
          pbrMetallicRoughness: { ...base, metallicFactor: 0, roughnessFactor: rough },
          extras: { surface: g.surface, timber: species.name, finish: finishLabel(g.finish) },
        }),
        position: g.position,
        normal: g.normal,
        uv: g.uv,
        ...(fade ? { fade: g.fade } : {}),
      };
    });
    const axis = { x: "X", y: "Z", z: "Y" } as const;
    add(name, p.decor ? "prop" : p.unverified ? "stand-in" : "part", at, carrier(p.id, "parts"), out.mesh(name, pieces), names, {
      id: p.id,
      size_mm: [size[0], size[2], size[1]].map((v) => Math.round(v * 100) / 100),
      ...(dull ? {} : { material: material?.name ?? p.material, thickness_mm: Math.round(size[AXIS_INDEX[p.thickness_axis]]! * 100) / 100, grain_along: axis[p.grain_axis] }),
      ...propSource(design.parts.find((x) => x.id === p.source)),
    });
  }

  for (const h of d.hardware) addHardware(h);
  function addHardware(h: DerivedHardware) {
    if (!h.boxes.length) return;
    const name = nameOf(h.name, h.id);
    const called = materialName(name, h.id);
    const hull: Box = { min: AXES.map((_, k) => Math.min(...h.boxes.map((b) => b.min[k]!))) as Vec3, max: AXES.map((_, k) => Math.max(...h.boxes.map((b) => b.max[k]!))) as Vec3 };
    const at = centreOf(hull);
    const g = { position: [] as number[], normal: [] as number[], uv: [] as number[] };
    for (const t of counted(h.boxes.flatMap(boxTriangles))) {
      const k = t.normal.findIndex((v) => v !== 0);
      for (const q of t.corners) {
        const local = metres(minus(q, at));
        g.position.push(...local);
        g.normal.push(...t.normal);
        g.uv.push(local[(k + 1) % 3]!, local[(k + 2) % 3]!);
      }
    }
    add(name, "hardware", at, carrier(h.id, "hardware"), out.mesh(name, [{ material: plain(called, METAL_COLOUR, true), ...g }]), [called], { id: h.id });
  }

  if (!photo) return { glb: out.write(design.name), objects };
  const name = nameOf("Photo camera", "camera");
  const size = { width_px: photo.width_px, height_px: photo.height_px };
  // Turned by the same sum as the window's own camera. Both look down their own z, with y up.
  const view = new PerspectiveCamera();
  view.position.set(...photo.eye_mm);
  view.lookAt(...photo.target_mm);
  out.camera(
    {
      name,
      translation: metres(photo.eye_mm),
      rotation: view.quaternion.toArray(),
      // Blender takes the lens from the file and not the picture's shape, so the size is here to read.
      extras: { kind: "camera", resolution_px: [size.width_px, size.height_px], room_photo: "Not in this file. Add your own copy as the camera's background image" },
    },
    { name, type: "perspective", perspective: { yfov: (photo.lens_degrees * Math.PI) / 180, aspectRatio: size.width_px / size.height_px, ...SEES } },
  );
  return { glb: out.write(design.name), objects, camera: { name, ...size } };
}

/** A turn about an axis by the right-hand rule, as x, y, z and w. */
function quaternion(axis: Axis, degrees: number): [number, number, number, number] {
  const half = (degrees * Math.PI) / 360;
  const q: [number, number, number, number] = [0, 0, 0, Math.cos(half)];
  q[AXIS_INDEX[axis]] = Math.sin(half);
  return q;
}

/** What's in the file, in words, for another chat. Without says why there's no camera for the design's room photo. */
export function blenderSays(name: string, f: BlenderFile, without: string | null = null): string {
  const of = (...kinds: BlenderObject["kind"][]) => f.objects.filter((o) => kinds.includes(o.kind));
  const line = (title: string, list: BlenderObject[]) => (list.length ? [`${title}: ${list.map((o) => o.name).join("; ")}`] : []);
  return [
    `${name} for Blender, as one GLB file at true size, with ${of("part").length} ${of("part").length === 1 ? "part" : "parts"}.`,
    ...line("Parts", of("part")),
    ...line("Stand-ins, whose sizes aren't checked yet", of("stand-in")),
    ...line("Props", of("prop")),
    ...line("Hardware", of("hardware")),
    ...line("Drawers and doors, each an empty that moves everything on it", of("drawer", "door")),
    ...(f.camera
      ? [
          `Camera: ${f.camera.name}, which shows the piece from where it's lined up with the room photo, through the same lens. The photo itself isn't in the file. Blender doesn't read a picture's size from a GLB, so set Resolution to ${f.camera.width_px} × ${f.camera.height_px} px in its Output properties, or the view won't match the photo. Then pick the camera and choose View, Cameras, Set Active Object as Camera.`,
        ]
      : []),
    ...(without ? [`No camera: ${without}`] : []),
    "Each part has its own materials, such as \"Shelf: face\" and \"Shelf: edge\", and solid timber has \"end grain\" too. UVMap is in metres, along the grain, and through the thickness on an edge. A fade uses UVMap.001.",
  ].join("\n");
}
