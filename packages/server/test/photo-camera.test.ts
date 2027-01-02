// Issue #214: a piece lined up with a room photo takes the photo's camera
// into its Blender file. Only a window knows where that camera is, so it
// comes with the window's own download, and another chat's request asks the
// open windows for it. The designs, the photo and the camera are invented.

import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { applyOps, emptyDesign, readPhotoCamera, type Design, type Op, type PhotoCamera, type Vec3 } from "@woodchuck/core";
import { blenderFile, blenderSays } from "../src/blender.js";
import { createApp } from "../src/index.js";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const box = (name = "Top"): Op[] => [
  { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 20, grained: true } as Op,
  { op: "add_panel", id: "top", name, material: "oak", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: "900" }, y: { start: { at: "700" } }, z: { start: { at: "0" }, size: "400" } } as Op,
];
const LANDSCAPE: PhotoCamera = { photo: "1700000000000-abc123.jpg", eye_mm: [1600, 1450, 2700], target_mm: [380, 420, 150], lens_degrees: 47, width_px: 4000, height_px: 3000 };
const PORTRAIT: PhotoCamera = { ...LANDSCAPE, eye_mm: [-900, 1200.123456789, 3100], lens_degrees: 66, width_px: 3000, height_px: 4000 };

interface Gltf {
  scenes: { nodes: number[] }[];
  nodes: { name: string; camera?: number; translation?: Vec3; rotation?: [number, number, number, number]; extras: Record<string, unknown> }[];
  cameras?: { name: string; type: string; perspective: { yfov: number; aspectRatio: number; znear: number; zfar: number } }[];
  images?: unknown[];
}
const read = (glb: Buffer) => JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as Gltf;
const cameraIn = (glb: Buffer) => {
  const g = read(glb);
  return g.nodes.find((n) => n.camera !== undefined);
};

describe("the photo's camera in the file", () => {
  const design: Design = applyOps(emptyDesign("Fairhaven bench"), box());
  const CORNERS = [0, 900].flatMap((x) => [700, 720].flatMap((y) => [0, 400].map((z): Vec3 => [x, y, z])));

  it.each([["wide", LANDSCAPE], ["tall", PORTRAIT]] as const)("puts every corner where the window does, for a %s photo", (_, at) => {
    const g = read(blenderFile(design, null, at).glb);
    const node = g.nodes.find((n) => n.camera !== undefined)!;
    const lens = g.cameras![node.camera!]!.perspective;
    // As the window sets its camera up.
    const window = new PerspectiveCamera(at.lens_degrees, at.width_px / at.height_px, 1, 1e5);
    window.position.set(...at.eye_mm);
    window.lookAt(...at.target_mm);
    window.updateMatrixWorld();
    // As the format says to read a camera: it looks down its own -z, with y up, and yfov is top to bottom.
    const turn = new Quaternion(...node.rotation!).invert();
    for (const corner of CORNERS) {
      const a = new Vector3(...corner).project(window);
      const p = new Vector3(...corner).multiplyScalar(0.001).sub(new Vector3(...node.translation!)).applyQuaternion(turn);
      const up = Math.tan(lens.yfov / 2) * -p.z;
      const off = [(a.x - p.x / (up * lens.aspectRatio)) * at.width_px / 2, (a.y - p.y / up) * at.height_px / 2];
      expect(Math.hypot(...off)).toBeLessThan(0.001);
    }
  });

  it("stands beside the piece, under a plain name, and says the photo isn't there and what size to type", () => {
    const f = blenderFile(design, null, PORTRAIT);
    const g = read(f.glb);
    expect(g.scenes[0]!.nodes.map((i) => g.nodes[i]!.name)).toEqual(["Fairhaven bench", "Photo camera"]);
    expect(g.nodes.at(-1)!.extras).toEqual({ kind: "camera", resolution_px: [3000, 4000], room_photo: "Not in this file. Add your own copy as the camera's background image" });
    expect(g.images).toBeUndefined();
    const said = blenderSays("Fairhaven bench", f);
    expect(said).toContain("\nCamera: Photo camera, which shows the piece from where it's lined up with the room photo, through the same lens. The photo itself isn't in the file.");
    expect(said).toContain("set Resolution to 3000 × 4000 px");
    // A part that's taken the name keeps it.
    const same = blenderFile(applyOps(emptyDesign("Stand"), box("Photo camera")), null, PORTRAIT);
    expect(same.camera!.name).toBe("Photo camera (camera)");
  });

  it("changes nothing in a file without one", () => {
    const f = blenderFile(design);
    expect(f.camera).toBeUndefined();
    expect(f.glb.equals(blenderFile(design, null, null).glb)).toBe(true);
    const g = read(f.glb);
    expect(Object.keys(g)).toEqual(["asset", "scene", "scenes", "nodes", "meshes", "materials", "accessors", "bufferViews", "buffers"]);
    expect(g.scenes[0]!.nodes).toEqual([0]);
    expect(blenderSays("Fairhaven bench", f)).not.toMatch(/camera/i);
  });
});

