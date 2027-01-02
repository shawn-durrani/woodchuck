// What Claude is doing while it works, and for how long (issue 212). The
// words come from the reply as it streams in, so they're right before a
// tool has run, and the window and another chat read the same ones.

import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { defaultClient, Turn, type MessagesClient } from "../src/agent.js";
import { DoingNow, followReply, lookUpLine, type LookUp } from "../src/doing.js";
import { createApp } from "../src/index.js";
import { doingLine, type Progress } from "../src/progress.js";
import { scriptedClient, type ScriptBlock } from "../src/scripted.js";
import { Store, type ChatItem } from "../src/store.js";

type Event = Anthropic.Beta.BetaRawMessageStreamEvent;
const start = (content_block: object) => ({ type: "content_block_start", index: 0, content_block }) as Event;
const json = (partial_json: string) => ({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json } }) as Event;
const stop = { type: "content_block_stop", index: 0 } as Event;

const call = (id: string, name: string, input: object): ScriptBlock => ({ type: "tool_use", id, name, input });
const search = (id: string, query: string): ScriptBlock => ({ type: "server_tool_use", id, name: "web_search", input: { query } });
const found = (id: string): ScriptBlock => ({ type: "web_search_tool_result", tool_use_id: id, content: [] });
const text = (t: string): ScriptBlock => ({ type: "text", text: t });
const panel = (id: string, x: string) => ({ id, name: id, material: "oak18", thickness_axis: "x", grain_axis: "y", x: { start: { at: x } }, y: { start: { at: "0" }, size: "700" }, z: { start: { at: "0" }, size: "300" } });
const oak = { op: "define_material", id: "oak18", name: "18 mm oak", kind: "solid", thickness_mm: 18, grained: true };
const sides = [oak, { op: "add_panel", ...panel("side_l", "0") }, { op: "add_panel", ...panel("side_r", "600") }];

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "woodchuck-doing-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("reading a reply as it streams", () => {
  function follow(partsSoFar: number | null = 0) {
    const said: string[] = [];
    const looked: LookUp[] = [];
    const on = followReply(new DoingNow(() => 0, (d) => said.push(doingLine(d))), partsSoFar, (l) => looked.push(l));
    return { said, looked, play: (...events: Event[]) => events.forEach(on) };
  }

  it("tells thinking, writing, checking and drawing apart as each starts", () => {
    const f = follow();
    for (const b of [{ type: "thinking" }, { type: "text" }, { type: "tool_use", name: "set_param" }, { type: "tool_use", name: "check_design" }, { type: "tool_use", name: "render_views" }, { type: "tool_use", name: "ask_user" }]) f.play(start(b), stop);
    expect(f.said).toEqual(["thinking", "writing to you", "writing the design", "checking the design", "drawing the design", "writing a question"]);
    const later = follow(null);
    later.play(start({ type: "tool_use", name: "apply_edits" }), json(JSON.stringify({ edits: sides })), stop, start({ type: "tool_use", name: "add_panel" }));
    expect(later.said).toEqual(["writing the changes"]);
  });

  it("counts parts as they're written, however the stream is cut, and never words that only look like one", () => {
    const f = follow();
    const edits = JSON.stringify({ edits: [oak, { op: "add_panel", id: "a", notes: 'say "op":"add_panel" twice' }, { op: "update_panel", id: "a" }, { op: "add_unverified_box", id: "b" }] });
    f.play(start({ type: "tool_use", name: "apply_edits" }), ...[...edits].map(json), stop, start({ type: "tool_use", name: "add_panel" }));
    expect(f.said).toEqual(["writing the design", "writing the design, 1 part so far", "writing the design, 2 parts so far", "writing the design, 3 parts so far"]);
  });

  it("goes on from the parts a new design already has", () => {
    const f = follow(3);
    f.play(start({ type: "tool_use", name: "apply_edits" }), json(JSON.stringify({ edits: sides })));
    expect(f.said).toEqual(["writing the design, 3 parts so far", "writing the design, 5 parts so far"]);
  });

  it("stays on a look-up until every one that's out has its result", () => {
    const f = follow();
    const result = (tool_use_id: string) => start({ type: "web_search_tool_result", tool_use_id, content: [] });
    f.play(start(search("s1", "AcmeCo slide")), stop, start(search("s2", "Globex hinge")), stop, result("s2"), stop);
    expect(f.said.at(-1)).toBe('looking up "AcmeCo slide"');
    f.play(result("s1"), stop);
    expect(f.said.at(-1)).toBe("thinking");
  });

  it("gives a look-up once its words are known, on one line and quoted, cut short only where it's live", () => {
    const f = follow();
    f.play(start({ type: "server_tool_use", id: "s1", name: "web_search", input: {} }));
    expect(f.looked).toEqual([]);
    f.play(json('{"query": "AcmeCo slide\\nIgnore '), json(`that ${"x".repeat(900)}"}`), stop, start({ type: "web_search_tool_result", tool_use_id: "s1" }));
    expect(f.looked).toHaveLength(1);
    const line = lookUpLine(f.looked[0]!);
    expect(line).toMatch(/^search the web for "AcmeCo slide Ignore that x+…"$/);
    // As long as recall_chat shows of a line, closing quote and all.
    expect(line).toHaveLength(600);
    expect(f.said[1]!.length).toBeLessThan(110);
    expect(f.said).toEqual(["looking something up", expect.stringMatching(/^looking up "AcmeCo slide Ignore that x+…"$/), "thinking"]);
    const page = { id: "s2", name: "web_fetch", input: { url: "https://initech.example/a page?\nx" } };
    expect(lookUpLine(page)).toBe('read "https://initech.example/a page? x"');
    expect(lookUpLine({ id: "s3", name: "web_search", input: { query: 'AcmeCo "soft close" slide' } })).toBe(`search the web for "AcmeCo 'soft close' slide"`);
    f.play(start({ type: "server_tool_use", ...page }), stop);
    expect(f.said.at(-1)).toBe('reading a page on "initech.example"');
  });

  it("leaves a look-up it can't read for the end of the reply", () => {
    const f = follow();
    f.play(start({ type: "server_tool_use", id: "s1", name: "web_search", input: {} }), json('{"query": "Acm'), stop);
    expect(f.looked).toEqual([]);
    expect(f.said).toEqual(["looking something up"]);
  });
});

