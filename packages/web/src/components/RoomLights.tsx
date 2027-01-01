// The Finished look's light. The piece stands in a room, as room.ts sets it
// out, with a real light: a window, a lamp or a pair of tubes.
//
// While anything moves, the view draws each light from its middle, once a
// frame, so turning the model stays quick. Once everything is still, it
// draws the scene again and again, each time with the lights at another
// place on the window or the lamp, and shows the average. The hard shadows
// melt into soft ones, and light reaches into a cabinet as far as it would.
// Then it stops drawing until something changes.

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Box, Stands, Vec3 } from "@woodchuck/core";
import type { Lighting } from "../lighting";
import { bounceFrom, pointOn, pointStrength, roomFor, spreadPair, type Room } from "../room";

/** How many times the scene is drawn for a settled picture. */
export const SETTLED = 256;
/** Frames with nothing moving before it starts to settle. */
const STILL = 8;
/** A saved picture is drawn larger than the view, up to this long, which keeps to the graphics memory a phone or an older computer can spare. */
const LONGEST = { small: 2048, large: 2560 } as const;

/** What the rest of the view can ask of the light. */
export interface RoomLight {
  /** Settles now if it's still going, for up to this long, and leaves the picture on the canvas. */
  settle(maxMs: number): void;
  /** A settled picture at a higher resolution, as a PNG, without what's marked as only for the window. */
  picture(): string | null;
}

const VERTEX = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

/** Draws a whole target from another, to add up samples or to show them. */
class Sheet {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  readonly add = new THREE.ShaderMaterial({
    uniforms: { sum: { value: null }, one: { value: null } },
    vertexShader: VERTEX,
    fragmentShader: "uniform sampler2D sum, one; varying vec2 vUv; void main() { gl_FragColor = texture2D(sum, vUv) + texture2D(one, vUv); }",
    depthTest: false,
    depthWrite: false,
  });
  readonly show = new THREE.ShaderMaterial({
    uniforms: { sum: { value: null }, share: { value: 1 }, over: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader:
      "uniform sampler2D sum; uniform float share, over; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(sum, vUv).rgb * share, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\ngl_FragColor.a = over; }",
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  constructor() {
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  draw(gl: THREE.WebGLRenderer, material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.mesh.material = material;
    gl.setRenderTarget(to);
    gl.render(this.scene, this.camera);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.add.dispose();
    this.show.dispose();
  }
}

/** Where samples add up. Two sums take turns, as a graphics card can't read the one it's writing. */
class Sum {
  private one: THREE.WebGLRenderTarget;
  private sums: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  count = 0;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    const o = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, format: THREE.RGBAFormat } as const;
    this.one = new THREE.WebGLRenderTarget(width, height, { ...o, type: THREE.HalfFloatType, depthBuffer: true });
    const sum = () => new THREE.WebGLRenderTarget(width, height, { ...o, type: THREE.FloatType, depthBuffer: false });
    this.sums = [sum(), sum()];
  }
  add(gl: THREE.WebGLRenderer, sheet: Sheet, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.count) {
      // From black: three.js leaves the scene's background as the colour to clear to.
      const colour = gl.getClearColor(new THREE.Color());
      const alpha = gl.getClearAlpha();
      gl.setRenderTarget(this.sums[0]);
      gl.setClearColor(0x000000, 0);
      gl.clear();
      gl.setClearColor(colour, alpha);
    }
    // A different fraction of a pixel each time, which smooths the edges too.
    const [x, y] = spreadPair(this.count, 0.1);
    camera.setViewOffset(this.width, this.height, x - 0.5, y - 0.5, this.width, this.height);
    gl.setRenderTarget(this.one);
    gl.render(scene, camera);
    camera.clearViewOffset();
    sheet.add.uniforms.sum!.value = this.sums[0].texture;
    sheet.add.uniforms.one!.value = this.one.texture;
    sheet.draw(gl, sheet.add, this.sums[1]);
    this.sums.reverse();
    this.count++;
  }
  show(gl: THREE.WebGLRenderer, sheet: Sheet, over: number) {
    sheet.show.uniforms.sum!.value = this.sums[0].texture;
    sheet.show.uniforms.share!.value = 1 / Math.max(1, this.count);
    sheet.show.uniforms.over!.value = over;
    const clear = gl.autoClear;
    gl.autoClear = false;
    sheet.draw(gl, sheet.show, null);
    gl.autoClear = clear;
  }
  /** Waits for the graphics card to catch up, so the time taken is the real time. */
  wait(gl: THREE.WebGLRenderer) {
    gl.readRenderTargetPixels(this.sums[0], 0, 0, 1, 1, new Float32Array(4));
  }
  dispose() {
    this.one.dispose();
    for (const s of this.sums) s.dispose();
  }
}

/** How far the walls and floor run on past the room's corners, in millimetres. */
const RUN_ON = 20_000;
const WALLS = ["floor", "ceiling", "back", "front", "left", "right"] as const;

/** The room's walls, and the lights that stand in for its own. */
class Rig {
  readonly group = new THREE.Group();
  private walls: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[];
  /** What the window, lamp or tubes look like. */
  private glows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private points: [THREE.PointLight, THREE.PointLight];
  private round = new THREE.DirectionalLight();
  /** The room's bounced light as it comes from each side, which gives a finish its sheen too. */
  private reflections: THREE.PMREMGenerator;
  private even: THREE.WebGLRenderTarget | null = null;
  private room: Room | null = null;
  private radius = 1;

