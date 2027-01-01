// Issue #191: Claude's tools and the words another chat reads follow the
// same rule on ready to cut, and say what holds a design back. The bench top
// is invented for Sam, and too long for a 2400 mm sheet. No key.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, runChecks, type Design, type Op } from "@woodchuck/core";
import { Turn } from "../src/agent.js";
import { designText, readText, summarise, type AppState } from "../src/answers.js";
import { scriptedClient } from "../src/scripted.js";
import { Store } from "../src/store.js";
import { editSummary } from "../src/tools.js";

const top = (length: number): Op[] => [
  { op: "define_material", id: "ply18", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true },
  { op: "add_panel", id: "top", name: "Top", material: "ply18", thickness_axis: "y", grain_axis: "x", x: { start: { at: "0" }, size: String(length) }, y: { start: { at: "0" } }, z: { start: { at: "0" }, size: "400" } },
];
const low: Op = { op: "set_rule", id: "low", expr: "top.top <= 10", severity: "warning", message: "Lower than the sill" };
const build = (...ops: Op[]): Design => applyOps(emptyDesign("Bench"), ops);
const stateOf = (design: Design, more: Partial<AppState> = {}): AppState => ({
  busy: false,
  waiting: [],
  design,
  project: { slug: "bench", name: "Bench" },
  report: runChecks(design, derive(design)),
  chat: [],
  ...more,
});

describe("the words another chat reads", () => {
  it("say what holds a design back", () => {
    const s = stateOf(build(...top(2600)));
    const why = "not ready to cut yet, because a part fits no sheet or board";
    expect(readText(s, "checks").split("\n")[0]).toBe(`Checks for Bench: no errors and 1 warning, ${why}:`);
    expect(designText(s)).toContain(`Checks: no errors and 1 warning, ${why}:`);
    expect(summarise(s)).toContain(`0 errors and 1 warnings, ${why}.`);
    expect(editSummary(build(...top(2000)), s.design).problems).toMatchObject({ ready_to_cut: false, ready_words: why });
  });

  it("say when warnings are left to read", () => {
    const s = stateOf(build(...top(2000), low));
    expect(readText(s, "checks")).toContain("no errors and 1 warning, ready to cut, with 1 warning to read first:");
    expect(summarise(s)).toContain("It's ready to cut, with 1 warning to read first.");
    expect(summarise(stateOf(build(...top(2000))))).toContain("It's ready to cut.");
  });

  it("say that Claude is still working beside the checks", () => {
    expect(readText(stateOf(build(...top(2000)), { busy: true }), "checks")).toContain("Woodchuck's Claude is working right now.");
  });
});

describe("Claude's check_design and get_design", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "woodchuck-ready-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("give the reason beside ready_to_cut", async () => {
    const store = new Store(dir);
    store.project.change("you", "Top", top(2600));
    const client = scriptedClient([
      [
        { type: "tool_use", id: "c1", name: "check_design", input: {} },
        { type: "tool_use", id: "g1", name: "get_design", input: {} },
      ],
      [{ type: "text", text: "The top is too long for a sheet." }],
    ]);
    await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png")).run({ text: "Is it ready?", selection: [] });
    const results = client.sent[1]!.messages.at(-1)!.content as unknown as { tool_use_id: string; content: string }[];
    const body = (id: string) => JSON.parse(String(results.find((b) => b.tool_use_id === id)!.content)) as Record<string, unknown>;
    const held = { ready_to_cut: false, errors: 0, warnings: 1, not_ready_because: ["a part fits no sheet or board"] };
    expect(body("c1")).toMatchObject(held);
    expect(body("g1").problems).toEqual(held);
  });
});
