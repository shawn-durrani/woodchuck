// What Check says about whether a design is ready to cut. Green means it's
// settled as well as sound, so it waits while Claude is working or while an
// answer to Claude could change the design. Kept free of React so the tests
// can hold it.

import { NOT_CHECKED, whyNotReady, type ReadyReport } from "@woodchuck/core";
import type { ServerState } from "./api";

/** What Claude is doing, as the server's state has it. */
export type ClaudeNow = Pick<ServerState, "busy"> & Partial<Pick<ServerState, "waiting">>;

/** The pill's words while Claude works, or waits on a plan, a question, a part or a suggested change. */
export function claudeWords(claude: ClaudeNow): string | null {
  return claude.busy ? "Claude is working" : claude.waiting?.length ? "Claude is waiting" : null;
}

export interface Verdict {
  ok: boolean;
  text: string;
  /** What the checks leave to you. */
  note: string;
}

/** The line at the top of Check, and the one under it. */
export function verdict(report: ReadyReport, claude: ClaudeNow): Verdict {
  const say = (ok: boolean, text: string): Verdict => ({ ok, text, note: NOT_CHECKED });
  if (!report.ready_to_cut) {
    const why = whyNotReady(report);
    return say(false, `Not ready to cut yet${why.length ? `: ${why.join(", and ")}` : ""}.`);
  }
  if (claude.busy) return say(false, "Claude is working, so the design can still change.");
  if (claude.waiting?.length) return say(false, "Claude is waiting for your answer, which can change the design.");
  if (!report.warnings) return say(true, "Ready to cut: every check passes.");
  return say(true, `Ready to cut, with ${report.warnings} warning${report.warnings === 1 ? "" : "s"} to read first.`);
}