  constructor(
    gl: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    small: boolean,
  ) {
    this.reflections = new THREE.PMREMGenerator(gl);
    const plane = new THREE.PlaneGeometry(1, 1);
    this.walls = WALLS.map(() => {
      const m = new THREE.Mesh(plane, new THREE.MeshStandardMaterial({ roughness: 0.95 }));
      m.receiveShadow = true;
      return m;
    });
    const point = () => {
      const l = new THREE.PointLight(0xffffff, 1, 0, 2);
      l.castShadow = true;
      l.shadow.mapSize.setScalar(small ? 512 : 1024);
      l.shadow.camera.near = 40;
      l.shadow.bias = 0;
      l.shadow.normalBias = small ? 1 : 0.5;
      l.shadow.autoUpdate = false;
      return l;
    };
    this.points = [point(), point()];
    this.round.castShadow = true;
    this.round.shadow.mapSize.setScalar(small ? 1024 : 2048);
    this.round.shadow.bias = 0;
    this.round.shadow.autoUpdate = false;
    this.group.add(...this.walls, ...this.points, this.round, this.round.target);
    this.group.userData.room = true;
  }

  set(room: Room, piece: Box) {
    this.room = room;
    const { min, max } = room;
    const mid = min.map((v, i) => (v + max[i]!) / 2) as Vec3;
    const [w, h, d] = min.map((v, i) => max[i]! - v) as Vec3;
    const Q = Math.PI / 2;
    // The walls and floor run on past the corners, so a view from far off never sees where the room ends.
    const on = 2 * RUN_ON;
    const up = min[1] + (h + RUN_ON) / 2;
    const place: [number, number, Vec3, Vec3, Vec3][] = [
      [w + on, d + on, [mid[0], min[1], mid[2]], [-Q, 0, 0], room.floor],
      [w, d, [mid[0], max[1], mid[2]], [Q, 0, 0], room.ceiling],
      [w + on, h + RUN_ON, [mid[0], up, min[2]], [0, 0, 0], room.wall],
      [w + on, h + RUN_ON, [mid[0], up, max[2]], [0, Math.PI, 0], room.wall],
      [d + on, h + RUN_ON, [min[0], up, mid[2]], [0, Q, 0], room.wall],
      [d + on, h + RUN_ON, [max[0], up, mid[2]], [0, -Q, 0], room.wall],
    ];
    place.forEach(([a, b, at, turn, colour], i) => {
      const m = this.walls[i]!;
      m.scale.set(a, b, 1);
      m.position.set(...at);
      m.rotation.set(...turn);
      m.material.color.setRGB(...colour);
    });
    for (const g of this.glows) {
      this.group.remove(g);
      g.geometry.dispose();
      g.material.dispose();
    }
    this.glows = room.lights.map((l) => {
      const flat = l.kind === "flat";
      const geometry = flat ? new THREE.PlaneGeometry(2 * Math.hypot(...l.u), 2 * Math.hypot(...l.v)) : new THREE.CylinderGeometry(l.radius * 0.85, l.radius, 2 * l.half_height, 48, 1, true);
      const material = new THREE.MeshBasicMaterial({ side: flat ? THREE.FrontSide : THREE.DoubleSide });
      material.color.setRGB(...(room.tint.map((v) => v * 1.4) as Vec3));
      const m = new THREE.Mesh(geometry, material);
      m.position.set(...l.at);
      if (flat) {
        const u = new THREE.Vector3(...l.u).normalize();
        const n = new THREE.Vector3(...l.facing);
        m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, n.clone().cross(u), n));
      }
      return m;
    });
    this.group.add(...this.glows);

