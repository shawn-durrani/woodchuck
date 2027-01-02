// The local server. It holds the open project, runs Claude's turns, and
// keeps every open browser tab in step over a WebSocket. It listens on
// loopback only and refuses requests from other sites. Tailscale serve can
// pass it requests from your own tailnet, behind the owner lock.

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import {
  VARIATION_ACTIONS,
  variationNamed,
  propSourcesHold,
  variationsHold,
  variationsOf,
  applyOp,
  cutLayout,
  cutList,
  cutListCsv,
  fixingsList,
  cuttingPlanText,
  derive,
  describeView,
  diffDesigns,
  emptyDesign,
  askedFinish,
  EXPOSED,
  FinishError,
  grainNote,
  parseGrain,
  speciesOf,
  finishLabel,
  OpError,
  openableNamed,
  paperFromParams,
  readPhotoCamera,
  readViewCommand,
  recordConsoleOps,
  renderView,
  sheetSvg,
  toPlain,
  VIEW_NAMES,
  whatOpens,
  whyNothingOpens,
  workshopDrawings,
  cuttingPlan,
  drawingsFileName,
  type Op,
  type PhotoCamera,
  STANDS,
  type Stands,
  type ViewCommand,
  type ViewName,
} from "@woodchuck/core";
import { currentModel, defaultClient, followUp, hasCredentials, isModel, MODEL, MODELS, Turn, userLine, type AttachmentType, type ImageType, type MessagesClient, type TurnInput } from "./agent.js";
import { BACKUP_DEFAULTS, Backups, readBackupSettings, type BackupSettings } from "./backup.js";
import { ghCli, GITHUB_OFF, parseRepo, repoFromEnv, type GitHub } from "./github.js";
import { plainYes } from "./route.js";
import { PartsLibrary, searchParts, type Proposal } from "./library.js";
import { ghIssueLookup, syncToolRequests, type IssueLookup } from "./toolstatus.js";
import { chromePicture, findChrome, type TakePicture } from "./picture.js";
import { BLEND_SIZES, BlendError, openAiBlend, type Blend, type BlendSize } from "./blend.js";
import { renderPng, sheetPng } from "./render.js";
import {
  colourCards,
  confirmText,
  designText,
  needsConfirming,
  paramChangeLabel,
  paramChangeText,
  planParams,
  READ_PARTS,
  readText,
  summarise,
  partsText,
  partWhere,
  type AppState,
  type ParamChange,
  type ReadPart,
  listed,
} from "./answers.js";
import { drawingsPdf, onlyOf, paperOf } from "./pdf.js";
import { blenderFile, blenderSays, openAsked } from "./blender.js";
import { doingLine, progress, type Item, quotedName } from "./progress.js";
import { scriptFromFile } from "./scripted.js";
import { checked, effectText } from "./effect.js";
import { editSummary } from "./tools.js";
import { Summaries } from "./summaries.js";
import { Warmer, type WarmerOptions } from "./warm.js";
import {
  bindHost,
  browserOrigin,
  crossSite,
  DEFAULT_FUNNEL_CHECK_S,
  DEFAULT_TAILSCALE_PORT,
  findTailscale,
  flag,
  fromThisComputer,
  funnelExposes,
  funnelPage,
  funnelText,
  makeFence,
  parseTrustedHosts,
  screen,
  seconds,
  tailscaleServeStatus,
  type Fence,
  type ServeStatus,
} from "./fence.js";
import { OwnerLock, sessionFrom, sidHash } from "./lock.js";
import { LOGIN_SURFACE, lockRoutes } from "./lockRoutes.js";
import { nameVersion, restoreVersion, UnreadableVersion } from "./goBack.js";
import { changeMilestones, MilestoneError, milestoneNamed } from "./milestones.js";
import { isToolRequestStatus, NEW_DESIGN, Store, TOOL_REQUEST_STATUSES, type ChatItem, type Pin, type Project } from "./store.js";
import { countryOverride, DEFAULT_WORKSHOP, WorkshopError } from "./workshop.js";
import type { Design } from "@woodchuck/core";

process.umask(0o077);

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../../..");
const PORT = Number(process.env.WOODCHUCK_PORT || 8905);
const DATA = path.resolve(ROOT, process.env.WOODCHUCK_DATA_DIR || "data");
const WEB_DIST = path.join(ROOT, "packages/web/dist");

/**
 * Which build of the web app this server is serving. A page that sees it
 * change knows it's running old code and can reload itself.
 */
function webBuild(): string {
  try {
    return createHash("sha1").update(readFileSync(path.join(WEB_DIST, "index.html"))).digest("hex").slice(0, 12);
  } catch {
    return "dev";
  }
}
const LIBRARY_DIR = path.resolve(ROOT, process.env.WOODCHUCK_LIBRARY_DIR || "library/parts");
/** How long a screenshot waits for the window to answer. */
const SHOT_WAIT_MS = 8_000;
/** How long a Blender file waits for a window to say where its room photo's camera is. */
const CAMERA_WAIT_MS = 6_000;
/** A window's answer to a screenshot: its pictures, and what it shows in words. */
interface ShotAnswer {
  images: { media_type: "image/jpeg"; data: string }[];
  shows: string;
}
/**
 * Where missing-tool specs are filed and approved parts are shared. There's
 * no default: with WOODCHUCK_REPO unset, GitHub stays off. Checked each time
 * it's used.
 */
const REPO = repoFromEnv();

