// The app: chat on the left, the model in the middle, and the side panel
// on the right with five tabs for the open design: Edit, Finish, Make,
// Check and History. A change Claude suggests is drawn on the model itself.
// While Claude works, the screen follows it through the same tabs and
// controls, until you touch anything. Explode pulls the piece apart, or
// one of its joints, and Open opens its drawers and doors, each with a
// slider over the model.
// On a phone the same pieces rearrange: the model fills the screen, and the
// chat and the tabs share one bottom sheet (PhoneShell and BottomSheet).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cameraRequests, captureRequests, post, refusals, saveInOrder, useServer, viewRequests, type EffectNote, type Refused, type ServerState } from "./api";
import { isLinedUp, lineUpKey, photoCamera, type LiveLineUp } from "./photoCamera";
import { describeWindow, loadImage, toShot, type Shot } from "./screenshot";
import { Passkeys, PasskeysButton } from "./components/Passkeys";
import { ChatPanel } from "./components/ChatPanel";
import { ViewsPanel } from "./components/Panels";
import { PrintWindow } from "./components/PrintWindow";
import { FinishPanel } from "./components/FinishPanel";
import { AllPage, CheckTab, EditTab, HistoryTab, MakeTab, TabBar } from "./components/SidePanel";
import { GhostSwitch } from "./components/GhostSwitch";
import { ChangeLists } from "./components/ChangeLists";
import { DesignMenu } from "./components/DesignMenu";
import { Toolbar, type ToolbarMenu } from "./components/Toolbar";
import type { Lighting } from "./lighting";
import { Viewport, type CameraView, type ExplodeView, type Look, type Frame, type OpenView, type Pin, type PointMode, type ViewportApi } from "./components/Viewport";
import { ExplodeBar } from "./components/ExplodeBar";
import { OpenBar } from "./components/OpenBar";
import { SpacingSlider } from "./components/SpacingSlider";
import { CompareBar, VariationList } from "./components/Variations";
import { NamedVersionList, VersionBar } from "./components/NamedVersions";
import { NOW, useNamedVersions, versionEntries } from "./namedVersions";
import { makeRow } from "./row";
import { awayBoxes } from "./spread";
import { closeUp } from "./autofit";
import { pause } from "./pause";
import { boxesNow, eyeFor, framesThem, helpStays, helpToSee, helpWords, hull, inSight, openedToo, type Help, type Scene } from "./reveal";
import { describeView, DRAWING_PARTS, type DrawingPart, explodeJoint, explodeOffsets, explodePiece, FACES, hardwareOffset, JOINT_LIBRARY, jointSection, openAfter, type Openable, openAmounts, openPoses, sheetSvg, variationsOf, whatOpens, whyNothingOpens, withNeeds, withoutThese, type Box, type Face, type OpenNow, type PhotoCamera, type Stands, type Vec3, type ViewCommand } from "@woodchuck/core";
import { allControls, applyView, blenderUrl, TIPS, toolbarState, WAIT_FOR_CLAUDE, type Mode, type Paper, type PlanView, type ViewState, type Comparing } from "./toolbar";
import { shortcutFor, type Shortcut } from "./shortcuts";
import { isFace, startFinish, type Clicks } from "./select";
import { PreviewDrawer, type Drawer } from "./components/PreviewDrawer";
import { ThemeSwitch } from "./components/ThemeSwitch";
import { NO_SLOTS, openSlot, type Slots } from "./waiting";
import { warmWhenSeen } from "./warm";
import { draftView, ghostShown, hideGhost, livePreview, modelView, previewChange, seeIt, showGhost, type GhostPref, type PreviewResult, type Side } from "./ghost";
import { ALL_SECTIONS, PILL_TAB, readMake, readTab, routeView, tabAfterPick, waitingIn, type MakeView, type Section, type Tab } from "./tabs";
import { boxOf, effectParts } from "./checkFixes";
import { partNamer } from "./names";
import { compose, DEFAULT_PHOTO, PhotoStage, readPhoto, type BlendPictures, type PhotoSettings } from "./components/PhotoStage";
import { BLEND_NEEDS_KEY, blendInputs, pasteBack, withLabel } from "./blend";
import { nextSeen, savedNote, type ClaudeChange, type Seen } from "./signals";
import { useFollow } from "./useFollow";
import { FollowCaption, FollowChip, FollowSwitch } from "./components/Follow";
import { layoutFor, statusPill } from "./phone";
import { EmptyViewNote, WorkingSaid } from "./components/Working";
import { useLayout, usePhoneShell, useUndoneNote } from "./components/PhoneShell";
import { SheetBar, UndoneNote } from "./components/BottomSheet";
import { ChangeNote, NoteSaid, REST_MS, staysAway } from "./components/ChangeNote";
import { isPicked, openHere, type WantedVersion } from "./rowOpen";

/** The box round some others, or null round none. */
const around = (boxes: Box[]): Box | null =>
  boxes.length
    ? {
        min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]!))) as Box["min"],
        max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.max[k]!))) as Box["max"],
      }
    : null;

const NONE_OPEN: ReadonlyMap<string, number> = new Map();

/** Where an error shows: beside the control that caused it. One for a design that isn't open any more shows under the design's name, until you dismiss it or open another. */
type Where = "design" | "history" | "view" | "photo" | "elsewhere";

/**
 * Parts Claude just moved or resized, so they can glow for a few seconds.
 * Only a new change set by Claude on the open design sets it off, and
 * onColours hears when that change set changed colours.
 */
function useClaudeGlow(state: ServerState | null, onColours: (c: ClaudeChange) => void): string[] {
  const seen = useRef<Seen | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [changed, setChanged] = useState<string[]>([]);
  const colours = useRef(onColours);
  colours.current = onColours;
  useEffect(() => {
    if (!state) return;
    const switched = seen.current !== null && seen.current.slug !== state.project.slug;
    const { seen: next, claude, moved } = nextSeen(seen.current, state);
    seen.current = next;
    // Another design, or an undo, takes away a glow that no longer applies.
    if (switched || moved) {
      clearTimeout(timer.current);
      setChanged([]);
    }
    if (!claude) return;
    if (claude.parts.length) {
      clearTimeout(timer.current);
      setChanged(claude.parts);
      timer.current = setTimeout(() => setChanged([]), 6000);
    }
    if (claude.finishes) colours.current(claude);
  }, [state]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return changed;
}

const MIN_PANEL = 260;

function readWidth(key: string, fallback: number): number {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v >= MIN_PANEL ? v : fallback;
  } catch {
    return fallback;
  }
}

/** A side panel's width, dragged by its handle and remembered in this browser. */
function usePanelWidth(key: string, fallback: number) {
  const [width, setWidth] = useState(() => readWidth(key, fallback));
  const set = useCallback(
    (w: number) => {
      const clamped = Math.round(Math.min(Math.max(w, MIN_PANEL), window.innerWidth * 0.5));
      setWidth(clamped);
      try {
        localStorage.setItem(key, String(clamped));
      } catch {
        // Private windows can refuse storage; the width just won't be remembered.
      }
    },
    [key],
  );
  return [width, set] as const;
}

function Splitter({
  onDrag,
  label,
  side,
  onCollapse,
}: {
  onDrag: (clientX: number) => void;
  label: string;
  /** Which sidebar this splitter belongs to, so its button points the right way. */
  side: "left" | "right";
  onCollapse: () => void;
}) {
  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        document.body.classList.add("dragging");
      }}
      onPointerMove={(e) => {
        if ((e.target as HTMLElement).hasPointerCapture(e.pointerId)) onDrag(e.clientX);
      }}
      onPointerUp={(e) => {
        if ((e.target as HTMLElement).hasPointerCapture(e.pointerId)) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        document.body.classList.remove("dragging");
      }}
    >
      <button className="collapse" title={side === "left" ? "Hide the chat" : "Hide the side panels"} aria-label={side === "left" ? "Hide the chat" : "Hide the side panels"} onClick={onCollapse}>
        {side === "left" ? "‹" : "›"}
      </button>
    </div>
  );
}

/** The slim edge a collapsed sidebar leaves, which brings it back. */
function Rail({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button className="rail" title={`Show the ${label.toLowerCase()}`} aria-label={`Show the ${label.toLowerCase()}`} onClick={onOpen}>
      <span>{label}</span>
    </button>
  );
}

/**
 * Whether a sidebar is open, remembered in this browser. startClosed folds
 * it at the start without remembering that, as a portrait tablet does with
 * the chat. A phone's sheet sets it without remembering it either.
 */
function useOpen(key: string, startClosed = false) {
  const [open, setOpen] = useState(() => {
    if (startClosed) return false;
    try {
      return localStorage.getItem(key) !== "closed";
    } catch {
      return true;
    }
  });
  const set = useCallback(
    (v: boolean, remember = true) => {
      setOpen(v);
      if (!remember) return;
      try {
        localStorage.setItem(key, v ? "open" : "closed");
      } catch {
        // Storage can be refused; it just won't be remembered.
      }
    },
    [key],
  );
  return [open, set] as const;
}

/** The layout the window starts in, which sets a portrait tablet's narrower panels and folded chat. */
const startLayout = () => layoutFor(typeof innerWidth === "number" ? innerWidth : 1280);
/** The computer asks for less motion, so nothing turns by itself. */
const lessMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** State that survives a reload of this tab, such as after an update. read makes sense of what was kept, such as a tab from before the five. */
function useKept<T extends string>(key: string, fallback: T, read?: (stored: string | null) => T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = sessionStorage.getItem(key);
      return read ? read(stored) : ((stored as T | null) ?? fallback);
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (v: T | ((old: T) => T)) => {
      setValue((old) => {
        const next = typeof v === "function" ? v(old) : v;
        try {
          sessionStorage.setItem(key, next);
        } catch {
          // Storage can be refused; the setting just won't survive a reload.
        }
        return next;
      });
    },
    [key],
  );
  return [value, set] as const;
}

/** How long after a command from another chat its changes have all begun, and the longest a picture then waits for them to finish. */
const BEGIN_MS = 300;
const FINISH_MS = 5000;

/** How a show is asked for. Another chat's highlight leaves parts that are in sight alone. */
interface ShowAsk {
  /** Leave the camera where it is. */
  hold?: boolean;
  /** Leave the drawers and doors as they are. */
  shut?: boolean;
  /** Do nothing for parts already in sight, where the camera is now. */
  ifHidden?: boolean;
  /** What to frame when nothing hides them, if it's more than the parts themselves, as for a step that moved others too. */
  box?: Box;
}

/** Show me's help while it's on: what it's for, the view it was worked out for, and what it did in words. With nothing to open or see through, it only keeps where the camera was. */
type Helping = Help & { picked: readonly string[]; view: string; words: string | null };
const NO_HELP: Help = { way: null, open: [], parts: [], hardware: [] };

