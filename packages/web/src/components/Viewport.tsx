// The 3D view. Each part is drawn as its visible box, or as its true solid
// once cuts shape it, coloured by material, or in the finished look as real
// timber with its finish under a choice of lighting. Click a part to select
// it, or a face in face mode; shift-click adds to the selection. Explode
// pulls the parts apart the way they go together, as explode.ts plans it,
// and Open slides out the drawers and swings the doors, as open.ts works
// out. Both move each part every frame without drawing the page again, and
// spread.ts says where each part sits now.

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Edges, Grid, Html, Line, OrbitControls } from "@react-three/drei";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import {
  explodeOffsets,
  FACES,
  openPoses,
  shapeSig,
  stepOpen,
  type Box,
  type DerivedHardware,
  type DerivedJoint,
  type DerivedPart,
  type Design,
  type Explosion,
  type Face,
  type JointFeature,
  type Openable,
  type PartProfile,
  type Vec3,
  pieceBox,
  type Stands,
} from "@woodchuck/core";
import type { Row, RowPiece } from "../row";
import { facesOf, NO_TOUCH_BOX, partsInRect, touchBox, type FingerEvent, type TouchBox } from "../select";
import { autoFit, closeUp, frameStands, framing, standOff, type FitMemory, type FitReason } from "../autofit";
import { orbitStep, turnAround } from "../orbit";
import { lookKey, makeWoodMaterial, setWood, woodLookOf, type WoodLook } from "../wood";
import { useScene, type SceneColours } from "../theme";
import { PhotoLights, type Lighting } from "./Lights";
import { RoomLights, type RoomLight } from "./RoomLights";
import type { Ghost, MoveMark, Vec } from "../ghost";
import { faceOfHit, faceSheetGeometry, shapeGeometry, type Shaped } from "../shapeMesh";
import { placeKept } from "../reveal";
import { arrived, awayBoxes, hardwarePlace, ownPoint, placeOf, together, whereNow, type Spread } from "../spread";
import { drawAsFloor, FLOOR_GRID, GRID_RENDER_ORDER } from "../floorGrid";

/** Plain colours for editing, or the timber and its finish. */
export type Look = "plain" | "finished";

export type CameraView = "iso" | "front" | "top" | "left" | "right" | "back";

/** How a click in the 3D view is read: pick parts, drag a box, or drop pins. */
export type PointMode = "pick" | "box" | "pin" | "pan";

export interface Pin {
  n: number;
  part: string;
  face: string;
  point_mm: [number, number, number];
}

/**
 * The piece, or one joint, pulled apart: the plan, how far from 0,
 * together, to 1, fully apart, and whether to ease there, as a button
 * does, or jump, as a slider does. A joint on its own fades every other
 * part and shows only its own tongues and cut-outs.
 */
export interface ExplodeView {
  plan: Explosion;
  amount: number;
  glide: boolean;
  joint?: { id: string; host: string; guest: string } | null;
}

/**
 * The drawers and doors opened: what opens, how far each one should be, from
 * 0 to 1, and whether to glide there, as a button does, or jump, as the
 * slider does.
 */
export interface OpenView {
  items: readonly Openable[];
  goal: ReadonlyMap<string, number>;
  glide: boolean;
}

const ZERO: Vec3 = [0, 0, 0];
const shiftBox = (b: Box, o: Vec3): Box => ({ min: b.min.map((v, k) => v + o[k]!) as Vec3, max: b.max.map((v, k) => v + o[k]!) as Vec3 });
/** The computer asks for less motion, so the parts jump instead of gliding. */
const lessMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How long a drawer or a door takes to open, in seconds. */
const OPEN_SECONDS = 0.6;
/** Longer than anything takes to open or come apart, so one frame this long after the last finishes it. */
const LEAP_MS = 5000;

/**
 * Moves the shown amount towards the one asked for, once a frame, and works
 * out where each part sits. A glide takes about a third of a second a
 * stage. Switching between the whole piece and a joint starts from
 * together, and a design change keeps how far apart it is. It says when
 * the piece first comes apart and when it's back together. Drawers and
 * doors glide the same way. The piece is either opened or pulled apart, so
 * each waits for the other to be put back.
 */
function PlaceDriver({
  explode,
  open,
  spread,
  onApart,
}: {
  explode: ExplodeView | null;
  open: OpenView | null;
  spread: React.MutableRefObject<Spread>;
  onApart: (apart: boolean) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const apart = useRef(false);
  const which = useRef<string | null>(null);
  const items = useRef<readonly Openable[]>([]);
  useFrame((_, delta) => {
    const s = spread.current;
    const plan = explode?.plan ?? null;
    let dirty = plan !== s.plan;
    s.plan = plan;
    const kind = plan ? (explode?.joint?.id ?? "") : null;
    if (kind !== which.current) {
      which.current = kind;
      s.shown = 0;
      dirty = true;
    }
    const goal = plan && !s.open.size ? (explode?.amount ?? 0) : 0;
    let next = goal;
    if (goal !== s.shown && explode?.glide && !lessMotion()) {
      const step = delta / Math.min(2.4, Math.max(0.6, 0.35 * (plan?.stages ?? 1)));
      next = s.shown < goal ? Math.min(goal, s.shown + step) : Math.max(goal, s.shown - step);
    }
    if (next !== s.shown || dirty) {
      s.shown = next;
      s.offsets = plan && next > 0 ? explodeOffsets(plan, next) : new Map();
      if (next > 0 !== apart.current) {
        apart.current = next > 0;
        onApart(apart.current);
      }
      invalidate();
    }

    const now = open?.items ?? [];
    const wanted = open && s.shown <= 0 ? open.goal : NONE_OPEN;
    const changed = now !== items.current;
    items.current = now;
    const there = wanted.size === s.open.size && [...wanted].every(([id, k]) => s.open.get(id) === k);
    if (there && !(changed && s.open.size)) return;
    // Anything the design no longer has drops out here, and the rest stays as it was.
    s.open = there ? s.open : open?.glide && !lessMotion() ? stepOpen(now, s.open, wanted, delta / OPEN_SECONDS) : new Map(wanted);
    const poses = openPoses(now, s.open);
    s.parts = poses.parts;
    s.hardware = poses.hardware;
    invalidate();
  });
  return null;
}
const NONE_OPEN: ReadonlyMap<string, number> = new Map();
const ignore = () => {};

/** A group that rides along with one part, or with a piece of hardware, as the piece comes apart or opens. */
function Moved({ id, hardware, spread, children }: { id?: string; hardware?: Pick<DerivedHardware, "id" | "connects">; spread: React.MutableRefObject<Spread>; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  const turned = useRef<readonly number[] | undefined>(undefined);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const place = hardware ? hardwarePlace(spread.current, hardware.id, hardware.connects) : placeOf(spread.current, id ?? "");
    const o = place?.move_mm ?? ZERO;
    if (g.position.x !== o[0] || g.position.y !== o[1] || g.position.z !== o[2]) g.position.set(o[0], o[1], o[2]);
    const t = place?.turn;
    if (t === turned.current) return;
    turned.current = t;
    if (t) g.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(t[0]!, t[1]!, t[2]!, 0, t[3]!, t[4]!, t[5]!, 0, t[6]!, t[7]!, t[8]!, 0, 0, 0, 0, 1));
    else g.quaternion.identity();
  });
  return <group ref={ref}>{children}</group>;
}

/** What the rest of the app can ask of the 3D view. */
export interface ViewportApi {
  /** Finishes the Finished look's light now, for up to this long, so a picture has its soft shadows. */
  settle(maxMs: number): void;
  /** A JPEG of exactly what's on screen, no more than 1568 px across. */
  capture(): { media_type: "image/jpeg"; data: string } | null;
  /** Where a point in the model lands on the canvas, in CSS pixels. */
  project(p: [number, number, number]): { x: number; y: number; behind: boolean };
  /** A PNG of the view at up to three times the screen's size, as a data URL. */
  snapshot(): string | null;
  /** Turns the camera around the model (degrees, positive to the right) and moves it closer by a factor. */
  nudge(turnDegrees: number, zoom: number): void;
  /** Where you're looking from, and the lens. Once Show me has moved the camera it's where you were before, unless the camera is held where it is. */
  looking(held?: boolean): { eye: Vec3; way: Vec3; fov: number; aspect: number };
  /** Show me's help is over: the camera goes back to where you had it, or stays, as it does once you've moved it yourself. Keep holds on to that place, for when following Claude ends. */
  doneShowing(back: boolean, keep?: boolean): void;
  /** The camera is gliding, or parts are still on their way, so a picture would catch them part way. */
  moving(): boolean;
  /** Moves everything on its way to where it's going, now, ready for a picture. For a tab in the background, which draws none by itself and has nobody watching it glide. */
  finish(): void;
}