export function createApp(opts: {
  dataDir: string;
  libraryDir?: string;
  /** The GitHub repository as owner/name, or null for GitHub off. Tests pass one; it's WOODCHUCK_REPO otherwise. */
  repo?: string | null;
  /** Opens pull requests for approved parts. Tests pass a stand-in. */
  github?: GitHub;
  client?: MessagesClient;
  /** Files an issue and returns its URL. Tests pass a stand-in. */
  fileIssue?: (title: string, body: string) => Promise<string>;
  /** Reads an issue's state. Tests pass a stand-in. */
  issueLookup?: IssueLookup;
  /** Check sent tool requests, and the pull requests of approved parts, at startup and every five minutes, once a repository is named. */
  watchTools?: boolean;
  /** Takes a picture of the open design. Tests pass a stand-in. */
  takePicture?: TakePicture;
  /** Relights a piece placed in a photo. Tests pass a stand-in. */
  blend?: Blend;
  /** Which hosts may reach the server. Loopback only, unless WOODCHUCK_TRUSTED_HOSTS names tailnet hosts. */
  fence?: Fence;
  /** WOODCHUCK_RECOVERY_SECRET. Without it, a random one is made for this start. */
  recoverySecret?: string;
  /** Where a browser opens the app, for links from other apps. */
  browserOrigin?: string;
  /** Asks Tailscale whether Funnel is on, every so many seconds, or only when asked with 0. Tests pass a stand-in. */
  funnel?: { status: ServeStatus; everyS: number };
  /** The built web app. Tests pass their own. */
  webDist?: string;
  /** How often to back up the data folder, how many to keep, and the mirror folder. The defaults without it. */
  backup?: BackupSettings;
  /** The clock and wait for warming the prompt cache. Tests pass their own. */
  prewarm?: Pick<WarmerOptions, "clock" | "delayMs">;
}) {
  // The startup snapshot reads the data folder before anything else touches it.
  const backups = new Backups(opts.dataDir, opts.backup ?? BACKUP_DEFAULTS);
  void backups.snapshot();
  backups.start();
  const store = new Store(opts.dataDir);
  const webDist = opts.webDist ?? WEB_DIST;
  const fence = opts.fence ?? makeFence([]);
  const lock = new OwnerLock(opts.dataDir, opts.recoverySecret);
  const ownOrigin = opts.browserOrigin ?? browserOrigin({ trusted: fence.trusted, tailscalePort: DEFAULT_TAILSCALE_PORT, port: PORT });
  const build = webBuild();
  const library = new PartsLibrary(opts.libraryDir ?? LIBRARY_DIR, path.join(opts.dataDir, "part-proposals.json"));
  // A part that has arrived in library/parts needs no copy in the data folder.
  library.handOver();
  const github = opts.github ?? ghCli();
  const repo = opts.repo === undefined ? REPO : opts.repo;
  let client: MessagesClient | null = opts.client ?? null;
  let turn: Turn | null = null;
  /** Summaries of a long chat, written in the background between turns. */
  const summaries = new Summaries(store, {
    chat: (item) => send({ type: "chat", item }),
    changed: () => broadcastState(),
  });
  /** Warms the prompt cache in the background, before the woodworker's next message. */
  const warmer = new Warmer(store, {
    busy: () => turn !== null || summaries.busy,
    client: () => client ?? (hasCredentials() ? (client = defaultClient()) : null),
    ...opts.prewarm,
  });
  /** Set once the server is shutting down, so no new turn starts. */
  let closing = false;
  const sockets = new Set<WebSocket>();
  /** The render-only pages Chrome opens for pictures, which aren't anyone's window. */
  const renderSockets = new WeakSet<WebSocket>();
  /** Screenshot requests waiting on a window's answer, by id. */
  const shots = new Map<string, (a: ShotAnswer) => void>();
  /** Requests for a room photo's camera waiting on the windows, by id. Each window's answer goes to one, null when it has none to give. */
  const cameraAsks = new Map<string, (slug: unknown, camera: PhotoCamera | null) => void>();
  /** The session a tailnet socket opened with, as its hash. A loopback socket has none. */
  const socketSessions = new WeakMap<WebSocket, string>();
  /** A socket whose session has ended is closed, and the page locks itself. */
  const signedOut = (ws: WebSocket) => {
    const h = socketSessions.get(ws);
    if (!h || lock.hashOk(h)) return false;
    ws.close(4401, "Signed out");
    return true;
  };
  lock.onRevoke = () => {
    for (const ws of sockets) signedOut(ws);
  };
  // A session can also run out while its page sits idle.
  const sessionSweep = setInterval(() => lock.onRevoke(), 60_000);
  sessionSweep.unref();

  const send = (msg: unknown) => {
    const s = JSON.stringify(msg);
    for (const ws of sockets) if (ws.readyState === ws.OPEN && !signedOut(ws)) ws.send(s);
  };

  /**
   * What Claude waits on, for a window or another chat. A part whose card has
   * closed isn't asked about any more, though Claude's call still waits for
   * your next message.
   */
  const waitingKinds = (p: Project) => {
    const open = p.chat.some((c) => c.kind === "part" && c.status === "proposed");
    return (p.pending?.waiting.map((w) => w.kind) ?? []).filter((k) => k !== "part" || open);
  };

  /**
   * What Claude is doing now and how long this turn has taken, for the
   * windows. It's a length of time, not a start, since a phone's clock can
   * differ from this computer's.
   */
  const working = () => {
    const job = store.project.job;
    if (!turn || !job?.doing) return null;
    return { job: job.id, stage: job.doing.stage, line: doingLine(job.doing), elapsed_ms: Math.max(0, Date.now() - Date.parse(job.started_at)) };
  };

  function snapshot() {
    const p = store.project;
    settleCards(p);
    const { derived: d, report } = checked(p.design);
    return {
      project: { slug: p.slug, name: p.design.name, ...(p.example ? { example: p.example } : {}) },
      projects: store.list(),
      design: p.design,
      derived: toPlain(d),
      report,
      // What your last changes broke, made worse or fixed.
      effect: p.effectNote,
      cutlist: cutList(p.design, d),
      history: p.history.map((e) => ({ id: e.id, author: e.author, label: e.label, at: e.at })),
      redo: p.redo.length,
      // The changes undone, next to redo last, so another chat can name one.
      undone: p.redo.map((e) => ({ id: e.id, author: e.author, label: e.label, at: e.at })),
      chat: p.chat.slice(-400),
      waiting: waitingKinds(p),
      busy: turn !== null,
      working: working(),
      model: currentModel(p.model) ?? MODEL,
      models: MODELS,
      has_key: opts.client !== undefined || hasCredentials(),
      // Whether the AI blend can run. Only whether a key is set, never the key.
      has_openai_key: opts.blend !== undefined || !!process.env.OPENAI_API_KEY,
      backdrop: p.backdrop ?? null,
      spacing_mm: p.spacing_mm ?? null,
      stands: p.free ? "free" : "wall",
      build,
      tool_requests: store.toolRequests(),
      // The repository GitHub acts in, or null while it's off.
      repo,
      versions: store.versions.log(p.slug, 100),
      milestones: p.milestones,
      milestone_now: p.atMilestone?.sha ?? null,
      library: { ...library.list(), proposals: library.proposals().filter((x) => x.status === "proposed") },
    };
  }

  // Closing the loop: tools sent to Claude Code are marked built once their
  // issue's PR merges. Startup is right after an update, so it checks then.
  const lookup = opts.issueLookup ?? ghIssueLookup();
  let syncing = false;
  const syncTools = async () => {
    if (syncing) return [];
    syncing = true;
    try {
      const changed = await syncToolRequests(store, lookup);
      if (changed.length) broadcastState();
      return changed;
    } finally {
      syncing = false;
    }
  };

  // A part whose pull request was closed without merging stops waiting for
  // it and says so. Asked on the same schedule as the tool requests.
  let checkingParts = false;
  const syncParts = async () => {
    if (checkingParts) return [];
    checkingParts = true;
    try {
      if (!repo) return [];
      const closed = await library.syncPullRequests(github, repo);
      if (closed.length) broadcastState();
      return closed;
    } catch (e) {
      console.error(`Couldn't check the pull requests of approved parts: ${(e as Error).message}`);
      return [];
    } finally {
      checkingParts = false;
    }
  };

  const checkGitHub = () => {
    void syncTools();
    void syncParts();
  };
  // With no repository named, the app never calls GitHub at all.
  const watching = opts.watchTools !== false && repo !== null;
  const toolTimer = watching ? setInterval(checkGitHub, 5 * 60_000) : null;
  toolTimer?.unref();
  const firstCheck = watching ? setTimeout(checkGitHub, 5_000) : null;
  firstCheck?.unref();

  let pendingState: NodeJS.Timeout | null = null;
  const broadcastState = () => {
    if (pendingState) return;
    pendingState = setTimeout(() => {
      pendingState = null;
      send({ type: "state", state: snapshot() });
    }, 60);
  };

  /**
   * Opens or finishes the pull request of a part you asked to publish. The
   * part works whatever GitHub says.
   */
  const share = async (id: string, to: string) => {
    const opening = library.share(id, github, to);
    broadcastState();
    try {
      return await opening;
    } finally {
      broadcastState();
    }
  };

  /**
   * Publishes a kept part. Only for an answer that says to publish it: the
   * share button, the parts library's publish button or woodchuck_part.
   */
  const publish = (id: string, to: string) => {
    library.askToShare(id);
    return share(id, to);
  };

  /** What happened to an approved part, in words for Claude, from what's saved now. */
  function partNote(id: string, asked: boolean): string {
    const pr = library.list().pending[id];
    const saved = `Saved to the library as ${id}.`;
    if (!pr) return `(${saved} It's in the repo's parts folder.)`;
    if (pr.state === "kept") {
      const off = asked && !repo ? " They asked to publish it, but GitHub is off." : "";
      return `(${saved} It's kept on this computer only, and nothing was published on GitHub.${off})`;
    }
    if (pr.state === "open") return `(${saved} The woodworker asked to publish it, and its pull request is open on GitHub.)`;
    if (pr.state === "closed") return `(${saved} Its pull request was closed without merging, so it isn't published in the repo.)`;
    return `(${saved} The woodworker asked to publish it on GitHub. Its pull request isn't confirmed as open yet.)`;
  }

  /**
   * Approves a proposed part, keeping it on this computer, and publishes it
   * only when asked is true. If the library holds a different version under
   * the same id, nothing is saved or published. Returns the words for Claude.
   */
  function usePart(project: Project, proposal: Proposal, asked: boolean): string {
    const id = proposal.part.id;
    const other = library.holdsOtherVersion(proposal.part);
    if (other) library.decline(proposal.id);
    else if (library.get(id)) library.close(id);
    else library.approve(proposal.id);
    for (const item of project.chat) {
      if (item.kind !== "part") continue;
      if (item.proposal === proposal.id) item.status = other ? "other_version" : "approved";
      // The same id proposed again in this design was answered by this too, so there's no news in it.
      else if (!other && item.status === "proposed" && item.part.id === id) item.status = library.holdsOtherVersion(item.part) ? "other_version" : "approved";
    }
    project.save();
    if (!other && asked && repo && library.list().pending[id]) {
      publish(id, repo).catch((e) => console.error(`Couldn't open a pull request for ${id}: ${(e as Error).message}`));
    }
    broadcastState();
    return other ? `(Nothing was saved or published from this proposal. The library already holds a different version of ${id}.)` : partNote(id, asked);
  }

  /**
   * The reply to approve or share sent again for a card already answered,
   * from what's saved now, as a status and any words. Null when the saved
   * state can't answer it.
   */
  function answeredAlready(card: Extract<ChatItem, { kind: "part" }>, asked: boolean): { code: 200 } | { code: 409; error: string } | null {
    const id = card.part.id;
    if (card.status !== "approved" || !library.get(id) || library.holdsOtherVersion(card.part)) return null;
    const state = library.list().pending[id]?.state;
    if (!asked || !state || state === "opening" || state === "waiting" || state === "open") return { code: 200 };
    if (state === "closed") return { code: 409, error: `${id} is in your library, but its pull request was closed, so it isn't published.` };
    return { code: 409, error: `${id} is kept on this computer and isn't published. ${repo ? "You can publish it from the parts library." : "GitHub is off."}` };
  }

  /**
   * Closes each card in this design whose proposal was answered from another
   * design or chat, so a stale card can't be answered, and tells Claude.
   */
  function settleCards(project: Project) {
    const open = project.chat.flatMap((c) => (c.kind === "part" && c.status === "proposed" ? [c] : []));
    if (!open.length) return;
    const all = library.proposals();
    let changed = false;
    for (const card of open) {
      const proposal = all.find((p) => p.id === card.proposal);
      if (!proposal || proposal.status === "proposed") continue;
      const id = proposal.part.id;
      const other = library.holdsOtherVersion(proposal.part);
      card.status = proposal.status === "changes_requested" ? "changes_requested" : other ? "other_version" : "approved";
      const now = other ? "wasn't saved, since the library holds a different version under that id" : library.get(id) ? "is in the library" : "isn't in the library";
      project.news.push(`the part you proposed, ${id}, was answered from another design or chat, and it ${now}`);
      changed = true;
    }
    if (changed) project.save();
  }

  /** Your workshop, its defaults, and the country WOODCHUCK_SEARCH_COUNTRY sets over it, if it's set. */
  const workshopState = () => ({ workshop: store.workshop(), defaults: DEFAULT_WORKSHOP, country_override: countryOverride() });

  /**
   * Runs one of Claude's turns. A message sent while it worked that Claude
   * didn't take in starts the next turn straight away. The busy flag never
   * drops between the two, so a restart that waits on it can't land in the gap.
   */
  async function startTurn(input: TurnInput) {
    client ??= defaultClient();
    // The turn writes the cache itself, so a warm-up waiting or on its way stops.
    warmer.stop();
    const slug = store.project.slug;
    warmer.asked(slug);
    const t = new Turn(
      store,
      client,
      {
        chat: (item: ChatItem) => send({ type: "chat", item }),
        delta: (id, text) => send({ type: "delta", id, text }),
        changed: broadcastState,
        doing: () => send({ type: "working", working: working() }),
        view: showInWindows,
      },
      (project, views, o) => renderPng(project.design, views, o),
      { list: () => library.list().parts, get: (id) => library.get(id), propose: (input) => library.propose(input) },
      undefined,
      undefined,
      summaries,
    );
    turn = t;
    broadcastState();
    try {
      await t.run(input);
    } finally {
      warmer.asked(slug);
      const next = closing ? null : followUp(store.project);
      turn = null;
      if (next) void startTurn(next);
      else broadcastState();
    }
  }

  /** The workshop drawings a request asks for, by its paper, notes and only. */
  function drawingsAsked(q: URLSearchParams) {
    const project = store.project;
    return workshopDrawings(project.design, derive(project.design), { ...paperOf(q.get("paper")), notes: q.get("notes") === "1", ...onlyOf(q.get("only")) });
  }

  /** The chat app a tool call came from, as its MCP server names it, for undo labels and the window's notes. */
  function callerOf(b: Record<string, unknown>) {
    const name = typeof b.caller === "string" && b.caller.trim() ? b.caller.trim().slice(0, 40) : "another app";
    return { name, atStart: name.charAt(0).toUpperCase() + name.slice(1) };
  }

  /** What a change did to the problems, on lines of its own after the rest of a reply. */
  const did = (before: Design) => effectText(before, store.project.design).replace(/^(?=.)/, "\n");

  const openWindows = () => [...sockets].filter((ws) => ws.readyState === ws.OPEN && !renderSockets.has(ws));

  /** Sends a change of view to every open window, and says how many there are. */
  function showInWindows(view: ViewCommand): number {
    const windows = openWindows();
    const msg = JSON.stringify({ type: "view", view });
    for (const ws of windows) ws.send(msg);
    return windows.length;
  }

  /** A photo's camera for a design, checked, with a photo the design still has. */
  function cameraFor(project: Project, sent: unknown): PhotoCamera {
    const camera = readPhotoCamera(sent);
    if (camera.photo !== project.backdrop || !project.referencePath(camera.photo)) throw new OpError("That camera matches a room photo this design doesn't have now. Get the Blender file again");
    return camera;
  }

  /**
   * The camera of the open design's room photo, from the first open window
   * that has the piece lined up with it, or why there isn't one. Only the
   * windows know it, since each browser remembers its own line-up.
   */
  async function askPhotoCamera(project: Project): Promise<{ camera: PhotoCamera } | { without: string }> {
    const windows = openWindows();
    if (!windows.length) return { without: "this design has a room photo, but no Woodchuck window is open to say where its camera is." };
    const id = randomUUID();
    let left = windows.length;
    let timer: NodeJS.Timeout | undefined;
    const found = await new Promise<PhotoCamera | "none" | "late">((resolve) => {
      cameraAsks.set(id, (slug, camera) => {
        left--;
        // Another design's camera, or another photo's, is no use here.
        if (camera && slug === project.slug && camera.photo === project.backdrop) resolve(camera);
        else if (left <= 0) resolve("none");
      });
      timer = setTimeout(() => resolve("late"), CAMERA_WAIT_MS);
      const msg = JSON.stringify({ type: "photo_camera", id });
      for (const ws of windows) ws.send(msg);
    });
    clearTimeout(timer);
    cameraAsks.delete(id);
    if (found === "late") return { without: "this design has a room photo, but the Woodchuck window didn't say in time where its camera is. It may be asleep in a background tab." };
    if (found === "none") return { without: "this design has a room photo, but the piece isn't lined up with it in an open Woodchuck window. The woodworker does that with Share, then Photo." };
    return { camera: found };
  }

  /** Says a request was for a design that isn't open, naming both, by slug too when they share a name. */
  function meantFor(slug: string): string {
    const open = store.project;
    const was = store.list().find((p) => p.slug === slug);
    const same = was?.name === open.design.name;
    const named = (name: string, id: string) => `${quotedName(name)}${same ? ` (${id})` : ""}`;
    return `That was meant for ${was ? named(was.name, slug) : "a design that's gone"}, but ${named(open.design.name, open.slug)} was open. Nothing was changed.`;
  }

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const fail = (status: number, message: string) => json(status, { error: message });

    if (req.method === "POST" && !(req.headers["content-type"] ?? "").startsWith("application/json")) {
      return fail(415, "Send JSON");
    }
    const body = async (limit = 2_000_000): Promise<Record<string, unknown>> => {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > limit) throw new TooLarge();
      }
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    };
    let project = store.project;
    /**
     * The body of a request about the open design. One that names its design,
     * by slug, is for that design only, so it's refused if another has been
     * opened since. One that names none is for whichever is open.
     */
    const mine = async (limit?: number) => {
      const b = await body(limit);
      if (b.slug === undefined || b.slug === null) return b;
      if (b.slug !== store.project.slug) {
        const slug = String(b.slug);
        throw new OtherDesign(meantFor(slug), !store.list().some((p) => p.slug === slug));
      }
      // A slow body can arrive after its design was closed and opened again.
      project = store.project;
      return b;
    };
    /** Keeps how the design is shown with it. The same again writes nothing, and one that can't be written changes nothing. */
    const keep = <K extends "free" | "spacing_mm">(key: K, next: (typeof project)[K]) => {
      const was = project[key];
      if (next === was) return;
      project[key] = next;
      try {
        project.saveSettings();
      } catch (e) {
        project[key] = was;
        throw e;
      }
      broadcastState();
    };
    const stand = (where: Stands) => keep("free", where === "free");
    const space = (mm: number | "usual") => keep("spacing_mm", mm === "usual" ? undefined : mm);
    const route = `${req.method} ${url.pathname}`;

    try {
      if (url.pathname.startsWith("/api/auth/") && (await authRoute(req, res, url.pathname, () => body(20_000)))) return;
      switch (route) {
        case "GET /api/state":
          return json(200, snapshot());
        case "GET /api/health":
          return json(200, {
            ok: true,
            busy: turn !== null,
            app: "woodchuck",
            browser_origin: ownOrigin,
            last_backup_at: backups.lastAt(),
            backups_kept: backups.list().length,
          });
        // The restart gate: a script that restarts the app waits while Claude is mid-turn, a summary of the chat or a backup is being written.
        // A warm-up of the cache doesn't count, since the next reply writes the cache itself if a restart cuts one short.
        case "GET /api/busy": {
          const reasons = [...(backups.busy ? ["backup"] : []), ...(turn ? ["claude_turn"] : []), ...(summaries.busy ? ["chat_summary"] : [])];
          return json(200, { busy: reasons.length > 0, reasons });
        }
        // How Claude's current or last request is going, at once, for other apps to watch.
        case "GET /api/progress": {
          const p = store.project;
          settleCards(p);
          const open = p.openChange;
          return json(200, {
            slug: p.slug,
            ...progress({
              chat: p.chat as Item[],
              job: p.job,
              busy: turn !== null,
              waiting: waitingKinds(p),
              queued: p.queued.map((q) => ({ id: q.item, text: q.input.text })),
              now: Date.now(),
              parts: p.design.parts.length,
              openEdits: open?.author === "claude" ? open.edits : 0,
              toolRequests: store.toolRequests(),
              repo,
            }),
          });
        }
        // Changes what every open Woodchuck window shows, never the design.
        // Sent from outside the window, such as a Crossband chat.
        case "POST /api/view": {
          const b = await mine();
          let view: ViewCommand;
          try {
            view = readViewCommand(b);
          } catch (e) {
            return fail(400, (e as Error).message);
          }
          const d = derive(store.project.design);
          const unknown = (view.select ?? []).filter((id) => !d.byId.has(id));
          if (unknown.length) return fail(400, `There's no part ${unknown.join(", ")}`);
          if (view.focusJoint && !d.joints.some((j) => j.id === view.focusJoint)) {
            return fail(400, `There's no joint ${view.focusJoint}. The design's joints: ${d.joints.map((j) => j.id).join(", ") || "none yet"}`);
          }
          if (view.compare && variationsOf(store.project.design).length < 2) return fail(400, "This design has no colour variations to compare yet. Add one with woodchuck_variation");
          if (view.compareVersions && !project.milestones.length) return fail(400, "This design has no named versions to compare yet. Name one with woodchuck_history");
          // With a named version picked, what opens is that one's.
          let picked: Pick<typeof d, "parts" | "joints" | "hardware"> = d;
          if (view.version && view.version.toLowerCase() === "now") view.version = "now";
          else if (view.version) {
            const m = milestoneNamed(project.milestones, view.version);
            if (!m) return fail(400, `No version is named "${view.version}". The named versions: ${project.milestones.map((x) => quotedName(x.name)).join(", ")}, or "now" for the piece as it is`);
            const kept = store.versions.show(project.slug, m.sha);
            if (!kept) return fail(400, `The version "${m.name}" couldn't be read`);
            view.version = m.name;
            picked = derive(kept);
          }
          const items = view.open === undefined ? [] : whatOpens(picked);
          if (view.open !== undefined) {
            if (!items.length && (view.open > 0 || view.openParts)) return fail(400, whyNothingOpens(picked));
            const missing = (view.openParts ?? []).filter((ref) => !openableNamed(items, ref));
            if (missing.length) return fail(400, `Nothing that opens is called ${missing.join(" or ")}. What opens: ${items.map((i) => `${i.label} (${i.id})`).join(", ")}`);
            if (view.openParts) view.openParts = [...new Set(view.openParts.map((ref) => openableNamed(items, ref)!.id))];
          }
          if (view.drawer === "preview") {
            const waiting = [...store.project.chat].reverse().find((c) => c.kind === "preview" && c.status === "proposed");
            if (!waiting) return fail(400, "There's no preview waiting to show");
          }
          // Kept with the design, so every window and picture of it matches.
          if (view.stands) stand(view.stands);
          if (view.spacingMm !== undefined) space(view.spacingMm);
          return json(200, { ok: true, windows: showInWindows(view), shown: describeView(view, (id) => items.find((i) => i.id === id)?.label ?? id) });
        }
        // Another chat's tools, such as Crossband's, get every answer here.
        // The app works it out from the design it has open, and its MCP
        // server only relays it, so a new version reaches the chat as soon as
        // it's running, with no restart of the chat app.
        case "GET /api/mcp/status":
          return json(200, { text: summarise(snapshot() as unknown as AppState), slug: project.slug });
        case "GET /api/mcp/design":
          return json(200, { text: designText(snapshot() as unknown as AppState), slug: project.slug });
        case "GET /api/mcp/read": {
          const what = url.searchParams.get("what") ?? "";
          if (!(READ_PARTS as readonly string[]).includes(what)) return fail(400, `what is one of ${READ_PARTS.join(", ")}`);
          return json(200, { text: readText(snapshot() as unknown as AppState, what as ReadPart, url.searchParams.get("part") ?? undefined), slug: project.slug });
        }
        case "GET /api/mcp/colours":
          return json(200, { text: colourCards() });
        case "GET /api/mcp/sheets": {
          const sheets = drawingsAsked(url.searchParams);
          return json(200, { name: project.design.name, slug: project.slug, titles: sheets.map((x) => x.title) });
        }
        case "GET /api/mcp/sheet.png": {
          const sheets = drawingsAsked(url.searchParams);
          const n = Number(url.searchParams.get("n"));
          const one = Number.isInteger(n) ? sheets[n - 1] : undefined;
          if (!one) return fail(404, `${project.design.name}'s drawings have ${sheets.length} sheets, so there's no sheet ${url.searchParams.get("n")}.`);
          const said = `Sheet ${n} of ${sheets.length} of the workshop drawings for ${project.design.name}: ${one.title}.`;
          res.writeHead(200, { "content-type": "image/png", "x-sheet-said": encodeURIComponent(said), "x-design": encodeURIComponent(project.slug) });
          return res.end(sheetPng(one));
        }
        case "GET /api/mcp/blender": {
          const ask = openAsked(url.searchParams);
          // Asked for by name, so a chat app that can't pass the camera on in its link is never told there's one.
          const photo = url.searchParams.get("photo_camera") === "1" && project.backdrop ? await askPhotoCamera(project) : null;
          // Another design can open while the windows answer.
          if (store.project.slug !== project.slug) throw new OtherDesign(meantFor(project.slug), false);
          const camera = photo && "camera" in photo ? cameraFor(store.project, photo.camera) : null;
          const file = blenderFile(store.project.design, ask, camera);
          return json(200, { text: blenderSays(store.project.design.name, file, photo && "without" in photo ? photo.without : null), slug: store.project.slug, ...(camera ? { camera } : {}) });
        }
        case "POST /api/mcp/params": {
          const b = await mine();
          const caller = callerOf(b);
          if (!Array.isArray(b.params) || !b.params.length) return fail(400, "params must be a list");
          const plan = planParams(project.design, b.params as ParamChange[]);
          if ("refused" in plan) return json(200, { text: `Nothing changed. ${plan.refused}` });
          if (!plan.ops.length) return json(200, { text: `Nothing changed: ${listed(plan.unchanged)}.` });
          const check = needsConfirming(plan.planned);
          if (check.length && b.confirmed !== true) return json(200, { text: confirmText(check, project.design.name), slug: project.slug });
          const what = paramChangeLabel(plan.planned);
          const before = project.design;
          project.change("you", `${caller.atStart}: ${what}`, plan.ops);
          broadcastState();
          // The model has a new size, so the window brings all of it into view.
          const windows = showInWindows(readViewCommand({ from: caller.name, fit: true, note: `${what}.` }));
          return json(200, { text: paramChangeText(plan.planned, editSummary(before, project.design), plan.unchanged, windows) });
        }
        case "POST /api/mcp/variation": {
          const b = await mine();
          const caller = callerOf(b);
          const names = (now: Design) => variationsOf(now).map((v) => `"${v.name}"${v.on ? ", the one it's on" : ""}`).join("; ");
          const list = () => (project.design.variations ? `Colour variations of ${quotedName(project.design.name)}: ${names(project.design)}.` : `${quotedName(project.design.name)} has just the one set of colours.`);
          if (b.action === "list") return json(200, { text: list(), slug: project.slug });
          const action = VARIATION_ACTIONS.find((a) => a === b.action);
          if (!action) return fail(400, `action must be list, ${VARIATION_ACTIONS.join(", ")}`);
          const text = (k: "variation" | "name") => (typeof b[k] === "string" && b[k].trim() ? b[k].replace(/\s+/g, " ").trim() : undefined);
          const [variation, name] = [text("variation"), text("name")];
          // Sent twice, the second finds it done: the copy is there, the name has moved or the variation has gone.
          if ((action === "add" || action === "rename") && !name) return json(200, { text: "Nothing changed. Give the new name in name." });
          if (action !== "add" && !variation) return json(200, { text: `Nothing changed. Say which variation. ${list()}` });
          const there = (n: string) => variationNamed(project.design, n);
          if (action === "add" && there(name!) && !there(name!)!.on) {
            return json(200, { text: `Nothing changed. There's already a "${name}", but the design is on another. Use pick to move to it. ${list()}` });
          }
          if ((action === "add" && there(name!)) || (action === "rename" && !there(variation!) && there(name!)) || (action === "delete" && !there(variation!))) {
            return json(200, { text: `That's already so, and nothing changed. ${list()}` });
          }
          const before = project.design;
          const op: Op = { op: "set_variation", action, ...(variation ? { variation } : {}), ...(name ? { name } : {}) };
          try {
            if (applyOp(project.design, op) === project.design) return json(200, { text: `That's already so, and nothing changed. ${list()}` });
            const what = action === "add" ? `add the colours "${name}"` : action === "pick" ? `switch to the colours "${variation}"` : action === "rename" ? `rename the colours "${variation}" to "${name}"` : `delete the colours "${variation}"`;
            project.change("you", `${caller.atStart}: ${what}`, [op]);
          } catch (e) {
            if (e instanceof OpError) return json(200, { text: `Woodchuck refused that: ${e.message}` });
            throw e;
          }
          broadcastState();
          return json(200, { text: `Done, as one change the woodworker can undo. ${list()}${action === "add" ? " Colours from woodchuck_finish now go on the new one." : ""} woodchuck_view with compare true stands them side by side.${did(before)}` });
        }
        case "POST /api/mcp/finish": {
          const b = await mine();
          const caller = callerOf(b);
          const targets = Array.isArray(b.targets) ? b.targets.map(String) : [];
          if (!targets.length) return fail(400, "targets must be a list");
          let id: string;
          try {
            const asked = askedFinish(b, targets);
            if (!asked) return json(200, { text: "Nothing changed. Give a colour, or raw for bare timber." });
            id = asked;
          } catch (e) {
            if (e instanceof FinishError) return json(200, { text: `Nothing changed. ${e.message}. Call woodchuck_colours for the colours.` });
            throw e;
          }
          const called = targets.map((t) => (t === EXPOSED ? "every exposed surface" : t));
          const what = called.length > 3 ? `${called.slice(0, 2).join(", ")} and ${called.length - 2} more` : called.join(", ");
          if (b.except !== undefined && !Array.isArray(b.except)) return fail(400, "except must be a list");
          const except = (b.except ?? []).map(String);
          const variation = typeof b.variation === "string" && b.variation.trim() ? b.variation.replace(/\s+/g, " ").trim() : undefined;
          const on = variation ? ` on the colours "${variation}"` : "";
          const before = project.design;
          const op: Op = { op: "set_finish", targets, finish: id, ...(except.length ? { except } : {}), ...(variation ? { variation } : {}) };
          try {
            if (!diffDesigns(project.design, applyOp(project.design, op)).length) {
              return json(200, { text: `That's already so: ${what} ${targets.length > 1 ? "have" : "has"} ${finishLabel(id)}${on}. Nothing changed.` });
            }
            project.change("you", `${caller.atStart}: finish ${what} with ${finishLabel(id)}${on}`, [op]);
          } catch (e) {
            if (e instanceof OpError) return json(200, { text: `Woodchuck refused that: ${e.message}` });
            throw e;
          }
          broadcastState();
          // Colours only show in the Finished look, and the note names materials as the woodworker knows them.
          const names = targets.map((t) => (t.startsWith("material:") ? `all of ${project.design.materials.find((m) => m.id === t.slice(9))?.name ?? t.slice(9)}` : t === EXPOSED ? "every exposed surface" : t));
          const shown = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
          const windows = showInWindows(
            readViewCommand({ from: caller.name, look: "finished", note: `${id === "raw" ? "took the finish off" : "finished"} ${shown}${id === "raw" ? "" : ` with ${finishLabel(id)}`}.` }),
          );
          // Say when the timber won't show the lines much, since the picture is only an estimate.
          const timbers = parseGrain(id)
            ? project.design.materials.filter((m) => targets.some((t) => t === EXPOSED || t === `material:${m.id}` || project.design.parts.some((p) => p.id === t.split(/[.#]/)[0] && p.material === m.id)))
            : [];
          const faint = [...new Set(timbers.flatMap((m) => grainNote(speciesOf(m)) ?? []))];
          return json(200, {
            text:
              `Done: ${what} now ${id === "raw" ? "bare timber" : `finished with ${finishLabel(id)}`}${on}. It's one change the woodworker can undo, and Woodchuck's Claude will be told.${faint.map((n) => ` ${n}.`).join("")}` +
              (windows ? " The Woodchuck window shows it now." : " No Woodchuck window is open to show it; woodchuck_picture can draw it.") +
              did(before),
          });
        }
        case "POST /api/mcp/stock": {
          const b = await mine();
          const caller = callerOf(b);
          const design = project.design;
          const plan = (d: typeof design) => cuttingPlanText(cutLayout(d, cutList(d, derive(d)))).join("\n");
          const clear = (v: unknown) => (v === undefined ? undefined : v === null || (Array.isArray(v) && v.length === 0) ? null : v);
          const fields = { owned: clear(b.owned), widths_mm: clear(b.widths_mm), lengths_mm: clear(b.lengths_mm), kerf_mm: b.kerf_mm };
          const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
          if (!Object.keys(given).length) return json(200, { text: `The cutting plan for ${design.name}:\n${plan(design)}`, plan: true, slug: project.slug });
          const op = { op: "set_stock", ...(b.material === undefined ? {} : { material: b.material }), ...given } as Op;
          let next: typeof design;
          try {
            next = applyOp(design, op);
          } catch (e) {
            if (e instanceof OpError) return json(200, { text: `Nothing changed. ${e.message}` });
            throw e;
          }
          const changes = diffDesigns(design, next);
          if (!changes.length) return json(200, { text: `That's already set, so nothing changed. The cutting plan for ${design.name}:\n${plan(design)}`, plan: true });
          const what = changes.join("; ");
          project.change("you", `${caller.atStart}: ${what.charAt(0).toLowerCase()}${what.slice(1)}`, [op]);
          broadcastState();
          const windows = showInWindows(readViewCommand({ from: caller.name, tab: "make", note: `${what}.` }));
          return json(200, {
            text: `Done: ${what}. It's one change the woodworker can undo.${windows ? " The Woodchuck window shows the Make tab." : ""}${did(design).replace(/(?<=.)$/, "\n") || " "}The cutting plan now:\n${plan(project.design)}`,
            plan: true,
          });
        }
        // What the open window shows right now, as pictures, for another chat
        // such as Crossband: the window is asked over its socket, and the
        // first to answer is sent back. It only reads.
        case "POST /api/screenshot": {
          const withPhoto = (await body()).with_photo === true;
          const windows = openWindows();
          if (!windows.length) return json(200, { ok: true, windows: 0, images: [], shows: "" });
          const id = randomUUID();
          const answer = new Promise<ShotAnswer>((resolve) => shots.set(id, resolve));
          const msg = JSON.stringify({ type: "capture", id, withPhoto });
          for (const ws of windows) ws.send(msg);
          const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), SHOT_WAIT_MS));
          const got = await Promise.race([answer, late]);
          shots.delete(id);
          if (!got) return fail(504, "The Woodchuck window didn't answer in time. It may be asleep in a background tab");
          return json(200, { ok: true, windows: windows.length, images: got.images, shows: got.shows });
        }
        case "POST /api/screenshot/answer": {
          const b = (await body(40_000_000)) as Partial<ShotAnswer> & { id?: string };
          const done = shots.get(String(b.id ?? ""));
          // A late answer, or a second window's, has no one waiting.
          if (!done) return json(200, { ok: true, late: true });
          const images = (Array.isArray(b.images) ? b.images : []).filter((i) => i && i.media_type === "image/jpeg" && typeof i.data === "string").slice(0, 3);
          done({ images, shows: String(b.shows ?? "").slice(0, 2000) });
          return json(200, { ok: true });
        }
        // Where a window has its room photo's camera, or that it has none.
        case "POST /api/photo-camera/answer": {
          const b = await body();
          const done = cameraAsks.get(String(b.id ?? ""));
          if (!done) return json(200, { ok: true, late: true });
          let camera: PhotoCamera | null = null;
          try {
            if (b.camera) camera = readPhotoCamera(b.camera);
          } finally {
            done(b.slug, camera);
          }
          return json(200, { ok: true });
        }
        // A picture of the open design, saved with its renders, for places
        // that can't run the 3D view, such as Crossband.
        case "GET /api/picture": {
          const take = opts.takePicture ?? defaultPicture();
          if (!take) return fail(501, "There's no Chrome on this computer to draw pictures with. Set WOODCHUCK_CHROME to one.");
          if (url.searchParams.get("compare") === "1" && !url.searchParams.get("preview") && variationsOf(store.project.design).length < 2) return fail(400, "This design has no colour variations to compare yet. Add one with woodchuck_variation");
          if (url.searchParams.get("compare") === "versions" && !project.milestones.length) return fail(400, "This design has no named versions to compare yet. Name one with woodchuck_history");
          const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
            const v = url.searchParams.get(key) as T | null;
            return v && allowed.includes(v) ? v : fallback;
          };
          const size = (key: string, fallback: number) => Math.min(Math.max(Math.round(Number(url.searchParams.get(key)) || fallback), 320), 2400);
          try {
            const png = await take({
              look: pick("look", ["finished", "plain"] as const, "finished"),
              lighting: pick("lighting", ["daylight", "evening", "workshop"] as const, "daylight"),
              view: pick("view", ["iso", "front", "top", "left", "right", "back"] as const, "iso"),
              width: size("w", 1280),
              height: size("h", 800),
              ...(url.searchParams.get("preview") ? { preview: String(url.searchParams.get("preview")) } : {}),
              ...(url.searchParams.get("compare") === "1" ? { compare: "colours" as const } : {}),
              ...(url.searchParams.get("compare") === "versions" ? { compare: "versions" as const } : {}),
            });
            const name = store.project.saveRender(png);
            // One opened while it was drawn could be the one in the picture, so then it names neither.
            return json(200, { ok: true, name, url: `/api/renders/${name}`, ...(store.project.slug === project.slug ? { slug: project.slug, design: project.design.name } : {}) });
          } catch (e) {
            return fail(500, `Couldn't draw the picture: ${(e as Error).message}`);
          }
        }
        case "POST /api/projects": {
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const b = await body();
          const name = String(b.name ?? "").trim() || NEW_DESIGN;
          const example = b.example === "record_console";
          const made = store.create(name, example ? recordConsoleOps().filter((o) => o.op !== "rename_design") : []);
          // The example opens with a card that says what it is.
          if (example) {
            made.example = "record_console";
            made.save();
          }
          broadcastState();
          return json(200, { ok: true, slug: made.slug });
        }
        case "POST /api/projects/copy": {
          const b = await mine();
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const name = String(b.name ?? "").trim();
          const made = store.copy(name || undefined);
          broadcastState();
          return json(200, { ok: true, slug: made.slug });
        }
        case "POST /api/projects/import": {
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const d = (await body(5_000_000)).design;
          if (!isDesign(d)) return fail(400, "That file isn't a Woodchuck design");
          store.create(d.name, [], d, "Opened from a file");
          broadcastState();
          return json(200, { ok: true });
        }
        case "GET /api/design.json": {
          res.writeHead(200, {
            "content-type": "application/json",
            "content-disposition": `attachment; filename="${project.slug}.woodchuck.json"`,
          });
          return res.end(JSON.stringify(project.design, null, 2));
        }
        case "GET /api/versions/diff": {
          const sha = url.searchParams.get("sha") ?? "";
          const after = store.versions.show(project.slug, sha);
          if (!after) return fail(404, "There's no such version");
          const before = store.versions.show(project.slug, sha, true) ?? emptyDesign(after.name);
          return json(200, { lines: diffDesigns(before, after, { names: true }) });
        }
        // A design already as that version is left as it is, so sending it twice restores once.
        case "POST /api/versions/restore": {
          const sha = String((await mine()).sha ?? "");
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const before = project.design;
          let back: ReturnType<typeof restoreVersion>;
          try {
            back = restoreVersion(store.versions, project, sha, "you");
          } catch (e) {
            if (e instanceof UnreadableVersion) return fail(400, e.message);
            throw e;
          }
          if (!back) return fail(404, "There's no such version");
          if (back.already) return json(200, { ok: true, already: true });
          broadcastState();
          return json(200, { ok: true, effect: effectText(before, project.design) });
        }
        // A named version's design, to draw beside the piece. The window says which design it's for, in case another has been opened since.
        case "GET /api/versions/design": {
          const m = url.searchParams.get("slug") === project.slug && project.milestones.find((x) => x.sha === url.searchParams.get("sha"));
          const d = m && store.versions.show(project.slug, m.sha);
          return d ? json(200, d) : fail(404, "There's no such named version");
        }
        // Naming a version changes no design. Sent twice, the second finds it done.
        case "POST /api/milestones": {
          const b = await mine();
          try {
            let already: boolean;
            if (b.action === "name") {
              // With no version given, it's the one saved last, which is the design as it is unless Claude is part way through a change.
              if (!b.sha && turn) throw new MilestoneError("Claude is working. Wait or stop it first");
              ({ already } = nameVersion(store.versions, project, String(b.name ?? ""), b.sha ? String(b.sha) : undefined));
            } else {
              if (b.action !== "rename" && b.action !== "remove") throw new MilestoneError("action must be name, rename or remove");
              const name = String(b.name ?? "");
              const next = changeMilestones(project.milestones, b.action === "remove" ? { action: "remove", name } : { action: "rename", name, to: String(b.to ?? "") });
              already = next === project.milestones;
              if (!already) project.setMilestones(next);
            }
            if (!already) broadcastState();
            return json(200, { ok: true, already });
          } catch (e) {
            if (e instanceof MilestoneError) return fail(400, e.message);
            throw e;
          }
        }
        case "POST /api/projects/delete": {
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          store.remove(String((await body()).slug));
          broadcastState();
          return json(200, { ok: true });
        }
        case "POST /api/projects/open": {
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          store.open(String((await body()).slug));
          warmer.start("open");
          broadcastState();
          return json(200, { ok: true });
        }
        // Asks for a warm-up of the open design's prompt cache: from a window coming into view, or another app through MCP.
        // It goes only when the cache has gone cold, so asking often costs nothing.
        case "POST /api/warm": {
          const answer = warmer.start((await body()).from === "mcp" ? "mcp" : "window");
          return json(200, { ok: true, started: answer === "started", answer });
        }
        // Your edits work while Claude does too. Each is a step of its own between Claude's, and Claude hears of it after its current step.
        case "POST /api/ops": {
          const b = await mine();
          const ops = b.ops as Op[];
          if (!Array.isArray(ops) || !ops.length) return fail(400, "ops must be a list");
          const before = project.design;
          project.change("you", String(b.label ?? ops[0]!.op), ops);
          broadcastState();
          // Asked for, the reply says what the change did: sizes that moved, and problems made or fixed.
          return json(200, b.summary === true ? { ok: true, change: editSummary(before, project.design) } : { ok: true });
        }
        // An earlier preview, applied as your own change. One Claude is still
        // waiting on is answered through the chat instead.
        case "POST /api/previews/apply": {
          const id = String((await mine()).id ?? "");
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const item = project.chat.find((c) => c.kind === "preview" && c.id === id);
          if (item?.kind !== "preview") return fail(404, "There's no such preview");
          try {
            project.change("you", `Apply Claude's preview: ${item.title}`, item.ops);
          } catch (e) {
            return fail(400, `It doesn't fit the design as it is now: ${(e as Error).message}`);
          }
          item.status = "applied";
          delete item.error;
          project.save();
          broadcastState();
          return json(200, { ok: true });
        }
        // Named by the change it means, an undo or redo happens once, however often
        // it's sent: a change already where it's asked to go is left there.
        case "POST /api/undo":
        case "POST /api/redo": {
          const asked = (await mine()).change;
          if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          const undo = route === "POST /api/undo";
          if (asked !== undefined && asked !== null) {
            const id = Number(asked);
            const [from, to] = undo ? [project.history, project.redo] : [project.redo, project.history];
            const there = to.find((e) => e.id === id);
            if (there && !from.some((e) => e.id === id)) return json(200, { ok: true, already: true, entry: { id, label: there.label } });
            const at = from.findIndex((e) => e.id === id);
            if (at < 0) return fail(404, `There's no change ${asked}`);
            if (at !== from.length - 1) {
              const first = from.slice(at + 1).reverse().map((e) => e.id);
              return fail(409, `Change ${id} isn't the ${undo ? "latest" : "next to redo"}. ${undo ? "Undo" : "Redo"} ${first.join(", ")} first`);
            }
          }
          const before = project.design;
          const e = undo ? project.undo() : project.redoOne();
          broadcastState();
          return json(200, { ok: true, entry: e ? { id: e.id, label: e.label } : null, effect: effectText(before, project.design) });
        }
        case "POST /api/chat": {
          const b = await mine(30_000_000);
          let text = String(b.text ?? "").trim();
          if (!text) return fail(400, "Write a message first");
          // An answer to a part names the card it was clicked on, by its proposal.
          // Publishing must name one. An old page that only approves needn't.
          const answer = b.part === "approve" || b.part === "share" || b.part === "changes" ? b.part : null;
          const named = typeof b.proposal === "string" && b.proposal ? b.proposal : null;
          settleCards(project);
          if (answer === "approve" || answer === "share") {
            // A second click finds its card answered, and may find Claude busy with the first.
            const seen = named ? project.chat.findLast((c) => c.kind === "part" && c.proposal === named) : undefined;
            const done = seen?.kind === "part" && seen.status !== "proposed" ? answeredAlready(seen, answer === "share") : null;
            if (done) return done.code === 200 ? json(200, { ok: true, already: true }) : fail(409, done.error);
            // Queued behind Claude's work it would lose its answer, so it isn't taken.
            if (turn) return fail(409, "Claude is working. Wait or stop it first.");
          }
          const waitingCard = (c: ChatItem) => c.kind === "part" && c.status === "proposed" && (!named || c.proposal === named);
          if (!turn && answer && ((named && !project.chat.some(waitingCard)) || (answer === "share" && !named))) {
            broadcastState();
            return fail(409, "This answer changed nothing. That part isn't waiting for an answer in the open design. The parts library shows what you have.");
          }
          const selection = Array.isArray(b.selection) ? b.selection.map(String) : [];
          const raw = Array.isArray(b.images) ? (b.images as { media_type?: string; data?: string }[]) : [];
          if (raw.length > MAX_IMAGES) return fail(400, `Attach up to ${MAX_IMAGES} files at a time`);
          const images: { media_type: AttachmentType; data: string; name: string }[] = [];
          for (const img of raw) {
            const ext = ATTACHMENT_TYPES[img.media_type ?? ""];
            if (!ext || typeof img.data !== "string") return fail(400, "Attach JPEG, PNG, WebP or GIF pictures, or a PDF");
            const bytes = Buffer.from(img.data, "base64");
            const limit = ext === "pdf" ? 20 : 5;
            if (bytes.length > limit * 1024 * 1024) return fail(400, `Each ${ext === "pdf" ? "PDF" : "picture"} must be under ${limit} MB`);
            images.push({ media_type: img.media_type as AttachmentType, data: img.data, name: project.saveReference(bytes, ext) });
          }
          const pins = parsePins(b.pins);
          if (pins === null) return fail(400, "Pins must each have a number, a part, a face and a point in mm");
          let view: TurnInput["view"];
          if (b.view) {
            const v = b.view as { media_type?: string; data?: string; opened?: unknown; through?: unknown };
            if ((v.media_type !== "image/jpeg" && v.media_type !== "image/png") || typeof v.data !== "string") {
              return fail(400, "The view must be a JPEG or PNG picture");
            }
            const bytes = Buffer.from(v.data, "base64");
            if (bytes.length > 5 * 1024 * 1024) return fail(400, "The view picture must be under 5 MB");
            // What Show me opened or made see-through goes to Claude by id, never by name, so nothing else can ride along.
            const ids = (x: unknown) => (Array.isArray(x) ? x.filter((id): id is string => typeof id === "string" && /^[\w.#-]{1,80}$/.test(id)).slice(0, 12) : []);
            const [opened, through] = [ids(v.opened), ids(v.through)];
            view = {
              media_type: v.media_type,
              data: v.data,
              name: project.saveReference(bytes, v.media_type === "image/png" ? "png" : "jpg"),
              ...(opened.length ? { opened } : {}),
              ...(through.length ? { through } : {}),
            };
          }
          const input: TurnInput = { text, selection, images, pins, ...(view ? { view } : {}) };
          // While Claude works, a message waits for its next step. It shows in the chat at once.
          if (turn) {
            const line = userLine(input, true);
            project.addChat(line);
            project.queued.push({ item: line.id, input });
            project.save();
            send({ type: "chat", item: line });
            return json(202, { ok: true, steered: true, item: line.id });
          }
          // Approving a part keeps it on this computer before Claude hears about
          // it. It's published only for "share", and its pull request opens in
          // the background, so GitHub never holds up the chat. A plain yes to a
          // waiting part keeps it too, and never publishes.
          const card = project.chat.findLast(waitingCard);
          if (card?.kind === "part") {
            const proposal = library.proposals().find((p) => p.id === card.proposal);
            const partWaits = !!project.pending?.waiting.some((w) => w.kind === "part");
            const bare = !images.length && !pins.length;
            const yes = (b.part === undefined || b.part === "changes") && partWaits && bare ? plainYes(text) : null;
            if (!proposal && (answer === "approve" || answer === "share")) {
              return fail(409, "The proposal for this part can't be found, so nothing was saved or published. Ask Claude to propose it again.");
            }
            // A message in the box still goes, and closes a card nothing can answer.
            if (!proposal && answer === "changes") card.status = "changes_requested";
            if (proposal && (answer === "approve" || answer === "share" || yes)) {
              const other = library.holdsOtherVersion(proposal.part);
              text += `\n\n${usePart(project, proposal, answer === "share")}`;
              if (yes === "share" && !other) {
                text += `\n\n(They mentioned publishing, but typed words never publish. ${repo ? "The publish button is in the parts library." : "GitHub is off."})`;
              }
            } else if (proposal && answer === "changes") {
              library.decline(proposal.id);
              card.status = "changes_requested";
            }
          }
          // A preview waiting for an answer is applied only when you click Apply.
          // Any other reply leaves the design alone, and Claude hears which.
          const preview = [...project.chat].reverse().find((c) => c.kind === "preview" && c.status === "proposed");
          if (preview?.kind === "preview" && project.pending?.waiting.some((w) => w.kind === "preview")) {
            if (b.preview === "apply") {
              try {
                project.change("claude", preview.title, preview.ops);
                preview.status = "applied";
                text += "\n\n(Applied as one change.)";
              } catch (e) {
                preview.status = "failed";
                preview.error = (e as Error).message;
                text += `\n\n(It couldn't be applied to the design as it is now: ${preview.error})`;
              }
            } else {
              preview.status = "not_applied";
              if (b.preview !== "not_now") text += "\n\n(The preview wasn't applied.)";
            }
          }
          if ((b.plan === "approve" || b.plan === "changes") && project.design.plan) {
            project.change("you", b.plan === "approve" ? "Approve the plan" : "Ask for plan changes", [
              { op: "set_plan_status", status: b.plan === "approve" ? "approved" : "changes_requested" },
            ]);
            // The reply itself tells Claude, so this isn't worth a note.
            project.notes.pop();
          }
          void startTurn({ ...input, text });
          // The turn has put your message in the chat by now, and that line names the request.
          return json(202, { ok: true, job: project.job?.id });
        }
        // A photo of the room to place the design in.
        case "POST /api/backdrop": {
          const b = await mine(30_000_000);
          const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[String(b.media_type)];
          if (!ext || typeof b.data !== "string") return fail(400, "Send a JPEG, PNG or WebP photo");
          const bytes = Buffer.from(b.data, "base64");
          if (bytes.length > 20 * 1024 * 1024) return fail(400, "The photo must be under 20 MB");
          project.backdrop = project.saveReference(bytes, ext);
          project.save();
          broadcastState();
          return json(200, { ok: true, name: project.backdrop });
        }
        // The AI blend: OpenAI relights the placed piece to match the room.
        case "POST /api/blend": {
          const key = process.env.OPENAI_API_KEY;
          const blend = opts.blend ?? (key ? openAiBlend(key) : null);
          if (!blend) return fail(501, "The AI blend needs an OpenAI API key. Add OPENAI_API_KEY to the .env file in the Woodchuck folder, then restart Woodchuck.");
          const b = await mine(40_000_000);
          const size = String(b.size) as BlendSize;
          if (!BLEND_SIZES.includes(size) || typeof b.image !== "string" || typeof b.mask !== "string") {
            return fail(400, `Send image and mask as base64 PNGs and a size of ${BLEND_SIZES.join(", ")}`);
          }
          try {
            const png = await blend({ image: Buffer.from(b.image, "base64"), mask: Buffer.from(b.mask, "base64"), size });
            const name = project.saveRender(png);
            return json(200, { ok: true, url: `/api/renders/${name}` });
          } catch (e) {
            // OpenAI's own words can carry part of a key, so they stay in the log and the browser gets plain ones.
            if (e instanceof BlendError) return fail(502, e.message);
            console.error(`The AI blend failed: ${(e as Error).message}`);
            return fail(502, "The AI blend didn't work. The log on the computer running Woodchuck says why.");
          }
        }
        case "POST /api/backdrop/clear": {
          await mine();
          delete project.backdrop;
          project.save();
          broadcastState();
          return json(200, { ok: true });
        }
        // Against a wall, or free in the room, from the Look menu.
        case "POST /api/stands": {
          const b = await mine();
          if (!STANDS.includes(b.stands as Stands)) return fail(400, `stands must be one of ${STANDS.join(", ")}`);
          stand(b.stands as Stands);
          return json(200, { ok: true });
        }
        // The space between pieces side by side, from the slider. It's how they're shown, so it's no change to the design.
        case "POST /api/spacing": {
          const b = await mine();
          let mm: number | "usual";
          try {
            mm = readViewCommand({ spacingMm: b.spacing_mm }).spacingMm!;
          } catch (e) {
            return fail(400, (e as Error).message);
          }
          space(mm);
          return json(200, { ok: true });
        }
        case "POST /api/projects/star": {
          const b = await body();
          try {
            store.setStarred(String(b.slug ?? ""), b.starred === true);
          } catch (e) {
            return fail(404, (e as Error).message);
          }
          broadcastState();
          return json(200, { ok: true });
        }
        case "POST /api/model": {
          const m = (await mine()).model;
          if (!isModel(m)) return fail(400, `Pick one of ${MODELS.map((x) => x.id).join(", ")}`);
          project.model = m;
          project.save();
          broadcastState();
          return json(200, { ok: true });
        }
        case "POST /api/chat/stop":
          await mine();
          turn?.stop();
          return json(200, { ok: true });
        case "GET /api/cutlist.csv": {
          const d = derive(project.design);
          res.writeHead(200, {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="${project.slug}-cut-list.csv"`,
          });
          return res.end(cutListCsv(cutList(project.design, d), fixingsList(project.design, d)));
        }
        // The Library tab: every part, merged or pending, with the designs that use it.
        case "GET /api/library": {
          const { parts, pending, broken } = library.list();
          let found;
          try {
            found = searchParts(parts, url.searchParams.get("q") ?? "", url.searchParams.get("kind") ?? "");
          } catch (e) {
            return fail(400, (e as Error).message);
          }
          const uses = store.partUses();
          return json(200, {
            total: parts.length,
            parts: found.map((part) => ({ part, ...(pending[part.id] ? { pending: pending[part.id] } : {}), used_by: uses[part.id] ?? [] })),
            broken,
          });
        }
        // Tries a part's pull request again, after GitHub couldn't be reached.
        case "POST /api/library/retry": {
          const id = String((await body()).id ?? "");
          const status = library.list().pending[id];
          if (!status) return fail(404, `There's no part "${id}" waiting for a pull request`);
          // Retry finishes a publish you asked for, and never starts one.
          if (status.state === "kept") return fail(409, repo ? `${id} is kept on this computer. Publish it from the parts library if you want it on GitHub.` : GITHUB_OFF);
          if (status.state === "open" && status.auto_merge) return json(200, { ok: true, url: status.url });
          if (!repo) return fail(409, GITHUB_OFF);
          const done = await share(id, repo);
          return done.error ? fail(502, `The pull request isn't finished: ${done.error}`) : json(200, { ok: true, url: done.url });
        }
        // Publishes a part kept on this computer, from the parts library. Sent again, it opens nothing new.
        case "POST /api/library/share": {
          const id = String((await body()).id ?? "");
          const status = library.list().pending[id];
          if (!status) return library.get(id) ? json(200, { ok: true }) : fail(404, `There's no part "${id}" in the library`);
          if (status.state === "open" && status.auto_merge) return json(200, { ok: true, url: status.url });
          if (!repo) return fail(409, GITHUB_OFF);
          const done = await publish(id, repo);
          return done.error ? fail(502, `The pull request isn't finished: ${done.error}`) : json(200, { ok: true, url: done.url });
        }
        // The parts library for another chat: list it, use a waiting part, publish one or remove one.
        case "POST /api/mcp/part": {
          const b = await body();
          settleCards(project);
          const { parts, pending } = library.list();
          const proposals = library.proposals().filter((p) => p.status === "proposed");
          const say = (said: string) => json(200, { text: said });
          if (b.action === "list") return say(partsText(parts, pending, proposals.map((p) => p.part)));
          if (b.action !== "use" && b.action !== "share" && b.action !== "remove") return fail(400, "action is one of list, use, share, remove");
          const id = String(b.part ?? "");
          const held = parts.some((p) => p.id === id);
          const status = pending[id];
          if (b.action === "remove") {
            if (!held) return say(`Nothing changed. "${id}" isn't in the library.`);
            if (!status) return say(`Nothing changed. ${id} is in the repo's parts folder, which the app never changes.`);
            if (b.confirmed !== true) return say(`Nothing changed. Removing ${id} can't be undone. Once the woodworker says yes, send confirmed true.`);
            try {
              library.remove(id);
            } catch (e) {
              return say(`Nothing changed. ${(e as Error).message}.`);
            }
            broadcastState();
            return say(`Removed ${id} from the library. Designs that use it keep their own copy of its specs.`);
          }
          const asked = b.action === "share";
          const proposal = proposals.findLast((p) => p.part.id === id);
          if (!proposal && !held) {
            return say(`Nothing changed. There's no part "${id}" waiting or in the library. woodchuck_part with action list gives the ids.`);
          }
          if (!proposal) {
            const where = `${id} is in the library already: ${partWhere(status)}.`;
            if (!asked) return say(`Nothing changed. ${where}`);
            if (!status || (status.state === "open" && status.auto_merge)) return say(`Nothing changed. ${where}`);
          }
          if (asked && !repo) return say(`Nothing changed. ${GITHUB_OFF}`);
          if (asked && b.confirmed !== true) {
            return say(`Nothing changed. Publishing ${id} is public and can't be fully taken back. Send confirmed true only once the woodworker has asked to publish it.`);
          }
          if (proposal) {
            const here = project.chat.some((c) => c.kind === "part" && c.proposal === proposal.id && c.status === "proposed");
            const waits = project.pending?.waiting ?? [];
            const answers = !turn && here && waits.length > 0 && waits.every((w) => w.kind === "part");
            const other = library.holdsOtherVersion(proposal.part);
            const note = usePart(project, proposal, asked);
            if (answers) void startTurn({ text: `${asked ? "Use this part, and publish it on GitHub." : "Use this part."}\n\n${note}`, selection: [], images: [], pins: [] });
            // With no turn to carry it, Claude hears with its next message.
            else if (here) {
              project.news.push(`the woodworker answered your proposed part from another chat: ${note.slice(1, -1).replace(/\.$/, "")}`);
              project.save();
            }
            const did = other
              ? `Nothing was saved or published. The library holds a different version of ${id}.`
              : `${id} is in the library: ${partWhere(library.list().pending[id])}.`;
            return say(answers ? `${did} Woodchuck's Claude has been told and is carrying on, and woodchuck_reply gives its answer.` : did);
          }
          const done = await publish(id, repo!);
          return say(done.error ? `The pull request for ${id} isn't finished: ${done.error}` : `Published ${id}. Its pull request: ${done.url}`);
        }
        // Takes a kept part, or one whose pull request was closed, out of the library. The designs that use it keep their own copy of its specs.
        case "POST /api/library/remove": {
          const id = String((await body()).id ?? "");
          if (!library.list().pending[id]) return fail(404, `There's no part "${id}" that can be removed`);
          try {
            library.remove(id);
          } catch (e) {
            return fail(409, (e as Error).message);
          }
          broadcastState();
          return json(200, { ok: true });
        }
        // Asks GitHub about the open pull requests now, instead of waiting for the next check.
        case "POST /api/library/sync": {
          if (!repo) return fail(409, GITHUB_OFF);
          const closed = await syncParts();
          return json(200, { ok: true, closed });
        }
        case "GET /api/drawings.pdf": {
          const { only } = onlyOf(url.searchParams.get("only"));
          // Opens in the browser, ready to print.
          res.writeHead(200, {
            "content-type": "application/pdf",
            "content-disposition": `inline; filename="${drawingsFileName(project.slug, only)}"`,
          });
          return res.end(drawingsPdf(drawingsAsked(url.searchParams), { title: project.design.name }));
        }
        // The design for Blender, with the drawers and doors asked for open.
        case "GET /api/blender.glb": {
          // The window names its design, and so does a link with a camera, since each is made for that one.
          const slug = url.searchParams.get("slug");
          if (slug !== null && slug !== project.slug) throw new OtherDesign(meantFor(slug), !store.list().some((p) => p.slug === slug));
          const sent = url.searchParams.get("camera");
          if (sent !== null && slug === null) return fail(400, "A camera needs the slug of the design it's for");
          let camera: PhotoCamera | null = null;
          if (sent !== null) {
            try {
              camera = cameraFor(project, JSON.parse(sent));
            } catch (e) {
              if (e instanceof SyntaxError) return fail(400, "camera takes JSON");
              throw e;
            }
          }
          const { glb } = blenderFile(project.design, openAsked(url.searchParams), camera);
          res.writeHead(200, {
            "content-type": "model/gltf-binary",
            "content-disposition": `attachment; filename="${project.slug}.glb"`,
          });
          return res.end(glb);
        }
        case "GET /api/cutting-plan.pdf": {
          // Opens in the browser, ready to print and take to the saw.
          const sheets = cuttingPlan(project.design, derive(project.design), paperOf(url.searchParams.get("paper")));
          res.writeHead(200, {
            "content-type": "application/pdf",
            "content-disposition": `inline; filename="${project.slug}-cutting-plan.pdf"`,
          });
          return res.end(drawingsPdf(sheets, { title: `${project.design.name}: cutting plan` }));
        }
        case "POST /api/tool-requests/issue": {
          const b = await body();
          const id = String(b.id ?? "");
          const req = store.toolRequests().find((x) => x.id === id);
          if (!req) return fail(404, `There's no tool request "${id}"`);
          if (req.issue_url) return json(200, { ok: true, url: req.issue_url });
          if (!repo) return fail(409, GITHUB_OFF);
          // The issue is public. Where it came up is text from your design, so it goes in only when you tick the box for it.
          const withExample = b.include_example === true;
          try {
            const url = await (opts.fileIssue ?? ((t, text) => fileIssue(repo, t, text)))(`Build the ${req.name} tool Claude asked for`, toolIssueBody(req, { example: withExample }));
            store.setToolRequestIssue(id, url);
            broadcastState();
            return json(200, { ok: true, url });
          } catch (e) {
            return fail(502, `Couldn't file it on GitHub: ${(e as Error).message}`);
          }
        }
        case "POST /api/tool-requests/sync": {
          if (!repo) return fail(409, GITHUB_OFF);
          const changed = await syncTools();
          return json(200, { ok: true, changed: changed.map((r) => ({ id: r.id, status: r.status })) });
        }
        case "POST /api/tool-requests/status": {
          const b = await body();
          if (!isToolRequestStatus(b.status)) return fail(400, `Pick a status of ${TOOL_REQUEST_STATUSES.join(", ")}`);
          try {
            store.setToolRequestStatus(String(b.id ?? ""), b.status);
          } catch (e) {
            return fail(404, (e as Error).message);
          }
          broadcastState();
          return json(200, { ok: true });
        }
        // Your workshop: the tools you have, your usual finishes, and the language and country Claude uses.
        case "GET /api/workshop":
          return json(200, workshopState());
        case "POST /api/workshop": {
          try {
            store.setWorkshop(await body(50_000));
          } catch (e) {
            if (e instanceof WorkshopError) return fail(400, e.message);
            throw e;
          }
          return json(200, workshopState());
        }
      }
      // The plan views as one picture, for saving: front, top, left and iso.
      if (req.method === "GET" && url.pathname === "/api/plans.png") {
        const png = renderPng(project.design, ["front", "top", "left", "iso"], { xray: url.searchParams.get("xray") === "1" });
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(png);
      }
      const view = /^\/api\/views\/([a-z]+)\.svg$/.exec(url.pathname);
      if (req.method === "GET" && view) {
        const name = view[1] as ViewName;
        if (!(VIEW_NAMES as readonly string[]).includes(name)) return fail(404, "No such view");
        const r = renderView(name, derive(project.design), {
          labels: url.searchParams.get("labels") !== "0",
          width: Number(url.searchParams.get("w") || 800),
          height: Number(url.searchParams.get("h") || 600),
          highlight: url.searchParams.getAll("hl"),
          xray: url.searchParams.get("xray") === "1",
          paper: paperFromParams(url.searchParams),
        });
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(r.svg);
      }
      // One sheet of the workshop drawings, to look at without a PDF reader.
      const drawing = /^\/api\/drawings\/(\d+)\.svg$/.exec(url.pathname);
      if (req.method === "GET" && drawing) {
        const sheet = workshopDrawings(project.design, derive(project.design), paperOf(url.searchParams.get("paper")))[Number(drawing[1]) - 1];
        if (!sheet) return fail(404, "No such sheet");
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(sheetSvg(sheet));
      }
      const ref = /^\/api\/references\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && ref) {
        const file = project.referencePath(ref[1]!);
        if (!file) return fail(404, "No such picture");
        const ext = file.split(".").pop()!;
        res.writeHead(200, { "content-type": ext === "jpg" ? "image/jpeg" : ext === "pdf" ? "application/pdf" : `image/${ext}` });
        return createReadStream(file).pipe(res);
      }
      const render = /^\/api\/renders\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && render) {
        const file = project.renderPath(render[1]!);
        if (!file) return fail(404, "No such render");
        res.writeHead(200, { "content-type": "image/png" });
        return createReadStream(file).pipe(res);
      }
      if (req.method === "GET" && !url.pathname.startsWith("/api/") && existsSync(webDist)) {
        const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        let file = path.resolve(webDist, rel);
        if (!file.startsWith(webDist) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(webDist, "index.html");
        const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : file.endsWith(".svg") ? "image/svg+xml" : "text/html";
        res.writeHead(200, { "content-type": type });
        return createReadStream(file).pipe(res);
      }
      return fail(404, "Not found");
    } catch (e) {
      if (e instanceof OpError) return fail(400, e.message);
      // Marked, so the window can say so wherever you are by now.
      if (e instanceof OtherDesign) return json(409, { error: e.message, other_design: true, slug: store.project.slug, ...(e.gone ? { gone: true } : {}) });
      if (e instanceof TooLarge) return fail(413, "That's too large to send");
      return fail(500, (e as Error).message);
    }
  }

  // Pictures come from a Chrome on this computer, loading this server's own page.
  let chromeTaker: TakePicture | null | undefined;
  const defaultPicture = () => {
    if (chromeTaker === undefined) {
      const chrome = findChrome();
      chromeTaker = chrome ? chromePicture(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, chrome) : null;
    }
    return chromeTaker;
  };

  // ---- the fence and the lock ----

  let funnel: string | null = null;
  /** Asks Tailscale once whether Funnel is on for this port, and serves nothing while it is. */
  const checkFunnel = async () => {
    if (!opts.funnel) return null;
    const port = (server.address() as AddressInfo | null)?.port ?? PORT;
    let exposed: string | null = null;
    try {
      exposed = funnelExposes(await opts.funnel.status(), port);
    } catch {
      exposed = null;
    }
    if (exposed && !funnel) {
      console.warn(funnelText(exposed));
      for (const ws of sockets) ws.close(1013, "Funnel is on");
    } else if (!exposed && funnel) {
      console.warn("Tailscale Funnel is off again, so Woodchuck is serving.");
    }
    funnel = exposed;
    return exposed;
  };
  const funnelTimer = opts.funnel && opts.funnel.everyS > 0 ? setInterval(() => void checkFunnel(), opts.funnel.everyS * 1000) : null;
  funnelTimer?.unref();

  const authRoute = lockRoutes({ lock, fence, browserOrigin: ownOrigin });

  type Refusal = { status: number; message: string; page?: string };
  /**
   * The checks every request and socket meets, in order: Funnel, the fence,
   * cross-site requests, then the lock. Null lets it through.
   */
  function gate(req: IncomingMessage, pathname: string): Refusal | null {
    const loopback = fromThisComputer(req);
    // Loopback health and busy still answer, so a restart script doesn't mistake the refusal for a crash.
    if (funnel && !(loopback && (pathname === "/api/health" || pathname === "/api/busy"))) {
      return { status: 503, message: funnelText(funnel), ...(pathname.startsWith("/api/") || pathname === "/ws" ? {} : { page: funnelPage(funnel) }) };
    }
    const seen = screen(fence, req);
    if (!seen.ok) return seen;
    if (crossSite(req, pathname)) return { status: 403, message: "Requests to the API from other sites are refused." };
    // On a tailnet address, every /api route outside the login surface, and the socket, need a session.
    const locked = !seen.loopback && (pathname === "/ws" || (pathname.startsWith("/api/") && !LOGIN_SURFACE.has(pathname)));
    if (locked && !lock.sessionOk(sessionFrom(req.headers.cookie))) {
      return { status: 401, message: lock.enrolled ? "Woodchuck is locked. Sign in first." : "Set an owner password first, with the recovery secret." };
    }
    return null;
  }

  const server = createServer((req, res) => {
    // No page may show Woodchuck in a frame, where it could steer your clicks. Set here, so every answer carries it.
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "frame-ancestors 'none'");
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const refused = gate(req, url.pathname);
    if (refused) {
      res.writeHead(refused.status, { "content-type": refused.page ? "text/html; charset=utf-8" : "application/json", "cache-control": "no-store" });
      return res.end(refused.page ?? JSON.stringify({ error: refused.message }));
    }
    void handle(req, res, url);
  });
  if (opts.funnel && opts.funnel.everyS > 0) server.once("listening", () => void checkFunnel());
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    // HTTP checks don't run on an upgrade, so the socket meets the same ones here.
    verifyClient: (info, done) => {
      const refused = gate(info.req, "/ws");
      if (refused) done(false, refused.status, refused.message);
      else done(true);
    },
  });
  wss.on("connection", (ws, req) => {
    if (!fromThisComputer(req)) socketSessions.set(ws, sidHash(sessionFrom(req.headers.cookie) ?? ""));
    sockets.add(ws);
    if (new URL(req.url ?? "/", "http://localhost").searchParams.get("role") === "render") renderSockets.add(ws);
    ws.send(JSON.stringify({ type: "state", state: snapshot() }));
    ws.on("close", () => sockets.delete(ws));
    // A broken connection closes itself. With nothing listening, Node would end the whole server over it.
    ws.on("error", (e) => console.warn(`A live-updates connection was dropped: ${e.message}`));
  });

  /** Stops the server, its sockets and any state broadcast still queued. */
  const close = () =>
    new Promise<void>((resolve) => {
      if (pendingState) clearTimeout(pendingState);
      pendingState = null;
      if (toolTimer) clearInterval(toolTimer);
      if (firstCheck) clearTimeout(firstCheck);
      if (funnelTimer) clearInterval(funnelTimer);
      clearInterval(sessionSweep);
      closing = true;
      turn?.stop();
      // A summary still being written is abandoned. The next turn's end asks again.
      summaries.stop();
      warmer.close();
      for (const ws of sockets) ws.terminate();
      wss.close();
      // A snapshot being written finishes first, so nothing is left half done.
      const stopped = backups.stop();
      server.close(() => void stopped.then(() => resolve()));
      server.closeAllConnections();
    });

  return { server, store, snapshot, close, lock, checkFunnel, backups, summaries, warmer };
}

