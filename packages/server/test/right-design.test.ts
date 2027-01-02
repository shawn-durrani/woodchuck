// A request made in one design is never carried out in another. Each one
// about the open design can name the design it's for, and the server refuses
// it if a different one is open by the time it arrives.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createApp } from "../src/index.js";
import { scriptedClient } from "../src/scripted.js";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const size = (name: string, expr: string) => ({ op: "set_param", name, expr, unit: "mm" });
const OAK = { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 20, grained: true };

type State = {
  project: { slug: string };
  history: { id: number }[];
  undone: { id: number }[];
  versions: { sha: string }[];
  milestones: { name: string }[];
  busy: boolean;
  backdrop: string | null;
  design: { params: { name: string; expr: string }[] };
};

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  vi.unstubAllEnvs();
});

/** Two designs with the same sizes and material, and the second one open. */
async function twoDesigns() {
  const dir = mkdtempSync(path.join(tmpdir(), "woodchuck-right-design-"));
  const blends: unknown[] = [];
  const app = createApp({
    dataDir: dir,
    watchTools: false,
    client: scriptedClient(Array.from({ length: 6 }, () => [{ type: "text", text: "Done." }])),
    takePicture: async () => Buffer.from(PIXEL, "base64"),
    blend: async (b) => {
      blends.push(b);
      return Buffer.from(PIXEL, "base64");
    },
  });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  stops.push(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const post = async (p: string, body: unknown) => {
    const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as { error?: string; other_design?: boolean; slug?: string; gone?: boolean; text?: string } };
  };
  const state = async () => (await (await fetch(`${base}/api/state`)).json()) as State;
  for (const name of ["Desk", "Bench"]) {
    await post("/api/projects", { name });
    await post("/api/ops", { ops: [OAK, size("depth", "300")] });
    await post("/api/ops", { ops: [size("depth", "320")] });
    await post("/api/ops", { ops: [size("height", "700")] });
    // One change undone, so there's one to redo, and a version to name and go back to.
    await post("/api/undo", {});
    await post("/api/milestones", { action: "name", name: "First" });
    await post("/api/backdrop", { media_type: "image/png", data: PIXEL });
    app.store.project.addChat({ id: "pv", kind: "preview", title: "Deeper", explanation: "", ops: [size("depth", "340")], status: "not_applied", at: new Date().toISOString() } as Parameters<typeof app.store.project.addChat>[0]);
    app.store.project.save();
  }
  return { app, base, post, state, blends };
}

/** Each route that acts on the open design, with a body it takes. */
const OURS: Record<string, (s: State) => Record<string, unknown>> = {
  "/api/view": () => ({ stands: "free" }),
  "/api/mcp/params": () => ({ params: [{ name: "depth", value_mm: 330 }] }),
  "/api/mcp/variation": () => ({ action: "add", name: "Dark" }),
  "/api/mcp/finish": () => ({ targets: ["material:oak"], finish: "amsterdam" }),
  "/api/mcp/stock": () => ({ kerf_mm: 2 }),
  "/api/projects/copy": () => ({ name: "Another" }),
  "/api/versions/restore": (s) => ({ sha: s.versions.at(-2)!.sha }),
  "/api/milestones": () => ({ action: "rename", name: "First", to: "Start" }),
  "/api/ops": () => ({ ops: [size("depth", "330")], label: "Set depth" }),
  "/api/previews/apply": () => ({ id: "pv" }),
  "/api/undo": (s) => ({ change: s.history.at(-1)!.id }),
  "/api/redo": (s) => ({ change: s.undone.at(-1)!.id }),
  "/api/chat": () => ({ text: "Make it deeper" }),
  "/api/backdrop": () => ({ media_type: "image/png", data: PIXEL }),
  "/api/blend": () => ({ image: PIXEL, mask: PIXEL, size: "1024x1024" }),
  "/api/backdrop/clear": () => ({}),
  "/api/stands": () => ({ stands: "free" }),
  "/api/spacing": () => ({ spacing_mm: 450 }),
  "/api/model": () => ({ model: "claude-opus-5-5" }),
  "/api/chat/stop": () => ({}),
};