    const across = Math.hypot(...piece.min.map((v, i) => piece.max[i]! - v));
    this.radius = Math.max(across / 2, 200);
    const reach = Math.hypot(w, h, d) + 1000;
    for (const p of this.points) {
      p.color.setRGB(...room.tint);
      p.shadow.camera.far = reach;
      // A room of another size needs its shadows drawn to the new distance too.
      p.shadow.camera.updateProjectionMatrix();
    }
    const s = this.round.shadow;
    const half = this.radius * 2.2;
    Object.assign(s.camera, { left: -half, bottom: -half, right: half, top: half, near: 10, far: this.radius * 8 });
    s.camera.updateProjectionMatrix();
    // A wide row spreads the same shadow over more, so it's lifted by as much.
    s.normalBias = Math.max(1.5, (1.2 * 2 * half) / s.mapSize.x);
    this.round.target.position.set(...room.centre);
    this.reflect(room);
    this.group.updateMatrixWorld(true);
  }

  private aim(slot: 0 | 1, a: number, b: number) {
    const room = this.room!;
    const two = room.lights.length > 1;
    const l = room.lights[two ? slot : 0]!;
    const at = pointOn(l, a, b);
    const p = this.points[slot];
    p.position.set(...at);
    p.intensity = pointStrength(l, at, room.centre, two ? 1 : 0.5);
    p.shadow.needsUpdate = true;
  }

  private reflect({ ceiling, wall, floor, bounce, tint }: Room) {
    const lit = (c: Vec3) => new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: new THREE.Color().setRGB(...(c.map((v, k) => v * bounce[k]! * tint[k]!) as Vec3)) });
    const side = lit(wall);
    const box = new THREE.Mesh(new THREE.BoxGeometry(10, 8, 10), [side, side, lit(ceiling), lit(floor), side, side]);
    const all = new THREE.Scene();
    all.add(box);
    const before = this.even;
    this.even = this.reflections.fromScene(all, 0.04);
    this.scene.environment = this.even.texture;
    before?.dispose();
    box.geometry.dispose();
    for (const m of box.material) m.dispose();
  }

  private evenly(share: number) {
    this.scene.environmentIntensity = share;
  }

  /** Takes a lampshade that would stand between you and the piece out of view as you walk round. Its light stays. */
  clear(camera: THREE.Camera, free: boolean) {
    const room = this.room;
    if (!room) return;
    const to = new THREE.Vector3(...room.centre).sub(camera.position);
    const far = to.length();
    to.normalize();
    room.lights.forEach((l, i) => {
      const at = new THREE.Vector3(...l.at).sub(camera.position);
      const ahead = at.dot(to);
      const aside = Math.sqrt(Math.max(0, at.lengthSq() - ahead * ahead));
      // As wide as the piece looks from here, with room for the shade.
      const inTheWay = ahead < far && aside < ((this.radius + 2 * (l.kind === "shade" ? l.radius : 0)) * Math.max(ahead, 300)) / Math.max(far, 1);
      this.glows[i]!.visible = !(free && l.kind === "shade" && inTheWay);
    });
  }

  /** For a moving view: each light from its middle, and the bounced light evenly. moved redraws the shadows too. */
  quick(moved: boolean) {
    if (moved) {
      this.aim(0, this.room!.lights.length > 1 ? 0.5 : 0.25, 0.5);
      this.aim(1, this.room!.lights.length > 1 ? 0.5 : 0.75, 0.5);
    }
    this.round.intensity = 0;
    this.evenly(0.85);
  }

  /** For one sample of a still one. */
  sample(i: number) {
    this.aim(0, ...spreadPair(i));
    this.aim(1, ...spreadPair(i, 0.37));
    const { way, colour } = bounceFrom(this.room!, i);
    this.round.position.copy(this.round.target.position).addScaledVector(new THREE.Vector3(...way), this.radius * 3);
    this.round.color.setRGB(...colour);
    this.round.intensity = 4 * Math.PI;
    this.round.shadow.needsUpdate = true;
    // What's left is light that bounced inside the piece itself.
    this.evenly(0.22);
  }

  dispose() {
    if (this.even && this.scene.environment === this.even.texture) {
      this.scene.environment = null;
      this.scene.environmentIntensity = 1;
    }
    this.even?.dispose();
    this.reflections.dispose();
    this.walls[0]!.geometry.dispose();
    for (const w of this.walls) w.material.dispose();
    for (const g of this.glows) {
      g.geometry.dispose();
      g.material.dispose();
    }
    for (const l of [...this.points, this.round]) l.dispose();
  }
}

