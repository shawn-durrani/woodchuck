// Printing from the chat (issue 193). Claude once said it had made a PDF
// that wasn't there: it had made one on Anthropic's side, where nobody
// using Woodchuck can open it. It now has no way to make a file, and opens
// the Print window instead. The fixture is an invented bookcase.

import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DRAWING_PARTS, type ViewCommand } from "@woodchuck/core";
import { Turn, webTools } from "../src/agent.js";
import { createApp } from "../src/index.js";
import { SYSTEM_PROMPT } from "../src/prompt.js";
import { scriptedClient } from "../src/scripted.js";
import { Store } from "../src/store.js";
import { runTool, TOOLS, type ToolContext } from "../src/tools.js";

type Block = Record<string, unknown>;

const call = (id: string, name: string, input: Block): Block => ({ type: "tool_use", id, name, input });

let dir: string;
let store: Store;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "woodchuck-print-"));
  store = new Store(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const shelf: Block[] = [
  { op: "define_material", id: "pine18", name: "18 mm pine", kind: "solid", thickness_mm: 18, grained: true },
  ...(["side_l", "side_r"] as const).map((id, i) => ({
    op: "add_panel",
    id,
    name: i ? "Right side" : "Left side",
    material: "pine18",
    thickness_axis: "x",
    grain_axis: "y",
    x: i ? { end: { at: "600" } } : { start: { at: "0" } },
    y: { start: { at: "0" }, size: "600" },
    z: { start: { at: "0" }, size: "240" },
  })),
  {
    op: "add_panel",
    id: "shelf",
    name: "Shelf",
    material: "pine18",
    thickness_axis: "y",
    grain_axis: "x",
    x: { start: { face: "side_l.right" }, end: { face: "side_r.left" } },
    y: { start: { at: "300" } },
    z: { start: { at: "0" }, size: "240" },
  },
  { op: "add_joint", id: "shelf_l", type: "dado", host: "side_l", guest: "shelf" },
  { op: "add_joint", id: "shelf_r", type: "dado", host: "side_r", guest: "shelf" },
];

const ctx = (windows = 1, opened: unknown[] = []): ToolContext => ({
  library: { list: () => [], get: () => undefined, propose: () => ({ id: "", part: {} as never }) },
  design: () => store.project.design,
  apply: (op) => store.project.apply([op]),
  requestTool: () => ({ id: "", count: 0 }),
  renderPng: () => Buffer.from(""),
  openPrint: (sheets) => {
    opened.push(sheets);
    return windows;
  },
});

describe("open_print", () => {
  it("opens the Print window with what was asked for, in the window's own order, and the same again does the same", () => {
    runTool("apply_edits", { edits: shelf }, ctx());
    const opened: unknown[] = [];
    const before = JSON.stringify(store.project.design);
    const once = runTool("open_print", { sheets: ["lists", "plan"] }, ctx(1, opened));
    expect(runTool("open_print", { sheets: ["lists", "plan"] }, ctx(1, opened))).toEqual(once);
    expect(opened).toEqual([["plan", "lists"], ["plan", "lists"]]);
    expect(once.content).toMatch(/ticked: the cutting plan, the cut, drilling and hardware lists\. No PDF is made until they press Open PDF/);
    expect(JSON.stringify(store.project.design)).toBe(before);
    runTool("open_print", {}, ctx(1, opened));
    expect(opened.at(-1)).toEqual([...DRAWING_PARTS]);
    const steps = runTool("open_print", { sheets: ["assembly"] }, ctx(1, opened));
    expect(runTool("open_print", { sheets: ["assembly"] }, ctx(1, opened))).toEqual(steps);
    expect(opened.slice(-2)).toEqual([["assembly"], ["assembly"]]);
    expect(steps.content).toContain("ticked: what to do before the glue goes on, the order to put it together and the drawer slide positions.");
    runTool("open_print", { sheets: "plan" }, ctx(1, opened));
    expect(opened.at(-1)).toEqual(["plan"]);
  });

  it("never says it's open when it isn't", () => {
    expect(runTool("open_print", {}, ctx())).toMatchObject({ isError: true, content: expect.stringMatching(/nothing to print yet/) });
    runTool("apply_edits", { edits: shelf }, ctx());
    expect(runTool("open_print", {}, ctx(0)).content).toMatch(/^No Woodchuck window is open, so nothing was shown and no PDF was made/);
    expect(runTool("open_print", { sheets: ["poster"] }, ctx())).toMatchObject({ isError: true, content: expect.stringMatching(/nothing to print called poster/) });
  });

  it("reaches the open windows from a turn", async () => {
    const views: ViewCommand[] = [];
    const client = scriptedClient([[call("a1", "apply_edits", { edits: shelf })], [call("p1", "open_print", { sheets: ["parts"] })], [{ type: "text", text: "Press Open PDF." }]]);
    await new Turn(store, client, { chat() {}, delta() {}, changed() {}, view: (v) => views.push(v) }, () => Buffer.from("png")).run({ text: "Print the part drawings", selection: [] });
    expect(views).toEqual([expect.objectContaining({ from: "Claude", tab: "make", print: ["parts"] })]);
  });
});

describe("the app", () => {
  it("opens the Print window in a window that's watching", async () => {
    const client = scriptedClient([[call("a1", "apply_edits", { edits: shelf })], [call("p1", "open_print", { sheets: ["plan"] })], [{ type: "text", text: "Press Open PDF." }]]);
    const app = createApp({ dataDir: dir, watchTools: false, client });
    await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
    try {
      const at = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const ws = new WebSocket(`ws://${at}/ws`);
      const shown = new Promise<ViewCommand>((resolve, reject) => {
        ws.on("message", (m) => {
          const said = JSON.parse(String(m)) as { type: string; view?: ViewCommand };
          if (said.type === "view") resolve(said.view!);
        });
        ws.on("error", reject);
      });
      await new Promise((r) => ws.on("open", r));
      const sent = await fetch(`http://${at}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Print the cutting plan" }) });
      expect(sent.ok).toBe(true);
      expect(await shown).toMatchObject({ from: "Claude", print: ["plan"] });
      ws.close();
    } finally {
      await app.close();
    }
  });
});

describe("making files", () => {
  it("has no way to: the web tools never run from code, which would bring a computer of their own", () => {
    for (const t of webTools("AU")) expect(t.allowed_callers).toEqual(["direct"]);
    expect([...TOOLS, ...webTools(null)].map((t) => t.name).filter((n) => /code|bash|file|editor/.test(n))).toEqual([]);
  });

  it("is ruled out in Claude's instructions, with what to do instead", () => {
    expect(SYSTEM_PROMPT).toContain("You can't make, attach or send a file, so never say you have.");
    expect(SYSTEM_PROMPT).toContain("call open_print with the sheets they want ticked");
  });
});
