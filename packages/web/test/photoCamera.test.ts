// Issue #214: the camera the Blender file carries is the one the Photo view
// shows the piece through, or would come back to. The places are invented.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventDispatcher, PerspectiveCamera, Vector3 } from "three";
import { holdLineUp, isLinedUp, keptLineUp, lineUpKey, photoCamera, type LiveLineUp } from "../src/photoCamera";

const PHOTO = "1700000000000-abc123.jpg";
const KEY = lineUpKey("bench", PHOTO);
const size = { width: 4000, height: 3000 };
const keep = (kept: Record<string, string>) => vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null });
const live = (key: string): LiveLineUp => ({ key, read: () => ({ position: [10, 20, 3000], target: [0, 0, 0], fov: 61 }) });
const ask = (more: Partial<Parameters<typeof photoCamera>[0]> = {}) => photoCamera({ slug: "bench", photo: PHOTO, lens: 48, live: null, size, ...more });
const SAVED = JSON.stringify({ position: [1200, 1500, 2600], target: [300, 400, 200] });

afterEach(() => vi.unstubAllGlobals());

describe("the camera of a lined-up photo", () => {
  it("is the one on screen while the photo is up, with its own lens", () => {
    keep({ [KEY]: SAVED });
    expect(ask({ live: live(KEY) })).toEqual({ photo: PHOTO, eye_mm: [10, 20, 3000], target_mm: [0, 0, 0], lens_degrees: 61, width_px: 4000, height_px: 3000 });
  });

  it("is the one the photo would come back to once it's put away", () => {
    keep({ [KEY]: SAVED });
    expect(ask()).toEqual({ photo: PHOTO, eye_mm: [1200, 1500, 2600], target_mm: [300, 400, 200], lens_degrees: 48, width_px: 4000, height_px: 3000 });
  });

  it("is never another design's or another photo's", () => {
    keep({ [lineUpKey("desk", PHOTO)]: SAVED, [lineUpKey("bench", "1700000000000-zzz999.jpg")]: SAVED });
    expect(ask()).toBeNull();
    expect(ask({ live: live(lineUpKey("desk", PHOTO)) })).toBeNull();
  });

  it("is nothing when there's no line-up, or one that can't be right, so the file still saves", () => {
    for (const kept of [{}, { [KEY]: "not json" }, { [KEY]: '{"position":[1,2]}' }, { [KEY]: '{"position":["a",2,3],"target":[0,0,0]}' }, { [KEY]: '{"position":[1e9,2,3],"target":[0,0,0]}' }] as Record<string, string>[]) {
      keep(kept);
      expect(ask(), JSON.stringify(kept)).toBeNull();
    }
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("refused"); } });
    expect(keptLineUp(KEY)).toBeNull();
    keep({ [KEY]: SAVED });
    expect(ask({ lens: 5 })).toBeNull();
  });
});

/** The Photo view on screen for a photo, with the camera a real three.js one and the presses by hand. */
function onScreen(key: string, camera = new PerspectiveCamera(61), target = new Vector3()) {
  if (!camera.position.length()) camera.position.set(900, 800, 2500);
  const events = new EventDispatcher<{ start: object; end: object }>();
  const controls = Object.assign(events, { target, update: () => true });
  const held = holdLineUp(key, camera, controls as never);
  const press = (type: "start" | "end") => events.dispatchEvent({ type });
  const drag = (by = 300) => (press("start"), camera.position.setX(camera.position.x + by), press("end"));
  return { ...held, camera, target, press, drag };
}
/** A browser's storage, or one that refuses. */
function storage(refuses = false) {
  const kept = new Map<string, string>();
  const no = () => { throw new Error("refused"); };
  vi.stubGlobal("localStorage", refuses ? { getItem: no, setItem: no } : { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  return kept;
}

describe("lining a piece up on screen", () => {
  it("hasn't happened in a photo just opened, or only clicked", () => {
    const kept = storage();
    const view = onScreen(KEY);
    expect(ask({ live: view.live })).toBeNull();
    for (let i = 0; i < 2; i++) view.press("start"), view.press("end");
    // Two fingers down and up again, with no move between.
    for (const type of ["start", "start", "end", "end"] as const) view.press(type);
    expect(ask({ live: view.live })).toBeNull();
    expect(isLinedUp(KEY, view.live)).toBe(false);
    expect(kept.size).toBe(0);
  });

  it("happens with a drag, a wheel, a pinch or another chat's turn, and is then the live view", () => {
    for (const how of ["drag", "pan", "pinch", "turn"]) {
      const kept = storage();
      const view = onScreen(KEY);
      if (how === "drag") view.drag();
      if (how === "pan") view.press("start"), view.target.setX(40), view.press("end");
      // The second finger's start comes after the first has moved the camera.
      if (how === "pinch") view.press("start"), view.camera.position.setZ(1900), view.press("start"), view.press("end"), view.press("end");
      if (how === "turn") view.camera.position.setZ(1900), view.press("end");
      expect([...kept.keys()], how).toEqual([KEY]);
      expect(ask({ live: view.live }), how).toMatchObject({ eye_mm: view.camera.position.toArray(), target_mm: view.target.toArray(), lens_degrees: 61 });
      expect(isLinedUp(KEY, null), how).toBe(true);
      view.camera.position.setY(1234);
      expect(ask({ live: view.live })!.eye_mm[1], how).toBe(1234);
    }
  });

  it("doesn't carry over to another design, or to a photo swapped for a new one", () => {
    const kept = storage();
    const first = onScreen(KEY);
    first.drag();
    first.stop();
    for (const [slug, photo] of [["desk", PHOTO], ["bench", "1700000000000-zzz999.jpg"]] as const) {
      // Even if the camera were still standing where the first one left it.
      const next = onScreen(lineUpKey(slug, photo), first.camera, first.target);
      expect(ask({ slug, photo, live: next.live })).toBeNull();
      next.press("start"), next.press("end");
      expect(ask({ slug, photo, live: next.live })).toBeNull();
      next.stop();
    }
    expect([...kept.keys()]).toEqual([KEY]);
    // Coming back finds the first one's own.
    expect(ask({ live: onScreen(KEY).live })!.eye_mm).toEqual(first.camera.position.toArray());
  });

  it("counts while it's on screen in a browser that refuses storage", () => {
    storage(true);
    const view = onScreen(KEY);
    expect(ask({ live: view.live })).toBeNull();
    view.drag();
    expect(ask({ live: view.live })!.eye_mm).toEqual(view.camera.position.toArray());
    expect(isLinedUp(KEY, view.live)).toBe(true);
    expect(ask()).toBeNull();
  });
});

describe("the window", () => {
  // The app's own code, since these tests have no page to run it in.
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  it("sends the camera with its own download, and answers another chat's request with the design it's for", () => {
    expect(app).toContain("blenderUrl(state.project.slug, openOn && !aside ? opened : null, camera)");
    expect(app).toMatch(/photoCameraRef\s+\.current\(\)[\s\S]{0,120}post\("\/api\/photo-camera\/answer", \{ id: .+, \.\.\.found \}\)/);
    expect(app).toContain('cameraRequests.addEventListener("camera", onCamera)');
    expect(app).toContain("live: lineUp }");
    // A new photo, or another design's, mounts afresh, so it can't start at the last one's camera.
    expect(app).toMatch(/<PhotoStage\s+key=\{backdropUrl!\}/);
  });
});
