// Issue #163: named versions point at the design's own history, in a file of
// their own. The designs and names are invented.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeMilestones, MAX_MILESTONES, MilestoneError, readMilestones, type Milestone } from "../src/milestones.js";
import { Store } from "../src/store.js";

const sha = (n: number) => n.toString(16).padStart(40, "a");
const at = (n: number) => new Date(Date.UTC(2026, 0, n + 1)).toISOString();
const name = (all: readonly Milestone[], n: number, called: string) => changeMilestones(all, { action: "name", name: called, version: { sha: sha(n), at: at(n) } });

describe("named versions", () => {
  it("lists them by when they were saved, not when they were named", () => {
    expect(name(name([], 5, "Later"), 2, "Earlier").map((m) => m.name)).toEqual(["Earlier", "Later"]);
  });

  it("gives back the same list for a change that's already so", () => {
    const one = name([], 1, "Tall");
    expect(name(one, 1, " tall ")).toBe(one);
    expect(changeMilestones(one, { action: "rename", name: "Gone", to: "Tall" })).toBe(one);
    expect(changeMilestones(one, { action: "remove", name: "Gone" })).toBe(one);
  });

  it("refuses a name that's taken, a second name on one version, an empty name and one too many", () => {
    const one = name([], 1, "Tall");
    expect(() => name(one, 2, "TALL")).toThrow(/already a version named "Tall"/);
    expect(() => name(one, 1, "Short")).toThrow(/already named "Tall"/);
    expect(() => name(one, 2, "  ")).toThrow(MilestoneError);
    expect(() => name(one, 2, "now")).toThrow(/the piece as it is/);
    let all: readonly Milestone[] = [];
    for (let i = 0; i < MAX_MILESTONES; i++) all = name(all, i, `Idea ${i}`);
    expect(() => name(all, 99, "One more")).toThrow(/holds up to/);
  });

  it("drops anything in the file that isn't a name on a version", () => {
    const good = { name: "Tall", sha: sha(1), at: at(1) };
    expect(readMilestones([good, null, { name: "x", sha: "--output=/tmp/x", at: at(1) }, { name: 4 }])).toEqual([good]);
    expect(readMilestones({ name: "Tall" })).toEqual([]);
  });
});

describe("named versions of a design on disk", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "woodchuck-named-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps them through a restart, out of the design's own history", () => {
    const store = new Store(dir);
    const p = store.create("Trial", []);
    const v = store.versions.log(p.slug)[0]!;
    p.setMilestones(changeMilestones([], { action: "name", name: "Start", version: v }));
    p.change("you", "A size", [{ op: "set_param", name: "a", expr: "1", unit: "mm" }]);
    expect(store.versions.log(p.slug)).toHaveLength(2);
    const again = new Store(dir).open(p.slug);
    expect(again.milestones.map((m) => m.name)).toEqual(["Start"]);
    expect(store.versions.show(p.slug, again.milestones[0]!.sha)!.params).toEqual([]);
    // Going back makes a new version, and it's still known by its name.
    expect(again.atMilestone).toBeUndefined();
    again.replace(store.versions.show(p.slug, again.milestones[0]!.sha)!, "you", "Go back");
    expect(again.atMilestone?.name).toBe("Start");
    for (const damaged of ["{}", '[{"name":']) {
      writeFileSync(path.join(p.dir, "milestones.json"), damaged);
      expect(new Store(dir).open(p.slug).milestones).toEqual([]);
    }
  });
});