/** What the camera itself can answer, for the API above. */
type CameraCalls = Pick<ViewportApi, "looking" | "doneShowing"> & { gliding(): boolean; land(): void };

/** A few parts to frame, once per key. From turns the view to look that way, and lend keeps where you were, to go back to. */
export interface Frame {
  box: Box;
  key: number;
  from?: Vec3;
  lend?: boolean;
}

/** Where a click landed on a part, and the face it counts as when the part names its faces itself. */
interface Hit {
  point: THREE.Vector3;
  normal: THREE.Vector3 | null;
  face?: Face;
}

const FACE_BY_NORMAL: Record<string, string> = { "0+": "right", "0-": "left", "1+": "top", "1-": "bottom", "2+": "front", "2-": "back" };

function faceFromNormal(n: THREE.Vector3): string {
  const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
  const i = a.indexOf(Math.max(...a));
  return FACE_BY_NORMAL[`${i}${[n.x, n.y, n.z][i]! >= 0 ? "+" : "-"}`]!;
}

const half = (v: number) => Math.round(v * 2) / 2;

/**
 * A shaped part's geometry, made again only when its box or its shape
 * changes, and let go when it does. Null for a part with no shape, which
 * draws as its box.
 */
function useShape<T>(p: Shaped, make: (p: Shaped) => T | null): T | null {
  const key = p.profile ? `${p.nominal.min.join(",")}|${p.nominal.max.join(",")}|${shapeSig(p)}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const made = useMemo(() => (key ? make(p) : null), [key]);
  useEffect(() => () => (made as { dispose?: () => void } | null)?.dispose?.(), [made]);
  return made;
}

/** A numbered red dot that stays the same size on screen and shows through parts. */
function PinMarker({ pin, scene }: { pin: Pin; scene: SceneColours }) {
  const texture = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    g.fillStyle = scene.pin;
    g.strokeStyle = scene.pinRing;
    g.lineWidth = 5;
    g.beginPath();
    g.arc(32, 32, 27, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = scene.pinRing;
    g.font = "bold 32px Helvetica, Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(pin.n), 32, 34);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [pin.n, scene.pin, scene.pinRing]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={pin.point_mm} scale={[0.045, 0.045, 1]} renderOrder={10} userData={{ uiOnly: true }}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} transparent />
    </sprite>
  );
}

/** Hands the app a way to capture the canvas and project points onto it. */
function ApiBridge({ apiRef, roomLight, rig, placed }: { apiRef: React.MutableRefObject<ViewportApi | null>; roomLight: React.MutableRefObject<RoomLight | null>; rig: React.MutableRefObject<CameraCalls | null>; placed: React.MutableRefObject<() => boolean> }) {
  const { gl, camera, size, scene, advance, clock, internal } = useThree();
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  useEffect(() => {
    apiRef.current = {
      looking: (held) => rig.current!.looking(held),
      doneShowing: (back, keep) => rig.current?.doneShowing(back, keep),
      moving: () => !!rig.current?.gliding() || !placed.current(),
      finish() {
        const moving = () => !!rig.current?.gliding() || !placed.current();
        if (!moving()) return;
        // Nothing is drawn on the way, since a picture draws its own frame, and drawing in the background is slow.
        internal.priority++;
        // A drawer behind a door waits for it, so each has a frame of its own.
        try {
          for (let n = 0; n < 8 && moving(); n++) {
            rig.current?.land();
            clock.oldTime -= LEAP_MS;
            advance(performance.now());
          }
          // Every part goes where the last one left it.
          advance(performance.now());
        } finally {
          internal.priority--;
        }
      },
      settle: (maxMs) => roomLight.current?.settle(maxMs),
      capture() {
        // Drawn now, since a tab in the background has drawn nothing since it was last seen.
        if (roomLight.current) roomLight.current.settle(1500);
        else gl.render(scene, camera);
        const src = gl.domElement;
        const scale = Math.min(1, 1568 / Math.max(src.width, src.height));
        const out = document.createElement("canvas");
        out.width = Math.round(src.width * scale);
        out.height = Math.round(src.height * scale);
        const ctx = out.getContext("2d");
        if (!ctx) return null;
        // Over the room photo the canvas is see-through, so the model sits on white without it.
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(src, 0, 0, out.width, out.height);
        const url = out.toDataURL("image/jpeg", 0.85);
        return { media_type: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
      },
      project(p) {
        const v = new THREE.Vector3(...p).project(camera);
        return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, behind: v.z > 1 };
      },
      nudge(turnDegrees, zoom) {
        const target = controls?.target ?? new THREE.Vector3();
        const offset = camera.position.clone().sub(target);
        // Turning to the right moves the camera to the left around the model.
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-turnDegrees));
        offset.multiplyScalar(1 / zoom);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
        controls?.update();
        // Remembered line-ups listen for this, as they do for a drag.
        controls?.dispatchEvent({ type: "end" } as never);
      },
      snapshot() {
        if (roomLight.current) return roomLight.current.picture();
        // Draw once at a higher resolution without selection marks or pins,
        // read it straight off, then put the canvas back.
        const ratio = gl.getPixelRatio();
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.uiOnly && o.visible) hidden.push(o);
        });
        const scale = Math.min(3, 4096 / Math.max(size.width * ratio, size.height * ratio, 1));
        try {
          for (const o of hidden) o.visible = false;
          gl.setPixelRatio(ratio * Math.max(scale, 1));
          gl.setSize(size.width, size.height, false);
          gl.render(scene, camera);
          return gl.domElement.toDataURL("image/png");
        } catch {
          return null;
        } finally {
          for (const o of hidden) o.visible = true;
          gl.setPixelRatio(ratio);
          gl.setSize(size.width, size.height, false);
          gl.render(scene, camera);
        }
      },
    };
  }, [gl, camera, size, scene, controls, apiRef, roomLight, rig, placed, advance, clock, internal]);
  return null;
}

const WOOD = ["#d9b98c", "#c89f6d", "#e3c9a0", "#b98b5a", "#d2ab7c", "#e8d3b0", "#a87d4f", "#cfa774"];
function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}
function colourFor(p: DerivedPart): string {
  if (p.unverified) return "#f0a24a";
  if (p.decor) return "#bdbdbd";
  return WOOD[hash(p.material) % WOOD.length]!;
}

function bounds(parts: DerivedPart[]) {
  const box = new THREE.Box3();
  for (const p of parts) {
    box.expandByPoint(new THREE.Vector3(...p.nominal.min));
    box.expandByPoint(new THREE.Vector3(...p.nominal.max));
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(600, 600, 400));
  return box;
}

const DIRS: Record<CameraView, [number, number, number]> = {
  iso: [0.9, 0.75, 1.25],
  front: [0, 0, 1],
  back: [0, 0, -1],
  top: [0, 1, 0.0001],
  left: [-1, 0, 0],
  right: [1, 0, 0],
};

/**
 * The camera for lining the model up with a photo: the lens the photo was
 * taken with, and the last line-up, remembered in this browser so a reload
 * doesn't lose it.
 */
function PhotoCamera({ fov, memoryKey }: { fov: number; memoryKey: string }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  useEffect(() => {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }, [camera, fov]);
  useEffect(() => {
    if (!controls) return;
    try {
      const saved = JSON.parse(localStorage.getItem(memoryKey) ?? "null") as { position: number[]; target: number[] } | null;
      if (saved?.position?.length === 3 && saved.target?.length === 3) {
        camera.position.set(saved.position[0]!, saved.position[1]!, saved.position[2]!);
        controls.target.set(saved.target[0]!, saved.target[1]!, saved.target[2]!);
        controls.update();
      }
    } catch {
      // Nothing saved, or storage refused: keep the usual view.
    }
    const save = () => {
      try {
        localStorage.setItem(memoryKey, JSON.stringify({ position: camera.position.toArray(), target: controls.target.toArray() }));
      } catch {
        // Storage refused: the line-up just won't be remembered.
      }
    };
    controls.addEventListener("end", save);
    return () => controls.removeEventListener("end", save);
  }, [camera, controls, memoryKey]);
  return null;
}

/** Where the camera goes to frame a box from a direction, with the far plane to match. */
interface Goal {
  position: THREE.Vector3;
  target: THREE.Vector3;
  far: number;
}

function frameBox(camera: THREE.Camera, box: THREE.Box3, canvas: { width: number; height: number }, dir: THREE.Vector3): Goal {
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  // Back off until the whole piece fits both across and up the canvas.
  const dist = standOff(radius, (camera as THREE.PerspectiveCamera).fov ?? 35, canvas.width / Math.max(canvas.height, 1));
  return { position: centre.clone().add(dir.clone().normalize().multiplyScalar(dist)), target: centre, far: dist * 20 + 10000 };
}

function corners(b: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z));
  return out;
}

/** How long an automatic fit takes to glide into place, in milliseconds. */
const GLIDE_MS = 280;

/**
 * The camera. A camera view, Fit and a new fitKey frame the model from that
 * view. With auto on, it also frames the model again by itself when the
 * design changes, the canvas changes size, or a change takes the model past
 * the frame or shrinks it into a corner, as autofit.ts decides. It never
 * does during a drag or a turn, and it keeps the angle you're looking
 * from, gliding there. With an orbit on, it turns the camera steadily
 * around the model's middle, as orbit.ts works out, and pauses for a glide.
 */
function CameraRig({
  slide = null,
  parts,
  extra,
  view,
  fitKey,
  focus,
  target,
  auto = false,
  designKey = "",
  held = false,
  paused = false,
  orbit = null,
  spin,
  rig,
  following = false,
}: {
  /** Claude is being followed, live or in Show me how, so its frames keep the place Show me's help holds for you. */
  following?: boolean;
  rig: React.MutableRefObject<CameraCalls | null>;
  /** Where the piece stands in the Compare row. Moving to another in the same row slides the camera too, so the row holds still. */
  slide?: Pick<Row, "along" | "id"> | null;
  parts: DerivedPart[];
  /** More boxes the model's frame takes in, such as a suggested change's ghost. */
  extra?: Box[];
  view: CameraView;
  fitKey: string;
  focus?: Box;
  /** Frames these few parts once per key, from the angle you're looking from unless it says another, as Show me does. */
  target?: Frame | null;
  auto?: boolean;
  designKey?: string;
  /** A drag in the view, such as a box select, is under way. */
  held?: boolean;
  /** The canvas is out of sight, so a fit lands at once. */
  paused?: boolean;
  /** Keep turning at this many degrees a second, or ease to a stop (null). */
  orbit?: number | null;
  /** How fast the orbit turns right now, in degrees a second, shared so a grab can stop it dead. */
  spin: React.MutableRefObject<number>;
}) {
  const { camera, size: canvas, invalidate } = useThree();
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const box = useMemo(() => {
    if (focus) return new THREE.Box3(new THREE.Vector3(...focus.min), new THREE.Vector3(...focus.max));
    const b = bounds(parts);
    for (const e of extra ?? []) {
      b.expandByPoint(new THREE.Vector3(...e.min));
      b.expandByPoint(new THREE.Vector3(...e.max));
    }
    return b;
  }, [focus, parts, extra]);
  const sig = [...box.min.toArray(), ...box.max.toArray()].map((v) => Math.round(v)).join(",");
  const design = `${designKey}${parts.length ? "" : ":empty"}`;
  const memory = useRef<FitMemory | null>(null);
  const glide = useRef<{ from: Goal; to: Goal; start: number } | null>(null);
  // The latest of everything, for listeners set up once.
  const now = useRef({ box, view, canvas, paused, design, orbit });
  now.current = { box, view, canvas, paused, design, orbit };

  /** Where you had the camera before Show me's help moved it, until you move it yourself. */
  const lent = useRef<{ goal: Goal; memory: FitMemory | null } | null>(null);
  /** The camera is on its way back there, so a click on the way doesn't leave it short. */
  const goingBack = useRef<Goal | null>(null);
  // Another design has its own place for the camera.
  useLayoutEffect(() => void (lent.current = null), [designKey]);

  const place = (g: Goal) => {
    camera.position.copy(g.position);
    camera.lookAt(g.target);
    if (controls) {
      controls.target.copy(g.target);
      controls.update();
    }
  };
  const fit = (dir: THREE.Vector3, animate: boolean, b: THREE.Box3 = now.current.box) => {
    const { canvas: c, paused: p } = now.current;
    glideTo(frameBox(camera, b, c, dir), animate && !p);
  };
  const glideTo = (goal: Goal, animate: boolean) => {
    camera.near = 1;
    camera.far = Math.max(goal.far, animate ? camera.far : 0);
    camera.updateProjectionMatrix();
    glide.current = null;
    // A fit lands where it was asked to, and an orbit eases in again from there.
    spin.current = 0;
    if (animate) {
      const from = { position: camera.position.clone(), target: controls?.target.clone() ?? goal.target.clone(), far: camera.far };
      glide.current = { from, to: goal, start: performance.now() };
    } else place(goal);
    invalidate();
  };
  /** The way you're looking now, so an automatic fit keeps your angle. */
  const looking = () => {
    const d = camera.position.clone().sub(controls?.target ?? new THREE.Vector3());
    return d.lengthSq() > 1e-6 ? d : new THREE.Vector3(...DIRS[now.current.view]);
  };
  const sits = () => {
    const c = now.current.canvas;
    const persp = camera as THREE.PerspectiveCamera;
    if (persp.isPerspectiveCamera && c.height > 0 && Math.abs(persp.aspect - c.width / c.height) > 1e-6) {
      persp.aspect = c.width / c.height;
      persp.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    return framing(corners(now.current.box).map((p) => p.project(camera).toArray() as [number, number, number]));
  };
  /** The last frame asked for on purpose, until Fit, a camera view or another design replaces it. */
  const asked = useRef<{ box: Box; design: string } | null>(null);
  /** Frames a few parts with room round them, from where you're looking unless it's told another way, as a view you've moved. */
  const frameParts = (box: Box, animate: boolean, from?: Vec3) => {
    const whole = now.current.box;
    const b = closeUp(box, { min: whole.min.toArray(), max: whole.max.toArray() });
    fit(from ? new THREE.Vector3(...from) : looking(), animate, new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)));
    // The model now reaches past the frame on purpose, so only Fit or another design frames it all again.
    const { canvas: c, design: d } = now.current;
    const base = memory.current ?? autoFit(null, { kind: "fitted", design: d, width: c.width, height: c.height }).memory;
    memory.current = { ...base, moved: true, overflow: true, small: false, pending: null };
  };
  const act = (reason: FitReason | null) => {
    if (reason === "design" && frameStands(asked.current, "design", designKey)) return frameParts(asked.current!.box, false);
    if (reason) fit(reason === "design" ? new THREE.Vector3(...DIRS[now.current.view]) : looking(), reason !== "design");
  };

  /** Where the camera is, or is gliding to. */
  const here = (): Goal => glide.current?.to ?? { position: camera.position.clone(), target: controls?.target.clone() ?? now.current.box.getCenter(new THREE.Vector3()), far: camera.far };
  rig.current = {
    looking(held) {
      const g = (held ? null : lent.current?.goal) ?? here();
      const way = g.position.clone().sub(g.target);
      const c = now.current.canvas;
      return {
        eye: g.position.toArray(),
        way: way.lengthSq() > 1e-6 ? way.toArray() : DIRS[now.current.view],
        fov: (camera as THREE.PerspectiveCamera).fov ?? 35,
        aspect: c.width / Math.max(c.height, 1),
      };
    },
    doneShowing(back, keep) {
      const was = lent.current;
      if (!keep) lent.current = null;
      if (!back || !was) return;
      asked.current = null;
      memory.current = was.memory;
      glideTo(was.goal, !now.current.paused);
      goingBack.current = was.goal;
    },
    gliding: () => glide.current !== null,
    land() {
      if (glide.current) glide.current.start = -GLIDE_MS;
    },
  };

  /** One frame of an orbit: the camera and what it looks at both turn around the model's middle. */
  const orbitFrame = (delta: number) => {
    const aim = now.current.orbit ?? 0;
    if (aim === 0 && spin.current === 0) return;
    const step = orbitStep(spin.current, aim, delta * 1000);
    spin.current = step.speed;
    if (!step.degrees) return;
    lent.current = null;
    const middle = now.current.box.getCenter(new THREE.Vector3()).toArray();
    camera.position.fromArray(turnAround(camera.position.toArray(), middle, step.degrees));
    const target = controls?.target ?? new THREE.Vector3(...middle);
    target.fromArray(turnAround(target.toArray(), middle, step.degrees));
    camera.lookAt(target);
    controls?.update();
  };

  useFrame((_, delta) => {
    const g = glide.current;
    if (!g) {
      orbitFrame(delta);
      return;
    }
    const k = Math.min(1, (performance.now() - g.start) / GLIDE_MS);
    const e = 1 - (1 - k) ** 3;
    const target = g.from.target.clone().lerp(g.to.target, e);
    camera.position.lerpVectors(g.from.position, g.to.position, e);
    camera.lookAt(target);
    if (controls) {
      controls.target.copy(target);
      controls.update();
    }
    if (k >= 1) {
      glide.current = null;
      camera.far = g.to.far;
      camera.updateProjectionMatrix();
    }
  });

  // Before anything decides whether the model still sits in the frame.
  const slid = useRef(slide);
  useLayoutEffect(() => {
    const was = slid.current;
    slid.current = slide;
    if (!was || !slide || was.id !== slide.id || was.along === slide.along) return;
    const by = was.along - slide.along;
    camera.position.x += by;
    if (controls) {
      controls.target.x += by;
      controls.update();
    }
    for (const g of glide.current ? [glide.current.from, glide.current.to] : []) {
      g.position.x += by;
      g.target.x += by;
    }
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide?.id, slide?.along]);

  // A camera view, Fit, or a new fitKey frames the model from that view.
  // Without auto, a new design comes in by its fitKey, and the first parts
  // of an empty one frame too. When the view has only just got ready, a
  // frame already asked for stands instead.
  const lastAsk = useRef({ view, fitKey });
  useEffect(() => {
    const why = lastAsk.current.view !== view || lastAsk.current.fitKey !== fitKey ? "asked" : "ready";
    lastAsk.current = { view, fitKey };
    if (why === "asked") asked.current = lent.current = null;
    if (frameStands(asked.current, why, designKey)) return frameParts(asked.current!.box, false);
    fit(new THREE.Vector3(...DIRS[view]), false);
    if (auto) memory.current = autoFit(memory.current, { kind: "fitted", design, width: canvas.width, height: canvas.height }).memory;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, fitKey, controls, auto || parts.length > 0]);

  // Show me frames a few parts, with room round them, from where you're
  // looking, and so does a joint pulled apart.
  useEffect(() => {
    if (!target) return;
    asked.current = { box: target.box, design: designKey };
    const kept = placeKept({ lend: !!target.lend, following, has: !!lent.current });
    if (kept !== "keep") lent.current = kept === "take" ? { goal: here(), memory: memory.current } : null;
    frameParts(target.box, true, target.from);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.key]);

  // Automatic fits: a new design frames at once, before it's drawn; a
  // resize or a bigger model waits until the size settles, no panel is
  // being dragged and the camera has finished gliding.
  useLayoutEffect(() => {
    if (!auto) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      // A drag, or a glide to a frame asked for on purpose, such as a joint pulled apart, finishes first.
      if (document.body.classList.contains("dragging") || glide.current) {
        timer = setTimeout(look, 150);
        return;
      }
      const c = now.current.canvas;
      const r = autoFit(memory.current, { kind: "look", design: now.current.design, width: c.width, height: c.height, ...sits() });
      memory.current = r.memory;
      act(r.fit);
    };
    if (!memory.current || memory.current.design !== design) look();
    else timer = setTimeout(look, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, design, sig, canvas.width, canvas.height]);

  // Your own turning holds automatic fits back until you let go.
  useEffect(() => {
    if (!auto || !controls) return;
    let at: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
    let back: Goal | null = null;
    const onStart = () => {
      back = glide.current && glide.current.to === goingBack.current ? glide.current.to : null;
      glide.current = null;
      at = { position: camera.position.clone(), target: controls.target.clone() };
      memory.current = autoFit(memory.current, { kind: "hold" }).memory;
    };
    const onEnd = () => {
      // A click that didn't move the camera isn't a turn. A turn from outside, such as Crossband's, has no start.
      const turned = !at || at.position.distanceTo(camera.position) > 0.5 || at.target.distanceTo(controls.target) > 0.5;
      at = null;
      if (turned) lent.current = null;
      else if (back) glideTo(back, true);
      back = null;
      const r = autoFit(memory.current, { kind: "release", ...sits(), turned });
      memory.current = r.memory;
      act(r.fit);
    };
    controls.addEventListener("start", onStart);
    controls.addEventListener("end", onEnd);
    return () => {
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("end", onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, controls, camera]);

  // A drag in the view, such as a box select, holds them back too.
  const wasHeld = useRef(false);
  useEffect(() => {
    if (!auto || held === wasHeld.current) return;
    wasHeld.current = held;
    const r = autoFit(memory.current, held ? { kind: "hold" } : { kind: "release", ...sits(), turned: false });
    memory.current = r.memory;
    act(r.fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, held]);
  return null;
}

const boxSize = (b: Box) => b.max.map((v, i) => v - b.min[i]!) as [number, number, number];
const boxCentre = (b: Box) => b.max.map((v, i) => (v + b.min[i]!) / 2) as [number, number, number];

/**
 * One joint's tongues, cut-outs and fixings, for the see-through view and
 * the exploded one. Each rides with its own part. Pulled apart and solid, a
 * cut-out shows on the face of its part, where its mouth is.
 */
function JointDetail({
  j,
  colourOf,
  scene,
  onHover,
  onPick,
  spread,
  onSurface,
}: {
  j: DerivedJoint;
  colourOf: (id: string) => string;
  scene: SceneColours;
  onHover: (label: string | null) => void;
  onPick: (ids: string[]) => void;
  spread: React.MutableRefObject<Spread>;
  onSurface: boolean;
}) {
  const label = `${j.id}: ${j.type.replace(/_/g, " ")}, ${j.guest} into ${j.host}`;
  const events = {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      onHover(label);
    },
    onPointerOut: () => onHover(null),
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onPick([j.guest, j.host]);
    },
  };
  return (
    <>
      {j.features.map((f: JointFeature, k: number) => {
        if (f.box && (f.kind === "tongue" || f.kind === "removed")) {
          const tongue = f.kind === "tongue";
          return (
            <Moved key={k} id={f.part} spread={spread}>
              <mesh position={boxCentre(f.box)} {...events}>
                <boxGeometry args={boxSize(f.box)} />
                <meshStandardMaterial
                  key={onSurface ? "surface" : "inside"}
                  color={tongue ? colourOf(f.part) : scene.cut}
                  transparent={!tongue}
                  opacity={tongue ? 1 : onSurface ? 0.6 : 0.35}
                  depthWrite={tongue}
                  polygonOffset={onSurface && !tongue}
                  polygonOffsetFactor={-1}
                  polygonOffsetUnits={-4}
                />
                <Edges color={tongue ? scene.tongue : scene.cutEdge} lineWidth={2} />
              </mesh>
            </Moved>
          );
        }
        if (f.from && f.to) {
          const a = new THREE.Vector3(...f.from);
          const b = new THREE.Vector3(...f.to);
          const dir = b.clone().sub(a);
          const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
          return (
            <Moved key={k} id={f.part} spread={spread}>
              <mesh position={a.clone().add(b).multiplyScalar(0.5)} quaternion={q} {...events}>
                <cylinderGeometry args={[(f.diameter_mm ?? 4) / 2, (f.diameter_mm ?? 4) / 2, dir.length(), 12]} />
                <meshStandardMaterial color={scene.fastener} metalness={0.4} roughness={0.4} />
              </mesh>
            </Moved>
          );
        }
        return null;
      })}
    </>
  );
}

/** The plain look's floor grid, drawn first so every part draws over it from any angle, as floorGrid.ts sets it up. */
function FloorGrid({ scene }: { scene: SceneColours }) {
  const ref = useRef<THREE.Mesh>(null);
  useLayoutEffect(() => {
    if (ref.current) drawAsFloor(ref.current.material as THREE.Material);
  }, []);
  return <Grid ref={ref} {...FLOOR_GRID} cellColor={scene.cell} sectionColor={scene.section} renderOrder={GRID_RENDER_ORDER} />;
}

/** Sets the colour response: true-to-colour for the finished look, the usual film look otherwise. */
function ToneMap({ look }: { look: Look }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.toneMapping = look === "finished" ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1;
  }, [gl, look]);
  return null;
}

/** A thin blue sheet over each selected face, so you can see which ones you've picked. */
function FaceMarks({ parts, faces, scene, spread }: { parts: DerivedPart[]; faces: string[]; scene: SceneColours; spread: React.MutableRefObject<Spread> }) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  return (
    <>
      {faces.map((key) => {
        const dot = key.lastIndexOf(".");
        const p = byId.get(key.slice(0, dot));
        const face = key.slice(dot + 1) as Face;
        if (!p || !FACES.includes(face)) return null;
        if (p.profile) {
          return (
            <Moved key={key} id={p.id} spread={spread}>
              <ShapedFaceMark p={p} face={face} scene={scene} />
            </Moved>
          );
        }
        const axis = Math.floor(FACES.indexOf(face) / 2);
        const max = FACES.indexOf(face) % 2 === 1;
        const size = p.nominal.max.map((v, i) => v - p.nominal.min[i]!) as [number, number, number];
        const pos = p.nominal.max.map((v, i) => (v + p.nominal.min[i]!) / 2) as [number, number, number];
        pos[axis] = (max ? p.nominal.max[axis]! + 0.4 : p.nominal.min[axis]! - 0.4);
        const dims = size.map((v, i) => (i === axis ? 0.2 : v + 0.4)) as [number, number, number];
        return (
          <Moved key={key} id={p.id} spread={spread}>
            <mesh position={pos} renderOrder={5} userData={{ uiOnly: true }}>
              <boxGeometry args={dims} />
              <meshBasicMaterial color={scene.pickEdge} transparent opacity={0.45} depthWrite={false} toneMapped={false} />
            </mesh>
          </Moved>
        );
      })}
    </>
  );
}

/** The sheet over a shaped part's face: every triangle that counts as the face, lifted just off it, so it lies on a slope too. */
function ShapedFaceMark({ p, face, scene }: { p: DerivedPart; face: Face; scene: SceneColours }) {
  const geometry = useShape(p, (q) => faceSheetGeometry(q, face));
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} position={boxCentre(p.nominal)} renderOrder={5} userData={{ uiOnly: true }}>
      <meshBasicMaterial color={scene.pickEdge} transparent opacity={0.45} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

/**
 * A dimension's size, such as "+40 mm", in white on the ghost's pink. It
 * stays the same size on screen, shows through the parts, and goes into a
 * picture of the view, so Claude sees it too.
 */
function DimLabel({ text, position, scene }: { text: string; position: Vec; scene: SceneColours }) {
  const { texture, aspect } = useMemo(() => {
    const font = "bold 30px Helvetica, Arial, sans-serif";
    const c = document.createElement("canvas");
    const measure = c.getContext("2d")!;
    measure.font = font;
    const h = 46;
    c.width = Math.ceil(measure.measureText(text).width) + 28;
    c.height = h;
    // Sizing the canvas resets its drawing state, so the font is set again.
    const g = c.getContext("2d")!;
    g.fillStyle = scene.ghost;
    g.beginPath();
    g.roundRect(1, 1, c.width - 2, h - 2, 10);
    g.fill();
    g.fillStyle = scene.pinRing;
    g.font = font;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, c.width / 2, h / 2 + 1);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return { texture: t, aspect: c.width / h };
  }, [text, scene.ghost, scene.pinRing]);
  useEffect(() => () => texture.dispose(), [texture]);
  const height = 0.024;
  return (
    <sprite position={position} scale={[height * aspect, height, 1]} renderOrder={11}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} transparent />
    </sprite>
  );
}

/** One dimension on a suggested change: a line from the old edge to the new one, with ticks, extension lines and its size. */
function MoveDimension({ m, scene }: { m: MoveMark; scene: SceneColours }) {
  const at = (p: Vec, k: number) => p.map((v, i) => v + m.tick[i]! * k) as Vec;
  const mid = m.from.map((v, i) => (v + m.to[i]!) / 2) as Vec;
  return (
    <group>
      <Line points={[m.from, m.to]} color={scene.ghost} lineWidth={2} />
      <Line points={[at(m.from, -1), at(m.from, 1)]} color={scene.ghost} lineWidth={2} />
      <Line points={[at(m.to, -1), at(m.to, 1)]} color={scene.ghost} lineWidth={2} />
      {/* Extension lines, from the parts out to the dimension. */}
      <Line points={[at(m.from, -2.5), at(m.from, -1)]} color={scene.ghost} lineWidth={1} />
      <Line points={[at(m.to, -2.5), at(m.to, -1)]} color={scene.ghost} lineWidth={1} />
      <DimLabel text={m.label} position={at(mid, 4.5)} scene={scene} />
    </group>
  );
}

/**
 * A suggested change over the model as it is: each part's new place,
 * see-through in the ghost's colour and outlined, and how far it moves.
 * It takes no clicks, so the parts under it still pick.
 */
function GhostLayer({ ghost, scene }: { ghost: Ghost; scene: SceneColours }) {
  return (
    <>
      {ghost.parts.map((g) => (
        <GhostPart key={`ghost:${g.id}`} box={g.box} profile={g.profile} added={g.added} scene={scene} />
      ))}
      {ghost.marks.map((m) => (
        <MoveDimension key={`${m.axis}:${m.from.join(",")}:${m.label}`} m={m} scene={scene} />
      ))}
    </>
  );
}

/** One part's new place in a suggested change, in its true shape when cuts shape it. */
function GhostPart({ box, profile, added, scene }: { box: Box; profile?: PartProfile | undefined; added: boolean; scene: SceneColours }) {
  const geometry = useShape({ nominal: box, profile }, shapeGeometry);
  return (
    <mesh geometry={geometry ?? undefined} position={boxCentre(box)} renderOrder={4} raycast={() => null}>
      {!geometry && <boxGeometry args={boxSize(box)} />}
      <meshBasicMaterial color={scene.ghost} transparent opacity={added ? 0.3 : 0.22} depthWrite={false} toneMapped={false} />
      <Edges color={scene.ghost} lineWidth={2} />
    </mesh>
  );
}

function Part({
  p,
  selected,
  highlighted,
  aimed = false,
  faded = false,
  outlined = false,
  xray,
  wood,
  scene,
  onPick,
  onHover,
}: {
  p: DerivedPart;
  scene: SceneColours;
  selected: boolean;
  highlighted: boolean;
  /** Outlined for a moment to show what a colour will go on. Pictures leave it out. */
  aimed?: boolean;
  /** A part a suggested change moves or takes away, faded where it is now. */
  faded?: boolean;
  /** A part a suggested change moves or adds, outlined in the ghost's colour. */
  outlined?: boolean;
  xray: boolean;
  /** Set in the finished look: the timber and the finish on each face. */
  wood: WoodLook | null;
  onPick: (id: string, add: boolean, hit: Hit) => void;
  onHover: (id: string | null) => void;
}) {
  const size = p.nominal.max.map((v, i) => v - p.nominal.min[i]!) as [number, number, number];
  const centre = p.nominal.max.map((v, i) => (v + p.nominal.min[i]!) / 2) as [number, number, number];
  const colour = selected ? scene.pick : colourFor(p);
  // A shaped part draws its true solid, and names its faces itself.
  const shape = useShape(p, shapeGeometry);
  const woodMaterial = useMemo(() => (wood ? makeWoodMaterial(!!shape) : null), [wood !== null, !!shape]);
  useEffect(() => () => woodMaterial?.dispose(), [woodMaterial]);
  const sig = wood ? `${lookKey(wood)}|${size.join(",")}|${p.grain_axis}${p.thickness_axis}` : "";
  useLayoutEffect(() => {
    if (woodMaterial && wood) setWood(woodMaterial, p, wood);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [woodMaterial, sig, p.id]);
  return (
    <mesh
      castShadow={!!wood}
      receiveShadow={!!wood}
      position={centre}
      geometry={shape ?? undefined}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        const face = shape ? faceOfHit(shape, e) : null;
        onPick(p.id, e.shiftKey || e.metaKey, { point: e.point.clone(), normal: e.face ? e.face.normal.clone() : null, ...(face ? { face } : {}) });
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(p.id);
      }}
      onPointerOut={() => onHover(null)}
    >
      {!shape && <boxGeometry args={size} />}
      {woodMaterial ? (
        <primitive object={woodMaterial} attach="material" />
      ) : (
        // three.js only applies a change of transparency to a new material.
        <meshStandardMaterial
          key={xray ? "see-through" : faded ? "faded" : "solid"}
          color={colour}
          roughness={0.75}
          transparent={xray || faded || p.unverified || p.decor}
          opacity={xray ? (selected ? 0.18 : 0.04) : faded ? 0.28 : p.unverified ? 0.75 : p.decor ? 0.6 : 1}
          depthWrite={!xray && !faded}
          emissive={highlighted ? scene.glow : "#000000"}
          emissiveIntensity={highlighted ? 0.25 : 0}
        />
      )}
      {(!wood || selected || highlighted || outlined) && (
        <Edges
          color={selected ? scene.pickEdge : outlined ? scene.ghost : highlighted ? scene.glow : xray || faded ? scene.edgeSee : scene.edge}
          lineWidth={selected || highlighted || outlined ? 2 : 1}
          userData={{ uiOnly: !!wood && !outlined }}
        />
      )}
      {aimed && <Edges color={scene.pickEdge} lineWidth={2} userData={{ uiOnly: true }} />}
    </mesh>
  );
}

/** A name under the front of a piece in the Compare row, clear of its colours from every side view. */
function RowName({ name, box, on, onPick }: { name: string; box: Box; on: boolean; onPick?: (() => void) | undefined }) {
  // Put on the page once the view is drawing. A name mounted along with the view itself can come up empty.
  const [drawing, setDrawing] = useState(false);
  useFrame(() => {
    if (!drawing) setDrawing(true);
  });
  // Listens on the button itself, before the view behind it takes the click for one on empty space and clears what's picked.
  const pick = useRef(onPick);
  pick.current = onPick;
  const own = useCallback((el: HTMLButtonElement | null) => {
    if (!el) return;
    for (const kind of ["pointerdown", "pointerup", "click"] as const) {
      el.addEventListener(kind, (e) => {
        e.stopPropagation();
        if (kind === "click") pick.current?.();
      });
    }
  }, []);
  if (!drawing) return null;
  return (
    <Html position={[(box.min[0] + box.max[0]) / 2, box.min[1] - (box.max[1] - box.min[1]) * 0.12, box.max[2]]} center zIndexRange={[4, 0]}>
      <button ref={own} type="button" className={`row-name${on ? " on" : ""}`} aria-pressed={on}>
        {name}
      </button>
    </Html>
  );
}

function RowPart({ p, wood }: { p: DerivedPart; wood: WoodLook | null }) {
  const shape = useShape(p, shapeGeometry);
  const material = useMemo(() => (wood ? makeWoodMaterial(!!shape) : null), [wood !== null, !!shape]);
  useEffect(() => () => material?.dispose(), [material]);
  const size = boxSize(p.nominal);
  const sig = wood ? `${lookKey(wood)}|${size.join(",")}|${p.grain_axis}${p.thickness_axis}` : "";
  useLayoutEffect(() => {
    if (material && wood) setWood(material, p, wood);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material, sig, p.id]);
  return (
    <mesh castShadow={!!wood} receiveShadow={!!wood} position={boxCentre(p.nominal)} geometry={shape ?? undefined}>
      {!shape && <boxGeometry args={size} />}
      {material ? <primitive object={material} attach="material" /> : <meshStandardMaterial color={colourFor(p)} roughness={0.75} transparent={p.unverified || p.decor} opacity={p.decor ? 0.6 : p.unverified ? 0.75 : 1} />}
    </mesh>
  );
}

/** A piece in the Compare row beside the one you're on, shut unless it's given drawers and doors to open. A click anywhere on it picks it. */
const RowModel = memo(function RowModel({ piece, open, on, finished, scene, onPick }: { piece: RowPiece; open: OpenView | null; on: boolean; finished: boolean; scene: SceneColours; onPick: (key: string, named: boolean) => void }) {
  const live = useMemo(() => piece.parts.filter((p) => !p.broken), [piece]);
  const whole = useMemo(() => pieceBox(piece.parts), [piece]);
  const spread = useRef<Spread>(together());
  return (
    <>
      <PlaceDriver explode={null} open={open} spread={spread} onApart={ignore} />
      <group
        position={piece.at}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          // A drag that turned the view isn't a pick.
          if (e.delta <= 4) onPick(piece.key, false);
        }}
      >
        {live.map((p) => (
          <Moved key={p.id} id={p.id} spread={spread}>
            <RowPart p={p} wood={finished && !p.unverified && !p.decor ? woodLookOf(piece.design, p, whole) : null} />
          </Moved>
        ))}
        {piece.hardware.map((h) => (
          <Moved key={h.id} hardware={h} spread={spread}>
            {h.boxes.map((b, i) => (
              <mesh key={i} position={boxCentre(b)}>
                <boxGeometry args={boxSize(b)} />
                <meshStandardMaterial color={scene.hardware} metalness={0.6} roughness={0.35} />
              </mesh>
            ))}
          </Moved>
        ))}
      </group>
      <RowName name={piece.name} box={piece.box} on={on} onPick={() => onPick(piece.key, true)} />
    </>
  );
});

export function Viewport({
  parts,
  joints,
  hardware,
  selection,
  highlight,
  aim,
  view,
  xray,
  fitKey,
  mode,
  pins,
  apiRef,
  onSelect,
  onPin,
  design,
  look,
  lighting,
  stands = "wall",
  faceMode,
  faces,
  onFaces,
  focus,
  onClickFace,
  onPickAll,
  onTapFace,
  marks = [],
  photo,
  autoFit: auto = false,
  designKey,
  paused = false,
  ghost = null,
  through = null,
  outline = [],
  frame = null,
  following = false,
  orbit = null,
  onOrbitEnd,
  explode = null,
  open = null,
  onApart,
  row = null,
  rowPick = null,
  onPickRow,
}: {
  parts: DerivedPart[];
  joints: DerivedJoint[];
  hardware: DerivedHardware[];
  selection: string[];
  highlight: string[];
  /** Parts to outline for a moment, to show what a colour will go on. */
  aim?: string[];
  view: CameraView;
  xray: boolean;
  fitKey: string;
  mode: PointMode;
  pins: Pin[];
  apiRef: React.MutableRefObject<ViewportApi | null>;
  onSelect: (ids: string[]) => void;
  onPin: (pin: Omit<Pin, "n">) => void;
  design: Pick<Design, "materials" | "finishes">;
  look: Look;
  lighting: Lighting;
  /** Against a wall, or free in the room, in the Finished look. */
  stands?: Stands;
  /** Clicks and boxes pick faces instead of whole parts. */
  faceMode: boolean;
  /** Selected faces, as "part.face". */
  faces: string[];
  onFaces: (faces: string[]) => void;
  /** Frame this region instead of the whole model. */
  focus?: Box;
  /** Told the face under every selecting click, as "part.face". */
  onClickFace?: (face: string) => void;
  /** A click picks the whole piece, and says which part was under it. Shift still picks parts. */
  onPickAll?: (id: string) => void;
  /** When set, a click on a face goes here and picks nothing. */
  onTapFace?: (face: string) => void;
  /** Faces to show in blue without selecting them, as "part.face". */
  marks?: string[];
  /**
   * Placing the design in a photo: the canvas is see-through so the photo
   * behind it shows, with this lens, shadow strength and remembered line-up.
   */
  photo?: { fov: number; shadow: number; memoryKey: string } | null;
  /**
   * Frame the model again by itself on a design switch, a resize, or when a
   * change takes it past the frame. Never while lining it up with a photo.
   */
  autoFit?: boolean;
  /** Which design this is, so a switch frames the new one. */
  designKey?: string;
  /** Out of sight under the 2D view: it stays ready, and only draws when something changes. */
  paused?: boolean;
  /** A suggested change drawn over the model as it is. */
  ghost?: Ghost | null;
  /** Parts and hardware Show me has made see-through, by id, so what's behind them shows. */
  through?: { parts: readonly string[]; hardware: readonly string[] } | null;
  /** Parts outlined in the ghost's colour, as the design with a suggested change shows them. */
  outline?: string[];
  /** A few parts to frame, once per key, as Show me does. */
  frame?: Frame | null;
  /** Claude is being followed, live or in Show me how. */
  following?: boolean;
  /** Keep turning around the model at this many degrees a second, as another app can ask. Null holds it still. */
  orbit?: number | null;
  /** The woodworker took the camera, so the orbit is over. */
  onOrbitEnd?: () => void;
  /** The piece, or one of its joints, pulled apart. */
  explode?: ExplodeView | null;
  /** Its drawers and doors, opened. */
  open?: OpenView | null;
  /** Told when some part first moves from its place, and when every part is back. */
  onApart?: (apart: boolean) => void;
  /** The Compare row: others stood beside the piece, to look at together. */
  row?: Row | null;
  /** One of the others picked to look at, and how its drawers and doors stand open. */
  rowPick?: { key: string; open: OpenView } | null;
  /** One of the others was clicked, by key. */
  onPickRow?: (key: string) => void;
}) {
  const scene = useScene();
  const pickRow = useRef(onPickRow);
  pickRow.current = onPickRow;
  const modeNow = useRef(mode);
  modeNow.current = mode;
  // Held steady, so the row's models draw again only when they change.
  const onRow = useCallback((key: string, named: boolean) => {
    // A name always answers. The model does only with Select, as the other tools have their own use for a click.
    if (named || modeNow.current === "pick") pickRow.current?.(key);
  }, []);
  const rowBoxes = useMemo(() => row?.others.map((o) => o.box), [row]);
  const [hover, setHover] = useState<string | null>(null);
  const [jointHover, setJointHover] = useState<string | null>(null);
  const [rect, setRect] = useState<{ x0: number; y0: number; x1: number; y1: number; add: boolean } | null>(null);
  /** Box select by touch: two fingers, a tap for each corner, or one finger dragged. */
  const [touch, setTouch] = useState<TouchBox>(NO_TOUCH_BOX);
  const touchNow = useRef<TouchBox>(NO_TOUCH_BOX);
  // Another tool drops a half-drawn box.
  useEffect(() => {
    touchNow.current = NO_TOUCH_BOX;
    setTouch(NO_TOUCH_BOX);
  }, [mode]);
  const live = useMemo(() => parts.filter((p) => !p.broken), [parts]);
  const piece = useMemo(() => pieceBox(parts), [parts]);
  const sel = new Set(selection);
  const hl = new Set(highlight);
  const fade = new Set(ghost?.faded ?? []);
  const lined = new Set(outline);
  const ghostBoxes = useMemo(() => ghost?.parts.map((g) => g.box), [ghost]);
  const hovered = hover ? live.find((p) => p.id === hover) : undefined;
  const down = useRef<[number, number] | null>(null);
  const finished = (look === "finished" || !!photo) && !xray;
  /** How fast the orbit turns right now, in degrees a second. */
  const spin = useRef(0);
  /** Where each part sits now as the piece comes apart or opens. */
  const spread = useRef<Spread>(together());
  const placed = useRef<() => boolean>(() => true);
  placed.current = () => arrived(spread.current, explode?.plan ? explode.amount : 0, open?.goal ?? NONE_OPEN);
  /** Any part is away from its place, so the joints' tongues and cut-outs show. */
  const [apart, setApart] = useState(false);
  const focusJoint = explode?.joint ?? null;
  /** A joint on its own fades every part but its two. */
  const inFocus = (id: string) => !focusJoint || id === focusJoint.host || id === focusJoint.guest;
  // Fit frames the piece as far apart as it's asked to be.
  const explodePlan = explode?.plan;
  const explodeAmount = explode?.amount ?? 0;
  const apartBoxes = useMemo(() => {
    if (!explodePlan || explodeAmount <= 0) return undefined;
    const off = explodeOffsets(explodePlan, explodeAmount);
    return live.filter((p) => off.has(p.id)).map((p) => shiftBox(p.nominal, off.get(p.id)!));
  }, [explodePlan, explodeAmount, live]);
  const openItems = open?.items;
  const openGoal = open?.goal;
  const openBoxes = useMemo(() => (openItems && openGoal?.size ? awayBoxes(live, openPoses(openItems, openGoal).parts) : undefined), [openItems, openGoal, live]);
  // The sun covers everything all the way open, so shadows hold still as the slider moves.
  const anyOpen = !!openGoal?.size;
  const reach = useMemo(() => (openItems && anyOpen ? awayBoxes(live, openPoses(openItems, new Map(openItems.map((i) => [i.id, 1]))).parts) : undefined), [openItems, anyOpen, live]);
  // A piece pulled apart needs a bigger room, for as long as it's apart, so nothing goes through a wall.
  const flung = useMemo(() => {
    if (!explodePlan) return [];
    const off = explodeOffsets(explodePlan, 1);
    return live.filter((p) => off.has(p.id)).map((p) => shiftBox(p.nominal, off.get(p.id)!));
  }, [explodePlan, live]);
  const roomBoxes = useMemo(
    () => [...live.map((p) => p.nominal), ...hardware.flatMap((h) => h.boxes), ...(ghostBoxes ?? []), ...(reach ?? []), ...(rowBoxes ?? []), ...flung],
    [live, hardware, ghostBoxes, reach, rowBoxes, flung],
  );
  const roomLight = useRef<RoomLight | null>(null);
  const rig = useRef<CameraCalls | null>(null);
  const frameExtra = ghostBoxes || apartBoxes || openBoxes || rowBoxes ? [...(ghostBoxes ?? []), ...(apartBoxes ?? []), ...(openBoxes ?? []), ...(rowBoxes ?? [])] : undefined;
  // Out of sight or lined up with a photo, the camera stops dead.
  const inPhoto = !!photo;
  useEffect(() => {
    if (paused || inPhoto) spin.current = 0;
  }, [paused, inPhoto]);
  /** Any press, drag or scroll on the view takes the camera back from an orbit at once. */
  const grab = () => {
    spin.current = 0;
    if (orbit !== null) onOrbitEnd?.();
  };

  const pick = (id: string, add: boolean, hit: Hit) => {
    if (mode === "pan") return;
    // A box's face is the way the hit points. A shaped part's triangle names its own, so a slope reads as the face it was cut from.
    const face = hit.face ?? (hit.normal ? faceFromNormal(hit.normal) : null);
    if (mode === "pin") {
      // A pin goes where the spot is on the piece together and closed, wherever the part sits now.
      const p = ownPoint(spread.current, id, [hit.point.x, hit.point.y, hit.point.z]);
      onPin({ part: id, face: face ?? "front", point_mm: [half(p[0]), half(p[1]), half(p[2])] });
      return;
    }
    if (onTapFace) {
      if (face) onTapFace(`${id}.${face}`);
      return;
    }
    if (face) onClickFace?.(`${id}.${face}`);
    if (onPickAll && !add) return onPickAll(id);
    if (faceMode) {
      if (!face) return;
      const key = `${id}.${face}`;
      onFaces(add ? (faces.includes(key) ? faces.filter((f) => f !== key) : [...faces, key]) : [key]);
      return;
    }
    onSelect(add ? (sel.has(id) ? selection.filter((s) => s !== id) : [...selection, id]) : [id]);
  };

  // Box select: every part whose middle falls inside the box you drag. In
  // face mode, every face of those parts, including the hidden ones.
  const finishBox = (r: NonNullable<typeof rect>) => {
    const api = apiRef.current;
    if (!api) return;
    const inside = partsInRect(
      live.map((p) => whereNow(spread.current, p)),
      api.project,
      r,
    );
    if (!inside.length && Math.abs(r.x1 - r.x0) < 4 && Math.abs(r.y1 - r.y0) < 4) return;
    if (faceMode) {
      const picked = facesOf(inside);
      onFaces(r.add ? [...new Set([...faces, ...picked])] : picked);
      return;
    }
    onSelect(r.add ? [...new Set([...selection, ...inside])] : inside);
  };

  /** A finger on the box-select layer, read by touchBox. A finished box selects like a dragged one. */
  const finger = (e: React.PointerEvent<HTMLDivElement>, kind: FingerEvent["kind"]) => {
    const b = e.currentTarget.getBoundingClientRect();
    const r = touchBox(touchNow.current, { kind, id: e.pointerId, x: e.clientX - b.left, y: e.clientY - b.top });
    touchNow.current = r.state;
    setTouch(r.state);
    if (r.done) finishBox({ ...r.done, add: false });
  };

  /** The box being drawn, by mouse or by touch. */
  const drawnBox = rect ?? touch.rect;

  return (
    <div className={`viewport mode-${mode}`} onPointerDownCapture={grab} onWheelCapture={grab}>
    <Canvas
      shadows
      frameloop={paused ? "demand" : "always"}
      gl={{ preserveDrawingBuffer: true, alpha: true }}
      camera={{ fov: 35, position: [2000, 1500, 2500] }}
      onPointerDown={(e) => (down.current = [e.clientX, e.clientY])}
      onPointerMissed={(e) => {
        const d = down.current;
        // A drag that orbits the camera shouldn't clear the selection.
        if (d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
        onSelect([]);
        onFaces([]);
      }}
    >
      <PlaceDriver
        explode={explode}
        open={open}
        spread={spread}
        onApart={(a) => {
          setApart(a);
          onApart?.(a);
        }}
      />
      <ToneMap look={finished ? "finished" : "plain"} />
      {finished ? (
        photo ? (
          <PhotoLights lighting={lighting} parts={live} shadow={photo.shadow} {...(reach || rowBoxes ? { open: [...(reach ?? []), ...(rowBoxes ?? [])] } : {})} />
        ) : (
          <RoomLights lighting={lighting} stands={stands} boxes={roomBoxes} paused={paused} lightRef={roomLight} />
        )
      ) : (
        <>
          <color attach="background" args={[scene.bg]} />
          <ambientLight intensity={0.85} />
          <directionalLight position={[3000, 5000, 4000]} intensity={1.6} />
          <directionalLight position={[-3000, 2000, -2000]} intensity={0.5} />
          <FloorGrid scene={scene} />
        </>
      )}
      {live.map((p) => {
        const faded = fade.has(p.id) || !inFocus(p.id) || !!through?.parts.includes(p.id);
        return (
          <Moved key={p.id} id={p.id} spread={spread}>
            <Part
              p={p}
              scene={scene}
              selected={sel.has(p.id)}
              highlighted={hl.has(p.id)}
              aimed={aim?.includes(p.id) ?? false}
              faded={faded}
              outlined={lined.has(p.id)}
              xray={xray}
              wood={finished && !p.unverified && !p.decor && !faded ? woodLookOf(design, p, piece) : null}
              onHover={setHover}
              onPick={pick}
            />
          </Moved>
        );
      })}
      {hardware.map((h) => (
        <Moved key={h.id} hardware={h} spread={spread}>
          {h.boxes.map((b, i) => (
            <mesh
              key={i}
              position={boxCentre(b)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setJointHover(`${h.name} (${h.id})`);
              }}
              onPointerOut={() => setJointHover(null)}
            >
              <boxGeometry args={boxSize(b)} />
              <meshStandardMaterial
                key={through?.hardware.includes(h.id) ? "faded" : "usual"}
                color={scene.hardware}
                metalness={0.6}
                roughness={0.35}
                transparent={!!focusJoint || !!through?.hardware.includes(h.id)}
                opacity={focusJoint || through?.hardware.includes(h.id) ? 0.28 : 1}
                depthWrite={!through?.hardware.includes(h.id)}
              />
              <Edges color={scene.hardwareEdge} />
            </mesh>
          ))}
        </Moved>
      ))}
      {(xray || apart) &&
        joints.map((j) => {
          // A joint on its own shows only itself. In see-through with parts selected, only their joints show.
          if (focusJoint ? j.id !== focusJoint.id : xray && selection.length && !sel.has(j.host) && !sel.has(j.guest)) return null;
          return (
            <JointDetail
              key={j.id}
              j={j}
              scene={scene}
              colourOf={(id) => {
                const p = live.find((x) => x.id === id);
                return p ? colourFor(p) : "#d2ab7c";
              }}
              onHover={setJointHover}
              onPick={onSelect}
              spread={spread}
              onSurface={!xray}
            />
          );
        })}
      {hovered && !jointHover && (
        <Moved id={hovered.id} spread={spread}>
          <Html position={hovered.nominal.max.map((v, i) => (v + hovered.nominal.min[i]!) / 2) as [number, number, number]} center>
            <div className="hover-tag">{onPickAll && !onTapFace ? "The whole piece" : hovered.id}</div>
          </Html>
        </Moved>
      )}
      {jointHover && (
        <Html fullscreen>
          <div className="joint-tag">{jointHover}</div>
        </Html>
      )}
      {row?.others.map((o) => <RowModel key={o.key} piece={o} on={rowPick?.key === o.key} open={rowPick?.key === o.key ? rowPick.open : null} finished={finished} scene={scene} onPick={onRow} />)}
      {row && piece && <RowName name={row.name} box={piece} on={!rowPick} onPick={rowPick ? () => onPickRow?.("") : undefined} />}
      {ghost && <GhostLayer ghost={ghost} scene={scene} />}
      <FaceMarks parts={live} faces={marks.length ? [...faces, ...marks] : faces} scene={scene} spread={spread} />
      {pins.map((p) => (
        <Moved key={p.n} id={p.part} spread={spread}>
          <PinMarker pin={p} scene={scene} />
        </Moved>
      ))}
      {/* In Pan mode a plain drag moves the view; right-drag rotates instead. */}
      <OrbitControls
        makeDefault
        enableDamping={false}
        mouseButtons={
          mode === "pan"
            ? { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }
            : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
        }
        touches={mode === "pan" ? { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE } : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }}
      />
      <CameraRig
        slide={row}
        parts={live}
        {...(frameExtra ? { extra: frameExtra } : {})}
        view={view}
        fitKey={fitKey}
        {...(focus ? { focus } : {})}
        target={frame}
        auto={auto && !photo}
        designKey={designKey ?? ""}
        held={rect !== null || touch.rect !== null}
        paused={paused}
        orbit={paused || inPhoto ? null : orbit}
        spin={spin}
        rig={rig}
        following={following}
      />
      {photo && <PhotoCamera fov={photo.fov} memoryKey={photo.memoryKey} />}
      <ApiBridge apiRef={apiRef} roomLight={roomLight} rig={rig} placed={placed} />
    </Canvas>
    {mode === "box" && (
      <div
        className="box-select"
        onPointerDown={(e) => {
          if (e.pointerType === "touch") return finger(e, "down");
          const b = e.currentTarget.getBoundingClientRect();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Synthetic pointers can't be captured; the box still works without it.
          }
          const x = e.clientX - b.left;
          const y = e.clientY - b.top;
          setRect({ x0: x, y0: y, x1: x, y1: y, add: e.shiftKey || e.metaKey });
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return finger(e, "move");
          if (!rect) return;
          if (e.buttons === 0) {
            finishBox(rect);
            setRect(null);
            return;
          }
          const b = e.currentTarget.getBoundingClientRect();
          setRect({ ...rect, x1: e.clientX - b.left, y1: e.clientY - b.top });
        }}
        onPointerUp={(e) => {
          if (e.pointerType === "touch") return finger(e, "up");
          const b = e.currentTarget.getBoundingClientRect();
          if (rect) finishBox({ ...rect, x1: e.clientX - b.left, y1: e.clientY - b.top });
          setRect(null);
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === "touch") finger(e, "cancel");
        }}
        // A release outside the window, or a lost capture, still ends the box.
        onLostPointerCapture={(e) => {
          if (e.pointerType === "touch") return;
          if (rect) finishBox(rect);
          setRect(null);
        }}
      >
        {touch.anchor && <div className="box-corner" style={{ left: touch.anchor.x, top: touch.anchor.y }} />}
        {drawnBox && (
          <div
            className="box-rect"
            style={{
              left: Math.min(drawnBox.x0, drawnBox.x1),
              top: Math.min(drawnBox.y0, drawnBox.y1),
              width: Math.abs(drawnBox.x1 - drawnBox.x0),
              height: Math.abs(drawnBox.y1 - drawnBox.y0),
            }}
          />
        )}
      </div>
    )}
    </div>
  );
}