export function App() {
  const { state, connected } = useServer();
  const [selection, setSelection] = useState<string[]>([]);
  const [tab, setTab] = useKept<Tab>("woodchuck.tab", "edit", readTab);
  /** Make's switch: the cut list or the cut layout. */
  const [makeView, setMakeView] = useKept<MakeView>("woodchuck.make", "list", readMake);
  /** The All designs and parts page over the side panel, open at a section or its top. */
  const [allPage, setAllPage] = useState<{ section: Section | null } | null>(null);
  /** How you've left the ghost of the change Claude is waiting on. */
  const [ghostPref, setGhostPref] = useState<GhostPref | null>(null);
  /** A change you're typing in the Edit tab, such as a cut's new end, drawn as a ghost until you make it or put it back. */
  const [draft, setDraft] = useState<PreviewResult | null>(null);
  /** A few parts Show me framed, once per key. */
  const [frame, setFrame] = useState<Frame | null>(null);
  /** What Show me has opened, turned or made see-through, until you move on. */
  const [helping, setHelping] = useState<Helping | null>(null);
  /** The pick as it was last made on the model, by a click, a tap or a box. Any other pick isn't this one. */
  const [modelPick, setModelPick] = useState<string[] | null>(null);
  /** When the last command from another chat will have begun all its moves, so a picture doesn't come before them. */
  const begunAt = useRef(0);
  /** The note that says what Show me did, taken down once that's undone. */
  const helpNote = useRef<string | null>(null);
  /** Show me has shown something since following Claude ended. */
  const shownSince = useRef(false);
  const showRef = useRef<(ids: string[], o: ShowAsk) => string | null>(() => null);
  /** Words for the chat box, such as Check's request to fix a problem, once per n. */
  const [fillReq, setFillReq] = useState<{ text: string; n: number } | null>(null);
  const [view, setView] = useState<CameraView>("iso");
  const [mode, setMode] = useState<Mode>("3d");
  /** The drawing the 2D view shows. */
  const [planView, setPlanView] = useKept<PlanView>("woodchuck.planView", "front");
  /** What's ticked in the Print window, or null while it's closed. */
  const [printing, setPrinting] = useState<DrawingPart[] | null>(null);
  const openPrint = (only: readonly DrawingPart[] = DRAWING_PARTS) => setPrinting([...only]);
  /** The paper for the workshop drawings, kept for next time. */
  const [paper, setPaper] = useKept<Paper>("woodchuck.paper", "A4");
  // The drawings' machining notes, off unless ticked.
  const [drawingNotes, setDrawingNotes] = useKept<"on" | "off">("woodchuck.drawingNotes", "off");
  const notes = drawingNotes === "on";
  const onNotes = (on: boolean) => setDrawingNotes(on ? "on" : "off");
  /** The toolbar menu or the design menu that's open, if any. Only one opens at a time. */
  const [menu, setMenu] = useState<ToolbarMenu | "design">(null);
  /** The Passkeys section, for a browser signed in over the tailnet. */
  const [passkeys, setPasskeys] = useState(false);
  const closePasskeys = useCallback(() => setPasskeys(false), []);
  const [xray, setXray] = useState(false);
  /** Explode is on: the piece, or one joint, pulled apart, with its slider over the model. */
  const [explodeOn, setExplodeOn] = useState(false);
  /** How far apart, from 0 to 1, and whether the last change eases there, as a button does, or jumps, as the slider does. */
  const [explode, setExplode] = useState({ amount: 0, glide: true });
  /** One of the design's joints pulled apart on its own, by id. */
  const [focusJoint, setFocusJoint] = useState<string | null>(null);
  /** Some part is still away from its place, as while the piece glides back together. */
  const [apart, setApart] = useState(false);
  /** Frame the piece apart once its plan is worked out, after Explode or Whole piece. */
  const frameApart = useRef(false);
  /** Frame the piece opened, after Open. */
  const frameOpen = useRef(false);
  /** The drawers and doors that are open, and how far, or null with Open off. */
  const [opened, setOpened] = useState<OpenNow | null>(null);
  /** Whether the last change to them glides, as a button does, or jumps, as the slider does. */
  const [openGlide, setOpenGlide] = useState(true);
  /** What stands side by side: the colour variations, or the named versions. */
  const [compare, setCompare] = useState<Comparing | null>(null);
  /** The space between pieces while its slider moves, until the server has kept it. */
  const [spacingNow, setSpacingNow] = useState<number | null>(null);
  /** The named version clicked in the row, to go back to. */
  const [chosenVersion, setChosenVersion] = useState<string | null>(null);
  const [pointMode, setPointMode] = useState<PointMode>("pick");
  const [pins, setPins] = useState<Pin[]>([]);
  const [look, setLook] = useKept<Look>("woodchuck.look", "plain");
  const [lighting, setLighting] = useKept<Lighting>("woodchuck.lighting", "daylight");
  const [updated, setUpdated] = useState(false);
  const firstBuild = useRef<string | null>(null);
  const [faceMode, setFaceMode] = useState(false);
  /** In the Finish tab, a click on the model means the whole piece rather than the part under it. */
  const [pickWhole, setPickWhole] = useState(true);
  /** The part you last clicked while that's so, for the Finish tab to offer on its own. */
  const [offer, setOffer] = useState<string | null>(null);
  /** Counts those clicks, so each one aims the next colour at the whole piece. */
  const [wholeClicks, setWholeClicks] = useState(0);
  /** The parts the next colour will go on, outlined for a moment. */
  const [aim, setAim] = useState<string[]>([]);
  useEffect(() => {
    if (!aim.length) return;
    const t = setTimeout(() => setAim([]), 1500);
    return () => clearTimeout(t);
  }, [aim]);
  /** The face under your last click, so the Finish tab can offer just that face. */
  const [lastFace, setLastFace] = useState<string | null>(null);
  /** What a click on a surface does while a finish covers the exposed ones. The Finish tab sets it. */
  const tapSurface = useRef<((face: string) => void) | null>(null);
  const [tapping, setTapping] = useState(false);
  /** The finishes the Finish tab is trying on the model, before they're saved. */
  const [trying, setTrying] = useState<{ on: string | undefined; finishes: Record<string, string> } | null>(null);
  const onTapSurface = useCallback((tap: ((face: string) => void) | null) => {
    tapSurface.current = tap;
    setTapping(!!tap);
  }, []);
  /** Which faces of the selected pieces a colour goes on, in the Finish tab. */
  const [faceFilter, setFaceFilter] = useState<Face[]>([...FACES]);
  /** Placing the design in the room photo kept with it. */
  const [photoOn, setPhotoOn] = useKept<"on" | "off">("woodchuck.photoOn", "off");
  const photoFile = useRef<HTMLInputElement>(null);
  const [photoSettings, setPhotoSettingsState] = useState<PhotoSettings>(DEFAULT_PHOTO);
  const [blending, setBlending] = useState(false);
  const [blendResult, setBlendResult] = useState<BlendPictures | null>(null);
  const [faces, setFaces] = useState<string[]>([]);
  /** The drawer beside the model: an older suggested change and a worked example each have a slot, so one never hides the other. */
  const [slots, setSlots] = useState<Slots>(NO_SLOTS);
  // The change Claude is waiting on is drawn on the model. An older one, or a joint, opens in the drawer.
  const live = state ? livePreview(state) : null;
  const liveId = live?.id ?? null;
  const liveRef = useRef(liveId);
  liveRef.current = liveId;
  /** Pulls one of the design's joints apart on the model, set once the design is in. */
  const explodeAtRef = useRef<(id: string) => void>(() => {});
  const openDrawer = useCallback((d: Drawer) => {
    if (d.kind === "example" && d.of) {
      explodeAtRef.current(d.of);
      return;
    }
    if (d.kind === "preview" && d.id === liveRef.current) {
      setGhostPref((p) => showGhost(d.id, p));
      setMode("3d");
      return;
    }
    setSlots((s) => openSlot(s, d));
  }, []);
  const closeSlot = useCallback((kind: Drawer["kind"]) => setSlots((s) => ({ ...s, [kind]: null })), []);
  /** The 3D view fills the screen, with the chat and panels put away. */
  const [full, setFull] = useState(false);
  /** The newest preview and example the window has seen, so only new examples open by themselves, and a new preview puts the drawer away. */
  const seen = useRef<{ slug: string; preview: string | null; example: string | null } | undefined>(undefined);
  const [fitCount, setFitCount] = useState(0);
  /** Another app asked the 3D view to keep turning, at this many degrees a second. Null holds it still. */
  const [orbit, setOrbit] = useState<number | null>(null);
  const viewportApi = useRef<ViewportApi | null>(null);
  const layout = useLayout();
  const phone = layout === "phone";
  const [tablet] = useState(() => startLayout() === "tablet");
  const [leftW, setLeftW] = usePanelWidth("woodchuck.left", tablet ? MIN_PANEL : 360);
  const [rightW, setRightW] = usePanelWidth("woodchuck.right", tablet ? 300 : 380);
  const [leftOpen, setLeftOpen] = useOpen("woodchuck.leftOpen", tablet);
  const [rightOpen, setRightOpen] = useOpen("woodchuck.rightOpen");
  /** The last thing that failed, shown beside the control that did it until that control next works. */
  const [error, setError] = useState<{ where: Where; text: string; open?: string | undefined } | null>(null);
  // Empty words have been said already, as when an edit was for another design.
  const fail = useCallback((where: Where, text: string) => void (text && setError({ where, text })), []);
  const clear = useCallback((where: Where) => setError((e) => (e?.where === where ? null : e)), []);
  useEffect(() => {
    const onRefused = (e: Event) => {
      const { words, open } = (e as CustomEvent<Refused>).detail;
      setError({ where: "elsewhere", text: words, open });
    };
    refusals.addEventListener("refused", onRefused);
    return () => refusals.removeEventListener("refused", onRefused);
  }, []);
  // The note is about the design that was open, so it goes when you open another. It can come before that design is drawn, and then it stays.
  const openSlug = state?.project.slug;
  useEffect(() => setError((e) => (e?.where === "elsewhere" && e.open !== openSlug ? null : e)), [openSlug]);
  /** On a phone, the bottom sheet that holds the chat or the tabs. It follows the same open states and tab as the columns. */
  const shell = usePhoneShell({
    phone,
    ready: state !== null,
    chat: leftOpen,
    panels: rightOpen,
    setChat: setLeftOpen,
    setPanels: setRightOpen,
    tab,
    picked: [...selection, ...faces].join(","),
    page: allPage !== null,
  });
  const undoneNote = useUndoneNote(phone, state);
  /** The note about your last changes that was put away, until there's something new to say. */
  const [noteClosed, setNoteClosed] = useState<EffectNote | null>(null);
  const hasEffect = !!state?.effect;
  useEffect(() => {
    if (!hasEffect) setNoteClosed(null);
  }, [hasEffect]);
  /** What the notes over the model showed as Undo or Redo was clicked. They hold still for a moment, so a second click lands on a button at rest. */
  const [held, setHeld] = useState<{ note: EffectNote | null; undone: string | null } | null>(null);
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Undo or redo while it runs, with the history it started from, so the button shows it's busy until the change lands. */
  const [undoing, setUndoing] = useState<{ which: "undo" | "redo"; from: string } | null>(null);
  /** A short note over the 3D view, such as when something outside it changes the view or a file is saved. */
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const note = useCallback((text: string, ms = 5000) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);
  // When Claude changes colours, a window in the Plain look switches to
  // Finished so you can see them. Only Claude's own new change does this.
  const lookNow = useRef(look);
  lookNow.current = look;
  const changed = useClaudeGlow(state, () => {
    if (lookNow.current !== "plain") return;
    setLook("finished");
    note("Switched to the Finished look to show Claude's colours.");
  });
  // Undo and Redo stay busy until their change reaches this window.
  const historyKey = state ? `${state.project.slug}:${state.history.length}:${state.history.at(-1)?.id ?? 0}:${state.redo}` : "";
  useEffect(() => setUndoing((u) => (u && u.from !== historyKey ? null : u)), [historyKey]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const ghostRef = useRef(ghostPref);
  ghostRef.current = ghostPref;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  /** The view settings now, for commands from outside the window. */
  const explodeNow = explodeOn ? explode.amount : 0;
  const viewNow = useRef<ViewState>({ mode, look, lighting, view, planView, xray, photo: photoOn === "on", full, explode: explodeNow, focusJoint, open: opened, compare });
  viewNow.current = { mode, look, lighting, view, planView, xray, photo: photoOn === "on", full, explode: explodeNow, focusJoint, open: opened, compare };
  /** The keyboard shortcuts, set each render so they act on what's showing now. */
  const onShortcut = useRef<(e: KeyboardEvent) => void>(() => {});
  /** The latest Render, so a request from outside renders what the window shows then. */
  const renderRef = useRef<(() => Promise<void>) | null>(null);
  /** Says what Show me did in the one note, with another chat's own words first. */
  const tellRef = useRef<(did: string | null, line?: string) => void>(() => {});
  /** What the window shows, as pictures and words, for another chat that asks to see it. */
  const shotRef = useRef<(withPhoto: boolean) => Promise<{ images: Shot[]; shows: string }>>(async () => ({ images: [], shows: "The window is still opening." }));
  const takeShotRef = useRef(shotRef.current);
  /** The AI blend as another chat starts it, once the woodworker has said yes there. */
  const blendRef = useRef<(() => Promise<void>) | null>(null);
  /** Sets the room photo's lens or shadow, as its sliders do. */
  const photoRef = useRef<(p: Partial<PhotoSettings>) => void>(() => {});
  /** The Photo view's camera while it's on screen. */
  const lineUp = useRef<LiveLineUp | null>(null);
  const photoCameraRef = useRef<() => Promise<{ slug: string; camera: PhotoCamera | null }>>(async () => ({ slug: "", camera: null }));
  const takePhotoCameraRef = useRef(photoCameraRef.current);
  // Claude drives the screen you'd use: the same tabs, picks and camera you
  // would, until you touch anything.
  const follow = useFollow(state, { selection, faces }, {
    openTab: (t, make, live) => {
      if (live && !full) shell.followMoves();
      setTab(t);
      setAllPage(null);
      if (make) setMakeView(make);
      if (!full) setRightOpen(true);
    },
    ended: (played) => shell.followEnded(played),
    pick: (ids) => {
      setFaces([]);
      setSelection(ids);
    },
    restore: (p) => {
      shownSince.current = false;
      setHelping(null);
      setOpenGlide(true);
      if (!p) return;
      setSelection(p.selection);
      setFaces(p.faces);
    },
    // The camera goes back to where you first had it, unless the same press asked for something else to be shown.
    lookBack: () => !shownSince.current && viewportApi.current?.doneShowing(true),
    frame: (box) => {
      // A step's link and Show me how show the parts as Show me does. Following Claude as it works only frames them.
      if (!follow.isLive() && follow.view?.pick.length) return tellRef.current(showRef.current(follow.view.pick, { box }));
      // The camera stays lined up with a room photo.
      if (!(photoOn === "on" && state?.backdrop)) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
    },
    note,
  });
  /** Claude opened a tab itself while you follow it, so the phone goes back to where its sheet was. */
  const claudeOpens = useRef(() => {});
  claudeOpens.current = () => {
    if (follow.isLive() && !full) shell.followMoves();
  };

  // Another chat can ask to see the window. Each request gets its pictures, or none, so it never waits long.
  useEffect(() => {
    const onCapture = (e: Event) => {
      const { id, withPhoto } = (e as CustomEvent<{ id: string; withPhoto: boolean }>).detail;
      void shotRef
        .current(withPhoto)
        .catch(() => ({ images: [], shows: "The window couldn't make its picture." }))
        .then((shot) => post("/api/screenshot/answer", { id, ...shot }));
    };
    captureRequests.addEventListener("capture", onCapture);
    return () => captureRequests.removeEventListener("capture", onCapture);
  }, []);
  // It can ask for the camera of the room photo too, for its Blender file. A window with none to give says so at once.
  useEffect(() => {
    const onCamera = (e: Event) => {
      void photoCameraRef
        .current()
        .catch(() => null)
        .then((found) => post("/api/photo-camera/answer", { id: (e as CustomEvent<string>).detail, ...found }));
    };
    cameraRequests.addEventListener("camera", onCamera);
    return () => cameraRequests.removeEventListener("camera", onCamera);
  }, []);
  /** View commands that came before the design did, played in order once it's in. */
  const earlyViews = useRef<ViewCommand[]>([]);
  /** The design the window has taken in, once its fresh start has run. */
  const takenIn = useRef<string | null>(null);
  /** What opens on the piece picked in the row, and whether that's one of the others. */
  const openablesRef = useRef<Openable[]>([]);
  const asideRef = useRef(false);
  /** A named version asked for from outside, and what to open on it, until the row has it. */
  const wantVersion = useRef<WantedVersion | null>(null);
  const [asked, setAsked] = useState(0);
  const takeView = useRef<(v: ViewCommand) => void>(() => {});
  // Another chat, such as Crossband, can change what this window shows.
  useEffect(() => {
    const apply = (v: ViewCommand) => {
      begunAt.current = Date.now() + BEGIN_MS;
      // The caller's name starts the line, so it takes a capital, as "another app" does here.
      const who = v.from ? v.from.charAt(0).toUpperCase() + v.from.slice(1) : "Another chat";
      // The same settings the toolbar's controls change, so each command shows on its control.
      const opens = v.open === undefined || !stateRef.current ? [] : whatOpens(stateRef.current.derived);
      const hasPhoto = !!stateRef.current?.backdrop;
      const plain = applyView(viewNow.current, v, hasPhoto, opens);
      // Opening with no version named is for the piece as it is, so a version you'd picked in the row gives way to it.
      const version = v.version ?? (asideRef.current && v.open !== undefined && plain.state.compare === "versions" ? "now" : null);
      const { state: next, effects } = version ? applyView(viewNow.current, { ...v, open: undefined, openParts: undefined }, hasPhoto, opens) : plain;
      if (version) {
        wantVersion.current = { version, open: v.open, openParts: v.openParts };
        setAsked((n) => n + 1);
      }
      setMode(next.mode);
      setXray(next.xray);
      if (v.photo !== undefined || next.photo !== viewNow.current.photo) setPhotoOn(next.photo ? "on" : "off");
      setLook(next.look);
      setLighting(next.lighting);
      setView(next.view);
      setPlanView(next.planView);
      // A joint opens as its card's button opens it. Back together, the joint it showed lets go once every part is home.
      if (effects.focus) explodeAtRef.current(effects.focus);
      if (v.explode !== undefined || v.focusJoint !== undefined || (v.photo && stateRef.current?.backdrop)) {
        const on = next.explode > 0;
        setExplodeOn(on);
        setExplode({ amount: next.explode, glide: true });
        if (on && !effects.focus) {
          setFocusJoint(next.focusJoint);
          if (!next.focusJoint) frameApart.current = true;
          // A suggested change shows the piece together, so it's put away, as Hide does.
          const waiting = liveRef.current;
          if (waiting) setGhostPref((p) => hideGhost(waiting, p));
        }
      }
      // Opened as the bar's own controls open them. It's either opened or pulled apart, so one puts the other away.
      if (next.open !== viewNow.current.open) {
        setOpened(next.open);
        setOpenGlide(true);
      }
      if (v.open !== undefined && next.open) {
        setExplodeOn(false);
        setExplode({ amount: 0, glide: true });
        const waiting = liveRef.current;
        if (waiting) setGhostPref((p) => hideGhost(waiting, p));
      }
      if (v.open && next.open) frameOpen.current = true;
      if (v.compare || v.compareVersions) {
        setExplodeOn(false);
        setExplode({ amount: 0, glide: true });
        const waiting = liveRef.current;
        if (waiting) setGhostPref((p) => hideGhost(waiting, p));
      }
      setCompare(next.compare);
      if (effects.refit) setFitCount((n) => n + 1);
      setFull(next.full);
      // An orbit keeps going until it's stopped. A room photo holds the
      // camera to its line-up, and a computer set to reduce motion keeps
      // the model still.
      let still: string | null = null;
      if (effects.orbit === "stop") setOrbit(null);
      else if (effects.orbit !== null) {
        if (next.photo && stateRef.current?.backdrop) still = "the model stays still in the room photo, so it keeps its line-up.";
        else if (lessMotion()) still = "this computer is set to reduce motion, so the model stays still.";
        else setOrbit(effects.orbit);
      }
      // The waiting change shows on the model, a joint in the drawer, picked parts open Edit, and a tab opens with its panel.
      const routed = routeView(effects, { liveId: liveRef.current, pref: ghostRef.current, tab: tabRef.current });
      if (routed.select) {
        setFaceMode(false);
        setFaces([]);
        setSelection(routed.select);
        if (v.reveal === false) {
          viewportApi.current?.doneShowing(true);
          setHelping(null);
        }
      }
      if (routed.tab) {
        setTab(routed.tab);
        setAllPage(null);
      }
      if (routed.panel) setRightOpen(true);
      // A tab another chat opens stays open on a phone. One Claude opens in its own turn, as for Print, is part of following it, so the phone goes back after.
      if (routed.tab || routed.panel) {
        if (!(v.from === "Claude" && stateRef.current?.busy)) shell.followForget();
        else claudeOpens.current();
      }
      if (v.changeNote) setNoteClosed(stateRef.current?.effect ?? null);
      if (effects.print) setPrinting(effects.print === "close" ? null : [...effects.print]);
      if (routed.ghost) setGhostPref(routed.ghost);
      if (routed.drawer === "close") setSlots(NO_SLOTS);
      else if (routed.drawer) {
        const { joint } = routed.drawer;
        setSlots((s) => openSlot(s, { kind: "example", joint }));
      }
      // Turning, zooming and rendering wait for the view above to be in place.
      const nudge = effects.nudge;
      if (nudge) void pause(150).then(() => viewportApi.current?.nudge(nudge.turn, nudge.zoom));
      if (effects.render) setTimeout(() => void renderRef.current?.(), 900);
      if (v.photoLens !== undefined || v.photoShadow !== undefined) {
        photoRef.current({ ...(v.photoLens !== undefined ? { fov: v.photoLens } : {}), ...(v.photoShadow !== undefined ? { shadow: v.photoShadow } : {}) });
      }
      // The blend waits for the photo to show, as a render does.
      // It was for the design open now, so it's dropped if another opens first.
      const forSlug = stateRef.current?.project.slug;
      if (v.blend) setTimeout(() => stateRef.current?.project.slug === forSlug && void blendRef.current?.(), 900);
      const line =
        still && !routed.note
          ? `${who} asked for the model to keep turning, but ${still}`
          : routed.note
            ? `${who}: ${routed.note}`
            : v.note
              ? `${who}: ${v.note}`
              : `${who} changed the view: ${describeView(v, (id) => (v.version ? openablesRef.current : opens).find((i) => i.id === id)?.label ?? id.replaceAll("_", " "))}.`;
      // So does showing what's picked, and one note says both. A command that sets the camera or what's open itself keeps them as it asked.
      const wanted = routed.select;
      if (wanted?.length && v.reveal !== false && next.mode === "3d") {
        const hold = !!(v.view || v.fit || v.turn || v.zoom || v.orbit === "start");
        void pause(200).then(() => {
          tellRef.current(showRef.current(wanted, { hold, shut: v.open !== undefined, ifHidden: true }), line);
          begunAt.current = Math.max(begunAt.current, Date.now() + 100);
        });
      } else note(line);
    };
    takeView.current = apply;
    // A command can come in just as the window opens, before the design has drawn.
    const onView = (e: Event) => {
      const v = (e as CustomEvent<ViewCommand>).detail;
      if (takenIn.current && takenIn.current === stateRef.current?.project.slug) apply(v);
      else earlyViews.current.push(v);
    };
    viewRequests.addEventListener("view", onView);
    return () => viewRequests.removeEventListener("view", onView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // The plan views and the room photo hold the camera still, so an orbit stops for them.
  const photoUp = photoOn === "on" && !!state?.backdrop;
  useEffect(() => {
    if (mode === "2d" || photoUp) setOrbit(null);
  }, [mode, photoUp]);

  // A preview in the drawer that's applied, such as from Crossband, closes
  // in this window too. Reopening an old one with "See it again" still
  // works: only a change of answer closes it. It comes after the colours
  // note, so its own note wins when both happen.
  const shownPreview = useRef<{ id: string; status: string } | null>(null);
  const previewId = slots.preview;
  useEffect(() => {
    if (!state || !previewId) {
      shownPreview.current = null;
      return;
    }
    const item = state.chat.find((c) => c.kind === "preview" && c.id === previewId);
    const status = item?.kind === "preview" ? item.status : "gone";
    const before = shownPreview.current;
    shownPreview.current = { id: previewId, status };
    if (!before || before.id !== previewId || before.status === status) return;
    closeSlot("preview");
    note(status === "applied" ? "The preview was applied." : status === "failed" ? "The preview couldn't be applied." : "The preview was turned down.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, previewId]);

  // The ghost of the waiting change goes when it's answered, here or
  // anywhere else, and the window says how it was answered.
  const answering = useRef<string | null>(null);
  useEffect(() => {
    if (!state) return;
    if (liveId) {
      answering.current = liveId;
      return;
    }
    const id = answering.current;
    if (!id) return;
    const item = state.chat.find((c) => c.kind === "preview" && c.id === id);
    // While Claude works on the answer, the change is still proposed.
    if (item?.kind === "preview" && item.status === "proposed") return;
    answering.current = null;
    if (item?.kind !== "preview") return;
    note(
      item.status === "applied"
        ? "The suggested change was applied."
        : item.status === "failed"
          ? "The suggested change couldn't be applied."
          : "The suggested change was turned down, so nothing changed.",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, liveId]);

  // The waiting change, worked out against the design as it is now, and what the model draws for it.
  const opsKey = live ? JSON.stringify(live.ops) : "";
  const preview = useMemo(
    () => (live && state ? previewChange(state, live.ops) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveId, opsKey, state?.design, state?.derived, state?.report],
  );
  const shown = ghostShown(liveId, ghostPref);
  const fits = preview && !("error" in preview) ? preview : null;
  const names = useMemo(() => partNamer(state?.derived.parts ?? []), [state?.derived.parts]);
  // A change you're typing takes the model's ghost while you type it.
  const drawn = useMemo(
    () => (state ? (draft ? draftView(state, draft, names) : modelView(state, fits, shown?.side ?? null, names)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state?.design, state?.derived, fits, shown?.side, names, draft],
  );
  const variations = useMemo(() => (state ? variationsOf(state.design) : []), [state?.design]);
  const variation = variations.find((v) => v.on)?.name ?? null;
  // The other colour variations, beside the one you're on. The plan views, the room photo and a suggested change show it alone, and they come back after.
  const alongside = mode === "3d" && !photoUp && !drawn?.ghost;
  const rowOn = compare === "colours" && variations.length > 1 && alongside;
  // Held steady, as every message from the server brings a new list.
  const milestonesKey = JSON.stringify(state?.milestones ?? []);
  const milestones = useMemo(() => JSON.parse(milestonesKey) as ServerState["milestones"], [milestonesKey]);
  const versionsOn = compare === "versions" && milestones.length > 0 && alongside;
  const past = useNamedVersions(state?.project.slug, milestones, versionsOn);
  const versionRow = useMemo(
    () => (versionsOn && state && (past.loaded.size || !past.loading) ? versionEntries(milestones, past.loaded, state, state.milestone_now) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [versionsOn, past, milestones, state?.design, state?.derived, state?.milestone_now],
  );
  const spacing = spacingNow ?? state?.spacing_mm ?? null;
  /** The slider is moving, or its last move is still being saved, so an older save coming back doesn't move the row. */
  const spacingBusy = useRef({ moving: false, saving: 0 });
  useEffect(() => {
    const { moving, saving } = spacingBusy.current;
    setSpacingNow((mm) => (mm === state?.spacing_mm || (!moving && !saving) ? null : mm));
  }, [state?.spacing_mm]);
  useEffect(() => {
    spacingBusy.current.moving = false;
    setSpacingNow(null);
  }, [state?.project.slug]);
  const row = useMemo(() => {
    if (!state) return null;
    if (versionRow) return makeRow(`${state.project.slug}:versions:${versionRow.map((e) => e.key).join("/")}`, versionRow, NOW, spacing);
    if (!rowOn || !variation) return null;
    const { parts, joints, hardware } = state.derived;
    return makeRow(
      `${state.project.slug}:${variations.map((v) => v.name).join("/")}`,
      variations.map((v) => ({ key: v.name, name: v.name, parts, joints, hardware, design: { materials: state.design.materials, finishes: v.finishes } })),
      variation,
      spacing,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowOn, versionRow, state?.design, state?.derived, spacing]);
  // What opens, and how far open each one should be. A drawer or a door the design loses drops out, and the rest stay open.
  // With a named version picked in the row, they're that one's.
  const aside = (versionRow && chosenVersion && row?.others.find((o) => o.key === chosenVersion)) || null;
  asideRef.current = !!aside;
  const opening = aside ?? drawn;
  const mainOpenables = useMemo(() => (aside && drawn ? whatOpens(drawn) : []), [aside, drawn]);
  const openables = useMemo(() => (opening ? whatOpens(opening) : []), [opening]);
  openablesRef.current = openables;
  const nothingOpens = useMemo(() => (opening && !openables.length ? whyNothingOpens(opening) : null), [opening, openables]);
  // The plan views, the room photo and a suggested change show the piece closed, and it opens again after them.
  const openOn = !!opened && !!openables.length && mode === "3d" && !photoUp && !drawn?.ghost;
  const openGoal = useMemo(() => (openOn ? openAmounts(openables, opened!.ids, opened!.amount) : new Map<string, number>()), [openOn, openables, opened]);
  const openedOn = useRef("");
  useEffect(() => {
    // The plan views, the photo and a suggested change leave it all as it was, to come back to.
    if (!alongside) return;
    const on = aside?.key ?? "";
    const nowName = versionRow?.find((e) => e.key === NOW)?.name ?? null;
    const want = wantVersion.current && versionRow && isPicked(wantVersion.current, aside?.name ?? null, nowName) ? wantVersion.current : null;
    const next = openHere(openables, opened, openedOn.current !== on, want);
    openedOn.current = on;
    if (want) {
      wantVersion.current = null;
      setOpenGlide(true);
    }
    if (next !== opened) setOpened(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, openables, drawn, aside?.key, versionRow, asked, alongside]);
  // The row comes into view as it's made, or as it gets longer or shorter, from where you're looking.
  const rowKey = row ? `${state!.project.slug}:${compare}:${row.others.length}:${state!.spacing_mm}` : "";
  // Put away for a drawing or a suggestion, it comes back as you left it.
  const framedRow = useRef("");
  useEffect(() => {
    if (!compare) framedRow.current = "";
    if (!compare || !row || !drawn || framedRow.current === rowKey) return;
    framedRow.current = rowKey;
    const box = around([...drawn.parts.filter((p) => !p.broken).map((p) => p.nominal), ...row.others.map((o) => o.box)]);
    if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, rowKey]);
  const alone = variations.length < 2;
  const unnamed = milestones.length === 0;
  useEffect(() => {
    setCompare((c) => ((c === "colours" && alone) || (c === "versions" && unnamed) ? null : c));
  }, [alone, unnamed]);
  const lastChange = state?.history.at(-1)?.id;
  useEffect(() => setChosenVersion(null), [compare, state?.project.slug, lastChange]);
  useEffect(() => {
    if (compare !== "versions") return void (wantVersion.current = null);
    const want = wantVersion.current?.version;
    const e = want && versionRow?.find((x) => (want === "now" ? x.key === NOW : x.name === want));
    if (e) setChosenVersion(e.key === NOW ? null : e.key);
    // One with nothing to open on it is done with, and so is one that couldn't be fetched.
    if (want && (e ? wantVersion.current!.open === undefined || !e.parts.length : versionsOn && !past.loading)) wantVersion.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, versionRow, asked, past.loading]);
  /** Picks a named version in the row by hand, which counts over one asked for and still on its way. */
  const chooseVersion = (key: string) => {
    wantVersion.current = null;
    setChosenVersion(key);
  };
  // A change to the variations is on its way until the design comes back with it.
  const variationKey = JSON.stringify([state?.project.slug, variation, variations.map((v) => v.name)]);
  const [varying, setVarying] = useState<string | null>(null);
  useEffect(() => setVarying(null), [variationKey]);
  // Open frames the piece with everything out, from where you're looking.
  useEffect(() => {
    if (!frameOpen.current || !opened || !drawn) return;
    frameOpen.current = false;
    // The row holds still, so the others stay in view.
    if (row) return;
    const live = drawn.parts.filter((p) => !p.broken);
    const box = around([...live.map((p) => p.nominal), ...awayBoxes(live, openPoses(openables, openAmounts(openables, opened.ids, 1)).parts)]);
    if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
  }, [opened, openables, drawn]);
  // The way the piece, or one joint, comes apart, worked out while it's apart or going back together.
  const exploding = explodeOn || apart;
  const piecePlan = useMemo(
    () => (drawn && exploding && !focusJoint ? explodePiece(drawn.parts, drawn.joints, drawn.hardware) : null),
    [drawn, exploding, focusJoint],
  );
  const jointPlan = useMemo(() => (drawn && focusJoint ? explodeJoint(drawn.parts, drawn.joints, focusJoint) : null), [drawn, focusJoint]);
  // Once it's back together with Explode off, the joint it showed lets go. A joint that's gone does too.
  useEffect(() => {
    if (focusJoint && ((!explodeOn && !apart) || (drawn && !jointPlan))) setFocusJoint(null);
  }, [focusJoint, explodeOn, apart, drawn, jointPlan]);
  // Its section goes with it.
  useEffect(() => {
    if (!focusJoint) setSlots((s) => (s.section ? { ...s, section: null } : s));
  }, [focusJoint]);
  // Explode and Whole piece frame the piece apart, from where you're looking.
  useEffect(() => {
    if (!frameApart.current || !piecePlan || !drawn) return;
    frameApart.current = false;
    const off = explodeOffsets(piecePlan, 1);
    const boxes = drawn.parts.filter((p) => !p.broken).flatMap((p) => {
      const o = off.get(p.id) ?? [0, 0, 0];
      return [p.nominal, { min: p.nominal.min.map((v, k) => v + o[k]!) as Box["min"], max: p.nominal.max.map((v, k) => v + o[k]!) as Box["max"] }];
    });
    const box = around(boxes);
    if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
  }, [piecePlan, drawn]);

  // Show me's help lasts while what it showed stays picked and you leave the view's own settings alone.
  const viewSig = JSON.stringify([state?.project.slug, opened, explodeOn && explode.amount, focusJoint, xray, compare, aside?.key, !!drawn?.ghost, photoUp]);
  const stays =
    helping && state
      ? helpStays(helping, {
          picked: selection.length ? selection : [...new Set(faces.map((f) => f.slice(0, f.lastIndexOf("."))))],
          onModel: selection.length ? modelPick === selection : modelPick === faces,
          view: viewSig,
          parts: new Set(state.derived.parts.map((p) => p.id)),
        })
      : null;
  const help = stays?.keep ? helping : null;
  useEffect(() => {
    if (helping && stays?.keep && stays.picked !== helping.picked) setHelping({ ...helping, picked: stays.picked });
    if (helping && stays && !stays.keep) {
      viewportApi.current?.doneShowing(stays.back, follow.chip !== null);
      setHelping(null);
      setOpenGlide(true);
    }
    if (!help) setToast((t) => (t !== null && t === helpNote.current ? null : t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helping, help, selection, faces]);

  useEffect(() => {
    if (!state) return;
    const ids = new Set(state.derived.parts.map((p) => p.id));
    setSelection((s) => s.filter((id) => ids.has(id)));
    setFaces((f) => f.filter((key) => ids.has(key.slice(0, key.lastIndexOf(".")))));
  }, [state]);

  const slug = state?.project.slug;
  useEffect(() => {
    if (!slug) return;
    try {
      setPhotoSettingsState({ ...DEFAULT_PHOTO, ...(JSON.parse(localStorage.getItem(`woodchuck.photo.${slug}`) ?? "{}") as Partial<PhotoSettings>) });
    } catch {
      setPhotoSettingsState(DEFAULT_PHOTO);
    }
  }, [slug]);
  const setPhotoSettings = (p: PhotoSettings) => {
    setPhotoSettingsState(p);
    try {
      localStorage.setItem(`woodchuck.photo.${slug}`, JSON.stringify(p));
    } catch {
      // Storage refused: the lens and shadow just won't be remembered.
    }
  };
  photoRef.current = (p) => setPhotoSettings({ ...photoSettings, ...p });
  useEffect(() => {
    setPins([]);
    setSlots(NO_SLOTS);
    setGhostPref(null);
    setFrame(null);
    setHelping(null);
    setExplodeOn(false);
    setExplode({ amount: 0, glide: false });
    setFocusJoint(null);
    setOpened(null);
    setCompare(null);
    setOffer(null);
    setAim([]);
    answering.current = null;
    takenIn.current = slug ?? null;
  }, [slug]);
  // Commands that came before the design play once it's in, after the fresh start above.
  useEffect(() => {
    if (takenIn.current && earlyViews.current.length) for (const v of earlyViews.current.splice(0)) takeView.current(v);
  }, [state]);

  // Open the drawer when Claude shows a new joint example, but not for ones
  // already in the chat when the app loads. A new preview is drawn on the
  // model, and it puts the drawer away so the ghost shows clear of it.
  useEffect(() => {
    if (!state) return;
    const preview = [...state.chat].reverse().find((c) => c.kind === "preview");
    const example = [...state.chat].reverse().find((c) => c.kind === "example");
    const now = { slug: state.project.slug, preview: preview?.id ?? null, example: example?.id ?? null };
    const before = seen.current;
    seen.current = now;
    // A design you've just opened shows as it is, with no drawer opening by itself.
    if (before === undefined || before.slug !== now.slug) return;
    if (example?.kind === "example" && now.example !== before.example) {
      if (example.of) explodeAtRef.current(example.of);
      else setSlots((s) => openSlot(s, { kind: "example", joint: example.joint, ...(example.note ? { note: example.note } : {}), ...(example.stopped ? { stopped: true as const } : {}) }));
    }
    if (preview?.kind === "preview" && now.preview !== before.preview && preview.status === "proposed") {
      setSlots(NO_SLOTS);
      setGhostPref(null);
    }
  }, [state]);

  // A window that opens or comes back into view warms Claude's prompt cache, if it's gone cold.
  useEffect(() => warmWhenSeen(document, () => void post("/api/warm", { from: "window" }).catch(() => undefined)), []);

  // After an update the server serves a new build. Reload onto it when
  // nothing would be lost: no unsent message, and Claude isn't replying.
  // Otherwise say so, and reload as soon as it's safe.
  useEffect(() => {
    if (!state) return;
    if (firstBuild.current === null) {
      firstBuild.current = state.build;
      return;
    }
    if (state.build === firstBuild.current) return;
    const draft = document.querySelector<HTMLTextAreaElement>(".chat textarea")?.value.trim();
    if (!draft && !state.busy) location.reload();
    else setUpdated(true);
  }, [state]);

  // Leaving the browser's full screen, with Esc or otherwise, puts the panels back.
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Esc puts the tool back to Select and leaves full screen. The other keys are the toolbar's shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPointMode("pick");
        setFull(false);
        setAllPage(null);
        return;
      }
      onShortcut.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!state) {
    return <div className="loading">{connected ? "Loading…" : "Connecting to the Woodchuck server on this computer…"}</div>;
  }

  // You select either parts or faces, never both, so it's clear what a finish goes on.
  // Picking parts opens Edit, from the model, the cut list or anywhere else,
  // except that picking them while you try colours keeps you in Finish.
  const select = (ids: string[], opts: { stay?: boolean } = {}) => {
    setSelection(ids);
    if (ids.length) {
      setFaces([]);
      // Picking parts by name, by box or with shift means those parts.
      setPickWhole(false);
      if (!opts.stay) {
        setTab((t) => tabAfterPick(t));
        setAllPage(null);
      }
    } else {
      setFaceFilter([...FACES]);
    }
  };
  const selectFaces = (keys: string[]) => {
    setFaces(keys);
    if (keys.length) {
      setSelection([]);
      setTab("finish");
    }
  };
  // Switching between whole pieces and single faces keeps what you'd picked:
  // pieces become their faces, so a shift-click can take one away, and
  // faces become their pieces.
  const switchFaceMode = (on: boolean) => {
    if (on === faceMode) return;
    setFaceMode(on);
    if (on) {
      setFaces(selection.flatMap((id) => faceFilter.map((f) => `${id}.${f}`)));
      setSelection([]);
    } else {
      setSelection([...new Set(faces.map((f) => f.slice(0, f.lastIndexOf("."))))]);
      setFaces([]);
    }
    setFaceFilter([...FACES]);
  };
  // Parts picked any other way, such as by Claude, are what a colour goes on.
  const clicks: Clicks = faceMode ? "face" : pickWhole && !selection.length && !faces.length ? "whole" : "part";
  const setClicks = (to: Clicks) => {
    switchFaceMode(to === "face");
    setPickWhole(to !== "part");
    if (to === "whole") pickAll(null);
  };
  /** Aims the next colour at the whole piece. */
  const pickAll = (clicked: string | null) => {
    setSelection([]);
    setFaces([]);
    setFaceFilter([...FACES]);
    setOffer(clicked);
    setWholeClicks((n) => n + 1);
    setAim(drawn!.parts.map((p) => p.id));
  };
  /** Opens a tab by hand. The Finish tab opens ready for the whole piece. */
  const openTab = (t: Tab) => {
    if (t === "finish" && tab !== "finish" && !faceMode) {
      const from = startFinish(selection);
      setPickWhole(from.clicks === "whole");
      setSelection(from.selection);
      if (!from.selection.length) setFaceFilter([...FACES]);
      setOffer(from.offer);
    }
    setTab(t);
    setAllPage(null);
  };
  // In the Finish tab, the faces a colour will land on show in blue.
  const marks =
    tab === "finish" && selection.length && faceFilter.length < FACES.length ? selection.flatMap((id) => faceFilter.map((f) => `${id}.${f}`)) : [];
  // Full screen uses the browser's own where it's allowed, and fills the
  // window either way.
  const toggleFull = () => {
    if (full) {
      setFull(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    } else {
      setFull(true);
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };
  const backdropUrl = state.backdrop ? `/api/references/${state.backdrop}` : null;
  // The photo stays behind the 3D view under the 2D view, so coming back is instant.
  const photoShown = photoOn === "on" && !!backdropUrl;
  const inPhoto = photoShown && mode === "3d";
  /** Waits for the camera and every part to get where they're going, so a picture never catches them part way. */
  const settled = async () => {
    const end = Date.now() + FINISH_MS;
    while (Date.now() < Math.min(end, begunAt.current)) await pause(50);
    while (viewNow.current.mode === "3d" && viewportApi.current?.moving() && Date.now() < end) {
      // A tab in the background draws no frames of its own.
      if (document.hidden) viewportApi.current.finish();
      await pause(50);
    }
  };
  // Waiting for things to settle leaves time for another design to open, and a picture is only for the one it was asked of.
  const sameDesign = () => stateRef.current?.project.slug === state.project.slug;
  const saveRender = async () => {
    // In the plan views, the picture is the drawings.
    if (mode === "2d") {
      const file = `${state.design.name} (plan views).png`;
      const a = document.createElement("a");
      a.href = `/api/plans.png${xray ? "?xray=1" : ""}`;
      a.download = file;
      a.click();
      clear("view");
      note(savedNote("the plan views", file));
      return;
    }
    await settled();
    if (!sameDesign()) return note("Another design opened first, so no picture was saved.");
    const url = viewportApi.current?.snapshot();
    if (!url) return fail("view", "Couldn't make the picture. Try Render again once the model has drawn.");
    const a = document.createElement("a");
    // In a photo, the model goes over the photo at the photo's own size.
    a.href = inPhoto ? await compose(backdropUrl!, url) : url;
    a.download = `${state.design.name} (${inPhoto ? "in your photo" : look === "finished" ? lighting : "plain"}).png`;
    a.click();
    clear("view");
    note(savedNote("a picture of this view", a.download));
  };
  /** The camera of the photo the piece is lined up with, on screen or put away, and the design it's for. */
  const photoCameraNow = async () => {
    const { slug, photo } = { slug: state.project.slug, photo: state.backdrop };
    const img = photo ? await loadImage(`/api/references/${photo}`).catch(() => null) : null;
    return { slug, camera: photo && img ? photoCamera({ slug, photo, lens: photoSettings.fov, live: lineUp.current, size: { width: img.naturalWidth, height: img.naturalHeight } }) : null };
  };
  takePhotoCameraRef.current = photoCameraNow;
  // A camera on its way somewhere gets there first, as for a picture.
  photoCameraRef.current = async () => {
    if (photoShown) await settled();
    return takePhotoCameraRef.current();
  };
  // The piece for Blender, as it's drawn: with another version picked in the row, this is still the design itself, shut.
  const saveBlender = async () => {
    const { slug: of, camera } = await photoCameraRef.current();
    if (of !== state.project.slug) return note("Another design opened first, so no Blender file was saved.");
    // Fetched first, so it never says it saved a file that couldn't be made.
    const r = await fetch(blenderUrl(state.project.slug, openOn && !aside ? opened : null, camera)).catch(() => null);
    if (!r?.ok) return fail("view", ((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't make the Blender file. Try again in a moment.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = `${state.project.slug}.glb`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    clear("view");
    const saved = savedNote("the piece for Blender", a.download);
    if (camera) note(`${saved} Its camera matches your photo, which isn't in the file. In Blender, set the resolution to ${camera.width_px} × ${camera.height_px}.`, 12_000);
    else if (state.backdrop) note(`${saved} To have a camera that matches your photo, line the piece up in Photo first.`, 9_000);
    else note(saved);
  };
  // The AI blend: OpenAI relights the placed piece so it matches the room.
  // Without a key it can't run, so it says so before asking you to pay.
  const runBlend = async (asked = false) => {
    if (!backdropUrl) return;
    if (!state.has_openai_key) return fail("photo", BLEND_NEEDS_KEY);
    // Started from another chat, the woodworker has said yes there already.
    if (!asked && !confirm("Send this picture to OpenAI to blend the light? Your room photo goes to OpenAI, and each blend costs money.")) return;
    await settled();
    if (!sameDesign()) return note("Another design opened first, so nothing was sent to blend.");
    const model = viewportApi.current?.snapshot();
    if (!model) return fail("photo", "Couldn't make the picture to blend. Try again once the model has drawn.");
    setBlending(true);
    setBlendResult(null);
    try {
      const before = await compose(backdropUrl, model);
      const { fit, image, mask } = await blendInputs(backdropUrl, model);
      const r = await post("/api/blend", { slug: state.project.slug, image, mask, size: fit.size });
      if (!r.ok || !r.url) return fail("photo", r.error ?? "The AI blend didn't work");
      const after = await pasteBack(backdropUrl, model, r.url, fit);
      // The copy to save carries the label, and the one on screen has a live label over it.
      setBlendResult({ before, after, labelled: await withLabel(after, "blend") });
      clear("photo");
    } catch (e) {
      fail("photo", `The AI blend didn't work: ${(e as Error).message}`);
    } finally {
      setBlending(false);
    }
  };
  renderRef.current = saveRender;
  // What another chat sees: the 3D view from your own angle, or the plan view's drawing, and a joint's section when it's open.
  const takeShot = async (withPhoto: boolean) => {
    const images: Shot[] = [];
    if (mode === "2d") {
      const img = document.querySelector<HTMLImageElement>(".plan-view img");
      if (img?.complete && img.naturalWidth) {
        const shot = toShot(img, img.naturalWidth, img.naturalHeight);
        if (shot) images.push(shot);
      }
    } else if (inPhoto && withPhoto) {
      const model = viewportApi.current?.snapshot();
      if (model) {
        const both = await loadImage(await compose(backdropUrl!, model));
        const shot = toShot(both, both.naturalWidth, both.naturalHeight);
        if (shot) images.push(shot);
      }
    } else {
      const shot = viewportApi.current?.capture();
      if (shot) images.push(shot);
    }
    const section = mode === "3d" && slots.section ? jointSection(state.derived, slots.section) : null;
    if (section) {
      const img = await loadImage(sheetSvg({ kind: "part", title: section.title, paper: "A4", width_mm: section.width_mm, height_mm: section.height_mm, scale: null, marks: section.marks, dims: section.dims }));
      // At four pixels a millimetre, its sizes read clearly.
      const shot = toShot(img, section.width_mm * 4, section.height_mm * 4);
      if (shot) images.push(shot);
    }
    const shows = describeWindow({
      design: state.design.name,
      mode,
      view,
      planView,
      look: inPhoto ? "finished" : look,
      seeThrough: xray,
      free: look === "finished" && !inPhoto && !xray && state.stands === "free",
      explode: explodeOn ? explode.amount : null,
      open: openOn ? { names: openables.filter((i) => opened!.ids.includes(i.id)).map((i) => i.label), amount: opened!.amount } : null,
      row: !row
        ? null
        : versionRow
          ? { what: "versions", names: versionRow.filter((e) => e.key === NOW || row.others.some((o) => o.key === e.key)).map((e) => e.name), on: row.name, picked: aside?.name ?? null, gap_mm: row.gap }
          : { what: "colours", names: variations.map((v) => v.name), on: row.name, picked: null, gap_mm: row.gap },
      joint: focusJoint,
      section: section ? slots.section : null,
      picked: selection,
      helped: help?.words ?? null,
      inPhoto,
      withPhoto: inPhoto && withPhoto,
    });
    return { images, shows };
  };
  takeShotRef.current = takeShot;
  // Anything still moving finishes first, and then the window is asked as it is by then.
  shotRef.current = async (withPhoto) => {
    await settled();
    return takeShotRef.current(withPhoto);
  };
  blendRef.current = () => runBlend(true);
  // A photo comes from the view bar's Photo button or the photo bar's Change photo, and an error shows beside whichever you used.
  const loadPhoto = async (f: File, where: Where) => {
    try {
      const r = await post("/api/backdrop", { slug: state.project.slug, ...(await readPhoto(f)) });
      if (!r.ok) return fail(where, r.error ?? "Couldn't keep that photo");
      clear(where);
      setPhotoOn("on");
      setMode("3d");
    } catch {
      fail(where, "That photo couldn't be read. Try a JPEG, PNG or WebP.");
    }
  };
  const pill = statusPill(state.report, state, state.derived.parts.length === 0, phone);
  /** Says how a request went, beside the control that sent it. */
  const say = (where: Where, r: { ok: boolean; error?: string }) => (r.ok ? clear(where) : fail(where, r.error ?? "That didn't work"));
  const errorAt = (where: Where) =>
    error?.where === where ? (
      <div className={`error-note at-${where}`} role="alert">
        <span>{error.text}</span>
        <button className="link" title="Dismiss" aria-label="Dismiss" onClick={() => setError(null)}>
          ×
        </button>
      </div>
    ) : null;
  const undoRedo = async (which: "undo" | "redo", named?: number | null) => {
    setHeld({ note: effect, undone: undoneUp ? undoneNote.undone : null });
    clearTimeout(resting.current);
    resting.current = setTimeout(() => setHeld(null), REST_MS);
    setUndoing({ which, from: historyKey });
    // If nothing comes back, such as when another window undid it first, the button frees itself.
    setTimeout(() => setUndoing(null), 10_000);
    // It names the change it means, so a second click before the first lands can't undo or redo another.
    const change = named ?? (which === "undo" ? state.history.at(-1)?.id : state.undone?.at(-1)?.id);
    const r = await post(`/api/${which}`, change === undefined ? {} : { change });
    if (!r.ok) setUndoing(null);
    say("history", r);
  };
  // While the server is away, nothing here can save, so every control
  // pauses under a bar that says so, and comes back with the connection.
  const offline = !connected;
  // On an empty design the view controls that act on a part wait for one.
  const empty = state.derived.parts.length === 0;

  const ghostOn = !!drawn?.ghost;
  const tools = toolbarState(viewNow.current, { stands: state.stands, pointMode, hasPhoto: !!backdropUrl, linedUp: !!state.backdrop && isLinedUp(lineUpKey(state.project.slug, state.backdrop), lineUp.current), empty, ghost: ghostOn, exploded: explodeOn, nothingOpens, nothingToCompare: {
      colours: alone ? "Add a colour variation in the Finish tab first." : null,
      versions: unnamed ? "Name a version in the History tab first." : null,
    },
  });
  const controls = allControls(tools);
  /** Runs a control's action only when the control could: a shortcut never does what a disabled button can't. */
  const can = (id: string) => controls.get(id)?.disabled === false;
  const chooseCamera = (v: CameraView) => {
    setView(v);
    setOrbit(null);
    // Choosing the view you're on brings it back square, after a turn.
    setFitCount((n) => n + 1);
  };
  const toggleSeeThrough = () => {
    if (!xray) setCompare(null);
    setXray(!xray);
  };
  /** Stands the variations or the named versions side by side. */
  const showRow = (what: Comparing) => {
    setExplodeOn(false);
    setExplode({ amount: 0, glide: true });
    setXray(false);
    setMode("3d");
    if (photoOn === "on") setPhotoOn("off");
    setLook("finished");
    setCompare(what);
  };
  const toggleCompare = (what: Comparing) => {
    if (compare !== what || !alongside) return showRow(what);
    setCompare(null);
    const box = wholeBox();
    if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
  };
  /** Keeps where the piece stands with the design, so its pictures and other windows match. */
  const keepStands = async (stands: Stands) =>
    say("view", await post("/api/stands", { slug: state.project.slug, stands }).catch(() => ({ ok: false, error: "Woodchuck didn't answer, so the piece stays where it is" })));
  /** Keeps the space between pieces with the design, so its pictures and other windows have it too. */
  const keepSpacing = async (mm: number | "usual") => {
    const busy = spacingBusy.current;
    busy.moving = false;
    busy.saving++;
    if (mm === "usual") setSpacingNow(null);
    const r = await post("/api/spacing", { slug: state.project.slug, spacing_mm: mm }).catch(() => ({ ok: false, error: "Woodchuck didn't answer, so the space wasn't kept" }));
    busy.saving--;
    say("view", r);
    const settle = () => {
      if (!busy.moving && !busy.saving) setSpacingNow(null);
    };
    // The server's own word for it follows in a moment. Until then the row stays where you left it.
    if (r.ok) setTimeout(settle, 800);
    else settle();
  };
  const spacer = row ? (
    <SpacingSlider
      key={state.project.slug}
      gap={row.gap}
      chosen={state.spacing_mm !== null}
      onMove={(mm) => {
        spacingBusy.current.moving = true;
        setSpacingNow(mm);
      }}
      onKeep={(mm) => void keepSpacing(mm)}
    />
  ) : null;
  const vary = async (op: Record<string, unknown>, label: string) => {
    if (varying) return false;
    setVarying(variationKey);
    // If nothing comes back, the controls free themselves.
    setTimeout(() => setVarying((v) => (v === variationKey ? null : v)), 10_000);
    const r = await saveInOrder([{ op: "set_variation", ...op }], label);
    if (!r.ok) setVarying(null);
    say("view", r);
    return r.ok;
  };
  const renameVariation = (from: string, to: string) => void vary({ action: "rename", variation: from, name: to }, `Rename the colours "${from}" to "${to}"`);
  const pickVariation = (name: string) => void vary({ action: "pick", variation: name }, `Switch to the colours "${name}"`);
  const addVariation = async () => {
    if (await vary({ action: "add" }, "Add a colour variation")) showRow("colours");
  };
  // The plan views, the room photo and a suggested change show the piece together.
  const canExplode = mode === "3d" && !inPhoto && !ghostOn && !empty;
  /** The whole of the piece, together, for framing it again. */
  const wholeBox = (): Box | null => boxOf(state.derived.parts, state.derived.parts.filter((p) => !p.broken).map((p) => p.id));
  const toggleExplode = () => {
    if (explodeOn) {
      setExplodeOn(false);
      setExplode({ amount: 0, glide: true });
      const box = wholeBox();
      if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
      return;
    }
    setFocusJoint(null);
    putAway();
    setCompare(null);
    setExplodeOn(true);
    setExplode({ amount: 1, glide: true });
    frameApart.current = true;
  };
  const putAway = () => {
    setOpened(null);
    setOpenGlide(true);
  };
  /** Opens every drawer and door, or closes them all and puts the bar away. */
  const toggleOpen = () => {
    if (opened) {
      putAway();
      const box = row ? null : wholeBox();
      if (box) setFrame((f) => ({ box, key: (f?.key ?? 0) + 1 }));
      return;
    }
    setExplodeOn(false);
    setExplode({ amount: 0, glide: true });
    setOpened(openAfter(openables, null, 1));
    setOpenGlide(true);
    frameOpen.current = true;
  };
  /** Opens or closes one, with whatever has to open or close with it. With the slider all the way back, opening one brings it out. */
  const toggleOne = (id: string) => {
    if (!opened) return;
    const ids = opened.ids.includes(id) ? withoutThese(openables, opened.ids, [id]) : withNeeds(openables, [...opened.ids, id]);
    setOpened({ amount: opened.amount || 1, ids });
    setOpenGlide(true);
  };
  /** Pulls one joint apart on its own and frames it, as the Edit tab's joint cards ask. */
  const explodeAt = (id: string) => {
    const plan = explodeJoint(state.derived.parts, state.derived.joints, id);
    if (!plan) return;
    setMode("3d");
    if (photoOn === "on") setPhotoOn("off");
    if (live && shown) setGhostPref((p) => hideGhost(live.id, p));
    setFocusJoint(id);
    putAway();
    setCompare(null);
    setExplodeOn(true);
    setExplode({ amount: 1, glide: true });
    setFrame((f) => ({ box: plan.focus, key: (f?.key ?? 0) + 1 }));
    // Its section and sizes slide out beside it.
    setSlots((s) => openSlot(s, { kind: "joint", id }));
  };
  explodeAtRef.current = explodeAt;
  const wholePiece = () => {
    setFocusJoint(null);
    setExplode({ amount: 1, glide: true });
    frameApart.current = true;
  };
  /** A part's name, with its id when other parts share the name, such as the four legs of a table. */
  const named = (id: string) => {
    const n = names(id);
    return state.derived.parts.filter((p) => names(p.id) === n).length > 1 ? `${n} (${id})` : n;
  };
  const plan = jointPlan ?? piecePlan;
  const explodeView: ExplodeView | null = plan
    ? {
        plan,
        amount: explodeOn && canExplode ? explode.amount : 0,
        glide: explode.glide || !canExplode || !explodeOn,
        joint: jointPlan ? { id: jointPlan.joint, host: jointPlan.host, guest: jointPlan.guest } : null,
      }
    : null;
  const openView: OpenView = { items: openables, goal: openGoal, glide: openGlide || !openOn };
  // The piece as it is shuts while one of the others is picked. Show me can open more of it than you have.
  const mine: OpenView = aside ? { items: mainOpenables, goal: NONE_OPEN, glide: true } : openView;
  const mainOpen: OpenView = help?.open.length ? { ...mine, goal: openedToo(mine.items, mine.goal, help.open) } : mine;
  const choosePhoto = () => (backdropUrl ? setPhotoOn(inPhoto ? "off" : "on") : photoFile.current?.click());
  // In the photo, the 3D view shows it; from the 2D view, Photo brings the 3D view back.
  const onPhoto = () => {
    if (mode === "2d" && backdropUrl) {
      setMode("3d");
      setPhotoOn("on");
    } else choosePhoto();
  };
  const focusChat = () => {
    if (full) toggleFull();
    setLeftOpen(true);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".chat textarea")?.focus());
  };
  // Check's fixes: the request goes in the chat box, and Show me picks and frames the parts in the 3D view.
  const askClaude = (text: string) => {
    if (full) toggleFull();
    setLeftOpen(true);
    setFillReq((f) => ({ text, n: (f?.n ?? 0) + 1 }));
  };
  const showMe = (ids: string[]) => {
    select(ids, { stay: true });
    setMode("3d");
    tell(show(ids, {}));
  };
  /** Frames picked parts, and if something hides them, turns the view, opens a drawer or a door, or makes what's in front see-through. It says what it did, if that shows. */
  const show = (ids: string[], o: ShowAsk): string | null => {
    const api = viewportApi.current;
    if (!api || !drawn) return null;
    const offsets = plan && explodeView!.amount > 0 ? explodeOffsets(plan, explodeView!.amount) : null;
    const slid = (move_mm: Vec3 | undefined) => (move_mm ? { move_mm } : null);
    const scene: Scene = {
      parts: drawn.parts.filter((p) => !p.broken),
      hardware: drawn.hardware,
      beside: row?.others.map((x) => x.box) ?? [],
      items: mine.items,
      goal: mine.goal,
      canOpen: !o.shut && !explodeOn && !ghostOn && !photoShown,
      ...(offsets ? { apart: { part: (id) => slid(offsets.get(id)), hardware: (id) => slid(hardwareOffset(drawn.hardware.find((h) => h.id === id)!.connects, offsets)) } } : {}),
      clear: (id) => xray || (!!jointPlan && id !== jointPlan.host && id !== jointPlan.guest),
    };
    const these = new Set(ids);
    // The camera stays lined up with a room photo.
    const hold = !!o.hold || photoShown;
    const at = api.looking(hold);
    const whole = hull([...scene.parts.map((p) => p.nominal), ...scene.beside!]);
    const out = (b: Box) => {
      const p = api.project(b.min.map((v, k) => (v + b.max[k]!) / 2) as Vec3);
      const canvas = document.querySelector(".canvas-wrap canvas");
      return p.behind || p.x < 0 || p.y < 0 || p.x > (canvas?.clientWidth ?? Infinity) || p.y > (canvas?.clientHeight ?? Infinity);
    };
    const framed = framesThem({ hold, onlyIfHidden: !!o.ifHidden, count: these.size, inSight: () => inSight(scene, ids, at.eye), offScreen: () => boxesNow(scene, these).some(out) });
    // In sight, and only wanted in sight, they're left as they are.
    if (!framed && !hold) return null;
    const found = xray
      ? null
      : helpToSee(scene, ids, hold ? { way: at.way, eye: () => at.eye, hold: true } : { way: at.way, eye: (way, box) => eyeFor(way, closeUp(box, whole), at) });
    const boxes = boxesNow(scene, these, found?.open);
    if (framed && boxes.length) {
      // The camera is ours while it shows them, so an orbit stops, and it's kept to give back.
      setOrbit(null);
      setFrame((f) => ({ box: found ? hull(boxes) : (o.box ?? hull(boxes)), key: (f?.key ?? 0) + 1, lend: true, from: found?.way ?? at.way }));
    }
    const words =
      found &&
      helpWords(
        found.open.map((id) => mine.items.find((i) => i.id === id)!.label),
        [...found.parts.map(named), ...found.hardware.map((id) => drawn.hardware.find((h) => h.id === id)!.name)],
      );
    shownSince.current = true;
    setHelping(found || framed ? { ...(found ?? NO_HELP), picked: ids, view: viewSig, words } : null);
    setOpenGlide(true);
    return words && `${words} to show ${ids.length > 1 ? "them" : "it"}.`;
  };
  /** Says what Show me did, after what another chat said, as one note. It's taken down once the help ends. */
  const tell = (did: string | null, line?: string) => {
    const was = helpNote.current;
    helpNote.current = did && (line ? `${line} Woodchuck ${did}` : did.charAt(0).toUpperCase() + did.slice(1));
    const text = helpNote.current ?? line;
    if (text) note(text);
    else setToast((t) => (t === was ? null : t));
  };
  tellRef.current = tell;
  showRef.current = show;
  // On a phone the note and the one that says what was undone share the top of the model, so only one shows: this one, unless the other has the Redo.
  const effect = held ? held.note : state.effect && !(noteClosed && staysAway(noteClosed, state.effect)) ? state.effect : null;
  const undoneSaid = held ? held.undone : undoneNote.undone;
  const undoneUp = phone && !!undoneSaid && !(effect && effect.redo !== null);
  const effectShows = effect ? effectParts(effect.problems, state.design, state.derived.parts) : [];
  // The ghost of the waiting change: See it flips the model, and the switch over the model picks a side.
  const see = (id: string) => {
    if (id !== liveId) return openDrawer({ kind: "preview", id });
    setGhostPref((p) => seeIt(id, p));
    setMode("3d");
  };
  const ghostSide = (side: Side) => liveId && setGhostPref((p) => showGhost(liveId, p, side));
  const openPage = (section?: Section) => {
    setRightOpen(true);
    if (full) toggleFull();
    const waiting = waitingIn(state);
    setAllPage({ section: section ?? ALL_SECTIONS.find((sec) => waiting[sec.id] > 0)?.id ?? null });
  };
  const runShortcut = (sc: Shortcut) => {
    switch (sc.do) {
      case "undo":
      case "redo":
        if (sc.do === "undo" ? state.history.length && !state.busy && !undoing : state.redo && !state.busy && !undoing) void undoRedo(sc.do);
        return;
      case "fit":
        if (can("fit")) setFitCount((n) => n + 1);
        return;
      case "see-through":
        if (can("see-through")) toggleSeeThrough();
        return;
      case "explode":
        if (can("explode")) toggleExplode();
        return;
      case "open":
        if (can("open")) toggleOpen();
        return;
      case "camera":
        if (can(`camera.${sc.view}`)) chooseCamera(sc.view);
        return;
      case "tool":
        if (can(`tool.${sc.tool}`)) setPointMode(sc.tool);
        return;
      case "chat":
        focusChat();
        return;
    }
  };
  onShortcut.current = (e) => {
    if (offline) return;
    const sc = shortcutFor(e, e.target as HTMLElement | null);
    if (!sc) return;
    e.preventDefault();
    setMenu(null);
    runShortcut(sc);
  };

  return (
    <div
      className={`app${full ? " full" : ""}${offline ? " offline" : ""}${phone ? ` ${shell.className}` : ""}`}
      style={{
        gridTemplateColumns: full
          ? "minmax(0, 1fr)"
          : `${leftOpen ? `${leftW}px 6px` : "22px"} minmax(0, 1fr) ${rightOpen ? `6px ${rightW}px` : "22px"}`,
      }}
    >
      {offline && (
        <div className="offline-bar" role="status">
          <strong>Reconnecting to Woodchuck on this computer…</strong> Edits are paused until it's back. Everything up to now is saved.
        </div>
      )}
      <header className="topbar" inert={offline}>
        <span className="brand">Woodchuck</span>
        {!phone && <PasskeysButton open={passkeys} onOpen={setPasskeys} />}
        <span className="topbar-group design-group">
          <DesignMenu
            state={state}
            open={menu === "design"}
            onOpen={(o) => setMenu(o ? "design" : null)}
            onResult={(r) => say("design", r)}
            onSwitched={() => setSelection([])}
            onShowAll={openPage}
            onSaved={note}
            extra={
              phone ? (
                <>
                  <PasskeysButton
                    open={passkeys}
                    onOpen={(o) => {
                      setMenu(null);
                      setPasskeys(o);
                    }}
                  />
                  <FollowSwitch on={follow.enabled} onChange={follow.setEnabled} />
                  <ThemeSwitch />
                </>
              ) : null
            }
          />
          {errorAt("design")}
          {!full && errorAt("elsewhere")}
        </span>
        <span className="spacer" />
        {updated && (
          <span className="notice small">
            Woodchuck has been updated.{" "}
            <button className="link" onClick={() => location.reload()}>
              Reload
            </button>{" "}
            to use it.
          </span>
        )}
        <span className="topbar-group">
          <button
            className={`undo-button${undoing?.which === "undo" ? " working-button" : ""}`}
            disabled={!state.history.length || state.busy || !!undoing}
            aria-busy={undoing?.which === "undo"}
            aria-keyshortcuts="Meta+Z"
            onClick={() => void undoRedo("undo")}
            title={state.busy ? WAIT_FOR_CLAUDE : TIPS.undo}
          >
            {undoing?.which === "undo" ? "Undoing…" : "Undo"}
          </button>
          <button
            className={`redo-button${undoing?.which === "redo" ? " working-button" : ""}`}
            disabled={!state.redo || state.busy || !!undoing}
            aria-busy={undoing?.which === "redo"}
            aria-keyshortcuts="Shift+Meta+Z"
            onClick={() => void undoRedo("redo")}
            title={state.busy ? WAIT_FOR_CLAUDE : TIPS.redo}
          >
            {undoing?.which === "redo" ? "Redoing…" : "Redo"}
          </button>
          {errorAt("history")}
        </span>
        <button
          className={`status ${pill.tone}`}
          title="Open the Check tab"
          onClick={() => {
            setTab(PILL_TAB);
            setAllPage(null);
            setRightOpen(true);
            if (full) toggleFull();
          }}
        >
          {pill.words}
        </button>
        {!phone && <FollowSwitch on={follow.enabled} onChange={follow.setEnabled} />}
        {!phone && <ThemeSwitch />}
      </header>
      <Passkeys open={passkeys} onClose={closePasskeys} />
      {!leftOpen && <Rail label="Chat" onOpen={() => setLeftOpen(true)} />}
      <aside className="left" hidden={!leftOpen && !phone} inert={offline}>
        {phone && <SheetBar shell={shell} />}
        {undoneUp && (
          <UndoneNote undone={undoneSaid} resting={!!held} canRedo={!!state.redo && !state.busy && !undoing} onRedo={() => void undoRedo("redo")} onDismiss={undoneNote.dismiss} />
        )}
        <ChatPanel
          state={state}
          offline={offline}
          selection={[...selection, ...faces]}
          onSelect={(ids) => {
            select(ids.filter((s) => !isFace(s)));
            setFaces(ids.filter(isFace));
          }}
          pins={pins}
          onPins={setPins}
          captureView={() => {
            const shot = mode === "3d" ? viewportApi.current?.capture() : null;
            return shot ? { ...shot, ...(help ? { opened: help.open, through: [...help.parts, ...help.hardware] } : {}) } : null;
          }}
          onOpen={openDrawer}
          onSee={see}
          seeing={shown?.side === "after" ? shown.id : null}
          previewDetail={
            preview && "error" in preview ? (
              <p className="form-error small">This no longer fits the design as it is now: {preview.error}</p>
            ) : fits ? (
              <ChangeLists result={fits} removed={fits.removed.map(names)} compact />
            ) : null
          }
          fill={fillReq}
          onShowHow={follow.replay}
          onStep={follow.showStep}
          placeOf={follow.placeOf}
          compact={phone}
        />
      </aside>
      {leftOpen && <Splitter label="Resize the chat panel" side="left" onDrag={(x) => setLeftW(x)} onCollapse={() => setLeftOpen(false)} />}
      <main className="centre" inert={offline}>
        <WorkingSaid stage={state.busy ? (state.working?.stage ?? null) : null} />
        <Toolbar
          compact={layout !== "desktop"}
          state={tools}
          menu={menu === "design" ? null : menu}
          onMenu={setMenu}
          onTool={setPointMode}
          onCamera={chooseCamera}
          onFit={() => setFitCount((n) => n + 1)}
          onSeeThrough={toggleSeeThrough}
          onExplode={toggleExplode}
          onOpen={toggleOpen}
          onLook={setLook}
          onLighting={setLighting}
          onStands={(stands) => void keepStands(stands)}
          onMode={setMode}
          onCompare={toggleCompare}
          onRender={() => void saveRender()}
          onPhoto={onPhoto}
          onFull={toggleFull}
          onPrint={() => openPrint()}
          onBlender={() => void saveBlender()}
        />
        <input
          ref={photoFile}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadPhoto(f, "view");
            e.target.value = "";
          }}
        />
        {errorAt("view")}
        <NoteSaid note={undoneUp ? null : effect} />
        {effect && !undoneUp && (
          <ChangeNote
            note={effect}
            canShow={effectShows.length > 0}
            canStep={!state.busy && !undoing}
            resting={!!held}
            onShow={() => {
              if (!phone) return showMe(effectShows);
              // The sheet covers most of a phone's model, so it goes down first, and the parts are framed in the room that leaves.
              setLeftOpen(false);
              setRightOpen(false);
              setTimeout(() => showMe(effectShows), 400);
            }}
            onStep={() => void (effect.undo !== null ? undoRedo("undo", effect.undo) : undoRedo("redo", effect.redo))}
            onClose={() => setNoteClosed(effect)}
          />
        )}
        {full && errorAt("elsewhere")}
        <div className={`stage${slots.section ? " beside-joint" : ""}`}>
          <FollowChip mode={follow.chip} onStop={follow.stop} />
          {toast && (
            <div className="toast" role="status">
              {toast}
            </div>
          )}
          {/* The 3D view stays put under the 2D view, so coming back to it is instant. */}
          <div className="canvas-wrap" inert={mode === "2d"} aria-hidden={mode === "2d" || undefined}>
            {(() => {
              const viewport = (
                <Viewport
                  parts={drawn!.parts}
                  joints={drawn!.joints}
                  hardware={drawn!.hardware}
                  ghost={drawn!.ghost}
                  through={help}
                  outline={drawn!.outline}
                  frame={frame}
                  following={follow.chip !== null}
                  selection={selection}
                  highlight={changed}
                  aim={aim}
                  view={view}
                  xray={xray}
                  fitKey={String(fitCount)}
                  autoFit
                  designKey={state.project.slug}
                  paused={mode === "2d"}
                  orbit={orbit}
                  onOrbitEnd={() => setOrbit(null)}
                  explode={explodeView}
                  open={mainOpen}
                  onApart={setApart}
                  row={row}
                  rowPick={aside ? { key: aside.key, open: openView } : null}
                  onPickRow={versionRow ? chooseVersion : pickVariation}
                  mode={pointMode}
                  pins={pins}
                  apiRef={viewportApi}
                  onSelect={(ids) => {
                    setModelPick(ids);
                    select(ids);
                  }}
                  design={trying && trying.on === drawn!.design.variation && !drawn!.ghost ? { ...drawn!.design, finishes: trying.finishes } : drawn!.design}
                  look={look}
                  lighting={lighting}
                  stands={state.stands}
                  faceMode={faceMode && (pointMode === "pick" || pointMode === "box")}
                  faces={faces}
                  onFaces={(keys) => {
                    setModelPick(keys);
                    selectFaces(keys);
                  }}
                  onClickFace={setLastFace}
                  onPickAll={tab === "finish" && clicks === "whole" && pointMode === "pick" ? pickAll : undefined}
                  onTapFace={tapping && pointMode === "pick" ? (key) => tapSurface.current?.(key) : undefined}
                  marks={marks}
                  onPin={(p) => setPins((all) => [...all, { ...p, n: Math.max(0, ...all.map((x) => x.n)) + 1 }])}
                  photo={photoShown ? { ...photoSettings, memoryKey: lineUpKey(state.project.slug, state.backdrop!), live: lineUp } : null}
                />
              );
              return photoShown ? (
                // Another design's photo, or a new one, starts afresh at its own line-up, and not where the last one's camera was.
                <PhotoStage
                  key={backdropUrl!}
                  url={backdropUrl!}
                  settings={photoSettings}
                  onSettings={setPhotoSettings}
                  onChange={(f) => void loadPhoto(f, "photo")}
                  onRemove={async () => {
                    const r = await post("/api/backdrop/clear");
                    say("photo", r);
                    if (r.ok) setPhotoOn("off");
                  }}
                  onDone={() => setPhotoOn("off")}
                  busy={state.busy}
                  onBlend={() => void runBlend()}
                  canBlend={state.has_openai_key}
                  error={errorAt("photo")}
                  onSaved={note}
                  blending={blending}
                  blendResult={blendResult}
                  onCloseBlend={() => setBlendResult(null)}
                  name={state.design.name}
                >
                  {viewport}
                </PhotoStage>
              ) : (
                viewport
              );
            })()}
            {empty && state.busy && <EmptyViewNote working={offline ? null : state.working} />}
          </div>
          {explodeOn && canExplode && (
            <ExplodeBar
              amount={explode.amount}
              stages={piecePlan?.stages ?? 1}
              joint={
                jointPlan
                  ? {
                      title: `${JOINT_LIBRARY[state.derived.joints.find((j) => j.id === jointPlan.joint)?.type ?? "butt"].name}: ${named(jointPlan.guest)} into ${named(jointPlan.host)}`,
                      passes: jointPlan.passes.map(named),
                      mover: named(jointPlan.moves[0]?.parts[0] ?? jointPlan.guest),
                    }
                  : null
              }
              locked={(piecePlan?.locked ?? []).map((set) => set.map(named))}
              onAmount={(amount) => setExplode({ amount, glide: false })}
              {...(focusJoint && slots.section !== focusJoint ? { onSection: () => setSlots((s) => openSlot(s, { kind: "joint", id: focusJoint })) } : {})}
              onWholePiece={wholePiece}
              onClose={toggleExplode}
            />
          )}
          <div className="bars">
            {openOn && (
              <OpenBar
                of={row ? (aside?.name ?? row.name) : null}
                items={openables.map((i) => ({ id: i.id, label: i.label, open: opened!.ids.includes(i.id), needs: i.needs.map((n) => openables.find((o) => o.id === n)?.label ?? n) }))}
                amount={opened!.amount}
                onToggle={toggleOne}
                onAmount={(amount) => {
                  setOpened({ ...opened!, amount });
                  setOpenGlide(false);
                }}
                onClose={toggleOpen}
              />
            )}
            {row && !versionRow && <CompareBar key={`colours:${state.project.slug}`} busy={!!varying} names={variations.map((v) => v.name)} on={variation} onPick={pickVariation} onAdd={() => void addVariation()} onRename={renameVariation} onClose={() => toggleCompare("colours")}>{spacer}</CompareBar>}
            {versionsOn && (
              <VersionBar
                key={`versions:${state.project.slug}`}
                entries={versionRow ?? []}
                on={NOW}
                chosen={chosenVersion}
                loading={past.loading}
                failed={past.failed}
                busy={state.busy}
                named={milestones.find((m) => m.sha === state.milestone_now)?.name ?? null}
                onChoose={chooseVersion}
                onError={(e) => fail("view", e)}
                onClose={() => toggleCompare("versions")}
              >
                {spacer}
              </VersionBar>
            )}
          </div>
          {live && mode === "3d" && !draft && (
            <GhostSwitch
              title={live.title}
              side={shown?.side ?? "now"}
              hidden={!shown}
              error={preview && "error" in preview ? preview.error : null}
              words={drawn?.ghost?.marks.map((m) => m.words).slice(0, 2) ?? []}
              finishNote={!!fits?.aboutFinish && look === "plain" && !inPhoto}
              onSide={ghostSide}
              onHide={() => setGhostPref((p) => hideGhost(live.id, p))}
              onShow={() => setGhostPref((p) => showGhost(live.id, p))}
              onFinished={() => setLook("finished")}
            />
          )}
          {mode === "2d" && (
            <ViewsPanel
              version={state.history.length * 1000 + state.redo}
              xray={xray}
              view={planView}
              onView={setPlanView}
              onPrint={() => openPrint()}
              empty={empty}
            />
          )}
          {/* The drawer sits under the toolbar, so the toolbar stays whole while it's open. */}
          {slots.example && (
            <PreviewDrawer
              state={state}
              drawer={{ kind: "example", ...slots.example }}
              onClose={() => closeSlot("example")}
              onOpen={openDrawer}
              look={look}
              lighting={lighting}
              paired={!!slots.preview}
            />
          )}
          {slots.section && (
            <PreviewDrawer
              state={state}
              drawer={{ kind: "joint", id: slots.section }}
              onClose={() => setSlots((s) => ({ ...s, section: null }))}
              onOpen={openDrawer}
              look={look}
              lighting={lighting}
              paired={!!slots.preview}
            />
          )}
          {slots.preview && (
            <PreviewDrawer
              state={state}
              drawer={{ kind: "preview", id: slots.preview }}
              onClose={() => closeSlot("preview")}
              onOpen={openDrawer}
              look={look}
              lighting={lighting}
              paired={!!slots.example || !!slots.section}
            />
          )}
        </div>
      </main>
      {rightOpen && <Splitter label="Resize the side panel" side="right" onDrag={(x) => setRightW(window.innerWidth - x)} onCollapse={() => setRightOpen(false)} />}
      <aside className="right" hidden={!rightOpen} inert={offline}>
        <TabBar
          tab={tab}
          onTab={openTab}
          report={state.report}
        />
        <FollowCaption view={follow.view} />
        {tab === "edit" && (
          <EditTab
            state={state}
            selection={selection}
            onSelect={select}
            onShowJoint={(type) => openDrawer({ kind: "example", joint: type })}
            onExplodeJoint={explodeAt}
            onDraft={setDraft}
          />
        )}
        {tab === "finish" && (
          <FinishPanel
            key={`finish:${state.project.slug}`}
            state={state}
            selection={selection}
            faces={faces}
            clicks={clicks}
            onClicks={(to) => {
              setClicks(to);
              if (pointMode === "pin" || pointMode === "pan" || (to === "whole" && pointMode === "box")) setPointMode("pick");
            }}
            wholeClicks={wholeClicks}
            offer={offer}
            onOffer={(id) => select([id])}
            onAim={setAim}
            faceFilter={faceFilter}
            onFaceFilter={setFaceFilter}
            lastFace={lastFace}
            look={look}
            onShowFinished={() => setLook("finished")}
            onTapSurface={onTapSurface}
            onShow={(finishes) => setTrying(finishes && { on: state.design.variation, finishes })}
            variations={
              <VariationList
                busy={!!varying}
                names={variations.map((v) => v.name)}
                on={variation}
                comparing={!!row && !versionRow}
                cantCompare={ghostOn ? "A suggested change shows on the piece alone. Answer it or hide it first." : null}
                onPick={pickVariation}
                onAdd={() => void addVariation()}
                onRename={renameVariation}
                onDelete={(name) => void vary({ action: "delete", variation: name }, `Delete the colours "${name}"`)}
                onCompare={() => toggleCompare("colours")}
              />
            }
          />
        )}
        {tab === "make" && <MakeTab key={`make:${state.project.slug}`} state={state} view={makeView} onView={setMakeView} onPrint={openPrint} onSaved={note} onSelect={select} />}
        {tab === "check" && <CheckTab key={`check:${state.project.slug}`} state={state} onShowMe={showMe} onAsk={askClaude} />}
        {tab === "history" && <HistoryTab
            key={`history:${state.project.slug}`}
            state={state}
            named={
              <NamedVersionList
                state={state}
                comparing={versionsOn}
                cantCompare={ghostOn ? "A suggested change shows on the piece alone. Answer it or hide it first." : null}
                onCompare={() => toggleCompare("versions")}
              />
            }
          />}
        {allPage && <AllPage state={state} section={allPage.section} onClose={() => setAllPage(null)} />}
      </aside>
      {!rightOpen && <Rail label="Panels" onOpen={() => setRightOpen(true)} />}
      {printing && (
        <PrintWindow
          slug={state.project.slug}
          ticked={printing}
          onTicked={setPrinting}
          paper={paper}
          onPaper={setPaper}
          notes={notes}
          onNotes={onNotes}
          empty={empty}
          onSaved={note}
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}
