// A design keeps the model it picked, by name, in its settings. When a newer
// model takes that one's place, the design carries on with the new one, so
// the old name is never sent. A scripted Claude, so no key and no network.
// Follows issue #134.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contextTokens, currentModel, MODEL, MODELS, nextRequest, type RequestSettings } from "../src/agent.js";
import { Store } from "../src/store.js";

const SETTINGS = { system: [], tools: [], ttl: "1h", fallbackAt: null } as unknown as RequestSettings;

describe("the model a design uses", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "woodchuck-model-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("offers Sonnet 5.6 first, and starts a new design on it", () => {
    expect(MODELS[0].id).toBe("claude-sonnet-5-6");
    expect(MODELS.map((m) => m.id)).toContain(MODEL);
    expect(contextTokens("claude-sonnet-5-6")).toBe(1_000_000);
  });

  it("reads Sonnet 5.5 as Sonnet 5.6, keeps the others, and knows no other name", () => {
    expect(currentModel("claude-sonnet-5-5")).toBe("claude-sonnet-5-6");
    for (const m of MODELS) expect(currentModel(m.id)).toBe(m.id);
    for (const odd of ["gpt-9", "constructor", "", undefined, null, 5]) expect(currentModel(odd)).toBeNull();
  });

  it("sends the new model for a design saved with the old one, and leaves an Opus design alone", () => {
    const store = new Store(dir);
    const project = store.project;
    project.messages.push({ role: "user", content: "A fir bookshelf for Sam" });
    project.save();
    const file = path.join(project.dir, "settings.json");
    for (const [saved, sent] of [["claude-sonnet-5-5", "claude-sonnet-5-6"], ["claude-opus-5-5", "claude-opus-5-5"]] as const) {
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), model: saved }));
      expect(nextRequest(new Store(dir).project, SETTINGS).body.model).toBe(sent);
    }
  });
});