/** A running number for whatever a picture depends on, so any change to it shows. */
class Print {
  private h = 0;
  start() {
    this.h = 17;
  }
  add(n: number) {
    // Rounding a hair's difference away would hide a slow slide, so the bits themselves count.
    F64[0] = n;
    this.h = (Math.imul(this.h ^ U32[0]!, 0x01000193) ^ U32[1]!) | 0;
    this.h = Math.imul(this.h ^ (this.h >>> 15), 0x2c1b3c6d) | 0;
  }
  get value() {
    return this.h;
  }
}
const F64 = new Float64Array(1);
const U32 = new Uint32Array(F64.buffer);
const print = new Print();

/** A number for each material, as three.js gives them only names. */
const numbers = new WeakMap<object, number>();
let next = 0;
function numberOf(o: object): number {
  let n = numbers.get(o);
  if (n === undefined) numbers.set(o, (n = ++next));
  return n;
}

function sceneSig(scene: THREE.Scene, skip: THREE.Object3D): number {
  print.start();
  const visit = (o: THREE.Object3D) => {
    if (!o.visible || o === skip) return;
    const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    if (m.material && m.geometry) {
      print.add(m.id);
      print.add(m.geometry.id);
      for (const mat of Array.isArray(m.material) ? (m.material as THREE.MeshStandardMaterial[]) : [m.material]) {
        print.add(numberOf(mat));
        print.add(mat.version);
        print.add(mat.opacity);
        print.add(mat.color?.getHex() ?? 0);
        print.add(mat.emissive ? mat.emissive.getHex() * mat.emissiveIntensity : 0);
        print.add(mat.map?.id ?? 0);
        print.add(mat.map?.version ?? 0);
        print.add((mat.userData.changed as number | undefined) ?? 0);
      }
      for (const v of m.matrixWorld.elements) print.add(v);
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
  return print.value;
}

function cameraSig(camera: THREE.Camera, width: number, height: number): number {
  print.start();
  for (const v of camera.matrixWorld.elements) print.add(v);
  for (const v of camera.projectionMatrix.elements) print.add(v);
  print.add(width);
  print.add(height);
  return print.value;
}

/** True when the computer draws without a graphics card, as the server does for its pictures. Smaller shadows let it average more. */
function noCard(gl: THREE.WebGLRenderer): boolean {
  const ctx = gl.getContext();
  const info = ctx.getExtension("WEBGL_debug_renderer_info");
  return !!info && /swiftshader|llvmpipe|software/i.test(String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)));
}