class TooLarge extends Error {}
/** A request named a design that isn't the one open. */
class OtherDesign extends Error {
  /** gone says the one it named has been deleted, so there's no going back to it. */
  constructor(message: string, readonly gone: boolean) {
    super(message);
  }
}

/**
 * The spec, written as an issue for Claude Code to
 * build from. Where it came up is text from your design, so it's left out
 * unless you ask for it.
 */
export function toolIssueBody(
  r: { id: string; name: string; purpose: string; example: string; inputs: string; effect: string; check: string; stopgap?: string; count: number },
  opts: { example?: boolean } = {},
): string {
  return [
    `Claude in Woodchuck needed a tool the app doesn't have yet, so it stopped rather than fake it. ${r.purpose}`,
    "",
    ...(opts.example ? [`Where it came up: ${r.example}`, ""] : []),
    "Risk of acting: small. It's a new deterministic tool with its own tests. Risk of leaving it: designs that need it stay flagged and can't be marked ready to cut.",
    "",
    `What prompted it: tool request ${r.id} in the Woodchuck app, asked for ${r.count === 1 ? "once" : `${r.count} times`}.`,
    "",
    "## Spec",
    "",
    `- **Inputs:** ${r.inputs}`,
    `- **What it changes:** ${r.effect}`,
    `- **How to check it:** ${r.check}`,
    ...(r.stopgap ? [`- **Meanwhile:** ${r.stopgap}`] : []),
    "",
    "Filed from the Woodchuck app.",
  ].join("\n");
}

