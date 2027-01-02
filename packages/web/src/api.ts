// The app's link to the local server: one WebSocket for live state and a
// few JSON calls for changes.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CheckReport, CutList, Derived, Design, DidKind, DidLine, JointType, LibraryPart, Op, Plan, Stands, ViewCommand } from "@woodchuck/core";
import { lockEvents } from "./lock";
import { anchored, type Working, type WorkingNow } from "./working";

export type Author = "you" | "claude" | "example";

export type ChatItem =
  | {
      id: string;
      kind: "user";
      text: string;
      selection: string[];
      images?: string[];
      pins?: { n: number; part: string; face: string; point_mm: [number, number, number] }[];
      view?: string;
      /** Sent while Claude was working. */
      during?: true;
      /** When Claude took it in: after a step, or by starting its next turn with it. */
      taken?: "step" | "turn";
      at: string;
    }
  | { id: string; kind: "assistant"; text: string; at: string; streaming?: boolean }
  | { id: string; kind: "thinking"; text: string; at: string }
  | { id: string; kind: "tool"; name: string; summary: string; is_error: boolean; image?: string; at: string }
  | { id: string; kind: "question"; question: string; options: string[]; answered?: string; answered_by?: string; at: string }
  | { id: string; kind: "plan"; plan: Plan; image?: string; answered?: string; answered_by?: string; at: string }
  | { id: string; kind: "part"; proposal: string; part: LibraryPart; status: "proposed" | "approved" | "changes_requested" | "other_version"; at: string }
  /** A change set. It's marked undone while Undo has taken it back. */
  | { id: string; kind: "change"; change: number; author: Author; label: string; edits: number; undone?: true; at: string }
  | { id: string; kind: "tool_request"; request: string; at: string }
  | { id: string; kind: "tool_built"; request: string; pr_url?: string; at: string }
  | {
      id: string;
      kind: "preview";
      title: string;
      explanation: string;
      ops: Op[];
      status: "proposed" | "applied" | "not_applied" | "failed";
      error?: string;
      at: string;
    }
  /** stopped shows the joint's housing stopping 10 mm short of an edge of its host. */
  /** A worked joint, or with of, one of the design's own joints pulled apart on the model. */
  | { id: string; kind: "example"; joint: JointType; note?: string; stopped?: true; of?: string; at: string }
  | { id: string; kind: "error"; text: string; retry?: true; at: string }
  | {
      id: string;
      kind: "usage";
      input: number;
      cached: number;
      written?: number;
      output: number;
      at: string;
      model?: string;
      route?: string;
      ms?: number;
      tool_ms?: number;
      rounds?: {
        effort?: string;
        ttft_ms: number | null;
        ms: number;
        input: number;
        cached: number;
        written: number;
        output: number;
        calls: number;
        edits?: number;
        retries?: number;
        compacted?: true;
      }[];
      /** From turns saved before each round kept its own level. */
      efforts?: string[];
    }
  | { id: string; kind: "summary"; at: string };

export interface ToolRequest {
  id: string;
  name: string;
  purpose: string;
  example: string;
  inputs: string;
  effect: string;
  check: string;
  stopgap?: string;
  count: number;
  status: "open" | "approved" | "built" | "declined";
  issue_url?: string;
  pr_url?: string;
}

/** What your last changes did to the problems, in the server's words. */
export interface EffectNote {
  /** Which go it's about. */
  n: number;
  lines: { kind: DidKind; label: string; words: string }[];
  /** The problems behind the words, for Show me. */
  problems: DidLine[];
  /** The change Undo takes back, when that clears all the news. */
  undo: number | null;
  /** The change Redo puts back, when an undo did this. */
  redo: number | null;
}