/** The box round some others. */
function around(boxes: readonly Box[]): Box {
  if (!boxes.length) return { min: [0, 0, 0], max: [600, 600, 400] };
  return {
    min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Vec3,
  };
}

/** boxes are all that stands in the room, with the drawers and doors as far out as they go. It draws the view itself, in place of the canvas. */
export function RoomLights({ lighting, stands, boxes, paused, lightRef }: { lighting: Lighting; stands: Stands; boxes: readonly Box[]; paused: boolean; lightRef: React.MutableRefObject<RoomLight | null> }) {
  const { gl, scene, camera: anyCamera, invalidate } = useThree();
  const camera = anyCamera as THREE.PerspectiveCamera;
  const small = useMemo(() => matchMedia("(pointer: coarse)").matches || noCard(gl), [gl]);
  const rig = useMemo(() => new Rig(gl, scene, small), [gl, scene, small]);
  const sheet = useMemo(() => new Sheet(), []);
  // Adding up needs targets that hold fine fractions. Without them it stays on the quick light.
  const able = useMemo(() => gl.extensions.has("EXT_color_buffer_float"), [gl]);
  const piece = around(boxes);
  const key = `${lighting}:${stands}:${piece.min.join()}:${piece.max.join()}`;
  const now = useRef({ key: "", away: false, scene: 0, camera: 0, still: 0, fade: 0, done: false, each: 2, last: 0 });
  const sum = useRef<Sum | null>(null);

  useEffect(
    () => () => {
      rig.dispose();
      sheet.dispose();
      sum.current?.dispose();
      sum.current = null;
      // React can take this down and put it back up, and the room has to be set out again when it does.
      now.current.key = "";
    },
    [rig, sheet],
  );

  /** Stands the room round the piece as it's looked at now. True when that changed something. */
  const stand = () => {
    const n = now.current;
    const away = stands === "wall" && camera.position.z < piece.min[2];
    const fresh = n.key !== key || n.away !== away;
    if (fresh) {
      n.key = key;
      n.away = away;
      rig.set(roomFor(lighting, piece, away, stands), piece);
    }
    // After it's set out, so a new lampshade is never drawn in the way even once.
    rig.clear(camera, stands === "free");
    return fresh;
  };
  /** Sums take a lot of graphics memory, so none is kept once it's shown or while another is made. */
  const drop = () => {
    sum.current?.dispose();
    sum.current = null;
  };
  const quick = (moved: boolean) => {
    rig.quick(moved);
    gl.setRenderTarget(null);
    gl.render(scene, camera);
  };
  const addUp = (into: Sum, count: number) => {
    const size = new THREE.Vector2();
    gl.getSize(size);
    for (let i = 0; i < count && into.count < SETTLED; i++) {
      rig.sample(into.count);
      into.add(gl, sheet, scene, camera);
    }
    gl.setRenderTarget(null);
  };
  const fill = (into: Sum, maxMs: number) => {
    // The first one gets the graphics ready, which takes seconds without a card, so the time runs from there.
    addUp(into, 1);
    into.wait(gl);
    const end = performance.now() + maxMs;
    while (into.count < SETTLED && performance.now() < end) {
      addUp(into, 4);
      into.wait(gl);
    }
  };

  useFrame((_, delta) => {
    const n = now.current;
    camera.updateMatrixWorld();
    scene.updateMatrixWorld();
    const stood = stand();
    const canvas = gl.domElement;
    const s = sceneSig(scene, rig.group);
    const c = cameraSig(camera, canvas.width, canvas.height);
    const moved = stood || s !== n.scene;
    if (moved || c !== n.camera) {
      // The lights moved about as it settled, so they go back, and the shadows with them.
      quick(moved || n.still >= STILL || n.done);
      Object.assign(n, { scene: s, camera: c, still: 0, fade: 0, done: false });
      if (paused) invalidate();
      return;
    }
    if (n.done || !able) return;
    if (++n.still < STILL) {
      if (paused) invalidate();
      return;
    }
    if (n.still === STILL) {
      if (sum.current?.width !== canvas.width || sum.current.height !== canvas.height) {
        sum.current?.dispose();
        sum.current = new Sum(canvas.width, canvas.height);
      }
      sum.current.count = 0;
      n.each = 2;
    } else {
      // As many as leave the window running smoothly.
      if (delta > 0.028) n.each = Math.max(1, Math.floor(n.each / 2));
      else if (delta < 0.02) n.each = Math.min(24, n.each + 1);
    }
    const into = sum.current!;
    if (into.count < SETTLED) addUp(into, n.each);
    else n.fade++;
    // It melts in over the quick picture, so nothing jumps.
    if (into.count >= 24 || n.fade) into.show(gl, sheet, n.fade > 14 ? 1 : 0.2);
    n.done = n.fade > 14;
    if (n.done) drop();
    if (paused && !n.done) invalidate();
  }, 1);

  // A graphics card can drop everything, such as when a phone is short of memory. The room is set out and drawn again once it's back.
  useEffect(() => {
    const canvas = gl.domElement;
    const again = () => {
      drop();
      Object.assign(now.current, { key: "", camera: 0, done: false });
      invalidate();
    };
    canvas.addEventListener("webglcontextrestored", again);
    return () => canvas.removeEventListener("webglcontextrestored", again);
  }, [gl, invalidate]);

  useEffect(() => {
    lightRef.current = {
      settle(maxMs) {
        const n = now.current;
        if (!able || n.done) return;
        camera.updateMatrixWorld();
        scene.updateMatrixWorld();
        stand();
        const { width, height } = gl.domElement;
        drop();
        // If this fails, the next frame starts afresh.
        n.camera = 0;
        const into = new Sum(width, height);
        try {
          fill(into, maxMs);
          into.show(gl, sheet, 1);
        } finally {
          into.dispose();
        }
        Object.assign(n, { scene: sceneSig(scene, rig.group), camera: cameraSig(camera, width, height), still: STILL, done: true });
      },
      picture() {
        const size = gl.getSize(new THREE.Vector2());
        const ratio = gl.getPixelRatio();
        const long = Math.max(size.x, size.y) * ratio;
        const hidden: THREE.Object3D[] = [];
        scene.traverse((o) => {
          if (o.userData.uiOnly && o.visible) hidden.push(o);
        });
        let into: Sum | null = null;
        try {
          for (const o of hidden) o.visible = false;
          gl.setPixelRatio(ratio * Math.max(1, Math.min(3, (small ? LONGEST.small : LONGEST.large) / long)));
          gl.setSize(size.x, size.y, false);
          stand();
          if (able) {
            drop();
            into = new Sum(gl.domElement.width, gl.domElement.height);
            fill(into, 6000);
            into.show(gl, sheet, 1);
          } else quick(true);
          return gl.domElement.toDataURL("image/png");
        } catch {
          return null;
        } finally {
          into?.dispose();
          for (const o of hidden) o.visible = true;
          gl.setPixelRatio(ratio);
          gl.setSize(size.x, size.y, false);
          quick(true);
          // It settles again on the canvas as it was.
          now.current.camera = 0;
          now.current.done = false;
        }
      },
    };
    return () => {
      lightRef.current = null;
    };
  });

  return (
    <>
      <color attach="background" args={["#e8e6e2"]} />
      <primitive object={rig.group} />
    </>
  );
}
