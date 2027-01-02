// What Claude is doing right now, read from its reply as it streams in, and
// how long the turn has spent thinking, looking things up and writing. The
// window and other chats both take their words from here, through the
// request's record. Nothing unchecked reaches the design: a tool call that's
// still being written is only counted, and runs once the reply ends.

import type Anthropic from "@anthropic-ai/sdk";
import { quotedWords, type Doing } from "./progress.js";
import { EDIT_TOOLS } from "./tools.js";

type StreamEvent = Anthropic.Beta.BetaRawMessageStreamEvent;

/** What a turn's waiting time is sorted into. Tools running here are timed apart, as tool_ms. */
type Spent = "thinking" | "looking" | "writing";

export const THINKING: Doing = { stage: "thinking" };
const LOOKING: Doing = { stage: "looking something up" };
export const TALKING: Doing = { stage: "writing to you" };
export const RETRYING: Doing = { stage: "waiting to try again" };
export const DRAWING: Doing = { stage: "drawing the design" };

/** The words for a tool whose name says what it's for, as it's written and as it runs. */
const TOOL_STAGES: Record<string, string> = {
  check_design: "checking the design",
  verify_against_plan: "checking the design against the plan",
  render_views: DRAWING.stage,
  get_design: "reading the design",
  get_part: "reading the design",
  get_cut_list: "reading the cut list",
  explain: "reading the design",
  measure: "measuring",
  list_library_parts: "reading the parts library",
  ask_user: "writing a question",
  submit_plan: "writing a plan",
  preview_change: "writing a suggested change",
  propose_library_part: "writing up a part for the library",
};

const edits = (tool: string) => tool === "apply_edits" || EDIT_TOOLS.has(tool);

/** What Claude is doing while it writes a call to a tool. */
function writing(tool: string, newDesign: boolean): string {
  return TOOL_STAGES[tool] ?? (edits(tool) ? (newDesign ? "writing the design" : "writing the changes") : "choosing its next step");
}

/** What Claude is doing while a tool it called runs. */
export function running(tool: string): Doing {
  return { stage: TOOL_STAGES[tool] ?? (edits(tool) ? "making the changes" : "taking its next step") };
}

/** The site a page is on, or null for an address that isn't one. */
function siteOf(url: unknown): string | null {
  try {
    return new URL(String(url)).hostname || null;
  } catch {
    return null;
  }
}

export interface LookUp {
  id: string;
  name: string;
  input: unknown;
}

/** The longest a look-up's line can be, in characters. recall_chat cuts a line there, so its closing quote is always kept. */
const LINE_MAX = 600;

/** A look-up's line in the chat. Its words come from Claude or the web, so they're quoted, on one line and never past LINE_MAX. */
export function lookUpLine({ name, input }: LookUp): string {
  const { query, url } = (input ?? {}) as { query?: unknown; url?: unknown };
  const line = (start: string, words: unknown) => `${start} ${quotedWords(words, LINE_MAX - start.length - 3)}`;
  if (name === "web_search") return line("search the web for", query ?? "");
  if (name === "web_fetch") return url ? line("read", url) : "read a page";
  // Chats from before the web tools were called directly can still hold code Claude ran.
  return "sift what it found";
}

/** A look-up as what Claude is doing now. */
function lookingUp({ name, input }: LookUp): Doing {
  const { query, url } = (input ?? {}) as { query?: unknown; url?: unknown };
  if (name === "web_search" && query) return { stage: `looking up ${quotedWords(query)}` };
  const site = name === "web_fetch" ? siteOf(url) : null;
  return site ? { stage: `reading a page on ${quotedWords(site)}` } : LOOKING;
}

/** What Claude is doing now, and how long the turn has spent on each kind of waiting. */
export class DoingNow {
  private readonly spent: Record<Spent, number> = { thinking: 0, looking: 0, writing: 0 };
  private on: Spent | null = null;
  private since = 0;
  private now: Doing | null = null;

  constructor(
    private clock: () => number,
    /** Hears each change, and only changes. */
    private tell: (doing: Doing) => void,
  ) {}

