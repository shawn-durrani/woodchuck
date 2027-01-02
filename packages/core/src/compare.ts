// What a change did to a design's problems: what it broke, made worse,
// changed and fixed. Everything that says so reads this one comparison: a
// suggested change, Claude's own edits, the note in the window and the
// replies other chats get.
//
// A problem is the same one when it's the same check on the same thing. It's
// worse only when the check gave a figure for how far out it is and that
// figure grew. A problem whose words moved without such a figure is said as
// it reads now, and nothing claims which way it went.

import { KEYED_BY_MESSAGE, type Issue } from "./checks.js";
import { fmt } from "./expr.js";
import type { Rule } from "./types.js";

/** A problem before and after. */
export interface Moved {
  was: Issue;
  now: Issue;
}

/** A problem that reads another way now. was is left out where nothing before can be held against it. */
export interface Changed {
  was?: Issue;
  now: Issue;
}

export interface ProblemChange {
  broke: Issue[];
  worse: Moved[];
  /** Still there, in other words, with no telling whether it's better or worse. */
  changed: Changed[];
  fixed: Issue[];
}

/** Checks that gather parts into one problem. */
const GROUPED = new Set(["floating", "unverified_present", "slide_count"]);

/** A check's words with the figures out, and the s that goes with a count. A digit in an id, such as shelf_2 or side#2, stays. */
const masked = (message: string) => message.replace(/(?<![\w#.])\d+(?:\.\d+)?(?![\w#])/g, "0").replace(/s\b/g, "");

const partsOf = (i: Issue) => [...i.parts].sort().join(",");

/** What a problem is about: a rule by its id, and anything else by its parts and the hardware or size it names. */
const about = (i: Issue) => `${i.code}:${i.code.startsWith("rule_") && i.of ? "" : partsOf(i)}:${i.of ?? ""}`;

/** The ways two problems can be the same one, surest first. null never matches. */
const SAME: ((i: Issue) => string | null)[] = [
  (i) => `${about(i)}:${i.message}`,
  (i) => `${about(i)}:${masked(i.message)}`,
  // A check that can find several problems on the same parts is told apart by its words alone.
  (i) => (i.of || (i.parts.length && !KEYED_BY_MESSAGE.has(i.code)) ? about(i) : null),
];

/** The problems in both reports, paired, and what's left of each. */
function pair(before: readonly Issue[], after: readonly Issue[]): { both: Moved[]; gone: Issue[]; fresh: Issue[] } {
  let gone = [...before];
  let fresh = [...after];
  const both: Moved[] = [];
  for (const same of SAME) {
    fresh = fresh.filter((now) => {
      const k = same(now);
      const at = k === null ? -1 : gone.findIndex((was) => same(was) === k);
      if (at < 0) return true;
      both.push({ was: gone.splice(at, 1)[0]!, now });
      return false;
    });
  }
  return { both, gone, fresh };
}

/** Whether a problem is further out than it was, or null when its figures can't be compared. */
export function gotWorse(was: Issue, now: Issue): boolean | null {
  if (was.severity !== now.severity || was.off_by === undefined || now.off_by === undefined || was.gauge !== now.gauge) return null;
  const grew = (a: number, b: number) => b > a && fmt(a) !== fmt(b);
  const [from, to] = [was.sizes ?? [], now.sizes ?? []];
  return grew(was.off_by, now.off_by) || (from.some((a, i) => grew(a, to[i]!)) && !from.some((a, i) => grew(to[i]!, a)));
}

/**
 * How the design's problems changed between two reports. With the rules the
 * design has now, a failed rule that was deleted or given another sum isn't
 * called fixed.
 */
export function compareProblems(before: readonly Issue[], after: readonly Issue[], rules?: readonly Pick<Rule, "id" | "expr">[]): ProblemChange {
  const { both, gone, fresh } = pair(before, after);
  const worse: Moved[] = [];
  const changed: Changed[] = [];
  for (const { was, now } of both) {
    const grew = gotWorse(was, now);
    if (grew) worse.push({ was, now });
    // Most checks write sizes that move with any edit, so other words are news only from a check whose words say which
    // fault it is. A rule with other words or another sum is an edit to the rule, and says nothing about the piece.
    else if (was.severity !== now.severity || (KEYED_BY_MESSAGE.has(now.code) && now.code !== "rule_failed" && was.message !== now.message)) changed.push({ was, now });
  }

  const thing = (i: Issue) => `${i.code}:${partsOf(i)}`;
  const errors = (issues: Issue[]) => new Set(issues.filter((i) => i.severity === "error" && i.parts.length).map(thing));
  const [oldErrors, newErrors] = [errors(gone), errors(fresh)];
  const members = (issues: readonly Issue[]) => new Set(issues.filter((i) => GROUPED.has(i.code)).flatMap((i) => i.parts.map((p) => `${i.code}:${p}`)));
  const shares = (i: Issue, had: Set<string>) => i.parts.some((p) => had.has(`${i.code}:${p}`));
  const [hadLoose, hasLoose] = [members(before), members(after)];
  // A part or a rule that can't be worked out isn't checked, so its problems were never seen to come or go.
  const unread = (issues: readonly Issue[]) => {
    const parts = new Set(issues.flatMap((i) => (i.code === "geometry_error" ? i.parts : [])));
    const ids = new Set(issues.flatMap((i) => (i.code === "rule_error" ? [i.of] : [])));
    return (i: Issue) => (i.code !== "geometry_error" && i.parts.some((p) => parts.has(p))) || (i.code === "rule_failed" && ids.has(i.of));
  };
  const [couldntSee, cantSee] = [unread(before), unread(after)];

  const broke = fresh.filter((i) => {
    // An error that's only a warning now, a group with other parts in it, or a fault that was hidden. None is new.
    const old = (i.severity === "warning" && oldErrors.has(thing(i))) || shares(i, hadLoose) || couldntSee(i);
    if (old) changed.push({ now: i });
    return !old;
  });
  const ruleStands = (i: Issue) => {
    // A problem that doesn't say which rule it's about can't be looked up, so it counts as fixed.
    if (!rules || !i.code.startsWith("rule_") || i.of === undefined) return true;
    const r = rules.find((x) => x.id === i.of);
    return !!r && (i.code !== "rule_failed" || r.expr === i.gauge);
  };
  const fixed = gone.filter((i) => !(i.severity === "warning" && newErrors.has(thing(i))) && !shares(i, hasLoose) && !cantSee(i) && ruleStands(i));
  return { broke, worse, changed, fixed };
}

/** What a change did that's still so in a later report, once something else has changed the design too. It keeps the change's own words, since a later figure isn't its doing. */
export function stillSo(did: ProblemChange, now: readonly Issue[]): ProblemChange {
  const as = new Set(now.map(SAME[0]!));
  const there = (i: Issue) => as.has(SAME[0]!(i));
  // A fault is still worse only while it's further out than it was before the change, whoever moved it last.
  const later = pair(did.worse.map((m) => m.now), now).both;
  const worse = did.worse.filter((m) => later.some((l) => l.was === m.now && gotWorse(m.was, l.now)));
  return { broke: pair(did.broke, now).both.map((m) => m.was), worse, changed: did.changed.filter((m) => there(m.now)), fixed: pair(did.fixed, now).gone };
}

/** The longest a problem's words run in a note or a reply. */
const LONGEST = 200;

/**
 * A hardware name can come from a web page, so it's read on one line,
 * shortened and in quotes, where it can't pass for the app's own words. The
 * server's progress.ts has the same, since the MCP server can't run core.
 */
export function quotedName(name: unknown): string {
  const one = String(name).replace(/[\s\p{C}]+/gu, " ").trim();
  return JSON.stringify(one.length > 80 ? `${one.slice(0, 79).trimEnd()}…` : one);
}

/** A problem's message with each hardware name in it quoted. */
export function quotedMessage({ message, names = [] }: Pick<Issue, "message" | "names">): string {
  // A check writes a name with its id after it. The longest goes first, so a name inside another is left alone.
  const found = names.filter(Boolean).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return found.length ? message.replace(new RegExp(`(?:${found.join("|")})(?= \\()`, "g"), quotedName) : message;
}

/** A problem's words on one short line, without a rule's id on the end. */
function plain(i: Pick<Issue, "message" | "names">): string {
  const one = quotedMessage(i).replace(/ \(rule [a-z][a-z0-9_]*\)$/, "").replace(/\s+/g, " ").trim();
  return one.length > LONGEST ? `${one.slice(0, LONGEST - 1).trimEnd()}…` : one;
}

/** The hardware a problem starts with, quoted, and its id. */
function hardware(i: Issue): string {
  const name = quotedName(i.names?.[0] ?? "");
  return `${name}${quotedMessage(i).slice(name.length).split(" runs into ")[0]}`;
}

/** What got worse, in plain words, such as "shelf and side run into each other by 30 mm, up from 10 mm". */
export function worseWords({ was, now }: Moved): string {
  const grew = fmt(now.off_by!) !== fmt(was.off_by!) && now.off_by! > was.off_by!;
  // Past the thickness of a board, an overlap can spread without getting any deeper.
  const size = (i: Issue) => (grew || !i.sizes ? fmt(i.off_by!) : i.sizes.map(fmt).join(" × "));
  const [from, to] = [size(was), size(now)];
  const part = now.parts[0];
  switch (now.code) {
    case "overlap":
      return `${now.parts.join(" and ")} run into each other by ${to} mm, up from ${from} mm`;
    case "hardware_overlap":
      return `${hardware(now)} runs into ${part} by ${to} mm, up from ${from} mm`;
    case "glue_up":
      return `${part} is ${to} mm too wide for one board, up from ${from} mm`;
    case "stock_too_small":
      return `${part} is ${to} mm too long for any length, up from ${from} mm`;
    default:
      // A rule can compare counts as well as sizes, so its figure has no unit.
      return `${plain(now).replace(/\.$/, "")}. It's out by ${to}, up from ${from}`;
  }
}

/** A problem as it reads now, and whether it became an error or stopped being one. */
export function changedWords({ was, now }: Changed): string {
  if (!was || was.severity === now.severity) return plain(now);
  return `${plain(now).replace(/\.$/, "")}. It was ${was.severity === "error" ? "an error, and it's a warning" : "a warning, and it's an error"} now`;
}

export type DidKind = "broke" | "worse" | "changed" | "fixed";

/** One problem a change touched, in words, with what the window needs to show its parts. */
export interface DidLine extends Issue {
  kind: DidKind;
  words: string;
}

/** Everything a change did to the problems, the worst news first. Empty when they're as they were. */
export function didLines(c: ProblemChange): DidLine[] {
  const line = (kind: DidKind, i: Issue, words = plain(i)): DidLine => ({ ...i, kind, words });
  const errorsFirst = [...c.broke.filter((i) => i.severity === "error"), ...c.broke.filter((i) => i.severity !== "error")];
  return [...errorsFirst.map((i) => line("broke", i)), ...c.worse.map((w) => line("worse", w.now, worseWords(w))), ...c.changed.map((m) => line("changed", m.now, changedWords(m))), ...c.fixed.map((i) => line("fixed", i))];
}

/** What happened, with how many when it's more than one, so the count shows even where the words are cut short. */
const LABEL: Record<DidKind, (n: number) => string> = {
  broke: (n) => (n === 1 ? "Broke" : `Broke ${n} things`),
  worse: (n) => (n === 1 ? "Made worse" : `Made ${n} things worse`),
  changed: (n) => (n === 1 ? "Changed" : `Changed ${n} problems`),
  fixed: (n) => (n === 1 ? "Fixed" : `Fixed ${n} things`),
};

/** The lines gathered by what happened, each kind naming its first few problems and counting the rest. */
export function didSummary(lines: readonly DidLine[], most = 1): { kind: DidKind; label: string; words: string }[] {
  return (["broke", "worse", "changed", "fixed"] as const).flatMap((kind) => {
    const all = lines.filter((l) => l.kind === kind);
    if (!all.length) return [];
    const more = all.length - most;
    return [{ kind, label: LABEL[kind](all.length), words: `${all.slice(0, most).map((l) => l.words.replace(/\.$/, "")).join(". ")}${more > 0 ? `, and ${more} more` : ""}.` }];
  });
}

/** The same as text, for another chat. Empty when the problems are as they were. */
export const didText = (lines: readonly DidLine[]): string => didSummary(lines, 3).map((s) => `${s.label}: ${s.words}`).join("\n");