describe("a camera from outside", () => {
  it("keeps its own fields and drops the rest", () => {
    expect(readPhotoCamera({ ...LANDSCAPE, url: "http://example.com", name: "x" })).toEqual(LANDSCAPE);
  });

  it.each([
    [null], ["text"], [{}], [[]],
    [{ ...LANDSCAPE, photo: "" }], [{ ...LANDSCAPE, photo: 3 }],
    [{ ...LANDSCAPE, eye_mm: [1, 2] }], [{ ...LANDSCAPE, eye_mm: [1, 2, 3, 4] }], [{ ...LANDSCAPE, eye_mm: [1, 2, "3"] }], [{ ...LANDSCAPE, eye_mm: [1, 2, Number.NaN] }],
    [{ ...LANDSCAPE, target_mm: [1, 2, Infinity] }], [{ ...LANDSCAPE, target_mm: [1, 2, 100_001] }], [{ ...LANDSCAPE, target_mm: LANDSCAPE.eye_mm }],
    [{ ...LANDSCAPE, lens_degrees: 19.9 }], [{ ...LANDSCAPE, lens_degrees: 80.1 }], [{ ...LANDSCAPE, lens_degrees: "50" }],
    [{ ...LANDSCAPE, width_px: 15 }], [{ ...LANDSCAPE, width_px: 20_001 }], [{ ...LANDSCAPE, height_px: 1000.5 }], [{ ...LANDSCAPE, height_px: null }],
  ])("is refused out of range: %j", (bad) => {
    expect(() => readPhotoCamera(bad)).toThrow(/^The photo's camera /);
  });
});

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  vi.unstubAllEnvs();
});

