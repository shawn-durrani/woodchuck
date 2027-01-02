// What you do in one design never lands in another: every request names the
// design you were looking at, and what you typed goes when it closes.

import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyOps, post, refusals, saveInOrder, showing, type Refused } from "../src/api.js";
import { designActions } from "../src/designMenu.js";

const SRC = new URL("../src/", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, SRC), "utf8");

afterEach(() => {
  showing(null);
  vi.unstubAllGlobals();
});

/** Every request the page sends, answered by reply once it's let go. */
function record(reply: () => Promise<Response> = async () => Response.json({})) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (path: string, init: { body: string }) => {
    sent.push({ path, body: JSON.parse(init.body) as Record<string, unknown> });
    return reply();
  });
  return sent;
}

describe("a request from the window", () => {
  it("names the design on screen when you acted, not when it goes out", async () => {
    let letGo = () => {};
    const held = new Promise<void>((r) => (letGo = r));
    const sent = record(async () => (await held, Response.json({})));
    showing("desk");
    const first = saveInOrder([], "One");
    const second = saveInOrder([], "Two");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    showing("bench");
    letGo();
    await Promise.all([first, second]);
    expect(sent.map((s) => s.body.slug)).toEqual(["desk", "desk"]);
  });

  it("carries it for every change, and keeps the slug of a design it opens", async () => {
    const sent = record();
    showing("desk");
    await applyOps([]);
    await post("/api/undo");
    await designActions.rename("Shelf");
    await designActions.duplicate();
    await designActions.open("bench");
    await designActions.remove("bench");
    expect(sent.map((s) => s.body.slug)).toEqual(["desk", "desk", "desk", "desk", "bench", "bench"]);
  });

  it("goes through post, so a new one can't forget", () => {
    // These few are about no design, and read more of the answer than post gives.
    const own = ["AuthGate.tsx", "Panels.tsx /api/tool-requests/sync", "WorkshopPanel.tsx /api/workshop"];
    const found: string[] = [];
    for (const file of readdirSync(SRC, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(file) || file === "api.ts") continue;
      const code = read(file);
      const name = file.split("/").pop()!;
      expect(code, `${name} sends by another way`).not.toMatch(/sendBeacon|XMLHttpRequest/);
      for (const [call] of code.matchAll(/fetch\([^\n]*/g)) {
        if (!/method:|[,(]\s*$/.test(call)) continue;
        const path = /fetch\(\s*["`]([^"`]+)/.exec(call)?.[1];
        found.push(path ? `${name} ${path}` : name);
      }
    }
    // The lock's own calls, in lock.ts, sign you in and name no design.
    expect(found.filter((f) => !f.startsWith("lock.ts") && !f.startsWith("Passkeys.tsx")).sort()).toEqual(own.sort());
    expect(read("api.ts").match(/fetch\(/g)).toHaveLength(1);
  });

  it("is said once when it's refused, in the server's words, and its caller stays quiet", async () => {
    const words = 'That was meant for "Desk", but "Bench" was open. Nothing was changed.';
    record(async () => Response.json({ error: words, other_design: true, slug: "bench" }, { status: 409 }));
    const heard: unknown[] = [];
    const hear = (e: Event) => heard.push((e as CustomEvent<Refused>).detail);
    refusals.addEventListener("refused", hear);
    expect(await applyOps([])).toEqual({ ok: false, error: "" });
    expect(heard).toEqual([{ words, open: "bench" }]);
    record(async () => Response.json({ error: "Nothing to undo" }, { status: 400 }));
    expect(await applyOps([])).toEqual({ ok: false, error: "Nothing to undo" });
    expect(heard).toHaveLength(1);
    refusals.removeEventListener("refused", hear);
  });
});

// The tests run without a page, so these read that each design gets its own.
describe("what you've typed", () => {
  it("goes when another design opens, in every tab that has fields", () => {
    const app = read("App.tsx");
    for (const [tag, key] of [["FinishPanel", "finish"], ["MakeTab", "make"], ["CheckTab", "check"], ["HistoryTab", "history"], ["CompareBar", "colours"], ["VersionBar", "versions"]]) {
      expect(app.split(`<${tag}`), tag).toHaveLength(2);
      expect(app.split(`<${tag}`)[1]!.trimStart().startsWith(`key={\`${key}:\${state.project.slug}\`}`), tag).toBe(true);
    }
    expect(read("components/DesignMenu.tsx")).toContain("if (renaming === slug) return <RenameBox key={slug}");
  });

  it("stays in the chat box", () => {
    expect(read("App.tsx")).toMatch(/<ChatPanel\n\s+state=/);
  });
});