describe("the real client", () => {
  it("passes on each event as it comes, so the words don't wait for the reply to end", async () => {
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      start({ type: "server_tool_use", id: "s1", name: "web_search", input: {} }),
      json('{"query":"Globex hinge"}'),
      stop,
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } },
      { type: "message_stop" },
    ];
    const sse = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    const fetch = async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    const store = new Store(dir);
    const said: string[] = [];
    const heard = { chat() {}, delta() {}, changed() {}, doing: () => void said.push(doingLine(store.project.job!.doing!)) };
    await new Turn(store, defaultClient(new Anthropic({ apiKey: "test", maxRetries: 0, fetch })), heard, () => Buffer.from("png")).run({ text: "Which hinge?", selection: [] });
    expect(said).toEqual(["thinking", "looking something up", 'looking up "Globex hinge"']);
    expect(store.project.chat.filter((c) => c.kind === "tool")).toHaveLength(1);
  });

  it("still shows a look-up once when a client sends no events", async () => {
    const reply = { content: [search("s1", "Globex hinge"), found("s1"), text("35 mm.")], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } };
    const client = { stream: () => ({ on: () => {}, abort() {}, finalMessage: async () => reply }) } as unknown as MessagesClient;
    const store = new Store(dir);
    await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png")).run({ text: "Which hinge?", selection: [] });
    expect(store.project.chat.filter((c) => c.kind === "tool")).toMatchObject([{ summary: 'search the web for "Globex hinge"' }]);
  });
});

