// One calm toolbar row: three fixed groups whose controls never move or
// vanish, and every view command from outside the window lands on the
// control that shows it.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readViewCommand, type Openable, type PhotoCamera, type ViewCommand, describeView } from "@woodchuck/core";
import { Toolbar, type ToolbarActions, type ToolbarMenu } from "../src/components/Toolbar.js";
import {
  allControls,
  applyView,
  cameraMenu,
  lookMenu,
  ROUTES,
  blenderUrl,
  shareMenu,
  TIPS,
  toolbar,
  toolbarState,
  type ToolbarState,
  type ViewState,
} from "../src/toolbar.js";
import type { PointMode } from "../src/components/Viewport.js";

const base: ToolbarState = {
  mode: "3d",
  pointMode: "pick",
  view: "iso",
  xray: false,
  look: "plain",
  lighting: "daylight",
  stands: "wall",
  inPhoto: false,
  hasPhoto: false,
  linedUp: false,
  full: false,
  empty: false,
  exploded: false,
  opened: false,
  nothingOpens: null,
  comparing: null,
  nothingToCompare: { colours: null, versions: null },
  ghost: false,
};

const noop = () => {};
const actions: ToolbarActions = {
  onTool: noop,
  onCamera: noop,
  onFit: noop,
  onSeeThrough: noop,
  onExplode: noop,
  onOpen: noop,
  onLook: noop,
  onLighting: noop,
  onMode: noop,
  onRender: noop,
  onPhoto: noop,
  onFull: noop,
  onDrawings: noop,
};
const html = (state: ToolbarState, menu: ToolbarMenu = null) => renderToStaticMarkup(createElement(Toolbar, { state, menu, onMenu: noop, ...actions }));

/** The controls in the order the markup draws them, by data-control. */
const drawn = (markup: string) => [...markup.matchAll(/data-control="([^"]+)"/g)].map((m) => m[1]!);
/** Whether the markup draws a control greyed out. */
const greyed = (markup: string, id: string) => new RegExp(`<[^>]*aria-disabled="true"[^>]*data-control="${id.replace(".", "\\.")}"|<[^>]*data-control="${id.replace(".", "\\.")}"[^>]*aria-disabled="true"`).test(markup);

// Every combination a mode, look, tool or design can put the window in.
const states: ToolbarState[] = [];
for (const mode of ["3d", "2d"] as const)
  for (const look of ["plain", "finished"] as const)
    for (const pointMode of ["pick", "box", "pin", "pan"] as PointMode[])
      for (const empty of [false, true])
        for (const inPhoto of [false, true]) states.push({ ...base, mode, look, pointMode, empty, inPhoto: inPhoto && mode === "3d", hasPhoto: inPhoto, full: inPhoto });