export interface ServerState {
  /** The open design. A design started from the record console example says so. */
  project: { slug: string; name: string; example?: "record_console" };
  projects: { slug: string; name: string; starred: boolean; changed: string | null }[];
  design: Design;
  derived: Derived;
  report: CheckReport;
  cutlist: CutList;
  history: { id: number; author: Author; label: string; at: string }[];
  redo: number;
  /** What your last changes broke, made worse or fixed, or null when there's nothing to say. */
  effect?: EffectNote | null;
  /** The changes undone, next to redo last. */
  undone?: { id: number; author: Author; label: string; at: string }[];
  chat: ChatItem[];
  waiting: ("question" | "plan" | "part" | "preview")[];
  busy: boolean;
  /** What Claude is doing now and since when, while it works. */
  working?: Working | null;
  model: string;
  models: readonly { id: string; label: string; note: string }[];
  has_key: boolean;
  /** Whether the AI blend has an OpenAI key to use. The key itself never leaves the server. */
  has_openai_key: boolean;
  /** Which build of this page the server is serving now. */
  build: string;
  /** The room photo kept with this design, as a reference file name. */
  backdrop: string | null;
  /** Whether the Finished look stands the piece against a wall or free in the room. */
  stands: Stands;
  /** The space you chose between pieces side by side, in millimetres, or null for the usual one. */
  spacing_mm: number | null;
  tool_requests: ToolRequest[];
  /** The GitHub repository missing tools and approved parts go to, as owner/name, or null while GitHub is off. */
  repo: string | null;
  versions: { sha: string; author: string; at: string; message: string }[];
  /** Versions with a name, oldest first. */
  milestones: { name: string; sha: string; at: string }[];
  /** The named version the design is just as, if it is. */
  milestone_now: string | null;
  library: {
    /** Merged parts and pending ones together. */
    parts: LibraryPart[];
    /** The parts among them still waiting for their pull request, by id. */
    pending: Record<string, PullRequestStatus>;
    broken: { file: string; error: string; pending?: true }[];
    proposals: { id: string; part: LibraryPart; status: string; at: string }[];
  };
}

/** Where an approved part is: "kept" on this computer, or how far its pull request has got. */
export interface PullRequestStatus {
  state: "kept" | "opening" | "waiting" | "open" | "closed";
  url?: string;
  number?: number;
  auto_merge?: boolean;
  error?: string;
}

/** The design on screen, by slug. */
let onScreen: string | null = null;
/** Says which design the window shows now, once it's drawn. */
export function showing(slug: string | null) {
  onScreen = slug;
}
/**
 * A request's body, naming the design you were looking at when you acted.
 * The server refuses it if another is open by the time it gets there. A body
 * with a slug already, such as the design to open, keeps its own.
 */
const named = (body: object) => (onScreen === null ? body : { slug: onScreen, ...body });

/** What the window hears when a request was for a design that isn't open any more: the server's words, and the slug of the one that was open. */
export interface Refused {
  words: string;
  open?: string | undefined;
}
/** Hears a "refused" event, with a Refused as its detail. */
export const refusals = new EventTarget();

/**
 * Every POST about a design goes through here, so it always says which. One
 * refused because another design is open is said once, by the window, as the
 * field it came from may be gone. Its caller gets empty words, so it doesn't
 * say it again.
 */
export async function post(path: string, body: object = {}): Promise<{ ok: boolean; error?: string; url?: string }> {
  const sent = JSON.stringify(named(body));
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: sent });
  const data = (await res.json().catch(() => ({}))) as { error?: string; other_design?: boolean; slug?: string; url?: string };
  if (data.other_design) {
    refusals.dispatchEvent(new CustomEvent<Refused>("refused", { detail: { words: data.error ?? "Another design was open. Nothing was changed.", open: data.slug } }));
    return { ok: false, error: "" };
  }
  return res.ok ? { ok: true, ...(data.url ? { url: data.url } : {}) } : { ok: false, error: data.error ?? `Request failed (${res.status})` };
}

let lastSave: Promise<unknown> = Promise.resolve();
/**
 * Saves edits after any already on their way, in the order you made them.
 * A colour has to land before a move to another variation, or it would go
 * on the wrong one.
 */