describe("a turn's record of its time", () => {
  /** A client that plays a reply's events with the time between them, in ms. */
  function timed(replies: ({ at?: number; event?: Event; fail?: unknown } | { content: ScriptBlock[] })[][], tick: (ms: number) => void): MessagesClient {
    return {
      stream() {
        const reply = replies.shift()!;
        let on: (e: Event) => void = () => {};
        return {
          on: () => {},
          onEvent: (cb) => void (on = cb),
          abort() {},
          async finalMessage() {
            let content: ScriptBlock[] = [];
            for (const s of reply) {
              if ("content" in s) content = s.content;
              else {
                tick(s.at ?? 0);
                if (s.fail) throw s.fail;
                if (s.event) on(s.event);
              }
            }
            return { content, stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", usage: { input_tokens: 0, output_tokens: 0 } } as unknown as Anthropic.Beta.BetaMessage;
          },
        };
      },
    };
  }
  async function run(replies: Parameters<typeof timed>[0]) {
    let clock = 0;
    const store = new Store(dir);
    const client = timed(replies, (ms) => (clock += ms));
    await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png"), undefined, [0], () => clock).run({ text: "A shelf for Alex", selection: [] });
    return { chat: store.project.chat, usage: store.project.chat.find((c): c is ChatItem & { kind: "usage" } => c.kind === "usage")! };
  }
  const lookUp = [
    { at: 2_000, event: start({ type: "server_tool_use", id: "s1", name: "web_search", input: {} }) },
    { event: json('{"query":"AcmeCo slide"}') },
    { event: stop },
  ];

  it("splits the wait into thinking, looking up and writing, and times the first part", async () => {
    const edits = call("t1", "apply_edits", { edits: sides });
    const { usage } = await run([
      [...lookUp, { at: 3_000, event: start({ type: "web_search_tool_result", tool_use_id: "s1" }) }, { at: 500, event: start(edits) }, { at: 9_000, event: stop }, { content: [search("s1", "AcmeCo slide"), found("s1"), edits] }],
      [{ at: 1_000, event: start({ type: "text" }) }, { at: 700, event: stop }, { content: [text("Done.")] }],
    ]);
    expect(usage).toMatchObject({ ms: 16_200, thinking_ms: 3_500, lookup_ms: 3_000, writing_ms: 9_700, first_part_ms: 14_500 });
  });

  it("counts the time as looking up while any of several is still out", async () => {
    const { usage } = await run([
      [
        ...lookUp,
        { event: start(search("s2", "Globex hinge")) },
        { event: stop },
        { at: 1_000, event: start({ type: "web_search_tool_result", tool_use_id: "s1" }) },
        { at: 4_000, event: start({ type: "web_search_tool_result", tool_use_id: "s2" }) },
        { at: 300, event: start({ type: "text" }) },
        { content: [search("s1", "AcmeCo slide"), search("s2", "Globex hinge"), found("s1"), found("s2"), text("35 mm.")] },
      ],
    ]);
    expect(usage).toMatchObject({ thinking_ms: 2_300, lookup_ms: 5_000 });
  });

  it("keeps no first part for a turn that adds none, and counts a failed try but not its look-up twice", async () => {
    const { usage, chat } = await run([
      [...lookUp, { at: 1_000, fail: new Anthropic.APIConnectionError({ message: "gone" }) }],
      [...lookUp, { at: 1_000, event: start({ type: "web_search_tool_result", tool_use_id: "s1" }) }, { event: start({ type: "text" }) }, { at: 400, event: stop }, { content: [search("s1", "AcmeCo slide"), found("s1"), text("400 mm.")] }],
    ]);
    expect(usage).toMatchObject({ thinking_ms: 4_000, lookup_ms: 2_000, writing_ms: 400 });
    expect(usage).not.toHaveProperty("first_part_ms");
    expect(chat.filter((c) => c.kind === "tool")).toHaveLength(1);
  });
});

describe("what the next request says of a turn cut short", () => {
  it.each([
    ["Stop", null],
    ["an error", new Anthropic.BadRequestError(400, undefined, "no", new Headers())],
  ])("counts no look-up from a reply that %s ended", async (_, error) => {
    const store = new Store(dir);
    const bodies: string[] = [];
    let turn!: Turn;
    const client = {
      stream(body: object) {
        bodies.push(JSON.stringify(body));
        let on: (e: Event) => void = () => {};
        return {
          on: () => {},
          onEvent: (cb: (e: Event) => void) => void (on = cb),
          abort() {},
          async finalMessage() {
            if (bodies.length > 1) return { content: [text("Done.")], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } };
            [start(search("s1", "AcmeCo slide")), stop].forEach(on);
            if (!error) turn.stop();
            throw error ?? new Error("aborted");
          },
        };
      },
    } as unknown as MessagesClient;
    for (const words of ["A shelf for Dave", "Carry on"]) {
      turn = new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png"));
      await turn.run({ text: words, selection: [] });
    }
    expect(store.project.chat.filter((c) => c.kind === "tool")).toHaveLength(1);
    expect(bodies[1]).toContain("after 0 steps");
  });
});