/** The rest, and why each needs no design named. */
const NOT_OURS: Record<string, string> = {
  "/api/screenshot": "reads what the window shows",
  "/api/screenshot/answer": "answers a request by its id",
  "/api/photo-camera/answer": "answers a request by its id, and the request checks the design it names",
  "/api/projects": "makes a new design",
  "/api/projects/import": "makes a new design",
  "/api/projects/open": "its slug is the design to open",
  "/api/projects/delete": "its slug is the design to delete",
  "/api/projects/star": "its slug is the design to star",
  "/api/warm": "changes nothing",
  "/api/mcp/part": "answers a part by its id, and the library is every design's",
  "/api/library/retry": "the library is every design's",
  "/api/library/share": "the library is every design's",
  "/api/library/remove": "the library is every design's",
  "/api/library/sync": "the library is every design's",
  "/api/tool-requests/issue": "missing tools are every design's",
  "/api/tool-requests/sync": "missing tools are every design's",
  "/api/tool-requests/status": "missing tools are every design's",
  "/api/workshop": "the workshop is every design's",
};

describe("a request for a design that isn't open", () => {
  it("has every POST route decided, and the ones about the open design read its name", () => {
    const code = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    const cases = code.split(/(?=case "(?:GET|POST) )/).filter((c) => c.startsWith('case "POST '));
    const route = (c: string) => /^case "POST ([^"]+)"/.exec(c)![1]!;
    expect(cases.map(route).sort()).toEqual([...Object.keys(OURS), ...Object.keys(NOT_OURS)].sort());
    // Undo and redo share their code, which follows the second label.
    const reads = cases.filter((c) => c.includes("await mine(")).map(route);
    expect([...reads, "/api/undo"].sort()).toEqual(Object.keys(OURS).sort());
  });

  it("is refused on every one of those, and changes nothing", async () => {
    const t = await twoDesigns();
    const before = await t.state();
    expect(before.project.slug).toBe("bench");
    for (const [route, body] of Object.entries(OURS)) {
      for (const slug of ["desk", "gone"]) {
        expect(await t.post(route, { ...body(before), slug }), route).toEqual({
          status: 409,
          body: { other_design: true, slug: "bench", ...(slug === "gone" ? { gone: true } : {}), error: `That was meant for ${slug === "desk" ? '"Desk"' : "a design that's gone"}, but "Bench" was open. Nothing was changed.` },
        });
        expect(await t.state(), route).toEqual(before);
      }
    }
    expect(t.blends).toEqual([]);
    await t.post("/api/projects/open", { slug: "desk" });
    expect((await t.state()).history).toHaveLength(before.history.length);
  });

  it("is no matter to one that names the open design, or none, as an older window or a script does", async () => {
    const t = await twoDesigns();
    for (const [route, body] of Object.entries(OURS)) {
      for (const [open, name] of [["desk", {}], ["bench", { slug: "bench" }]] as const) {
        await t.post("/api/projects/open", { slug: open });
        const r = await t.post(route, { ...body(await t.state()), ...name });
        expect(r.status, `${route} ${JSON.stringify(r.body)}`).toBeLessThan(300);
        expect(r.body.text ?? "Done", route).toMatch(/^Done/);
        await vi.waitFor(async () => expect((await t.state()).busy).toBe(false));
      }
    }
  }, 30_000);

  it("tells two designs of the same name apart", async () => {
    const t = await twoDesigns();
    await t.post("/api/projects", { name: "Desk" });
    expect((await t.post("/api/ops", { ops: [size("depth", "1")], slug: "desk" })).body.error).toBe('That was meant for "Desk" (desk), but "Desk" (desk-2) was open. Nothing was changed.');
  });

  it("is refused mid-turn for that reason, and not for Claude working", async () => {
    const t = await twoDesigns();
    await t.post("/api/chat", { text: "Make it deeper" });
    expect((await t.post("/api/undo", { slug: "desk" })).body.error).toContain('meant for "Desk"');
    await vi.waitFor(async () => expect((await t.state()).busy).toBe(false));
  });
});

