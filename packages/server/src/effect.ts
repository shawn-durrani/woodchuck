// What the last changes made by hand did to the design's problems, in a few
// plain words: what they broke, made worse and fixed. The window shows them
// as a note, and another chat gets the same words back from its own change.
//
// Changes within ten seconds of each other are judged as one, from the design
// as it was before the first of them. A size stepped or dragged to and fro
// says what it came to, and one taken straight back says nothing. Claude's own
// work never makes a note, since its reply says what it did. It's kept in
// memory only, so opening a design starts afresh.

import { compareProblems, derive, didLines, didSummary, didText, runChecks, type CheckReport, type DeriveResult, type Design, stillSo, type DidLine } from "@woodchuck/core";
import type { HistoryEntry } from "./store.js";

/** Changes this close together, in ms, are judged as one. */
export const TOGETHER_MS = 10_000;
/** The most problems a note carries for Show me. */
const MOST_PROBLEMS = 20;

interface Checked {
  design: Design;
  derived: DeriveResult;
  report: CheckReport;
}

/** The designs checked last. A design is never altered in place, so its checks stand. Only a few are kept, since each holds every part. */
const recent: Checked[] = [];
const KEPT = 4;

/** A design worked out and checked, once for all who ask about it. */
export function checked(design: Design): Checked {
  const at = recent.findIndex((c) => c.design === design);
  let c = recent[at];
  if (c) recent.splice(at, 1);
  else {
    const derived = derive(design);
    c = { design, derived, report: runChecks(design, derived) };
  }
  recent.unshift(c);
  recent.length = Math.min(recent.length, KEPT);
  return c;
}

const between = (before: Design, after: Design) => compareProblems(checked(before).report.issues, checked(after).report.issues, after.rules);

/** What one change did, as text for the chat that made it, each on its own line. Empty when the problems are as they were. */
export const effectText = (before: Design, after: Design): string => (before === after ? "" : didText(didLines(between(before, after))));

/** The note in the window. */
export interface EffectNote {
  /** Which go this is about, so a note put away can't silence a later one. */
  n: number;
  lines: { kind: DidLine["kind"]; label: string; words: string }[];
  /** The problems behind the words, for Show me. */
  problems: DidLine[];
  /** The one change Undo takes back. Null when that wouldn't take back all the news. */
  undo: number | null;
  /** The undone change Redo puts back, when that undo is what did this. */
  redo: number | null;
}

interface Burst {
  n: number;
  /** The design before its first change, and after its last. */
  from: Design;
  to: Design;
  /** Its last change, and whether that was made or undone. */
  last: { e: HistoryEntry; undone: boolean };
  at: number;
}

let bursts = 0;

export class Effect {
  private burst: Burst | null = null;

  /** A change went into the design. Claude's own isn't yours, so the next one of yours starts afresh. */
  changed(e: HistoryEntry) {
    if (e.author === "you") this.step(e.before, e.after, e, false);
    else if (e.author === "example") this.burst = null;
  }

  undid(e: HistoryEntry) {
    this.step(e.after, e.before, e, true);
  }

  redid(e: HistoryEntry) {
    this.step(e.before, e.after, e, false);
  }

  private step(before: Design, to: Design, e: HistoryEntry, undone: boolean) {
    const [b, at] = [this.burst, Date.now()];
    const going = b && b.to === before && at - b.at < TOGETHER_MS;
    this.burst = { n: going ? b.n : ++bursts, from: going ? b.from : before, to, last: { e, undone }, at };
  }

  /** What the last changes did, or null when there's nothing to say. */
  note(p: { design: Design; history: readonly HistoryEntry[]; redo: readonly HistoryEntry[] }): EffectNote | null {
    const b = this.burst;
    if (!b) return null;
    const did = between(b.from, b.to);
    // Claude may have changed things since. What it did isn't yours, and what it put right isn't news.
    const all = didLines(p.design === b.to ? did : stillSo(did, checked(p.design).report.issues));
    if (!all.length) return null;
    // A button that takes the last step back is offered only when the design it goes back to has none of this news.
    const named = (l: DidLine) => `${l.kind}:${l.code}:${l.parts.join()}:${l.of ?? ""}`;
    const news = new Set(all.map(named));
    const clears = (to: Design) => !didLines(between(b.from, to)).some((l) => news.has(named(l)));
    const { e, undone } = b.last;
    const steps = p.design === b.to && (undone ? p.redo : p.history).at(-1)?.id === e.id && clears(undone ? e.after : e.before);
    return { n: b.n, lines: didSummary(all), problems: all.slice(0, MOST_PROBLEMS), undo: steps && !undone ? e.id : null, redo: steps && undone ? e.id : null };
  }
}