function fileIssue(repo: string, title: string, body: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let target: string;
    try {
      target = parseRepo(repo).full;
    } catch (e) {
      return reject(e);
    }
    execFile("gh", ["issue", "create", "-R", target, "--title", title, "--body", body], { timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).trim()));
      const url = stdout.trim().split("\n").pop() ?? "";
      if (!/^https:\/\/github\.com\//.test(url)) return reject(new Error("GitHub didn't return an issue link"));
      resolve(url);
    });
  });
}

/** Enough of a design's shape to open it; the checks report anything else. */
function isDesign(d: unknown): d is Design {
  if (typeof d !== "object" || d === null) return false;
  const o = d as Record<string, unknown>;
  const lists = ["params", "materials", "parts", "unverified", "joints", "arrays", "hardware", "rules"];
  if (o.schema !== 1 || typeof o.name !== "string" || !lists.every((k) => Array.isArray(o[k])) || !variationsHold(o)) return false;
  try {
    derive(d as Design);
    return propSourcesHold(d as Design);
  } catch {
    return false;
  }
}

const FACE_NAMES = ["left", "right", "bottom", "top", "back", "front"];

/** Checks pins from the app. Returns null when any is malformed. */
function parsePins(raw: unknown): Pin[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 20) return null;
  const out: Pin[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    const pt = p?.point_mm;
    if (
      !Number.isInteger(p?.n) ||
      typeof p?.part !== "string" ||
      !FACE_NAMES.includes(String(p?.face)) ||
      !Array.isArray(pt) ||
      pt.length !== 3 ||
      pt.some((v) => typeof v !== "number" || !Number.isFinite(v))
    ) {
      return null;
    }
    out.push({ n: p.n as number, part: p.part, face: String(p.face), point_mm: [pt[0], pt[1], pt[2]] });
  }
  return out;
}