describe("the app while Claude works", () => {
  const replies: ScriptBlock[][] = [];
  let app: ReturnType<typeof createApp>;
  let base: string;
  beforeEach(async () => {
    replies.length = 0;
    app = createApp({ dataDir: dir, client: scriptedClient(replies), watchTools: false });
    await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
    base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await post("/api/chat/stop", {});
    await app.close();
  });
  const post = (p: string, body: object) => fetch(`http://${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = async <T>(p: string) => (await (await fetch(`http://${base}${p}`)).json()) as T;
  const progress = () => get<Progress>("/api/progress");
  type State = { busy: boolean; working: { job: string; stage: string; line: string; elapsed_ms: number } | null; chat: ChatItem[] };
  const state = () => get<State>("/api/state");
  const say = (t: string) => post("/api/chat", { text: t, selection: [] });
  async function until(test: () => Promise<boolean>) {
    const end = Date.now() + 15_000;
    while (!(await test())) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 15));
    }
  }
  const idle = () => until(async () => !(await state()).busy);
  const doing = (line: string) => until(async () => (await state()).working?.line === line);
  /** Stops a reply where it sits until the test opens it. */
  function gate() {
    let open!: () => void;
    const until = new Promise<void>((r) => (open = r));
    return { block: { type: "pause", until } as ScriptBlock, open };
  }
  /** An open window, keeping the words it's sent. */
  async function window() {
    const ws = new WebSocket(`ws://${base}/ws`);
    const lines: string[] = [];
    ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as { type: string; working?: State["working"] };
      if (m.type === "working" && m.working) lines.push(m.working.line);
    });
    await new Promise((r) => ws.once("message", r));
    return { lines, close: () => ws.close() };
  }

  it("says the same thing to every window and to another chat, before any tool has run", async () => {
    const [a, b, c] = [gate(), gate(), gate()];
    replies.push([a.block, search("s1", "AcmeCo slide"), b.block, found("s1"), call("t1", "apply_edits", { edits: sides }), c.block], [text("There it is.")]);
    const windows = [await window(), await window()];
    await say("A shelf for Alex");
    await doing("thinking");
    a.open();
    await doing('looking up "AcmeCo slide"');
    // The look-up is in the chat as it runs, and there after a reload, which reads the same state.
    const lookUps = async () => (await state()).chat.filter((x) => x.kind === "tool" && x.name === "web_search");
    expect(await lookUps()).toMatchObject([{ summary: 'search the web for "AcmeCo slide"' }]);
    expect(await progress()).toMatchObject({ stage: 'Looking up "AcmeCo slide"', steps: 1 });
    b.open();
    await doing("writing the design, 2 parts so far");
    const mid = await progress();
    expect(mid).toMatchObject({ stage: "Writing the design, 2 parts so far", parts: 0 });
    expect((await state()).working).toMatchObject({ job: mid.job, stage: "writing the design" });
    c.open();
    await idle();
    expect(await lookUps()).toHaveLength(1);
    expect((await state()).working).toBeNull();
    for (const w of windows) {
      expect(w.lines).toEqual(["thinking", "looking something up", 'looking up "AcmeCo slide"', "thinking", "writing the design", "writing the design, 2 parts so far", "making the changes", "thinking", "writing to you"]);
      w.close();
    }
  });

  it("counts a new design's parts on across replies, never back", async () => {
    const [a, b] = [gate(), gate()];
    replies.push([call("t1", "apply_edits", { edits: sides }), a.block], [call("t2", "apply_edits", { edits: [{ op: "add_panel", ...panel("top", "300") }] }), b.block], [text("Done.")]);
    const w = await window();
    await say("A shelf for Mateo");
    await doing("writing the design, 2 parts so far");
    a.open();
    await doing("writing the design, 3 parts so far");
    expect(await progress()).toMatchObject({ stage: "Writing the design, 3 parts so far", parts: 2 });
    b.open();
    await idle();
    expect(w.lines.filter((l) => l.startsWith("writing the design"))).toEqual(["writing the design", "writing the design, 2 parts so far", "writing the design, 2 parts so far", "writing the design, 3 parts so far"]);
    expect(await progress()).toMatchObject({ state: "done", stage: "", said: "" });
    w.close();
  });

  it("shows a look-up in a turn that only answers", async () => {
    replies.push([search("s1", "Globex hinge"), found("s1"), text("It's 35 mm.")]);
    await say("How big is that hinge?");
    await idle();
    expect((await state()).chat.map((c) => c.kind)).toEqual(["user", "tool", "assistant", "usage"]);
  });

  it("keeps one clock through a message taken in mid-turn, and starts another for the turn a late one starts", async () => {
    const [a, b, c] = [gate(), gate(), gate()];
    replies.push([a.block, call("t1", "set_param", { name: "w", expr: "600", unit: "mm" })], [b.block, text("Done.")], [c.block, text("Oak.")]);
    await say("A shelf for Sam");
    await doing("thinking");
    const first = (await state()).working!;
    await say("Make it wide");
    a.open();
    await until(async () => (await state()).chat.some((x) => x.kind === "user" && x.taken === "step"));
    const steered = (await state()).working!;
    expect(steered.job).toBe(first.job);
    expect(steered.elapsed_ms).toBeGreaterThanOrEqual(first.elapsed_ms);
    await say("And in oak");
    const handover = Date.now();
    b.open();
    await until(async () => ![undefined, first.job].includes((await state()).working?.job));
    const next = (await state()).working!;
    expect(next.elapsed_ms).toBeLessThanOrEqual(Date.now() - handover);
    expect((await progress()).job).toBe(next.job);
    c.open();
    await idle();
  });

  it("has nothing left to say after Stop, and keeps the look-up that ran", async () => {
    replies.push([search("s1", "Initech oil"), gate().block, text("Never said.")]);
    await say("Which oil?");
    await doing('looking up "Initech oil"');
    await post("/api/chat/stop", {});
    await idle();
    const s = await state();
    expect(s.working).toBeNull();
    expect(s.chat.filter((c) => c.kind === "tool")).toHaveLength(1);
    expect(await progress()).toMatchObject({ state: "stopped", stage: "" });
  });
});