describe("another chat's change, worked out from a design that's since been closed", () => {
  async function chat() {
    const t = await twoDesigns();
    vi.stubEnv("WOODCHUCK_URL", t.base);
    vi.resetModules();
    const { buildServer } = await import("../src/mcp.js");
    const [a, b] = InMemoryTransport.createLinkedPair();
    await buildServer({ askWaitMs: 1500, replyWaitMs: 1500 }).connect(a);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(b);
    stops.unshift(() => client.close());
    const tool = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
    const tools = async () => (await client.listTools()).tools.map((x) => x.name).sort();
    return { ...t, tool, tools };
  }
  const WORK_IT_OUT = "If the woodworker means the open one, read it with woodchuck_design and work the change out again. A yes given for the other design doesn't count.";
  const REFUSED = `That was meant for "Bench", but "Desk" was open. Nothing was changed. ${WORK_IT_OUT} To go back to the other, use woodchuck_designs with action open and design bench.`;

  /** Every tool, and whether its reply names the open design, so a change after it is for that one. */
  const REPLIES: [string, Record<string, unknown>, boolean][] = [
    ["woodchuck_status", {}, true],
    ["woodchuck_design", {}, true],
    ...["parts", "joints", "cut_list", "cutting_plan", "drilling", "hardware", "checks", "file"].map((what): [string, Record<string, unknown>, boolean] => ["woodchuck_read", { what }, true]),
    ["woodchuck_read", { what: "parts", part: "nothing" }, true],
    ["woodchuck_stock", {}, true],
    ["woodchuck_variation", { action: "list" }, true],
    ["woodchuck_history", { action: "list" }, true],
    ["woodchuck_history", { action: "restore", version: "First" }, true],
    ["woodchuck_photo", { remove: true }, true],
    ["woodchuck_designs", { action: "list" }, true],
    ["woodchuck_designs", { action: "open", design: "desk" }, true],
    ["woodchuck_designs", { action: "new", name: "Desk" }, false],
    ["woodchuck_designs", { action: "copy", name: "Desk" }, true],
    ["woodchuck_designs", { action: "delete", design: "bench" }, false],
    ["woodchuck_designs", { action: "star", design: "bench", starred: true }, false],
    ["woodchuck_designs", { action: "rename", name: "Shelf" }, false],
    ["woodchuck_drawings", {}, true],
    ["woodchuck_drawings", { sheet: 1 }, true],
    ["woodchuck_drawings", { sheet: 99 }, false],
    ["woodchuck_blender", {}, true],
    ["woodchuck_picture", {}, true],
    ["woodchuck_progress", {}, false],
    ["woodchuck_reply", {}, false],
    ["woodchuck_ask", { message: "Check the joints" }, false],
    ["woodchuck_view", { view: "front" }, false],
    ["woodchuck_screenshot", {}, false],
    ["woodchuck_colours", {}, false],
    ["woodchuck_part", { action: "list" }, false],
    ["woodchuck_preview", { choice: "apply" }, false],
    ["woodchuck_undo", { change: 1 }, false],
    ["woodchuck_redo", { change: 1 }, false],
    ["woodchuck_finish", { targets: ["material:oak"], finish: "amsterdam" }, false],
    ["woodchuck_set_param", { params: [{ name: "depth", value_mm: 900 }] }, false],
  ];

  it("moves to the open design only with a reply that names it", async () => {
    const t = await chat();
    await t.post("/api/projects/open", { slug: "desk" });
    await t.post("/api/ops", { ops: [{ op: "add_panel", id: "top", name: "Top", material: "oak", thickness_axis: "z", grain_axis: "x", x: { start: { at: "0" }, size: "600" }, y: { start: { at: "0" }, size: "depth" }, z: { start: { at: "0" } } }] });
    expect([...new Set(REPLIES.map(([name]) => name))].sort()).toEqual(await t.tools());
    let kerf = 3;
    for (const [name, args, moves] of REPLIES) {
      const what = `${name} ${JSON.stringify(args)}`;
      await t.post("/api/projects/open", { slug: "bench" });
      await t.tool("woodchuck_design");
      await t.post("/api/projects/open", { slug: "desk" });
      const said = await t.tool(name, args);
      await vi.waitFor(async () => expect((await t.state()).busy).toBe(false));
      if (moves) expect(said, what).toContain("Desk");
      kerf += 0.1;
      const after = await t.tool("woodchuck_stock", { kerf_mm: kerf });
      if (moves) expect(after, what).toMatch(/^Done/);
      else expect(after, what).toBe(REFUSED);
    }
  }, 60_000);

  it("names the design in a question that waits for a yes, even before anything's been read", async () => {
    const t = await chat();
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 900 }] })).toMatch(/^Nothing changed yet\. This change to "Bench" needs/);
    await t.post("/api/projects/open", { slug: "desk" });
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 900 }], confirmed: true })).toBe(REFUSED);
    expect(await t.tool("woodchuck_photo", { remove: true })).toContain('takes it off "Desk".');
    expect(await t.tool("woodchuck_history", { action: "restore", version: "First" })).toContain('replaces the whole of "Desk" with it');
  });

  it("offers no way back to a design that's been deleted", async () => {
    const t = await chat();
    await t.tool("woodchuck_design");
    await t.post("/api/projects/delete", { slug: "bench" });
    expect(await t.tool("woodchuck_stock", { kerf_mm: 2 })).toBe(`That was meant for a design that's gone, but "Desk" was open. Nothing was changed. ${WORK_IT_OUT}`);
  });

  it("is refused until it reads the one that's open", async () => {
    const t = await chat();
    await t.tool("woodchuck_design");
    const change = (await t.state()).history.at(-1)!.id;
    await t.post("/api/projects/open", { slug: "desk" });
    const before = await t.state();
    for (const [name, args] of [
      ["woodchuck_set_param", { params: [{ name: "depth", value_mm: 330 }] }],
      ["woodchuck_finish", { targets: ["material:oak"], finish: "amsterdam" }],
      ["woodchuck_variation", { action: "add", name: "Dark" }],
      ["woodchuck_stock", { kerf_mm: 2 }],
      ["woodchuck_undo", { change }],
      ["woodchuck_redo", { change: change + 1 }],
      ["woodchuck_history", { action: "rename", version: "First", name: "Start" }],
      ["woodchuck_history", { action: "restore", version: "First", confirmed: true }],
      ["woodchuck_photo", { remove: true, confirmed: true }],
      ["woodchuck_designs", { action: "rename", name: "Shelf" }],
      ["woodchuck_designs", { action: "copy", name: "Shelf" }],
    ] as const) {
      expect(await t.tool(name, args), name).toBe(REFUSED);
    }
    expect(await t.state()).toEqual(before);
    await t.tool("woodchuck_design");
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 330 }] })).toMatch(/^Done/);
    expect((await t.state()).design.params.find((p) => p.name === "depth")!.expr).toBe("330");
  });

  it("is done without reading first, as before, and a read is never refused", async () => {
    const t = await chat();
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 330 }] })).toMatch(/^Done/);
    await t.tool("woodchuck_status");
    await t.post("/api/projects/open", { slug: "desk" });
    expect(await t.tool("woodchuck_stock")).toMatch(/^The cutting plan for Desk/);
    expect(await t.tool("woodchuck_stock", { kerf_mm: 2 })).toMatch(/^Done/);
    await t.post("/api/projects/open", { slug: "bench" });
    expect(await t.tool("woodchuck_variation", { action: "list" })).toMatch(/^"Bench" has just/);
    expect(await t.tool("woodchuck_variation", { action: "add", name: "Dark" })).toMatch(/^Done/);
  });

  it("goes on a yes to the design it asked about, or to one it opened itself", async () => {
    const t = await chat();
    await t.tool("woodchuck_design");
    await t.post("/api/projects/open", { slug: "desk" });
    expect(await t.tool("woodchuck_photo", { remove: true })).toMatch(/^Nothing changed yet/);
    expect(await t.tool("woodchuck_photo", { remove: true, confirmed: true })).toBe("Removed the room photo from this design.");
    await t.tool("woodchuck_designs", { action: "open", design: "bench" });
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 330 }] })).toMatch(/^Done/);
    await t.tool("woodchuck_designs", { action: "copy", name: "Shelf" });
    expect(await t.tool("woodchuck_set_param", { params: [{ name: "depth", value_mm: 340 }] })).toMatch(/^Done/);
  });
});