describe("one toolbar row", () => {
  it("holds Tools, View and Share, in that order", () => {
    const groups = toolbar(base);
    expect(groups.map((g) => [g.label, g.controls.map((c) => c.label)])).toEqual([
      ["Tools", ["Select", "Box", "Pin", "Pan"]],
      ["View", ["Iso", "Fit", "See-through", "Explode", "Open", "Look"]],
      ["Share", ["Share"]],
    ]);
    const markup = html(base);
    expect([...markup.matchAll(/role="group" aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual(["Tools", "View", "Share"]);
    expect(drawn(markup)).toEqual(["tool.pick", "tool.box", "tool.pin", "tool.pan", "camera", "fit", "see-through", "explode", "open", "look", "share"]);
  });

  it("keeps every control in its slot, whatever the mode, look or tool", () => {
    const slots = (s: ToolbarState) => toolbar(s).map((g) => g.controls.map((c) => `${c.id}:${c.label}`));
    for (const s of states) expect(slots(s), JSON.stringify(s)).toEqual(slots(base));
    // The menus keep theirs too.
    const ids = (s: ToolbarState) => [...allControls(s).keys()];
    for (const s of states) expect(ids(s)).toEqual(ids(base));
    for (const s of states) expect(drawn(html(s))).toEqual(drawn(html(base)));
  });

  it("greys out Explode in the plan views, the room photo, a suggested change and an empty design, saying why", () => {
    expect(allControls(base).get("explode")).toMatchObject({ disabled: false, key: "E" });
    expect(allControls(base).get("explode")!.tip).toContain("(E)");
    for (const [state, why] of [
      [{ ...base, mode: "2d" as const }, "3D view"],
      [{ ...base, inPhoto: true, hasPhoto: true }, "room photo"],
      [{ ...base, ghost: true }, "suggested change"],
      [{ ...base, empty: true }, "Nothing to pull apart"],
    ] as const) {
      const c = allControls(state).get("explode")!;
      expect(c.disabled, why).toBe(true);
      expect(c.tip, why).toContain(why);
      expect(greyed(html(state), "explode"), why).toBe(true);
    }
    // On, but held together by a suggested change, it doesn't show as on.
    expect(allControls({ ...base, exploded: true, ghost: true }).get("explode")!.on).toBe(false);
    expect(allControls({ ...base, exploded: true }).get("explode")!.on).toBe(true);
  });

  it("greys out Open the same way, and when nothing in the design opens (#148)", () => {
    expect(allControls(base).get("open")).toMatchObject({ disabled: false, key: "O", on: false });
    expect(allControls(base).get("open")!.tip).toContain("(O)");
    const nothing = "Nothing here opens yet: the design has no drawer slides, wooden runners or hinges.";
    for (const [state, why] of [
      [{ ...base, mode: "2d" as const }, "3D view"],
      [{ ...base, inPhoto: true, hasPhoto: true }, "room photo"],
      [{ ...base, ghost: true }, "suggested change"],
      [{ ...base, empty: true, nothingOpens: nothing }, "Nothing to open yet"],
      [{ ...base, nothingOpens: nothing }, "no drawer slides"],
    ] as const) {
      const c = allControls({ ...state, opened: true }).get("open")!;
      expect(c, why).toMatchObject({ disabled: true, on: false });
      expect(c.tip, why).toContain(why);
      expect(greyed(html(state), "open"), why).toBe(true);
    }
    expect(allControls({ ...base, opened: true }).get("open")!.on).toBe(true);
  });

  it("leaves Faces to the Finish tab", () => {
    for (const s of states) expect([...allControls(s).values()].map((c) => c.label)).not.toContain("Faces");
  });

  it("greys out what can't act, and never hides it", () => {
    const flat = { ...base, mode: "2d" as const };
    const markup = html(flat);
    for (const id of ["tool.pick", "tool.box", "tool.pin", "tool.pan", "camera", "fit"]) {
      expect(drawn(markup)).toContain(id);
      expect(greyed(markup, id), id).toBe(true);
    }
    for (const id of ["see-through", "look", "share"]) expect(greyed(markup, id), id).toBe(false);
    expect(allControls(flat).get("tool.pin")!.tip).toMatch(/3D view/);

    const empty = { ...base, empty: true };
    const shareOpen = html(empty, "share");
    for (const id of ["share.render", "share.photo", "share.print", "share.blender"]) {
      expect(drawn(shareOpen)).toContain(id);
      expect(greyed(shareOpen, id), id).toBe(true);
      expect(allControls(empty).get(id)!.tip).toMatch(/Ask Claude to build something first/);
    }
    expect(greyed(shareOpen, "share.full")).toBe(false);
    expect(greyed(html(empty), "see-through")).toBe(true);
  });

  it("keeps lighting in the Look menu in every look, live only in Finished", () => {
    const plain = html(base, "look");
    for (const id of ["lighting.daylight", "lighting.evening", "lighting.workshop"]) {
      expect(drawn(plain)).toContain(id);
      expect(greyed(plain, id), id).toBe(true);
    }
    expect(plain).toContain("Lighting shows in the Finished look.");
    const finished = html({ ...base, look: "finished" }, "look");
    for (const id of ["lighting.daylight", "lighting.evening", "lighting.workshop", "stands.wall", "stands.free"]) expect(greyed(finished, id), id).toBe(false);
    // A photo always shows the Finished look, so Plain waits and lighting works.
    const photo = lookMenu({ ...base, inPhoto: true, hasPhoto: true }).flatMap((s) => s.items);
    expect(photo.find((c) => c.id === "look.plain")!.disabled).toBe(true);
    expect(photo.find((c) => c.id === "lighting.evening")!.disabled).toBe(false);
    // The photo is the room, so there's no wall to choose.
    expect(photo.find((c) => c.id === "stands.free")!.disabled).toBe(true);
    expect(lookMenu({ ...base, look: "finished", stands: "free" })[2]!.items.map((c) => c.on)).toEqual([false, true]);
    expect(lookMenu(base).map((s) => s.label)).toEqual(["Look", "Lighting", "Stands", "Views", "Side by side"]);
  });

  it("names the menus' items as the phone layout does", () => {
    expect(cameraMenu(base).map((c) => c.label)).toEqual(["Iso", "Front", "Top", "Left", "Right", "Back"]);
    expect(lookMenu(base).flatMap((s) => s.items.map((c) => c.label))).toEqual(["Plain", "Finished", "Daylight", "Evening", "Workshop", "Against a wall", "Free in the room", "3D", "2D views", "Colours", "Versions"]);
    expect(shareMenu(base).map((c) => c.label)).toEqual(["Render", "Photo", "Full screen", "Print…", "Blender file"]);
  });

  it("asks for the Blender file with the same drawers and doors open as the window", () => {
    expect(blenderUrl("bench", null)).toBe("/api/blender.glb?slug=bench");
    expect(blenderUrl("bench", { ids: ["door_l", "shelf#2"], amount: 0.5 })).toBe("/api/blender.glb?open=door_l&open=shelf%232&amount=0.5&slug=bench");
  });

  it("asks for the photo's camera in the Blender file, and its tip says so only once the piece is lined up", () => {
    // Issue #214.
    const camera = { photo: "1700000000000-abc123.jpg", eye_mm: [1, 2, 3], target_mm: [0, 0.5, 0], lens_degrees: 55, width_px: 4000, height_px: 3000 } as PhotoCamera;
    const q = new URL(blenderUrl("bench", null, camera), "http://127.0.0.1").searchParams;
    expect([q.get("slug"), JSON.parse(q.get("camera")!)]).toEqual(["bench", camera]);
    const tip = (linedUp: boolean) => allControls({ ...base, inPhoto: true, hasPhoto: true, linedUp }).get("share.blender")!.tip;
    expect(tip(true)).toMatch(/and a camera that matches your photo$/);
    expect(tip(false)).not.toContain("photo");
  });

  it("puts each shortcut in its control's tooltip", () => {
    const all = allControls(base);
    for (const [id, key] of [
      ["tool.pick", "V"],
      ["tool.box", "B"],
      ["tool.pin", "P"],
      ["tool.pan", "H"],
      ["fit", "F"],
      ["see-through", "X"],
      ["camera", "1 to 6"],
      ["camera.iso", "1"],
      ["camera.front", "2"],
      ["camera.top", "3"],
      ["camera.left", "4"],
      ["camera.right", "5"],
      ["camera.back", "6"],
    ] as const)
      expect(all.get(id)!.tip, id).toContain(`(${key})`);
    expect(TIPS.undo).toContain("(⌘Z)");
    expect(TIPS.redo).toContain("(⇧⌘Z)");
    expect(TIPS.chat).toContain("(⌘K)");
    expect(html(base)).toContain('title="Bring the whole model back into view (F)"');
  });
});

const view: ViewState = { mode: "3d", look: "plain", lighting: "daylight", view: "iso", planView: "front", xray: false, photo: false, full: false, explode: 0, focusJoint: null, open: null, compare: null };
const rest = { pointMode: "pick" as PointMode, hasPhoto: true, empty: false };
/** What opens in an invented cabinet: a door with a drawer behind it, and a drawer above. */
const opens: Openable[] = [
  { id: "top_front", kind: "drawer", label: "Top drawer", parts: ["top_front"], hardware: [], needs: [], slide_mm: [0, 0, 300] },
  { id: "door", kind: "door", label: "Door", parts: ["door"], hardware: [], needs: [] },
  { id: "inner_front", kind: "drawer", label: "Inner drawer", parts: ["inner_front"], hardware: [], needs: ["door"], slide_mm: [0, 0, 300] },
];
/** A command from outside, then the toolbar as it would draw. */
const after = (v: ViewCommand, from: ViewState = view, hasPhoto = true) => {
  const r = applyView(from, readViewCommand(v), hasPhoto, opens);
  return { ...r, controls: allControls(toolbarState(r.state, { ...rest, hasPhoto })), bar: toolbar(toolbarState(r.state, { ...rest, hasPhoto })) };
};

describe("view commands reach the toolbar", () => {
  it("has a home for every kind of command, and each home is a real control", () => {
    const every = readViewCommand({
      mode: "plan",
      look: "finished",
      lighting: "evening",
      stands: "free",
      view: "top",
      fit: true,
      turn: 20,
      zoom: 1.5,
      seeThrough: true,
      photo: true,
      render: true,
      fill: true,
      select: ["leg_fl"],
      drawer: "preview",
      from: "Crossband",
      note: "Have a look",
    });
    // An orbit can't go with the plan views or the photo, and a tab can't go with filling the window, so each comes on its own.
    const orbit = readViewCommand({ orbit: "start", orbitSpeed: 10 });
    const tab = readViewCommand({ tab: "make" });
    // Neither can the variations side by side.
    const row = readViewCommand({ compare: true, spacingMm: 300 });
    const versions = readViewCommand({ version: "Long top" });
    expect(versions).toEqual({ compareVersions: true, version: "Long top" });
    // Pulling the piece apart can't go with the photo either.
    const apart = readViewCommand({ explode: 0.5, focusJoint: "rail_in_leg" });
    // Opening it can't go with pulling it apart.
    const open = readViewCommand({ open: 1, openParts: ["door"] });
    // The photo bar's lens, shadow and blend, issue #69.
    const photoBar = readViewCommand({ photoLens: 55, photoShadow: 0.4, blend: true });
    // The Print window, which leaves the view as it is.
    const printing = readViewCommand({ print: ["plan"] });
    const putAway = readViewCommand({ changeNote: "close" });
    // Whether a pick shows parts that are hidden, issue #210.
    const reveal = readViewCommand({ select: ["shelf_2"], reveal: false });
    const routed = [...Object.keys(printing), ...Object.keys(putAway), ...Object.keys(reveal).filter((k) => k !== "select"), ...Object.keys(every), ...Object.keys(orbit), ...Object.keys(tab), ...Object.keys(apart), ...Object.keys(open), ...Object.keys(row), ...Object.keys(versions), ...Object.keys(photoBar)].filter((k) => k !== "from" && k !== "note");
    expect(routed.sort()).toEqual(Object.keys(ROUTES).sort());
    const ids = [...allControls(base).keys()];
    for (const [key, home] of Object.entries(ROUTES)) {
      // The model, the drawer, the side panel's tab bar and the note over the model are homes outside the toolbar.
      if (home === "note" || home === "canvas" || home === "drawer" || home === "tabs") continue;
      expect(
        ids.some((id) => id === home || id.startsWith(`${home}.`)),
        `${key} goes to ${home}`,
      ).toBe(true);
    }
  });

  it("puts the note about the last change away without touching the view", () => {
    const command = readViewCommand({ changeNote: "close" });
    expect(describeView(command)).toBe("the note about the last change put away");
    expect(applyView({ ...view, mode: "2d" }, command, false).state).toEqual({ ...view, mode: "2d" });
    expect(() => readViewCommand({ changeNote: "open" })).toThrow(/changeNote/);
  });

  it("pulls the piece apart, or one joint, and puts it back together (#66)", () => {
    const apart = after({ explode: 1 });
    expect(apart.state.explode).toBe(1);
    expect(apart.controls.get("explode")!.on).toBe(true);
    const joint = after({ focusJoint: "rail_in_leg" });
    // A joint comes fully apart unless the command says how far, and the window frames it.
    expect(joint.state).toMatchObject({ explode: 1, focusJoint: "rail_in_leg" });
    expect(joint.effects.focus).toBe("rail_in_leg");
    expect(after({ focusJoint: "rail_in_leg", explode: 0.4 }).state.explode).toBe(0.4);
    // Going back to the whole piece puts it together.
    const whole = after({ focusJoint: "" }, joint.state);
    expect(whole.state).toMatchObject({ explode: 0, focusJoint: null });
    expect(whole.effects.focus).toBeNull();
    expect(whole.controls.get("explode")!.on).toBe(false);
    // An explode of 0 puts a joint back together too.
    expect(after({ explode: 0 }, joint.state).state).toMatchObject({ explode: 0, focusJoint: null });
    // The room photo shows the piece together, and pulling it apart puts the photo away.
    expect(after({ photo: true }, apart.state).state.explode).toBe(0);
    expect(after({ explode: 1 }, { ...view, photo: true }).state.photo).toBe(false);
    expect(after({ focusJoint: "rail_in_leg" }, { ...view, photo: true }).state.photo).toBe(false);
    // A command about something else leaves it apart.
    expect(after({ seeThrough: true }, apart.state).state.explode).toBe(1);
  });

  it("opens the drawers and doors, some or all, and closes them (#148)", () => {
    const all = after({ open: 1 });
    expect(all.state.open).toEqual({ amount: 1, ids: ["top_front", "door", "inner_front"] });
    expect(all.controls.get("open")!.on).toBe(true);
    // Closing one leaves the rest, and a door takes the drawer behind it.
    expect(after({ open: 0, openParts: ["door"] }, all.state).state.open).toEqual({ amount: 1, ids: ["top_front"] });
    // Opening one adds it to what's open, with what's in front of it, and sent twice it's the same.
    const inner = after({ open: 0.5, openParts: ["inner_front"] });
    expect(inner.state.open).toEqual({ amount: 0.5, ids: ["door", "inner_front"] });
    expect(after({ open: 0.5, openParts: ["inner_front"] }, inner.state).state.open).toEqual(inner.state.open);
    expect(after({ open: 0 }, all.state).state.open).toBeNull();
    expect(after({ open: 0, openParts: ["top_front"] }).state.open).toBeNull();
  });

  it("keeps Open and Explode apart, and the room photo closes everything (#148)", () => {
    const all = after({ open: 1 });
    expect(after({ explode: 1 }, all.state).state).toMatchObject({ explode: 1, open: null });
    expect(after({ focusJoint: "rail_in_leg" }, all.state).state.open).toBeNull();
    expect(after({ explode: 0 }, all.state).state.open).toEqual(all.state.open);
    expect(after({ open: 1 }, { ...view, explode: 0.6, focusJoint: "rail_in_leg" }).state).toMatchObject({ explode: 0, focusJoint: null });
    expect(after({ photo: true }, all.state).state.open).toBeNull();
    expect(after({ open: 1 }, { ...view, photo: true }).state.photo).toBe(false);
    expect(after({ seeThrough: true }, all.state).state.open).toEqual(all.state.open);
  });

  it("stands the variations side by side, together, until something else needs the piece alone (#162)", () => {
    const row = after({ compare: true }, { ...view, explode: 1, xray: true, photo: true });
    expect(row.state).toMatchObject({ compare: "colours", explode: 0, open: null, xray: false, photo: false, look: "finished", mode: "3d" });
    expect(row.controls.get("compare.colours")!.on).toBe(true);
    expect(after({ compare: true }, row.state).state).toEqual(row.state);
    for (const v of [{ explode: 1 }, { seeThrough: true }, { compare: false }]) expect(after(v, row.state).state.compare, JSON.stringify(v)).toBeNull();
    expect(after({ view: "front" }, row.state).state.compare).toBe("colours");
    expect(() => readViewCommand({ compare: true, explode: 1 })).toThrow(/can't go with/);
    // Opening one leaves the rest beside it, and standing them side by side leaves it open (#168).
    const opened = { amount: 1, ids: ["door"] };
    expect(after({ compare: true }, { ...view, open: opened }).state.open).toEqual(opened);
    expect(after({ open: 0 }, { ...row.state, open: opened }).state).toMatchObject({ compare: "colours", open: null });
    // The named versions stand in the same row, so one takes the other's place (#163).
    const versions = after({ compareVersions: true }, row.state);
    expect(versions.state.compare).toBe("versions");
    expect(versions.controls.get("compare.versions")!.on).toBe(true);
    expect(versions.controls.get("compare.colours")!.on).toBe(false);
    expect(after({ compareVersions: false }, versions.state).state.compare).toBeNull();
    expect(() => readViewCommand({ compare: true, compareVersions: true })).toThrow(/not both/);

    // The space between them goes with either, and a row that's up stays up.
    expect(after({ spacingMm: 300 }, versions.state).state).toEqual(versions.state);
    expect(readViewCommand({ spacingMm: 0 })).toEqual({ spacingMm: 0 });
    expect(readViewCommand({ spacingMm: "usual" })).toEqual({ spacingMm: "usual" });
    for (const spacingMm of [-1, 2001, NaN, "300", {}]) expect(() => readViewCommand({ spacingMm })).toThrow(/between 0, touching, and 2000 mm/);
  });

  it("puts the design in its room photo for a blend, and pulls nothing apart there (#69)", () => {
    const blended = after({ blend: true }, { ...view, explode: 1 });
    expect(blended.state).toMatchObject({ photo: true, explode: 0 });
    expect(after({ blend: true }, view, false).state.photo).toBe(false);
    expect(after({ photoLens: 60, photoShadow: 0.2 }).state.photo).toBe(false);
  });

  it("switches between the 3D view and the drawings in the Look menu", () => {
    const plan = after({ mode: "plan" });
    expect(plan.controls.get("views.2d")!.on).toBe(true);
    expect(plan.controls.get("tool.pick")!.disabled).toBe(true);
    const back = after({ mode: "3d" }, plan.state);
    expect(back.controls.get("views.3d")!.on).toBe(true);
    // A command that doesn't ask for the drawings shows the 3D view, as it always has.
    expect(after({ seeThrough: true }, plan.state).state.mode).toBe("3d");
    // A camera view with the drawings picks that drawing.
    expect(after({ mode: "plan", view: "left" }).state.planView).toBe("left");
    expect(after({ view: "left" }).state.planView).toBe("front");
  });

  it("sets the look and the lighting in the Look menu", () => {
    const finished = after({ look: "finished" });
    expect(finished.controls.get("look.finished")!.on).toBe(true);
    expect(finished.controls.get("lighting.daylight")!.disabled).toBe(false);
    // Lighting brings the Finished look, where it shows.
    expect(after({ stands: "free" }, { ...view, photo: true }).state).toMatchObject({ look: "finished", photo: false });
    const evening = after({ lighting: "evening" });
    expect(evening.controls.get("look.finished")!.on).toBe(true);
    expect(evening.controls.get("lighting.evening")!.on).toBe(true);
    expect(evening.controls.get("lighting.evening")!.disabled).toBe(false);
    expect(after({ look: "plain", lighting: "workshop" }, finished.state).controls.get("look.plain")!.on).toBe(true);
  });

  it("turns the camera menu, Fit and See-through", () => {
    const top = after({ view: "top" });
    expect(top.controls.get("camera.top")!.on).toBe(true);
    expect(top.bar[1]!.controls[0]!.label).toBe("Top");
    expect(top.effects.refit).toBe(true);
    expect(after({ fit: true }).effects.refit).toBe(true);
    expect(after({ seeThrough: true }).controls.get("see-through")!.on).toBe(true);
    expect(after({ seeThrough: false }, { ...view, xray: true }).controls.get("see-through")!.on).toBe(false);
  });

  it("works the Share menu: Photo, Full screen and Render", () => {
    expect(after({ photo: true }).controls.get("share.photo")!.on).toBe(true);
    // With no photo kept, there's nothing to place it in.
    expect(after({ photo: true }, view, false).controls.get("share.photo")!.on).toBe(false);
    expect(after({ fill: true }).controls.get("share.full")!.on).toBe(true);
    expect(after({ fill: false }, { ...view, full: true }).controls.get("share.full")!.on).toBe(false);
    expect(after({ render: true }).effects.render).toBe(true);
  });

  it("opens and closes the Print window, and leaves the view as it is", () => {
    const flat = { ...view, mode: "2d" as const };
    const open = applyView(flat, readViewCommand({ print: ["lists", "plan"], from: "Crossband" }), false);
    expect(open.effects.print).toEqual(["plan", "lists"]);
    expect(open.state).toEqual(flat);
    expect(applyView(flat, readViewCommand({ print: "close" }), false).effects.print).toBe("close");
    // Asked twice, it says the same.
    expect(applyView(open.state, readViewCommand({ print: ["lists", "plan"] }), false)).toEqual(open);
    expect(describeView(readViewCommand({ print: ["plan"] }))).toBe("the Print window open");
    expect(describeView(readViewCommand({ print: "close" }))).toBe("the Print window closed");
    for (const print of [[], ["cutlist"], ["plan", "cutlist"], "plan", true]) expect(() => readViewCommand({ print }), JSON.stringify(print)).toThrow(/print must be/);
  });

  it("turns, zooms, picks parts and opens the drawer on the model itself", () => {
    expect(after({ turn: -30, zoom: 1.5 }).effects.nudge).toEqual({ turn: -30, zoom: 1.5 });
    expect(after({ zoom: 0.5 }).effects.nudge).toEqual({ turn: 0, zoom: 0.5 });
    expect(after({ select: ["leg_fl", "rail_front_top"] }).effects.select).toEqual(["leg_fl", "rail_front_top"]);
    expect(after({ select: [] }).effects.select).toEqual([]);
    expect(after({ drawer: "preview" }).effects.drawer).toBe("preview");
    expect(after({ drawer: { joint: "half_lap" } }).effects.drawer).toEqual({ joint: "half_lap" });
    expect(after({ drawer: "close" }).effects.drawer).toBe("close");
    // Nothing else moves for a command that only picks parts.
    const picked = after({ select: ["leg_fl"] });
    expect(picked.effects).toMatchObject({ refit: false, nudge: null, orbit: null, render: false, drawer: null });
    expect(picked.state).toEqual(view);
  });

  it("starts and stops an orbit, which keeps going through the look, lighting, zoom and Fit", () => {
    expect(after({ orbit: "start" }).effects.orbit).toBe(12);
    expect(after({ orbit: "start", orbitSpeed: -30, view: "front" }).effects.orbit).toBe(-30);
    expect(after({ orbit: "stop" }).effects.orbit).toBe("stop");
    for (const v of [{ look: "finished" }, { lighting: "evening" }, { zoom: 1.5 }, { turn: 20 }, { fit: true }, { seeThrough: true }, { select: ["leg_fl"] }] as ViewCommand[])
      expect(after(v).effects.orbit, JSON.stringify(v)).toBeNull();
  });

  it("stops an orbit for a camera view, the plan views or the room photo", () => {
    expect(after({ view: "top" }).effects.orbit).toBe("stop");
    expect(after({ mode: "plan" }).effects.orbit).toBe("stop");
    expect(after({ photo: true }).effects.orbit).toBe("stop");
    // With no photo kept, the photo can't come up, so nothing stops.
    expect(after({ photo: true }, view, false).effects.orbit).toBeNull();
  });

  it("opens a tab and leaves the view as it is, bringing the panels back from a full window", () => {
    const plan = after({ mode: "plan" }).state;
    const make = after({ tab: "make" }, plan);
    expect(make.state).toEqual(plan);
    expect(make.effects).toMatchObject({ tab: "make", refit: false, nudge: null, render: false, select: null, drawer: null });
    // An orbit keeps going while a tab opens.
    expect(after({ tab: "check" }).effects.orbit).toBeNull();
    expect(after({ tab: "check" }).state).toEqual(view);
    const full = after({ fill: true }).state;
    const back = after({ tab: "history" }, full);
    expect(back.state.full).toBe(false);
    expect(back.controls.get("share.full")!.on).toBe(false);
    // With anything else, the 3D view comes up, as for every other command.
    expect(after({ tab: "make", look: "finished" }, plan).state.mode).toBe("3d");
  });

  it("leaves the plan views up for a command that only stops an orbit", () => {
    const plan = after({ mode: "plan" }).state;
    expect(after({ orbit: "stop" }, plan).state).toEqual(plan);
    expect(after({ orbit: "stop", note: "Done" }, plan).state.mode).toBe("2d");
    // Anything more shows the 3D view, as every command does.
    expect(after({ orbit: "stop", look: "finished" }, plan).state.mode).toBe("3d");
  });
});