const MAX_IMAGES = 4;
const ATTACHMENT_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
};

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let host: string;
  try {
    host = bindHost(process.env.WOODCHUCK_HOST);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  const script = process.env.WOODCHUCK_SCRIPT;
  const trusted = parseTrustedHosts(process.env.WOODCHUCK_TRUSTED_HOSTS);
  const fence = makeFence(trusted, flag(process.env.WOODCHUCK_TAILSCALE_IDENTITY_REQUIRED, true));
  const origin = browserOrigin({
    explicit: process.env.WOODCHUCK_BROWSER_ORIGIN,
    trusted,
    tailscalePort: Number(process.env.WOODCHUCK_TAILSCALE_PORT) || DEFAULT_TAILSCALE_PORT,
    port: PORT,
  });
  // The Funnel check only reads Tailscale's serve config. With no tailscale command there's nothing to ask.
  const everyS = seconds(process.env.WOODCHUCK_FUNNEL_CHECK_S, DEFAULT_FUNNEL_CHECK_S);
  const { PATH = "" } = process.env;
  const bin = everyS > 0 ? findTailscale(PATH, process.env.WOODCHUCK_TAILSCALE_BIN) : null;
  const { server, lock } = createApp({
    dataDir: DATA,
    backup: readBackupSettings(
      {
        intervalHours: process.env.WOODCHUCK_BACKUP_INTERVAL_HOURS,
        keep: process.env.WOODCHUCK_BACKUP_KEEP,
        mirrorDir: process.env.WOODCHUCK_BACKUP_MIRROR_DIR,
        mirrorKeep: process.env.WOODCHUCK_BACKUP_MIRROR_KEEP,
      },
      ROOT,
    ),
    fence,
    browserOrigin: origin,
    ...(process.env.WOODCHUCK_RECOVERY_SECRET ? { recoverySecret: process.env.WOODCHUCK_RECOVERY_SECRET } : {}),
    ...(bin ? { funnel: { status: tailscaleServeStatus(bin), everyS } } : {}),
    ...(script ? { client: scriptFromFile(script) } : {}),
  });
  if (script) console.log(`Playing back replies from ${script} instead of calling Claude`);
  server.listen(PORT, host, () => {
    console.log(`Woodchuck server on http://127.0.0.1:${PORT} (data in ${DATA})`);
    if (trusted.length) console.log(`Tailnet names: ${trusted.join(", ")}. Open Woodchuck at ${origin}`);
    if (trusted.length && everyS > 0 && !bin) console.log("Funnel check: no tailscale command found, so it can't run. Set WOODCHUCK_TAILSCALE_BIN.");
    for (const line of lock.startupLines(trusted.length > 0)) console.log(line);
  });
}