export function saveInOrder(ops: unknown[], label: string): Promise<{ ok: boolean; error?: string }> {
  // Named now, not when its turn comes, as another design may be open by then.
  const edit = named({ ops, label });
  const reply = lastSave.then(() => post("/api/ops", edit)).catch(() => ({ ok: false, error: "Couldn't reach Woodchuck, so that wasn't saved. Try again" }));
  lastSave = reply;
  return reply;
}

export const applyOps = (ops: Op[], label?: string) => post("/api/ops", { ops, label });

/**
 * View requests from outside the window, such as a Crossband chat. The app
 * listens for "view" events; each one's detail is a ViewCommand.
 */
export const viewRequests = new EventTarget();

/**
 * Requests from outside the window to see what it shows, such as a
 * Crossband chat's screenshot. The app listens for "capture" events, and
 * answers each one's id with its pictures.
 */
export const captureRequests = new EventTarget();

/**
 * Requests for the camera of the room photo the piece is lined up with, for
 * another chat's Blender file. The app listens for "camera" events, and
 * answers each one's id.
 */
export const cameraRequests = new EventTarget();

export function useServer(role?: "render"): { state: ServerState | null; connected: boolean } {
  const [state, setState] = useState<ServerState | null>(null);
  const [connected, setConnected] = useState(false);
  const retry = useRef(0);
  // Set as the design is drawn, so an edit names what you saw and not what has only just arrived.
  useLayoutEffect(() => showing(state?.project.slug ?? null), [state?.project.slug]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      // The render-only page says what it is, so it isn't counted as a window.
      ws = new WebSocket(`${proto}://${location.host}/ws${role ? `?role=${role}` : ""}`);
      ws.onopen = () => {
        retry.current = 0;
        setConnected(true);
      };
      ws.onclose = (ev) => {
        // The server signed this browser out, so the page locks.
        if (ev.code === 4401) lockEvents.dispatchEvent(new Event("locked"));
        setConnected(false);
        if (!closed) timer = setTimeout(connect, Math.min(5000, 300 * 2 ** retry.current++));
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as
          | { type: "state"; state: ServerState & { working?: WorkingNow | null } }
          | { type: "working"; working: WorkingNow | null }
          | { type: "chat"; item: ChatItem }
          | { type: "delta"; id: string; text: string }
          | { type: "view"; view: ViewCommand }
          | { type: "capture"; id: string; withPhoto?: boolean }
          | { type: "photo_camera"; id: string };
        if (msg.type === "view") {
          viewRequests.dispatchEvent(new CustomEvent("view", { detail: msg.view }));
          return;
        }
        if (msg.type === "capture") {
          captureRequests.dispatchEvent(new CustomEvent("capture", { detail: { id: msg.id, withPhoto: !!msg.withPhoto } }));
          return;
        }
        if (msg.type === "photo_camera") {
          cameraRequests.dispatchEvent(new CustomEvent("camera", { detail: msg.id }));
          return;
        }
        const at = Date.now();
        const steady = performance.now();
        setState((prev) => {
          if (msg.type === "state") return { ...msg.state, working: anchored(prev?.working, msg.state.working, at, steady) };
          if (!prev) return prev;
          if (msg.type === "working") return { ...prev, working: anchored(prev.working, msg.working, at, steady) };
          if (msg.type === "chat") {
            const i = prev.chat.findIndex((c) => c.id === msg.item.id);
            const chat = [...prev.chat];
            if (i < 0) chat.push(msg.item);
            else chat[i] = msg.item;
            return { ...prev, chat };
          }
          const chat = prev.chat.map((c) =>
            c.id === msg.id && (c.kind === "assistant" || c.kind === "thinking") ? { ...c, text: c.text + msg.text } : c,
          );
          return { ...prev, chat };
        });
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return { state, connected };
}
