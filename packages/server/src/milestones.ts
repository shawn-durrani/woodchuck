// Named versions of a design, such as "Before the shelf", to go back to or
// stand beside the piece. Each name points at a version the design's git
// history already keeps, so what it shows can never change. The names sit in
// a file of their own beside the design: naming one changes no design, and
// undo has nothing to take back.

import { quotedName } from "./progress.js";

export interface Milestone {
  name: string;
  /** The version in the design's history. */
  sha: string;
  /** When that version was saved. */
  at: string;
}

/** As many as still tell apart in one row. */
export const MAX_MILESTONES = 12;
export const MAX_MILESTONE_NAME = 40;

export class MilestoneError extends Error {
  constructor(
    message: string,
    /** The same for Claude, which can't rename a version or take its name off. */
    readonly forClaude = message,
  ) {
    super(message);
  }
}

export type MilestoneChange =
  | { action: "name"; name: string; version: { sha: string; at: string } }
  | { action: "rename"; name: string; to: string }
  | { action: "remove"; name: string };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const tidy = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

/** A name tidied and checked. */
export function milestoneName(raw: unknown): string {
  const name = tidy(raw);
  if (!name || name.length > MAX_MILESTONE_NAME) throw new MilestoneError(`Give the version a name of 1 to ${MAX_MILESTONE_NAME} characters`);
  if (same(name, "now")) throw new MilestoneError('"Now" is what the piece as it is goes by. Pick another name');
  return name;
}

export const milestoneNamed = (all: readonly Milestone[], name: unknown): Milestone | undefined => all.find((m) => same(m.name, tidy(name)));

/**
 * The versions that go by what was asked for: a name, or the start of an id.
 * When one's name is another's id, both come back, so the caller asks again.
 */
export function findVersions<V extends { sha: string }, M extends Milestone>(asked: string, versions: readonly V[], milestones: readonly M[]): (V | M)[] {
  const id = asked.trim().toLowerCase();
  const called = milestones.filter((m) => same(m.name, tidy(asked)));
  const byId = id.length >= 4 ? [...versions, ...milestones].filter((v) => v.sha.startsWith(id)) : [];
  return [...new Map([...called, ...byId].map((v) => [v.sha, v])).values()];
}

/** The list after a change, oldest first. One that's already so gives back the same list. */
export function changeMilestones(all: readonly Milestone[], c: MilestoneChange): readonly Milestone[] {
  if (c.action === "remove") {
    const gone = milestoneNamed(all, c.name);
    return gone ? all.filter((m) => m !== gone) : all;
  }
  if (c.action === "rename") {
    const to = milestoneName(c.to);
    const from = milestoneNamed(all, c.name);
    const taken = milestoneNamed(all, to);
    if (!from) {
      if (taken) return all;
      throw new MilestoneError(`No version is named "${tidy(c.name)}"`);
    }
    if (taken && taken !== from) throw new MilestoneError(`There's already a version named ${quotedName(taken.name)}`);
    return from.name === to ? all : all.map((m) => (m === from ? { ...m, name: to } : m));
  }
  const name = milestoneName(c.name);
  const taken = milestoneNamed(all, name);
  if (taken?.sha === c.version.sha) return all;
  if (taken) {
    const there = `There's already a version named ${quotedName(taken.name)}, from an earlier point.`;
    throw new MilestoneError(`${there} Pick another name, or remove that one first`, `${there} Pick another name, or ask the woodworker to rename or remove that one in the History tab`);
  }
  const already = all.find((m) => m.sha === c.version.sha);
  if (already) {
    const there = `That version is already named ${quotedName(already.name)}.`;
    throw new MilestoneError(`${there} Rename it instead`, `${there} A version has one name, and the woodworker can change it in the History tab`);
  }
  if (all.length >= MAX_MILESTONES) {
    const full = `A design holds up to ${MAX_MILESTONES} named versions.`;
    throw new MilestoneError(`${full} Remove a name first. The version itself stays in the history`, `${full} The woodworker can remove a name in the History tab, and the version itself stays`);
  }
  return [...all, { name, sha: c.version.sha, at: c.version.at }].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The names from their file, without any that aren't whole. */
export function readMilestones(raw: unknown): Milestone[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is Milestone => !!m && typeof m.name === "string" && !!tidy(m.name) && m.name.length <= MAX_MILESTONE_NAME && typeof m.sha === "string" && /^[0-9a-f]{7,40}$/.test(m.sha) && typeof m.at === "string")
    .slice(0, MAX_MILESTONES);
}