  /** Moves on to something else. `on` is what the time from here counts as, or null for none of them. */
  set(on: Spent | null, doing: Doing) {
    this.count(on);
    if (this.now?.stage === doing.stage && this.now.parts === doing.parts) return;
    this.now = doing;
    this.tell(doing);
  }

  /** Counts the time so far, and counts it as something else from here. The words stay. */
  count(on: Spent | null) {
    const t = this.clock();
    if (this.on) this.spent[this.on] += t - this.since;
    this.on = on;
    this.since = t;
  }

  times() {
    this.count(this.on);
    return { thinking_ms: Math.round(this.spent.thinking), lookup_ms: Math.round(this.spent.looking), writing_ms: Math.round(this.spent.writing) };
  }
}

/** A part being added, in a list of edits. Quotes inside a string are escaped, so words in one never match. */
const NEW_PART = /"op"\s*:\s*"(?:add_panel|add_unverified_box)"/g;
/** Longer than NEW_PART matches, so one split between two pieces of the stream is still found. */
const OVERLAP = 60;

/**
 * Reads one reply's events as they come. Gives each web look-up to
 * `lookedUp` once its words are known, which is before it has run.
 * `partsSoFar` is how many parts a new design has as the reply starts, and
 * the count goes on from there. Null is for changes to a design, where a
 * count of new parts would say little.
 */
export function followReply(now: DoingNow, partsSoFar: number | null, lookedUp: (l: LookUp) => void): (event: StreamEvent) => void {
  const newDesign = partsSoFar !== null;
  let parts = partsSoFar ?? 0;
  /** The look-ups still waiting for a result, by their calls' ids. Claude can send several at once. */
  const out = new Map<string, Doing>();
  let open: { tool: string; json: string; from: number } | null = null;
  let look: { id: string; name: string; input: unknown; json: string } | null = null;
  const say = (tool: string) => {
    const stage = writing(tool, newDesign);
    now.set("writing", newDesign && edits(tool) && parts ? { stage, parts } : { stage });
  };
  return (event) => {
    if (event.type === "content_block_start") {
      const b = event.content_block;
      open = null;
      look = null;
      if (b.type === "text") now.set("writing", TALKING);
      else if (b.type === "tool_use") {
        if (b.name === "add_panel" || b.name === "add_unverified_box") parts++;
        open = { tool: b.name, json: "", from: 0 };
        say(b.name);
      } else if (b.type === "server_tool_use") {
        look = { id: b.id, name: b.name, input: b.input, json: "" };
        out.set(b.id, LOOKING);
        now.set("looking", LOOKING);
      } else if (b.type === "compaction") now.set("thinking", { stage: "summing up the chat so far" });
      else {
        // A look-up's result, which Claude reads once the others are in, or thinking.
        if ("tool_use_id" in b) out.delete(b.tool_use_id);
        const left = "tool_use_id" in b ? [...out.values()].at(-1) : undefined;
        if (left) now.set("looking", left);
        else now.set("thinking", THINKING);
      }
    } else if (event.type === "content_block_delta" && event.delta.type === "input_json_delta") {
      if (look) look.json += event.delta.partial_json;
      else if (open?.tool === "apply_edits") {
        open.json += event.delta.partial_json;
        NEW_PART.lastIndex = open.from;
        let end = open.from;
        for (let m = NEW_PART.exec(open.json); m; m = NEW_PART.exec(open.json)) {
          parts++;
          end = NEW_PART.lastIndex;
        }
        open.from = Math.max(end, open.json.length - OVERLAP);
        say(open.tool);
      }
    } else if (event.type === "content_block_stop" && look) {
      const { id, name, json } = look;
      let { input } = look;
      look = null;
      if (json) {
        try {
          input = JSON.parse(json);
        } catch {
          // Its line waits for the whole reply, which the SDK has put together.
          return;
        }
      }
      const doing = lookingUp({ id, name, input });
      out.set(id, doing);
      now.set("looking", doing);
      lookedUp({ id, name, input });
    }
  };
}
