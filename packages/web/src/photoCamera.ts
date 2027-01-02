// Where the camera stands when the piece is lined up with its room photo.
// It's remembered in this browser, apart from the design, so only a window
// can say where it is. This is the camera the Blender file carries.

import { readPhotoCamera, type PhotoCamera, type Vec3 } from "@woodchuck/core";

/** Where the camera stands and what it looks at. */
export interface LineUp {
  position: Vec3;
  target: Vec3;
}

/** The camera in the Photo view while it's on screen: whose line-up it is, and where it stands now, or null until you've lined the piece up. */
export interface LiveLineUp {
  key: string;
  read(): (LineUp & { fov: number }) | null;
}

/** Where a line-up is remembered, for one photo of one design. */
export const lineUpKey = (slug: string, photo: string) => `woodchuck.photoCamera.${slug}.${photo}`;

/** The line-up remembered for a photo, or null with none saved, or none that can be read. */
export function keptLineUp(key: string): LineUp | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as LineUp | null;
    return saved?.position?.length === 3 && saved.target?.length === 3 ? { position: saved.position, target: saved.target } : null;
  } catch {
    return null;
  }
}

/** The least a camera moves, in mm, for it to be lining the piece up and not a click. */
const MOVED_MM = 0.5;

interface Camera {
  position: { toArray(): Vec3; set(x: number, y: number, z: number): unknown };
  fov: number;
}
interface Controls {
  target: Camera["position"];
  update(): unknown;
  addEventListener(type: "start" | "end", f: () => void): void;
  removeEventListener(type: "start" | "end", f: () => void): void;
}

/**
 * Keeps the camera lined up with one photo of one design while it's on
 * screen: it starts at the line-up remembered for it, and remembers each new
 * one. Only moving the camera lines a piece up, by a drag, a wheel, a pinch
 * or another chat's turn. A photo just opened, or clicked, isn't lined up.
 */
export function holdLineUp(key: string, camera: Camera, controls: Controls): { live: LiveLineUp; stop(): void } {
  // With nothing saved, or storage refused, it keeps the usual view.
  const saved = keptLineUp(key);
  if (saved) {
    camera.position.set(...saved.position);
    controls.target.set(...saved.target);
    controls.update();
  }
  let lined = saved !== null;
  const here = (): LineUp => ({ position: camera.position.toArray(), target: controls.target.toArray() });
  const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > MOVED_MM;
  let from = here();
  // A second finger starts again part way, and what the first one did still counts.
  let going = false;
  const onStart = () => {
    if (!going) from = here();
    going = true;
  };
  const onEnd = () => {
    going = false;
    const now = here();
    if (!apart(from.position, now.position) && !apart(from.target, now.target)) return;
    from = now;
    lined = true;
    try {
      localStorage.setItem(key, JSON.stringify(now));
    } catch {
      // Storage refused: it's lined up for as long as the photo's on screen.
    }
  };
  controls.addEventListener("start", onStart);
  controls.addEventListener("end", onEnd);
  return {
    live: { key, read: () => (lined ? { ...here(), fov: camera.fov } : null) },
    stop() {
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("end", onEnd);
    },
  };
}

/** Whether you've lined the piece up with this photo, on screen now or before. */
export const isLinedUp = (key: string, live: LiveLineUp | null): boolean => !!(live?.key === key && live.read()) || keptLineUp(key) !== null;

/**
 * The camera to put in the Blender file. With the photo on screen it's the
 * one you're looking through. Put away, it's the one the photo would come
 * back to. Null when the piece was never lined up with this photo, or the
 * camera is somewhere no photo is taken from, so the file still saves.
 */
export function photoCamera(at: { slug: string; photo: string; lens: number; live: LiveLineUp | null; size: { width: number; height: number } }): PhotoCamera | null {
  const key = lineUpKey(at.slug, at.photo);
  const now = at.live?.key === key ? at.live.read() : null;
  const up = now ?? keptLineUp(key);
  if (!up) return null;
  try {
    return readPhotoCamera({ photo: at.photo, eye_mm: up.position, target_mm: up.target, lens_degrees: now?.fov ?? at.lens, width_px: at.size.width, height_px: at.size.height });
  } catch {
    return null;
  }
}
