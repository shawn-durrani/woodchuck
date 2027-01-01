// The Finish tab: choose what to finish (the whole piece, the faces or parts
// you've selected, or everything in a material), then click a
// colour. Each click
// is one undoable change, and Claude hears about it. A fade takes two
// to four colours, spread evenly or each with settings of its own, and the
// grain two. The model shows each as you choose it, and
// a drag on a slider saves once, when you let go. Every
// exposed surface can take one finish at once, and then a click on the model
// takes a surface off it or puts it back. Also sets each
// material's timber and says how much oil the design needs.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  PALETTES,
  RAW,
  SPECIES,
  SPECIES_IDS,
  FACES,
  FADE_DEFAULTS,
  MAX_FADE_COLOURS,
  MIN_SOFT_THROUGH_PCT,
  applyOps,
  EXPOSED,
  finishExposed,
  coverOf,
  type Cover,
  exposedFaces,
  evenEach,
  fadeAmounts,
  fadeColour,
  fadeFinish,
  fadeStops,
  finishOn,
  finishSchedule,
  finishesWithin,
  finishLabel,
  finishedColour,
  grainColours,
  grainFinish,
  grainNote,
  parseFade,
  parseGrain,
  speciesOf,
  type Face,
  type Fade,
  type FadeReach,
  type FinishColour,
  type FinishPalette,
  type GrainFinish,
  type Material,
  type Op,
} from "@woodchuck/core";
import { post, saveInOrder, type ServerState } from "../api";
import { facesOf, finishTargets, type Clicks } from "../select";

type Target = { kind: "faces" } | { kind: "parts" } | { kind: "exposed" } | { kind: "materials"; key: string; ids: string[]; label: string };

// The short Osmo card first, then Linolie's long one.
const SHOWN = [...PALETTES].sort((a, b) => a.colours.length - b.colours.length);

const FACE_LABEL: Record<Face, string> = { top: "Top", bottom: "Bottom", front: "Front", back: "Back", left: "Left", right: "Right" };
const FACE_ORDER: Face[] = ["top", "bottom", "front", "back", "left", "right"];

/** Which way each face lies, for the fade's direction. */
const TOWARDS: [Face, string][] = [
  ["bottom", "Down"],
  ["top", "Up"],
  ["left", "Left"],
  ["right", "Right"],
  ["front", "Forward"],
  ["back", "Back"],
];

/** What the surfaces facing each way are called, to take a whole side off at once. */
const SIDE_LABEL: Record<Face, string> = { top: "Tops", bottom: "Undersides", front: "Fronts", back: "Backs", left: "Left sides", right: "Right sides" };
const facing = (key: string) => key.slice(key.lastIndexOf(".") + 1) as Face;

/** A strip of a fade as it looks on a timber, for a CSS background. */
function fadeStrip(speciesId: string, f: Fade): string {
  const s = SPECIES[speciesId]!;
  return `linear-gradient(to right, ${fadeStops(f).map(({ offset, along }) => `${fadeColour(s, f, along)} ${(offset * 100).toFixed(2)}%`).join(", ")})`;
}

/** Where one colour of a fade goes and how thickly, as a CSS background: its full colour on the timber, more see-through where it's thinner. */
function reachStrip(speciesId: string, f: Fade, i: number): string {
  const colour = finishedColour(speciesId, f.colours[i]);
  return `linear-gradient(to right, ${fadeStops(f)
    .map(({ offset, along }) => `color-mix(in srgb, ${colour} ${(fadeAmounts(f, along)[i]! * 100).toFixed(1)}%, transparent) ${(offset * 100).toFixed(2)}%`)
    .join(", ")})`;
}

const ORDER = ["On first", "On second", "On third", "On fourth"];

/** A strip of two colours in the grain as it looks on a timber. */
function grainStrip(speciesId: string, g: GrainFinish): string {
  const { lines, between } = grainColours(SPECIES[speciesId]!, g);
  return `repeating-linear-gradient(to bottom, ${between} 0 4px, ${lines} 4px 6px, ${between} 6px 9px, ${lines} 9px 10px)`;
}