/** Two designs, each with a room photo, and the second one open. */
async function running() {
  const dir = mkdtempSync(path.join(tmpdir(), "woodchuck-photo-camera-"));
  const app = createApp({ dataDir: dir, watchTools: false });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  stops.push(async () => (await app.close(), rmSync(dir, { recursive: true, force: true })));
  const post = async (route: string, body: unknown) => {
    const r = await fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const photo: Record<string, string> = {};
  for (const name of ["Desk", "Bench"]) {
    await post("/api/projects", { name });
    await post("/api/ops", { ops: box() });
    photo[name.toLowerCase()] = (await post("/api/backdrop", { media_type: "image/png", data: PIXEL })).body.name as string;
  }
  const file = async (q: Record<string, string> = {}) => {
    const r = await fetch(`${base}/api/blender.glb?${new URLSearchParams(q)}`);
    const body = Buffer.from(await r.arrayBuffer());
    return { status: r.status, body, error: r.status === 200 ? null : (JSON.parse(body.toString()) as { error: string }).error };
  };
  /** A window that answers with what it's given, or not at all. */
  const window = async (reply: null | (() => Record<string, unknown> | Promise<Record<string, unknown>>)) => {
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws`);
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
    const asked: unknown[] = [];
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(String(m.data)) as { type: string; id: string };
      if (msg.type !== "photo_camera") return;
      asked.push(msg);
      if (reply) void Promise.resolve(reply()).then((r) => post("/api/photo-camera/answer", { id: msg.id, ...r }));
    });
    stops.unshift(() => ws.close());
    return asked;
  };
  vi.stubEnv("WOODCHUCK_URL", base);
  vi.resetModules();
  const { buildServer } = await import("../src/mcp.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(a);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(b);
  stops.unshift(() => client.close());
  const blender = async (args: Record<string, unknown> = {}) => ((await client.callTool({ name: "woodchuck_blender", arguments: args })) as { content: { text: string }[] }).content[0]!.text;
  const linked = async (said: string) => {
    const r = await fetch(/^The file: (.+)$/m.exec(said)![1]!);
    return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
  };
  return { base, post, file, photo, window, blender, linked };
}

describe("the window's own download", () => {
  it("carries the camera it sends, and is the plain file without one", async () => {
    const t = await running();
    const plain = (await t.file()).body;
    expect((await t.file({ slug: "bench" })).body.equals(plain)).toBe(true);
    const camera = JSON.stringify({ ...LANDSCAPE, photo: t.photo.bench });
    const got = await t.file({ slug: "bench", camera });
    expect(cameraIn(got.body)!.translation).toEqual([1.6, 1.45, 2.7]);
    expect((await t.file({ slug: "bench", camera })).body.equals(got.body)).toBe(true);
  });

  it("is refused for another design, another photo, or a camera that's out of range", async () => {
    const t = await running();
    const camera = (more: object = {}) => JSON.stringify({ ...LANDSCAPE, photo: t.photo.bench, ...more });
    expect(await t.file({ slug: "desk" })).toMatchObject({ status: 409, error: 'That was meant for "Desk", but "Bench" was open. Nothing was changed.' });
    expect((await t.file({ slug: "desk", camera: camera() })).status).toBe(409);
    expect(await t.file({ camera: camera() })).toMatchObject({ status: 400, error: "A camera needs the slug of the design it's for" });
    for (const photo of [t.photo.desk, "../settings.json", "1700000000000-abc123.jpg"]) {
      expect((await t.file({ slug: "bench", camera: camera({ photo }) })).error, photo).toMatch(/^That camera matches a room photo this design doesn't have now/);
    }
    expect((await t.file({ slug: "bench", camera: camera({ lens_degrees: 170 }) })).status).toBe(400);
    // A photo that's been changed for another is still on disk, and its camera is no use now.
    const before = camera();
    await t.post("/api/backdrop", { media_type: "image/png", data: PIXEL });
    expect((await t.file({ slug: "bench", camera: before })).error).toMatch(/^That camera matches a room photo this design doesn't have now/);
    for (const bad of ["", "{", "null"]) expect((await t.file({ slug: "bench", camera: bad })).status, bad).toBe(400);
  });
});

describe("woodchuck_blender with a room photo", () => {
  it("gets the camera from the window, the same each time, in a link that outlives the window's answer", async () => {
    const t = await running();
    const asked = await t.window(() => ({ slug: "bench", camera: { ...PORTRAIT, photo: t.photo.bench, extra: "no" } }));
    const said = await t.blender();
    expect(said).toContain("\nCamera: Photo camera, which shows the piece");
    expect(said).toContain("The photo itself isn't in the file.");
    expect(said).toContain("3000 × 4000 px");
    expect(said).not.toContain("extra");
    expect(await t.blender()).toBe(said);
    expect(asked).toHaveLength(2);
    const got = await t.linked(said);
    cameraIn(got.body)!.translation!.forEach((v, k) => expect(v).toBeCloseTo(PORTRAIT.eye_mm[k]! / 1000, 12));
    expect((await t.linked(said)).body.equals(got.body)).toBe(true);
    // With the drawers asked for too, and for that design only.
    await t.post("/api/projects/open", { slug: "desk" });
    expect((await t.linked(said)).status).toBe(409);
  });

  it("says plainly when no window is open, or none has it lined up, and links to the plain file", async () => {
    const t = await running();
    const plain = (await t.file()).body;
    const closed = await t.blender();
    expect(closed).toContain("\nNo camera: this design has a room photo, but no Woodchuck window is open to say where its camera is.");
    expect(await t.blender()).toBe(closed);
    expect((await t.linked(closed)).body.equals(plain)).toBe(true);
    await t.window(() => ({ slug: "bench", camera: null }));
    const none = await t.blender();
    expect(none).toContain("\nNo camera: this design has a room photo, but the piece isn't lined up with it in an open Woodchuck window.");
    expect(none).not.toContain("Camera: Photo camera");
    expect((await t.linked(none)).body.equals(plain)).toBe(true);
    // A second window that has it is the one that counts.
    await t.window(() => ({ slug: "bench", camera: { ...LANDSCAPE, photo: t.photo.bench } }));
    expect(await t.blender()).toContain("4000 × 3000 px");
  });

  it("drops a camera for another design or photo, or one that's out of range", async () => {
    const t = await running();
    let reply: Record<string, unknown> = {};
    await t.window(() => reply);
    const good = { ...LANDSCAPE, photo: t.photo.bench };
    for (reply of [{ slug: "desk", camera: good }, { camera: good }, { slug: "bench", camera: { ...good, photo: t.photo.desk } }, { slug: "bench", camera: { ...good, lens_degrees: 0 } }, { slug: "bench", camera: "yes" }]) {
      expect(await t.blender(), JSON.stringify(reply)).toContain("No camera: this design has a room photo, but the piece isn't lined up");
    }
    reply = { slug: "bench", camera: good };
    expect(await t.blender()).toContain("Camera: Photo camera");
  });

  it("isn't made for a design that closes while the window answers", async () => {
    const t = await running();
    await t.window(async () => (await t.post("/api/projects/open", { slug: "desk" }), { slug: "bench", camera: { ...LANDSCAPE, photo: t.photo.bench } }));
    expect(await t.blender()).toBe("Woodchuck couldn't make it: That was meant for \"Bench\", but \"Desk\" was open. Nothing was changed.");
  });

  it("gives up on a window that's asleep, and says so", async () => {
    const t = await running();
    await t.window(null);
    expect(await t.blender()).toContain("No camera: this design has a room photo, but the Woodchuck window didn't say in time where its camera is.");
  }, 15_000);

  it("asks no window about a design with no photo, and says nothing of a camera", async () => {
    const t = await running();
    const asked = await t.window(() => ({}));
    await t.post("/api/backdrop/clear", {});
    const said = await t.blender();
    expect(said).not.toMatch(/camera|photo/i);
    expect(said).toMatch(/\/api\/blender\.glb$/m);
    expect(asked).toEqual([]);
  });

  it("tells a chat app too old to pass the camera on nothing about one", async () => {
    const t = await running();
    const asked = await t.window(() => ({ slug: "bench", camera: { ...LANDSCAPE, photo: t.photo.bench } }));
    const r = (await (await fetch(`${t.base}/api/mcp/blender`)).json()) as { text: string };
    expect(r.text).not.toMatch(/camera/i);
    expect(asked).toEqual([]);
  });
});
