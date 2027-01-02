// A request to change what an open Woodchuck window shows, sent from
// outside the window, such as from a Crossband chat. It changes only the
// view, never the design: the 3D or plan views, the look, lighting and
// camera, see-through, the room photo, filling the window, which parts
// are picked, what's open in the drawer and which side panel tab is open.
// It can open the Print window, with what's ticked in it, or close it.
// It can pull the piece apart, or just one of its joints, and set the room
// photo's lens and shadow, or blend its light. It can open the drawers and
// doors, or just some of them.
// It can also ask the window to save a picture of what it shows, or to keep
// turning the model slowly until it's told to stop.

import { DRAWING_PARTS, type DrawingPart } from "./drawings.js";
import { JOINT_LIBRARY } from "./joints.js";
import { JOINT_TYPES, type JointType } from "./types.js";

export const LOOKS = ["plain", "finished"] as const;
export const LIGHTINGS_ALLOWED = ["daylight", "evening", "workshop"] as const;
/** Where the piece stands in the Finished look's room: with its back to a wall, or free, to be seen from every side. */
export const STANDS = ["wall", "free"] as const;
export type Stands = (typeof STANDS)[number];
export const CAMERA_VIEWS = ["iso", "front", "top", "left", "right", "back"] as const;

/**
 * The side panel's five tabs, by the names on screen. Edit holds the picked
 * part and the design's sizes, Finish the timber and colours, Make the
 * drawings, cut list and cut layout, Check the problems, and History every
 * change and version.
 */
export const SIDE_TABS = ["edit", "finish", "make", "check", "history"] as const;
export type SideTab = (typeof SIDE_TABS)[number];
const TAB_LABELS: Record<SideTab, string> = { edit: "Edit", finish: "Finish", make: "Make", check: "Check", history: "History" };

/**
 * How fast an orbit turns the model, in degrees a second. The default is a
 * slow showcase spin, once round in half a minute. Positive turns it to the
 * right, as turn does.
 */
export const ORBIT_SPEED = { default: 12, min: 1, max: 60 } as const;

/** The room photo's lens and shadow, as its sliders go. */
export const PHOTO_LENS = { min: 20, max: 80 } as const;
export const PHOTO_SHADOW_MAX = 0.8;

/** The space between pieces side by side, in millimetres, from touching to well apart. */
export const ROW_SPACING = { min: 0, max: 2000 } as const;