/** A percentage slider that says when it's still moving, so a drag can save once, when you let go. */
function Slider({ min, value, onMove }: { min: number; value: number; onMove: (value: number, moving: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const move = useRef(onMove);
  move.current = onMove;
  const moving = useRef(false);
  // React's own onChange fires all through a drag. The browser's fires at the
  // end of one, but not when it ends where it began, so letting go counts too.
  useEffect(() => {
    const el = box.current!;
    const done = () => {
      if (moving.current) move.current(Number(el.value), false);
      moving.current = false;
    };
    // An arrow key held down is one move, saved when it comes up.
    let key = false;
    const on: Record<string, () => void> = {
      keydown: () => (key = true),
      keyup: () => ((key = false), done()),
      change: () => key || done(),
      pointerup: done,
      pointercancel: done,
      blur: () => ((key = false), done()),
    };
    for (const [e, f] of Object.entries(on)) el.addEventListener(e, f);
    return () => Object.entries(on).forEach(([e, f]) => el.removeEventListener(e, f));
  }, []);
  return (
    <input
      ref={box}
      type="range"
      min={min}
      max={100}
      step={1}
      value={value}
      onChange={(e) => {
        moving.current = true;
        onMove(Number(e.target.value), true);
      }}
    />
  );
}

/** A slider with its name and its value. */
function Setting({ name, min = 0, value, onMove }: { name: string; min?: number; value: number; onMove: (value: number, moving: boolean) => void }) {
  return (
    <label className="fade-slider small">
      <span>{name}</span>
      <Slider min={min} value={value} onMove={onMove} />
      <span className="muted">{value}%</span>
    </label>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function FinishPanel({
  state,
  selection,
  faces,
  clicks,
  onClicks,
  wholeClicks,
  offer,
  onOffer,
  onAim,
  faceFilter,
  onFaceFilter,
  lastFace,
  look,
  onShowFinished,
  onTapSurface,
  onShow,
  variations,
}: {
  state: ServerState;
  selection: string[];
  faces: string[];
  /** What a click on the model picks. */
  clicks: Clicks;
  onClicks: (to: Clicks) => void;
  /** Goes up by one each time you click the whole piece on the model. */
  wholeClicks: number;
  /** The part under that click, offered on its own. */
  offer: string | null;
  onOffer: (id: string) => void;
  /** Outlines parts on the model for a moment, to show what a colour will go on. */
  onAim: (ids: string[]) => void;
  /** Which faces of the selected pieces a colour goes on. */
  faceFilter: Face[];
  onFaceFilter: (f: Face[]) => void;
  /** The face under the last click, as "part.face". */
  lastFace: string | null;
  look: "plain" | "finished";
  onShowFinished: () => void;
  /** Hands over what a click on a surface does, or null for the usual picking. */
  onTapSurface: (tap: ((face: string) => void) | null) => void;
  /** Hands over the finishes to draw while you're choosing one, or null for the design's own. */
  onShow: (finishes: Record<string, string> | null) => void;
  /** The colour variations, shown above everything a colour goes on. */
  variations: React.ReactNode;
}) {
  const { design } = state;
  const parts = state.derived.parts;
  const [chosen, setChosen] = useState<string | null>(null);
  // A new selection is what you mean to finish next.
  const picked = `${faces.join(",")}|${selection.join(",")}`;
  useEffect(() => {
    if (picked !== "|") setChosen(null);
  }, [picked]);
  // Only a new click counts. The panel comes back with the old count when you return to this tab.
  const clicksSeen = useRef(wholeClicks);
  useEffect(() => {
    if (wholeClicks === clicksSeen.current) return;
    clicksSeen.current = wholeClicks;
    setChosen("whole");
  }, [wholeClicks]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Everything you can finish at once: what's selected, the whole piece, each
  // timber used by more than one material, and each material.
  const madeOf = (ids: string[]) => parts.filter((p) => ids.includes(p.material) && !p.decor && !p.unverified).map((p) => p.id);
  const partCount = (ids: string[]) => plural(madeOf(ids).length, "part");
  const options: Target[] = [];
  if (faces.length) options.push({ kind: "faces" });
  if (selection.length) options.push({ kind: "parts" });
  const everything = design.materials.map((m) => m.id);
  if (everything.length) options.push({ kind: "materials", key: "whole", ids: everything, label: `The whole piece · ${partCount(everything)}` });
  const exposed = useMemo(() => exposedFaces(parts), [parts]);
  if (exposed.length) options.push({ kind: "exposed" });
  const bySpecies = new Map<string, string[]>();
  for (const m of design.materials) bySpecies.set(speciesOf(m).id, [...(bySpecies.get(speciesOf(m).id) ?? []), m.id]);
  for (const [sp, ids] of bySpecies) {
    if (ids.length > 1 && ids.length < everything.length) options.push({ kind: "materials", key: `species:${sp}`, ids, label: `All ${SPECIES[sp]!.name} · ${partCount(ids)}` });
  }
  // One material on its own is the whole piece.
  for (const m of everything.length > 1 ? design.materials : []) {
    options.push({ kind: "materials", key: `material:${m.id}`, ids: [m.id], label: `${m.name} · ${partCount([m.id])}` });
  }
  const keyOf = (t: Target) => (t.kind === "materials" ? t.key : t.kind);
  const target: Target | null = options.find((o) => keyOf(o) === chosen) ?? options.find((o) => o.kind !== "exposed") ?? null;
  const nameOf = (o: Target) =>
    o.kind === "faces"
      ? `Selected faces · ${faces.length}`
      : o.kind === "parts"
        ? `Selected: ${selection.slice(0, 3).join(", ")}${selection.length > 3 ? ` and ${selection.length - 3} more` : ""}`
        : o.kind === "exposed"
          ? `Every exposed surface · ${exposed.length}`
          : o.label;
  /** The parts a target covers, to outline on the model. */
  const partsOf = (o: Target) => (o.kind === "materials" ? madeOf(o.ids) : [...new Set((o.kind === "parts" ? selection : o.kind === "faces" ? faces : exposed).map((k) => k.split(".")[0]!))]);
  const covering = target?.kind === "exposed";
  // What you've asked for shows at once, and each tap builds on the last, whether or not the design has caught up.
  const [held, setHeld] = useState<Cover | null>(null);
  const [sending, setSending] = useState(0);
  const known = useRef<string | undefined>(undefined);
  const saved = covering ? coverOf(design, parts, exposed, known.current) : null;
  useEffect(() => {
    if (sending || !held) return;
    // The design can arrive a moment after the reply, so what you asked for stays until it matches.
    const same = saved && saved.finish === held.finish && saved.off.join() === held.off.join();
    const t = setTimeout(() => setHeld(null), same ? 0 : 1000);
    return () => clearTimeout(t);
  }, [sending, design, held]);
  const cover = covering ? (held ?? saved) : null;
  // Another colour variation has a cover of its own.
  const colouring = `${state.project.slug}|${design.variation ?? ""}`;
  useEffect(() => {
    known.current = undefined;
    setHeld(null);
  }, [colouring]);

  // The faces a colour lands on, as "part.face", and the keys to send.
  const allFaces = faceFilter.length === FACES.length;
  const pieceTargets = finishTargets(selection, parts);
  /** Which variation a colour is for, so it lands there even if you've moved on by the time it saves. */
  const forThis = design.variation === undefined ? {} : { variation: design.variation };
  const targets =
    target?.kind === "faces"
      ? finishTargets(faces, parts)
      : target?.kind === "parts"
        ? allFaces
          ? pieceTargets
          : pieceTargets.flatMap((t) => faceFilter.map((f) => `${t}.${f}`))
        : target?.kind === "exposed"
          ? [EXPOSED, ...finishTargets(cover?.extra ?? [], parts)]
        : target
          ? target.ids.map((id) => `material:${id}`)
          : [];
  // Colours set more closely inside the target would hide the new one, so
  // a colour replaces them: a piece's own faces, or everything in a material.
  const hidden =
    target?.kind === "materials"
      ? finishesWithin(design, target.ids)
      : target?.kind === "parts" && allFaces
        ? pieceTargets.flatMap((t) => FACES.map((f) => `${t}.${f}`)).filter((k) => design.finishes?.[k] !== undefined)
        : [];

  // The timber the swatches show: the target material's, or the first selected part's.
  const firstPart = parts.find((p) => p.id === (target?.kind === "faces" ? faces[0] : covering ? exposed[0] : selection[0])?.split(".")[0]);
  const material: Material | undefined =
    target?.kind === "materials" ? design.materials.find((m) => m.id === target.ids[0]) : design.materials.find((m) => m.id === firstPart?.material);
  const species = speciesOf(material);

  // What's on the target now, if it's all the same.
  const current = (() => {
    if (!target) return null;
    if (cover) return cover.finish;
    const found = new Set<string>();
    const pick =
      target.kind === "faces"
        ? faces
        : target.kind === "exposed"
          ? exposed
        : target.kind === "parts"
          ? selection.flatMap((id) => faceFilter.map((f) => `${id}.${f}`))
          : facesOf(parts.filter((p) => target.ids.includes(p.material) && !p.decor && !p.unverified).map((p) => p.id));
    for (const key of pick) {
      const dot = key.lastIndexOf(".");
      const p = parts.find((x) => x.id === key.slice(0, dot));
      if (p) found.add(finishOn(design, p, key.slice(dot + 1) as Face) ?? RAW);
    }
    return found.size === 1 ? [...found][0]! : found.size ? "mixed" : null;
  })();

  // One colour, a fade or two in the grain. The panel opens on whichever the target has, until you choose.
  const has = parseFade(current ?? undefined);
  const hasGrain = parseGrain(current ?? undefined);
  const targetKey = target ? `${colouring}|${keyOf(target)}|${picked}` : "";
  const [mode, setMode] = useState<"one" | "fade" | "grain" | null>(null);
  const [draft, setDraft] = useState<Fade | null>(null);
  const [grainDraft, setGrainDraft] = useState<GrainFinish | null>(null);
  const [slotAt, setSlot] = useState(0);
  const dragging = useRef(false);
  /** The even spread you last left, to come back to. */
  const wasEven = useRef<Partial<Fade>>({});
  /** The finish last sent, until the design has it. */
  const sent = useRef<string | null>(null);
  const seen = useRef<string | null>(null);
  const clearDrafts = () => {
    setMode(null);
    setDraft(null);
    setGrainDraft(null);
  };
  useEffect(() => {
    dragging.current = false;
    wasEven.current = {};
    clearDrafts();
    setSlot(0);
  }, [targetKey]);
  // What you're choosing, once it's a finish: a fade with one colour throughout isn't yet.
  const choosing = draft && !draft.colours.every((c) => c === draft.colours[0]) ? fadeFinish(draft) : grainDraft && grainDraft.lines !== grainDraft.between ? grainFinish(grainDraft) : null;
  const inDesign = covering ? (saved?.finish ?? null) : current;
  useEffect(() => {
    if (sending || dragging.current) return;
    const moved = inDesign !== seen.current;
    seen.current = inDesign;
    const arrived = inDesign === sent.current;
    if (arrived) sent.current = null;
    if (!draft && !grainDraft) {
      // Somebody else's change, or an undo, shows as what it is. Your own leaves the choice you've moved on to.
      if (moved && !arrived) setMode(null);
      return;
    }
    if (!choosing) return;
    // The design can arrive a moment after the reply, so your choice stays until it matches.
    const t = setTimeout(clearDrafts, choosing === inDesign ? 0 : 1000);
    return () => clearTimeout(t);
  }, [inDesign, sending, choosing]);
  const shown = mode ?? (has ? "fade" : hasGrain ? "grain" : "one");
  const pickMode = (m: "one" | "fade" | "grain") => {
    clearDrafts();
    setMode(m);
    setSlot(0);
  };
  const start = current && current !== "mixed" && !has && !hasGrain ? current : RAW;
  const fade: Fade =
    draft ?? has ?? { ...FADE_DEFAULTS, colours: [start, start === RAW ? "satin_wood_oil/natur" : RAW], across: target?.kind === "materials" || covering ? "piece" : "part" };
  const softest = (f: Pick<Fade, "colours" | "each">) => (f.colours.length > 2 && !f.each ? MIN_SOFT_THROUGH_PCT : 0);
  const slot = Math.min(slotAt, shown === "fade" ? fade.colours.length - 1 : 1);
  const isSaved = (finish: string) => !sending && finish === inDesign && (sent.current === null || sent.current === finish);
  /** Changes the fade and shows it on the model. It saves too, unless a slider is still moving. */
  const editFade = (f: Partial<Fade>, moving = false) => {
    const next = { ...fade, ...f };
    const ready = { ...next, soft_pct: Math.max(next.soft_pct, softest(next)) };
    dragging.current = moving;
    setMode("fade");
    setGrainDraft(null);
    setDraft(ready);
    if (look === "plain") onShowFinished();
    if (moving || ready.colours.every((c) => c === ready.colours[0])) return;
    // Back where it started, there's nothing to save.
    if (isSaved(fadeFinish(ready))) return clearDrafts();
    void apply(fadeFinish(ready));
  };
  const reach = fade.each?.[slot];
  /** Changes the settings of the colour you've picked. It always ends after it starts. */
  const editReach = (r: Partial<FadeReach>, moving: boolean) => {
    if (!fade.each || !reach) return;
    const next = { ...reach, ...r };
    if (r.from_pct !== undefined) next.from_pct = Math.min(r.from_pct, reach.to_pct - 1);
    if (r.to_pct !== undefined) next.to_pct = Math.max(r.to_pct, reach.from_pct + 1);
    editFade({ each: fade.each.map((e, i) => (i === slot ? next : e)) }, moving);
  };
  /** Adds a colour: between the ends of an even fade, or over the rest when each has its own settings. */
  const addColour = () => {
    const at = fade.each ? fade.colours.length : fade.colours.length - 1;
    editFade({ colours: fade.colours.toSpliced(at, 0, RAW), ...(fade.each && { each: [...fade.each, { from_pct: 30, to_pct: 70, soft_pct: 30, strength_pct: 100 }] }) });
    setSlot(at);
  };
  const spreadEach = () => {
    wasEven.current = { at_pct: fade.at_pct, soft_pct: fade.soft_pct };
    editFade({ each: evenEach(fade) });
  };
  const removeColour = () => {
    editFade({ colours: fade.colours.toSpliced(slot, 1), ...(fade.each && { each: fade.each.toSpliced(slot, 1) }) });
    setSlot(Math.max(0, slot - 1));
  };
  /** Puts the colour you've picked on one place later, so it lies over the next. Its settings go with it. */
  const putOver = () => {
    const swap = <T,>(a: T[]) => a.map((v, i) => (i === slot ? a[slot + 1]! : i === slot + 1 ? a[slot]! : v));
    editFade({ colours: swap(fade.colours), ...(fade.each && { each: swap(fade.each) }) });
    setSlot(slot + 1);
  };
  const editGrain = (g: GrainFinish) => {
    setMode("grain");
    setDraft(null);
    setGrainDraft(g);
    if (isSaved(g.lines === g.between ? "" : grainFinish(g))) return clearDrafts();
    if (g.lines !== g.between) void apply(grainFinish(g));
  };
  const grain: GrainFinish = grainDraft ?? hasGrain ?? { lines: start === RAW ? "satin_wood_oil/natur" : RAW, between: start };
  const holds = grainNote(species);
  /** A swatch goes on the target, or into the colour of the fade or the grain you're choosing. */
  const choose = (id: string) => {
    if (shown === "fade") editFade({ colours: fade.colours.map((c, i) => (i === slot ? id : c)) });
    else if (shown === "grain") editGrain(slot === 0 ? { ...grain, lines: id } : { ...grain, between: id });
    else void apply(id);
  };
  const lit = shown === "fade" ? fade.colours[slot] : shown === "grain" ? (slot === 0 ? grain.lines : grain.between) : current;

  /** Saves a change. They go one at a time, in the order you asked. */
  const send = async (ops: unknown[], label: string) => {
    setSending((n) => n + 1);
    const r = await saveInOrder(ops, label);
    if (!r.ok) setError(r.error ?? "That didn't work");
    setSending((n) => n - 1);
  };
  /** Puts a finish on every exposed surface but those left out, by "part.face", as one change. */
  const putCover = async (finish: string, extra: string[], off: string[], label: string) => {
    setError(null);
    if (look === "plain") onShowFinished();
    // A hidden surface that had it and is taken off has to be named too.
    const dropped = (cover?.extra ?? []).filter((k) => !extra.includes(k));
    const op = { op: "set_finish", targets: [EXPOSED, ...finishTargets(extra, parts)], finish, except: finishTargets([...off, ...dropped], parts), ...forThis };
    const out = new Set(off);
    known.current = finish;
    setHeld({ finish, on: exposed.filter((k) => !out.has(k)), off, extra });
    await send([op], label);
  };
  /** Takes surfaces off the finish over the exposed ones, or puts them on it. */
  const setSurfaces = (keys: string[], on: boolean) => {
    if (!cover) return;
    const open = new Set(exposed);
    const off = on ? cover.off.filter((k) => !keys.includes(k)) : [...new Set([...cover.off, ...keys.filter((k) => open.has(k))])];
    const extra = on ? [...new Set([...cover.extra, ...keys.filter((k) => !open.has(k))])] : cover.extra.filter((k) => !keys.includes(k));
    const what = keys.length === 1 ? keys[0]! : plural(keys.length, "surface");
    void putCover(cover.finish, extra, off, on ? `Put ${what} back in ${finishLabel(cover.finish)}` : `Take ${what} out of ${finishLabel(cover.finish)}`);
  };
  // While a finish covers the exposed surfaces, a click on the model takes one off or puts it back.
  useEffect(() => {
    onTapSurface(cover ? (key) => setSurfaces([key], !cover.on.includes(key) && !cover.extra.includes(key)) : null);
  });
  useEffect(() => () => onTapSurface(null), []);

  const apply = async (finish: string | null) => {
    if (!targets.length) return;
    sent.current = finish;
    if (covering && finish) {
      const off = cover?.off ?? [];
      return putCover(finish, cover?.extra ?? [], off, `Finish every exposed surface${off.length ? ` but ${off.length}` : ""} with ${finishLabel(finish)}`);
    }
    setError(null);
    if (finish && look === "plain") onShowFinished();
    const what =
      target?.kind === "materials"
        ? target.key === "whole"
          ? "the whole piece"
          : target.key.startsWith("species:")
            ? `all ${SPECIES[target.key.slice(8)]?.name ?? "of it"}`
            : `all ${material?.name ?? target.ids[0]}`
        : targets.length === 1
          ? targets[0]
          : target?.kind === "parts"
            ? `${plural(selection.length, "part")}${allFaces ? "" : ` (${faceFilter.join(", ")})`}`
            : plural(targets.length, "face");
    const label = finish ? `Finish ${what} with ${finishLabel(finish)}` : `Take the finish off ${what}`;
    await send(opsFor(finish), label);
  };

  /** The edits that put a finish on the target. */
  const opsFor = (finish: string | null): Op[] => [
    { op: "set_finish", targets, finish, ...forThis },
    ...(finish && hidden.length ? [{ op: "set_finish" as const, targets: hidden, finish: null, ...forThis }] : []),
  ];
  // The model shows what you're choosing before it's saved.
  const offKey = cover ? `${cover.off.join()}|${cover.extra.join()}` : "";
  useEffect(() => {
    if (!choosing || !targets.length) return onShow(null);
    try {
      if (!covering) return onShow(applyOps(design, opsFor(choosing)).finishes ?? {});
      const next = finishExposed(design, parts, choosing, finishTargets(cover?.off ?? [], parts));
      for (const key of finishTargets(cover?.extra ?? [], parts)) next[key] = choosing;
      onShow(next);
    } catch {
      // A part you'd picked can be deleted by someone else while you choose.
      onShow(null);
    }
  }, [choosing, design, targetKey, offKey]);
  useEffect(() => () => onShow(null), []);

  const setSpecies = async (m: Material, id: string) => {
    setError(null);
    const r = await post("/api/ops", { ops: [{ op: "define_material", ...m, species: id }], label: `${m.name} is ${SPECIES[id]?.name ?? id}` });
    if (!r.ok) setError(r.error ?? "That didn't work");
  };

  const q = search.trim().toLowerCase();
  const matches = (c: FinishColour, p: FinishPalette) =>
    !q || c.name.toLowerCase().includes(q) || String(c.number ?? "") === q || p.maker.toLowerCase().includes(q);
  // A palette shown with its maker's photo beside each estimate, which the legend explains.
  const photographed = SHOWN.find((p) => p.photographed_on && p.colours.some((c) => c.swatch && matches(c, p)));
  const schedule = finishSchedule(design, parts);

  if (!design.materials.length) {
    return <div className="empty">Once the design has a material, you can choose its timber and finish here.</div>;
  }

  return (
    <div className="panel-body finish-panel">
      {look === "plain" && (
        <p className="notice small">
          The Plain look doesn't show finishes.{" "}
          <button className="link" onClick={onShowFinished}>
            Show them
          </button>
        </p>
      )}
      {variations}
      <h4>What to finish</h4>
      <div className="target-list" role="radiogroup" aria-label="What a colour goes on">
        {options.map((o) => {
          const k = keyOf(o);
          return (
            <button
              key={k}
              role="radio"
              aria-checked={target !== null && keyOf(target) === k}
              className={`target-option ${target && keyOf(target) === k ? "on" : ""}`}
              data-place={`target:${k === "whole" && everything.length === 1 ? `material:${everything[0]}` : k}`}
              onClick={() => {
                setChosen(k);
                onAim(partsOf(o));
              }}
            >
              {nameOf(o)}
            </button>
          );
        })}
      </div>
      {target?.kind === "parts" && (
        <div className="face-filter">
          <span className="muted small">Faces</span>
          {FACE_ORDER.map((f) => {
            const on = faceFilter.includes(f);
            return (
              <button
                key={f}
                className={`face-chip ${on ? "on" : ""}`}
                aria-pressed={on}
                title={on ? `Leave the ${f} face out` : `Include the ${f} face`}
                onClick={() => onFaceFilter(on ? faceFilter.filter((x) => x !== f) : [...faceFilter, f])}
              >
                {FACE_LABEL[f]}
              </button>
            );
          })}
          {!allFaces && (
            <button className="link small" onClick={() => onFaceFilter([...FACES])}>
              all
            </button>
          )}
        </div>
      )}
      {target?.kind === "parts" && (
        <p className="muted small">
          {allFaces ? "Untick a face to leave it out, such as a back against the wall." : `The colour goes on the ${faceFilter.length ? faceFilter.join(", ") : "no"} face${faceFilter.length === 1 ? "" : "s"}, shown in blue.`}
          {selection.length === 1 && lastFace?.startsWith(`${selection[0]}.`) && (faceFilter.length !== 1 || !lastFace.endsWith(`.${faceFilter[0]}`)) && (
            <>
              {" "}
              <button className="link" onClick={() => onFaceFilter([lastFace.slice(lastFace.lastIndexOf(".") + 1) as Face])}>
                Only the {lastFace.slice(lastFace.lastIndexOf(".") + 1)} face you clicked
              </button>
            </>
          )}
        </p>
      )}
      {covering && !cover && (
        <p className="muted small">What you can see from outside with the doors and drawers shut. Choose a finish, then take off any surfaces you don't want.</p>
      )}
      {cover && (
        <div className="cover-sides" data-place="cover">
          <p className="muted small">Click a surface on the model to take it off, or to put it back. Or take off a whole side:</p>
          <div className="face-filter">
            {FACE_ORDER.map((f) => {
              const all = exposed.filter((k) => facing(k) === f);
              if (!all.length) return null;
              const on = cover.on.some((k) => facing(k) === f);
              return (
                <button
                  key={f}
                  className={`face-chip ${on ? "on" : ""}`}
                  aria-pressed={on}
                  title={on ? `Take off the ${SIDE_LABEL[f].toLowerCase()}` : `Put the ${SIDE_LABEL[f].toLowerCase()} back`}
                  onClick={() => setSurfaces(all, !on)}
                >
                  {SIDE_LABEL[f]}
                </button>
              );
            })}
          </div>
          {(cover.off.length > 0 || cover.extra.length > 0) && (
            <p className="small">
              {cover.off.length > 0 && `${plural(cover.off.length, "surface")} off`}
              {cover.off.length > 0 && cover.extra.length > 0 && ", "}
              {cover.extra.length > 0 && `${plural(cover.extra.length, "hidden surface")} added`}{" "}
              <button className="link" onClick={() => void putCover(cover.finish, [], [], `Put every exposed surface back in ${finishLabel(cover.finish)}`)}>
                start again with every exposed surface
              </button>
            </p>
          )}
        </div>
      )}
      <p className="small">
        Now: {current === "mixed" ? "a mix of finishes" : finishLabel(current ?? undefined)}
        {target?.kind !== "materials" && !covering && current && (
          <>
            {" "}
            <button className="link" onClick={() => void apply(null)} title="Clear these, so they take their part's or material's finish">
              use the part or material finish
            </button>
          </>
        )}
      </p>
      {target?.kind === "materials" && hidden.length > 0 && (
        <p className="muted small">
          {plural(new Set(hidden.map((k) => k.split(/[.#]/)[0])).size, "part")} in it {hidden.length === 1 ? "has" : "have"} a colour of {hidden.length === 1 ? "its" : "their"} own. A colour here replaces {hidden.length === 1 ? "it" : "them"} too, so everything matches.
        </p>
      )}
      {!cover && <div className="row">
        <span className="muted small">Clicking the model picks</span>
        <div className="seg" role="group" aria-label="What a click on the model picks">
          {(
            [
              ["whole", "Whole piece", "A click picks the whole piece. Shift-click picks a part"],
              ["part", "One part", "A click picks the part under it"],
              ["face", "One face", "A click picks just the face under it"],
            ] as const
          ).map(([to, name, title]) => (
            <button key={to} className={clicks === to ? "on" : ""} aria-pressed={clicks === to} data-place={`clicks:${to}`} title={title} onClick={() => onClicks(to)}>
              {name}
            </button>
          ))}
        </div>
      </div>}
      {clicks === "whole" && !cover && offer && parts.some((p) => p.id === offer) && (
        <p className="muted small">
          <button className="link" data-place="only-part" onClick={() => onOffer(offer)}>
            Only {offer}, which you clicked
          </button>
        </p>
      )}
      {clicks === "face" && !cover && <p className="muted small">Click faces to pick them; shift-click adds or removes one. In Box mode, dragging takes every face inside, hidden ones too.</p>}
      {error && <p className="form-error">{error}</p>}
      <div className="row">
        <span className="muted small">Finish with</span>
        <div className="seg" role="group" aria-label="One colour, a fade or two in the grain">
          <button className={shown === "one" ? "on" : ""} aria-pressed={shown === "one"} onClick={() => pickMode("one")} title="The same colour all over">
            One colour
          </button>
          <button className={shown === "fade" ? "on" : ""} aria-pressed={shown === "fade"} onClick={() => pickMode("fade")} title="One colour running into another, or into bare timber">
            A fade
          </button>
          <button className={shown === "grain" ? "on" : ""} aria-pressed={shown === "grain"} onClick={() => pickMode("grain")} title="One colour in the grain lines, and another between them">
            Two in the grain
          </button>
        </div>
      </div>
      {shown === "grain" && (
        <div className="fade-editor" data-place="grain">
          <div className="fade-strip" style={{ background: grainStrip(species.id, grain) }} role="img" aria-label="How the two colours look in the grain" />
          <div className="fade-colours" role="radiogroup" aria-label="Which colour a swatch sets">
            {[grain.lines, grain.between].map((c, i) => (
              <button key={i} role="radio" aria-checked={slot === i} className={`fade-colour ${slot === i ? "on" : ""}`} onClick={() => setSlot(i)}>
                <span className="muted small">{i === 0 ? "In the grain" : "Between"}</span>
                <span>{c === RAW ? "Bare timber" : finishLabel(c)}</span>
              </button>
            ))}
          </div>
          <p className="muted small">
            Pick one, then a colour below. {holds ? `${holds}.` : "How strongly the lines show is an estimate, so try a sample first."}
          </p>
        </div>
      )}
      {shown === "fade" && (
        <div className="fade-editor" data-place="fade">
          <div className="fade-strip" style={{ background: fadeStrip(species.id, fade) }} role="img" aria-label="How the fade looks, from its start to its end" />
          <div className="fade-colours" role="radiogroup" aria-label="Which colour of the fade a swatch sets">
            {fade.colours.map((c, i) => (
              <button key={i} role="radio" aria-checked={slot === i} className={`fade-colour ${slot === i ? "on" : ""}`} onClick={() => setSlot(i)}>
                <span className="muted small">{fade.each ? ORDER[i] : i === 0 ? "From" : i === fade.colours.length - 1 ? "To" : "Through"}</span>
                <span>{c === RAW ? "Bare timber" : finishLabel(c)}</span>
                <span className="fade-reach" style={c === RAW ? undefined : { background: reachStrip(species.id, fade, i) }} />
              </button>
            ))}
          </div>
          <p className="muted small">
            Pick one, then a colour below. Each goes over the one before it.{" "}
            {fade.colours.length < MAX_FADE_COLOURS && (
              <button className="link" onClick={addColour}>
                Add a colour
              </button>
            )}{" "}
            {fade.colours.length > 2 && (
              <button className="link" onClick={removeColour}>
                Take this one out
              </button>
            )}{" "}
            {fade.each && slot < fade.colours.length - 1 && (
              <button className="link" onClick={putOver} title="Put this colour on after the next one, so it lies over it">
                Put it over the next
              </button>
            )}
          </p>
          <div className="fade-way" role="radiogroup" aria-label="Which way the fade runs">
            {TOWARDS.map(([f, name]) => (
              <button key={f} role="radio" aria-checked={fade.towards === f} className={`face-chip ${fade.towards === f ? "on" : ""}`} data-place={`towards:${f}`} onClick={() => editFade({ towards: f })}>
                {name}
              </button>
            ))}
          </div>
          {!covering && <label className="row small">
            <span>Over</span>
            <select value={fade.across} onChange={(e) => editFade({ across: e.target.value as Fade["across"] })}>
              <option value="part">Each part</option>
              <option value="piece">The whole piece</option>
            </select>
          </label>}
          <div className="row">
            <span className="muted small">Colours spread</span>
            <div className="seg" role="group" aria-label="How the colours spread along the fade">
              <button className={fade.each ? "" : "on"} aria-pressed={!fade.each} data-place="spread:even" onClick={() => fade.each && editFade({ ...wasEven.current, each: undefined })} title="One change, shared evenly between the colours">
                Evenly
              </button>
              <button className={fade.each ? "on" : ""} aria-pressed={!!fade.each} data-place="spread:each" onClick={() => !fade.each && spreadEach()} title="Set where each colour starts and ends, how soft it is and how strong">
                Each its own way
              </button>
            </div>
          </div>
          {!fade.each ? (
            <>
              <Setting name="Where it changes" value={fade.at_pct} onMove={(v, moving) => editFade({ at_pct: v }, moving)} />
              <Setting name="How soft" min={softest(fade)} value={fade.soft_pct} onMove={(v, moving) => editFade({ soft_pct: v }, moving)} />
            </>
          ) : reach && fade.colours[slot] !== RAW ? (
            <>
              <Setting name="Starts at" value={reach.from_pct} onMove={(v, moving) => editReach({ from_pct: v }, moving)} />
              <Setting name="Ends at" value={reach.to_pct} onMove={(v, moving) => editReach({ to_pct: v }, moving)} />
              <Setting name="Soft edges" value={reach.soft_pct} onMove={(v, moving) => editReach({ soft_pct: v }, moving)} />
              <Setting name="Strength" value={reach.strength_pct} onMove={(v, moving) => editReach({ strength_pct: v }, moving)} />
            </>
          ) : (
            <p className="muted small">Bare timber shows wherever the other colours don't reach, so it has nothing to set.</p>
          )}
          <p className="muted small">Where colours overlap, the lower one shows through. That's an estimate, so try a sample first.</p>
        </div>
      )}
      <input className="finish-search" placeholder="Search colours by name or number" value={search} onChange={(e) => setSearch(e.target.value)} />
      <h4>Finishes</h4>
      {target && (
        <p className="small" data-place="goes-on">
          Goes on <strong>{covering ? "every exposed surface" : target.kind === "materials" ? (target.key === "whole" ? "the whole piece" : target.label) : nameOf(target).replace("Selected: ", "").replace("Selected faces", "the selected faces")}</strong>
          {cover?.off.length ? ` but ${cover.off.length}` : ""}
          {target.kind === "parts" && !allFaces ? `, ${faceFilter.length ? `${faceFilter.join(", ")} only` : "no faces"}` : ""}
        </p>
      )}
      <p className="muted small swatch-legend">
        {photographed
          ? `Left: on ${species.name}, estimated · Right: ${photographed.maker}'s photo on ${SPECIES[photographed.photographed_on!]?.name}`
          : `On ${species.name}, estimated`}
      </p>
      <div className="swatches">
        {!q && (
          <button className={`swatch ${lit === RAW ? "on" : ""}`} data-place={`swatch:${RAW}`} title="Bare timber, no finish" onClick={() => choose(RAW)}>
            <span className="chip-colour" style={{ background: finishedColour(species.id, RAW) }} />
            <span className="swatch-name">Bare timber</span>
          </button>
        )}
        {SHOWN.flatMap((p) => {
          const photo = p.photographed_on ? SPECIES[p.photographed_on]?.name : undefined;
          return p.colours
            .filter((c) => matches(c, p))
            .map((c) => {
              const id = `${p.id}/${c.id}`;
              const label = finishLabel(id);
              return (
                <button
                  key={id}
                  className={`swatch ${lit === id ? "on" : ""}`}
                  data-place={`swatch:${id}`}
                 
                  title={`${p.maker} ${p.name} ${label}.${c.note ? ` ${c.note}.` : ""} ${photo && c.swatch ? `Left: on ${species.name}, estimated. Right: ${p.maker}'s photo on ${photo}.` : `On ${species.name}, estimated.`}`}
                  onClick={() => choose(id)}
                >
                  <span className="chip-colour">
                    <span style={{ background: finishedColour(species.id, id) }} />
                    {photo && c.swatch && <span style={{ background: c.swatch }} />}
                  </span>
                  <span className="swatch-name">{label}</span>
                </button>
              );
            });
        })}
      </div>
      <p className="muted small">
        {SHOWN.map((p, i) => (
          <span key={p.id}>
            {i > 0 && " "}
            {p.maker} {p.name}:{" "}
            <a href={p.url} target="_blank" rel="noreferrer noopener">
              {p.source.toLowerCase()}
            </a>
            {"."}
          </span>
        ))}{" "}
        Try a sample on an offcut before you commit.
      </p>

      <h4>Timber</h4>
      {design.materials.map((m) => (
        <label key={m.id} className="row small">
          <span>{m.name}</span>
          <select value={speciesOf(m).id} onChange={(e) => void setSpecies(m, e.target.value)}>
            {SPECIES_IDS.map((id) => (
              <option key={id} value={id}>
                {SPECIES[id]!.name}
                {!m.species && speciesOf(m).id === id ? " (assumed)" : ""}
              </option>
            ))}
          </select>
        </label>
      ))}

      <h4>Oil needed</h4>
      {schedule.length ? (
        <table className="small">
          <tbody>
            {schedule.map((u) => (
              <tr key={u.finish}>
                <td>{u.label}</td>
                <td>{u.area_m2} m²</td>
                <td>{`about ${u.litres} L`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted small">Nothing is finished yet.</p>
      )}
      {schedule.map(
        (u) =>
          u.topcoat && (
            <p key={u.finish} className="small" data-place={`topcoat:${u.finish}`}>
              {u.label} needs {u.topcoat} over it on furniture, so the colour doesn't rub off. Ask the maker how to use it.
            </p>
          ),
      )}
      <p className="muted small">
        Counts every finished face at each maker's coverage for two coats ({SHOWN.map((p) => `${p.maker} ${p.m2_per_litre} m² a litre`).join(", ")}). Buy a little extra for end grain, which drinks more.
      </p>
    </div>
  );
}