/** A joint's id, or one array copy's, such as shelf_dado#2. */
const JOINT_ID = /^[a-z][a-z0-9_]*(#[0-9]+)?$/;

export interface ViewCommand {
  /** The 3D view, or the 2D plan views. */
  mode?: "3d" | "plan";
  look?: (typeof LOOKS)[number];
  lighting?: (typeof LIGHTINGS_ALLOWED)[number];
  /** Against a wall, or free in the room. The design keeps it. */
  stands?: Stands;
  view?: (typeof CAMERA_VIEWS)[number];
  /** Bring the whole model back into view. */
  fit?: boolean;
  /** Turn the camera around the model by this many degrees; positive turns it to the right. */
  turn?: number;
  /** Move the camera closer (above 1) or further away (below 1) by this factor. */
  zoom?: number;
  /** Keep turning the camera around the model until told to stop, or stop it. */
  orbit?: "start" | "stop";
  /** How fast an orbit turns, in degrees a second; positive turns it to the right. Set whenever orbit is "start". */
  orbitSpeed?: number;
  /** See-through, to show the joints. */
  seeThrough?: boolean;
  /** Pull the piece apart, from 0, together, to 1, fully apart. */
  explode?: number;
  /** Pull one of the design's joints apart on the model, by its id, or "" to go back to the whole piece. */
  focusJoint?: string;
  /** Open the drawers and doors, from 0, closed, to 1, fully open. */
  open?: number;
  /** Which ones open changes, by id. The rest stay as they are. Left out, it's all of them. */
  openParts?: string[];
  /** Stand the colour variations side by side (true), or show just the one it's on (false). */
  compare?: boolean;
  /** Stand the named versions beside the piece as it is (true), or show just the piece (false). */
  compareVersions?: boolean;
  /** The space between pieces side by side, in millimetres, or "usual" for one that suits their size. The design keeps it. */
  spacingMm?: number | "usual";
  /** Which named version the row has picked, by name, or "now" for the piece as it is. Open works on that one. */
  version?: string;
  /** Place the design in its room photo, or take it out. */
  photo?: boolean;
  /** The room photo's lens, as the camera's field of view up and down, in degrees. */
  photoLens?: number;
  /** How dark the model's shadow on the room photo's floor is, from 0 to 0.8. */
  photoShadow?: number;
  /** Ask the AI blend to relight the piece in its room photo. The woodworker has said yes, since it costs money. */
  blend?: true;
  /** Save a picture of what the window shows, as its Render button does. */
  render?: boolean;
  /** Fill the window with the 3D view (true), or bring the panels back (false). */
  fill?: boolean;
  /** Parts to pick, so they're highlighted. An empty list clears the selection. */
  select?: string[];
  /** False only picks the parts. Otherwise, parts that are hidden are shown, by turning the view, opening a drawer or a door, or making what's in front see-through. */
  reveal?: boolean;
  /** Open the waiting preview or a joint example in the drawer, or close it. */
  drawer?: "preview" | "close" | { joint: JointType };
  /** Open this tab of the side panel, bringing the panel back if it's folded. */
  tab?: SideTab;
  /** Open the Print window with these parts ticked, or close it. */
  print?: DrawingPart[] | "close";
  /** Put away the note that says what the last changes broke, made worse or fixed. */
  changeNote?: "close";
  /** Who asked, for the note in the window, such as "Crossband". */
  from?: string;
  /** What to say in the window instead of describing the view change. */
  note?: string;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (!allowed.includes(v as T)) throw new Error(`${what} "${String(v)}" isn't one of ${allowed.join(", ")}`);
  return v as T;
}

/** Checks a view command from outside. Throws an Error that says what's wrong. */
export function readViewCommand(input: unknown): ViewCommand {
  if (typeof input !== "object" || input === null) throw new Error("Send the view as an object");
  const o = input as Record<string, unknown>;
  const c: ViewCommand = {};
  const mode = oneOf(o.mode, ["3d", "plan"] as const, "mode");
  if (mode) c.mode = mode;
  const look = oneOf(o.look, LOOKS, "look");
  const lighting = oneOf(o.lighting, LIGHTINGS_ALLOWED, "lighting");
  const stands = oneOf(o.stands, STANDS, "stands");
  const view = oneOf(o.view, CAMERA_VIEWS, "view");
  if (look) c.look = look;
  if (lighting) c.lighting = lighting;
  if (stands) c.stands = stands;
  if (view) c.view = view;
  if (o.fit === true) c.fit = true;
  if (o.turn !== undefined && o.turn !== null) {
    const t = Number(o.turn);
    if (!Number.isFinite(t) || Math.abs(t) > 360) throw new Error("turn must be a number of degrees between -360 and 360");
    if (t !== 0) c.turn = t;
  }
  if (o.zoom !== undefined && o.zoom !== null) {
    const z = Number(o.zoom);
    if (!Number.isFinite(z) || z < 0.2 || z > 5) throw new Error("zoom must be a factor between 0.2 and 5");
    if (z !== 1) c.zoom = z;
  }
  const orbit = oneOf(o.orbit, ["start", "stop"] as const, "orbit");
  if (o.orbitSpeed !== undefined && o.orbitSpeed !== null) {
    const s = Number(o.orbitSpeed);
    const { min, max } = ORBIT_SPEED;
    if (!Number.isFinite(s) || Math.abs(s) < min || Math.abs(s) > max) {
      throw new Error(`orbitSpeed must be between ${min} and ${max} degrees a second, or -${min} to -${max} to turn left`);
    }
    if (orbit !== "start") throw new Error('orbitSpeed goes with orbit "start"');
    c.orbitSpeed = s;
  }
  if (orbit === "start") {
    // The plan views and a room photo hold the camera still.
    if (mode === "plan") throw new Error("orbit turns the 3D view, so it can't go with the plan views");
    if (o.photo === true) throw new Error("orbit would move the camera off the room photo's line-up");
    c.orbit = "start";
    c.orbitSpeed ??= ORBIT_SPEED.default;
  } else if (orbit) c.orbit = orbit;
  if (typeof o.seeThrough === "boolean") c.seeThrough = o.seeThrough;
  if (o.explode !== undefined && o.explode !== null) {
    const x = Number(o.explode);
    if (!Number.isFinite(x) || x < 0 || x > 1) throw new Error("explode must be between 0, together, and 1, fully apart");
    c.explode = x;
  }
  if (o.focusJoint !== undefined && o.focusJoint !== null) {
    if (typeof o.focusJoint !== "string" || (o.focusJoint !== "" && !JOINT_ID.test(o.focusJoint))) throw new Error('focusJoint must be a joint id from the design, such as "rail_in_leg", or "" for the whole piece');
    c.focusJoint = o.focusJoint;
  }
  // The plan views and a room photo show the piece together.
  if ((c.explode || c.focusJoint) && mode === "plan") throw new Error("explode and focusJoint pull the 3D view apart, so they can't go with the plan views");
  if ((c.explode || c.focusJoint) && o.photo === true) throw new Error("the room photo shows the piece together, so it can't go with explode or focusJoint");
  if (o.open !== undefined && o.open !== null) {
    const x = Number(o.open);
    if (!Number.isFinite(x) || x < 0 || x > 1) throw new Error("open must be between 0, closed, and 1, fully open");
    c.open = x;
  }
  if (o.openParts !== undefined && o.openParts !== null) {
    if (!Array.isArray(o.openParts) || !o.openParts.length || o.openParts.some((s) => typeof s !== "string" || !s.trim())) {
      throw new Error("openParts must be a list of the drawers and doors to open or close, by id. Leave it out for all of them");
    }
    c.openParts = o.openParts as string[];
    c.open ??= 1;
  }
  if (typeof o.compare === "boolean") c.compare = o.compare;
  if (typeof o.compareVersions === "boolean") c.compareVersions = o.compareVersions;
  if (o.spacingMm === "usual") c.spacingMm = "usual";
  else if (o.spacingMm !== undefined && o.spacingMm !== null) {
    const v = o.spacingMm;
    if (typeof v !== "number" || !(v >= ROW_SPACING.min && v <= ROW_SPACING.max)) throw new Error(`spacingMm must be between ${ROW_SPACING.min}, touching, and ${ROW_SPACING.max} mm, or "usual"`);
    c.spacingMm = Math.round(v);
  }
  if (o.version !== undefined && o.version !== null) {
    if (typeof o.version !== "string" || !o.version.trim()) throw new Error('version must be a named version, or "now" for the piece as it is');
    if (c.compareVersions === false) throw new Error("version picks one of the named versions side by side, so it can't go with compareVersions false");
    c.version = o.version.trim();
    c.compareVersions = true;
  }
  if (c.compare && c.compareVersions) throw new Error("Compare the colour variations or the named versions, not both at once");
  if ((c.compare || c.compareVersions) && (c.explode || c.focusJoint || o.seeThrough === true || o.photo === true || mode === "plan")) throw new Error("compare and compareVersions stand them side by side in one piece, so they can't go with explode, focusJoint, seeThrough, photo or the plan views");
  if (c.open && (c.explode || c.focusJoint)) throw new Error("the piece is either opened or pulled apart, so open can't go with explode or focusJoint");
  if (c.open && mode === "plan") throw new Error("open works in the 3D view, so it can't go with the plan views");
  if (c.open && o.photo === true) throw new Error("the room photo shows the piece closed, so it can't go with open");
  if (typeof o.photo === "boolean") c.photo = o.photo;
  if (o.photoLens !== undefined && o.photoLens !== null) {
    const v = Number(o.photoLens);
    if (!Number.isFinite(v) || v < PHOTO_LENS.min || v > PHOTO_LENS.max) throw new Error(`photoLens must be between ${PHOTO_LENS.min} and ${PHOTO_LENS.max} degrees`);
    c.photoLens = Math.round(v);
  }
  if (o.photoShadow !== undefined && o.photoShadow !== null) {
    const v = Number(o.photoShadow);
    if (!Number.isFinite(v) || v < 0 || v > PHOTO_SHADOW_MAX) throw new Error(`photoShadow must be between 0 and ${PHOTO_SHADOW_MAX}`);
    c.photoShadow = Math.round(v * 100) / 100;
  }
  if (o.blend === true) {
    if (o.photo === false || mode === "plan") throw new Error("blend relights the piece in its room photo, so it needs the photo showing");
    c.blend = true;
  }
  if (o.render === true) c.render = true;
  if (typeof o.fill === "boolean") c.fill = o.fill;
  if (o.select !== undefined) {
    if (!Array.isArray(o.select) || o.select.some((s) => typeof s !== "string")) throw new Error("select must be a list of part ids");
    c.select = o.select as string[];
  }
  if (typeof o.reveal === "boolean") {
    if (!c.select) throw new Error("reveal says whether picked parts that are hidden get shown, so it goes with select");
    c.reveal = o.reveal;
  }
  if (o.drawer !== undefined && o.drawer !== null) {
    if (o.drawer === "preview" || o.drawer === "close") c.drawer = o.drawer;
    else if (typeof o.drawer === "object" && JOINT_TYPES.includes((o.drawer as { joint?: JointType }).joint as JointType)) {
      c.drawer = { joint: (o.drawer as { joint: JointType }).joint };
    } else throw new Error(`drawer must be "preview", "close" or {"joint": one of ${JOINT_TYPES.join(", ")}}`);
  }
  const tab = oneOf(o.tab, SIDE_TABS, "tab");
  if (tab) {
    // A tab shows in the side panel, which filling the window hides.
    if (o.fill === true) throw new Error("tab opens the side panel, so it can't go with fill");
    c.tab = tab;
  }
  if (o.print !== undefined && o.print !== null) {
    const ticked = Array.isArray(o.print) ? DRAWING_PARTS.filter((p) => (o.print as unknown[]).includes(p)) : [];
    if (o.print === "close") c.print = "close";
    else if (ticked.length && (o.print as unknown[]).every((p) => (DRAWING_PARTS as readonly unknown[]).includes(p))) c.print = [...ticked];
    else throw new Error(`print must be "close" or a list of what to tick, from ${DRAWING_PARTS.join(", ")}`);
  }
  const changeNote = oneOf(o.changeNote, ["close"] as const, "changeNote");
  if (changeNote) c.changeNote = changeNote;
  if (typeof o.from === "string" && o.from.trim()) c.from = o.from.trim().slice(0, 40);
  if (typeof o.note === "string" && o.note.trim()) c.note = o.note.trim().slice(0, 160);
  if (Object.keys(c).filter((k) => k !== "from").length === 0) {
    throw new Error("Say what to change: mode, look, lighting, stands, view, fit, turn, zoom, orbit, seeThrough, explode, focusJoint, open, openParts, compare, compareVersions, version, spacingMm, photo, photoLens, photoShadow, blend, fill, select, reveal, drawer, tab, print, changeNote or render");
  }
  return c;
}

/** The change in a few words, for the note in the window and the tool's reply. nameOf gives a drawer's or a door's name for its id. */
export function describeView(c: ViewCommand, nameOf: (id: string) => string = (id) => id): string {
  const parts: string[] = [];
  if (c.mode) parts.push(c.mode === "plan" ? "the plan views" : "the 3D view");
  if (c.look) parts.push(c.look === "finished" ? "the Finished look" : "the Plain look");
  if (c.lighting) parts.push(`${c.lighting} light`);
  if (c.stands) parts.push(c.stands === "free" ? "the piece free in the room" : "the piece against a wall");
  if (c.view) parts.push(c.view === "iso" ? "the iso view" : `the ${c.view} view`);
  if (c.fit) parts.push("the whole model in view");
  if (c.turn) parts.push(`turned ${Math.abs(c.turn)}° to the ${c.turn > 0 ? "right" : "left"}`);
  if (c.zoom) parts.push(c.zoom > 1 ? "zoomed in" : "zoomed out");
  if (c.orbit === "start") {
    const s = c.orbitSpeed ?? ORBIT_SPEED.default;
    parts.push(`the model turning ${Math.abs(s)}° a second to the ${s > 0 ? "right" : "left"}`);
  } else if (c.orbit === "stop") parts.push("the model held still");
  if (c.seeThrough !== undefined) parts.push(c.seeThrough ? "see-through on" : "see-through off");
  const apart = (x: number) => (x === 0 ? "back together" : x === 1 ? "pulled apart" : "partly pulled apart");
  if (c.focusJoint) parts.push(`joint ${c.focusJoint} ${apart(c.explode ?? 1)}, with its section and sizes`);
  else if (c.focusJoint === "") parts.push(`the whole piece ${apart(c.explode ?? 0)}`);
  else if (c.explode !== undefined) parts.push(`the piece ${apart(c.explode)}`);
  if (c.compare !== undefined) parts.push(c.compare ? "the colour variations side by side" : "just the one variation");
  if (c.compareVersions !== undefined) parts.push(c.compareVersions ? `the named versions side by side${c.version ? `, with ${c.version === "now" ? "the piece as it is" : `"${c.version}"`} picked` : ""}` : "just the piece as it is");
  if (c.spacingMm !== undefined) parts.push(c.spacingMm === "usual" ? "the usual space between pieces side by side" : c.spacingMm === 0 ? "pieces side by side touching" : `${c.spacingMm} mm between pieces side by side`);
  if (c.open !== undefined) {
    const names = c.openParts?.map(nameOf) ?? ["every drawer and door"];
    parts.push(`${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} ${c.open === 0 ? "closed" : c.open === 1 ? "open" : "partly open"}`);
  }
  if (c.photo !== undefined) parts.push(c.photo ? "the room photo" : "the photo put away");
  if (c.photoLens !== undefined) parts.push(`a ${c.photoLens}° lens on the photo`);
  if (c.photoShadow !== undefined) parts.push(`the shadow at ${Math.round(c.photoShadow * 100)}%`);
  if (c.blend) parts.push("the AI blend started");
  if (c.fill === true) parts.push("the 3D view filling the window");
  if (c.fill === false) parts.push("the panels back");
  if (c.select) parts.push(c.select.length ? `${c.select.slice(0, 3).join(", ")}${c.select.length > 3 ? ` and ${c.select.length - 3} more` : ""} picked${c.reveal === false ? " and nothing moved to show them" : ""}` : "nothing picked");
  if (c.drawer === "preview") parts.push("the waiting preview open");
  else if (c.drawer === "close") parts.push("the drawer closed");
  else if (c.drawer) parts.push(`a worked ${JOINT_LIBRARY[c.drawer.joint].name.toLowerCase()} open`);
  if (c.tab) parts.push(`the ${TAB_LABELS[c.tab]} tab open`);
  if (c.print === "close") parts.push("the Print window closed");
  else if (c.print) parts.push("the Print window open");
  if (c.changeNote) parts.push("the note about the last change put away");
  const said = parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  if (c.render) return said ? `${said}, then a picture saved` : "a picture saved";
  return said;
}
