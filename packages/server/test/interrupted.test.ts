// Woodchuck stops partway through a step (issue 145). The API refuses a chat
// where a tool call has no result straight after it, so each test saves a
// chat the way a stop would leave it, opens it again and checks the request
// the next message sends. The scripted Claude here refuses what the API
// refuses, so nothing needs a key.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { Turn, type MessagesClient } from "../src/agent.js";
import { INTERRUPTED } from "../src/interrupted.js";
import { scriptedClient } from "../src/scripted.js";
import { Project, Store } from "../src/store.js";

type Message = Anthropic.Beta.BetaMessageParam;
type Block = Record<string, unknown>;

const call = (id: string, name: string, input: Block = {}): Block => ({ type: "tool_use", id, name, input });
const server = (id: string, name = "web_search"): Block => ({ type: "server_tool_use", id, name, input: { query: "AcmeCo hinge sizes" } });
const text = (t: string): Block => ({ type: "text", text: t });
const thought: Block = { type: "thinking", thinking: "Sides first.", signature: "sig-1" };
const user = (...content: Block[]) => ({ role: "user", content }) as unknown as Message;
const claude = (...content: Block[]) => ({ role: "assistant", content }) as unknown as Message;
const lost = (id: string): Block => ({ type: "tool_result", tool_use_id: id, content: INTERRUPTED, is_error: true });
const got = (id: string, content = "Done"): Block => ({ type: "tool_result", tool_use_id: id, content });

/**
 * The API's rules on tool calls, over the messages as it reads them, with
 * messages in a row from one side joined into one. Returns what it would
 * refuse, or null.
 */
function refusal(messages: Message[]): string | null {
  const turns: { role: string; content: Block[] }[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const content = structuredClone(m.content) as unknown as Block[];
    if (turns.at(-1)?.role === m.role) turns.at(-1)!.content.push(...content);
    else turns.push({ role: m.role, content });
  }
  for (const [i, t] of turns.entries()) {
    const uses = t.role === "assistant" ? t.content.filter((b) => b.type === "tool_use").map((b) => b.id) : [];
    const next = turns[i + 1]?.content ?? [];
    const first = next.findIndex((b) => b.type !== "tool_result");
    const results = (first < 0 ? next : next.slice(0, first)).map((b) => b.tool_use_id);
    if (t.role === "assistant" && next.filter((b) => b.type === "tool_result").length !== results.length) return "a tool_result after other content";
    const missing = uses.filter((id) => !results.includes(id));
    if (missing.length) return `tool_use without tool_result: ${missing.join(", ")}`;
    const extra = t.role === "assistant" ? results.filter((id) => !uses.includes(id)) : [];
    if (extra.length || new Set(results).size !== results.length) return `unexpected tool_result: ${extra.join(", ")}`;
    // Anything said after the results ends Claude's turn, so its web calls must be settled by then.
    if (t.role !== "assistant" || first < 0) continue;
    const settled = turns.slice(0, i + 1).flatMap((x) => x.content.map((b) => b.tool_use_id));
    const open = t.content.filter((b) => b.type === "server_tool_use" && !settled.includes(b.id));
    if (open.length) return `server_tool_use without its result: ${open.map((b) => b.id).join(", ")}`;
  }
  return null;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "woodchuck-interrupted-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** Saves a chat as a stop left it, and opens it again as a restart would. */
function reopened(messages: Message[], pending: Project["pending"] = null): Store {
  const store = new Store(dir);
  store.project.messages = messages;
  store.project.pending = pending;
  store.project.save();
  return new Store(dir);
}

/** Sends a message, and returns the messages the request carried. */
async function send(store: Store, words: string): Promise<Message[]> {
  const client = scriptedClient([[text("Carrying on.")]]);
  await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png")).run({ text: words, selection: [] });
  expect(client.sent).toHaveLength(1);
  return client.sent[0]!.messages;
}

/** The messages with the effort messages left out, which carry no words. */
const spoken = (messages: Message[]) => messages.filter((m) => m.role !== "system");

const asked = user(text("Build a shelf for Alex"));

describe("a stop between Claude's tool call and its result", () => {
  it("is a state a turn really saves, and the API would refuse the next message", async () => {
    // Every save of a turn that makes one call, read back from disk as a stop just after it would leave it.
    const store = new Store(dir);
    const file = path.join(store.project.dir, "messages.json");
    const saves: Message[][] = [];
    const save = Project.prototype.save;
    vi.spyOn(Project.prototype, "save").mockImplementation(function (this: Project) {
      save.call(this);
      saves.push(JSON.parse(readFileSync(file, "utf8")) as Message[]);
    });
    const client = scriptedClient([[thought, call("t1", "set_param", { name: "gap", expr: "2", unit: "mm" })], [text("Done.")]]);
    await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png")).run({ text: "Add a gap", selection: [] });
    vi.mocked(Project.prototype.save).mockRestore();

    const cut = saves.find((m) => refusal([...m, user(text("Carry on"))]))!;
    expect(cut.at(-1)).toEqual(claude(thought, call("t1", "set_param", { name: "gap", expr: "2", unit: "mm" })));
    expect(refusal([...cut, user(text("Carry on"))])).toBe("tool_use without tool_result: t1");

    const sent = await send(reopened(cut), "Carry on");
    expect(refusal(sent)).toBeNull();
    expect(sent.slice(0, cut.length)).toEqual(cut);
  });

  it("tells Claude the step was interrupted, and never runs it again", async () => {
    const before = [asked, claude(thought, call("t1", "set_param", { name: "gap", expr: "2", unit: "mm" }))];
    const store = reopened(before);
    const sent = await send(store, "Carry on");
    expect(refusal(sent)).toBeNull();
    expect(spoken(sent)).toEqual([...before, user(lost("t1")), user(text("Carry on"))]);
    expect(JSON.stringify(store.project.design)).not.toContain("gap");
    // What was mended is saved, so the next message sends the same chat with more on the end.
    const kept = new Store(dir);
    expect(kept.project.messages.slice(0, sent.length)).toEqual(sent);
    const next = await send(kept, "And a back panel");
    expect(refusal(next)).toBeNull();
    expect(next.slice(0, sent.length)).toEqual(sent);
    expect(JSON.stringify(next).split(INTERRUPTED)).toHaveLength(2);
  });

  it("answers every call in a reply that made several, and keeps the results it has", async () => {
    const reply = claude(call("t1", "check_design"), call("t2", "get_design"), call("t3", "check_design"));
    const none = await send(reopened([asked, reply]), "Carry on");
    expect(refusal(none)).toBeNull();
    expect(spoken(none)[2]).toEqual(user(lost("t1"), lost("t2"), lost("t3")));

    const some = await send(reopened([asked, reply, user(got("t2"), text("(While you were working, the woodworker said: \"Oak\")"))]), "Carry on");
    expect(refusal(some)).toBeNull();
    expect(spoken(some).slice(2)).toEqual([user(lost("t1"), got("t2"), lost("t3")), user(text("(While you were working, the woodworker said: \"Oak\")")), user(text("Carry on"))]);
  });

  it("frees a chat that's already stuck, with every message sent since still in it", async () => {
    const effort = { role: "system", content: [], output_config: { effort: "low" } } as unknown as Message;
    const stuck = [asked, claude(thought, call("t1", "check_design")), effort, user(text("Carry on")), user(text("Hello?"))];
    expect(refusal(stuck)).toBe("tool_use without tool_result: t1");
    const sent = await send(reopened(stuck), "Are you there?");
    expect(refusal(sent)).toBeNull();
    expect(sent.slice(0, 2)).toEqual(stuck.slice(0, 2));
    expect(spoken(sent).slice(2)).toEqual([user(lost("t1")), user(text("Carry on")), user(text("Hello?")), user(text("Are you there?"))]);
  });

  it("is mended in the same run when an error, not a restart, cut the step short", async () => {
    const store = new Store(dir);
    const client = scriptedClient([[call("t1", "check_design")], [text("Carrying on.")]]);
    let fail = true;
    const events = {
      chat(item: { kind: string }) {
        if (item.kind === "tool" && fail) {
          fail = false;
          throw new Error("disk full");
        }
      },
      delta() {},
      changed() {},
    };
    const run = (t: string) => new Turn(store, client as MessagesClient, events, () => Buffer.from("png")).run({ text: t, selection: [] });
    await run("Check it");
    expect(refusal([...store.project.messages, user(text("Carry on"))])).toBe("tool_use without tool_result: t1");
    await run("Carry on");
    expect(refusal(client.sent[1]!.messages)).toBeNull();
  });
});

describe("a chat waiting on the woodworker", () => {
  it("still takes the next message as the answer after a restart", async () => {
    const before = [asked, claude(call("t1", "check_design"), call("q1", "ask_user", { question: "Oak or ply?" }), call("v1", "preview_change"))];
    const pending: Project["pending"] = {
      held: [got("t1") as never],
      waiting: [
        { tool_use_id: "q1", kind: "question" },
        { tool_use_id: "v1", kind: "preview" },
      ],
    };
    const store = reopened(before, pending);
    const sent = await send(store, "Oak, please");
    expect(refusal(sent)).toBeNull();
    expect(spoken(sent)).toEqual([...before, user(got("t1"), got("q1", "Oak, please"), got("v1", "Oak, please"), text("Oak, please"))]);
    expect(store.project.pending).toBeNull();
  });

  it("doesn't answer twice when the stop came between saving the answer and clearing the question", async () => {
    const before = [asked, claude(call("q1", "ask_user", { question: "Oak or ply?" })), user(got("q1", "Oak"), text("Oak"))];
    const store = reopened(before, { held: [], waiting: [{ tool_use_id: "q1", kind: "question" }] });
    const sent = await send(store, "Are you there?");
    expect(refusal(sent)).toBeNull();
    expect(spoken(sent)).toEqual([...before, user(text("Are you there?"))]);
  });
});

describe("a web search the API hadn't finished", () => {
  const failed = (id: string, name = "web_search"): Block => ({
    type: `${name}_tool_result`,
    tool_use_id: id,
    content: { type: `${name}_tool_result_error`, error_code: "unavailable" },
  });

  it("is closed off when the API had paused the reply", async () => {
    const before = [asked, claude(text("Searching."), server("s1"))];
    expect(refusal([...before, user(text("Carry on"))])).toBe("server_tool_use without its result: s1");
    const sent = await send(reopened(before), "Carry on");
    expect(refusal(sent)).toBeNull();
    expect(spoken(sent)).toEqual([...before, claude(failed("s1")), user(text("Carry on"))]);
  });

  it("is closed off after the results of the tools called beside it", async () => {
    const before = [asked, claude(server("s1", "code_execution"), call("t1", "check_design"))];
    const cut = await send(reopened(before), "Carry on");
    expect(refusal(cut)).toBeNull();
    expect(spoken(cut)).toEqual([...before, user(lost("t1")), claude(failed("s1", "code_execution")), user(text("Carry on"))]);

    // Stuck already: the result was saved with words beside it, which ends the reply too soon.
    const stuck = [...before, user(got("t1"), text("Make it oak"))];
    expect(refusal(stuck)).toBe("server_tool_use without its result: s1");
    const freed = await send(reopened(stuck), "Carry on");
    expect(refusal(freed)).toBeNull();
    expect(spoken(freed)).toEqual([...before, user(got("t1")), claude(failed("s1", "code_execution")), user(text("Make it oak")), user(text("Carry on"))]);
  });
});

describe("the result a stopped web tool gets", () => {
  it("says who called it only for a search or a page read, since the API refuses that on the others", async () => {
    const by = { caller: { type: "direct" } };
    const store = reopened([asked, claude({ ...server("s1"), ...by }, { ...server("s2", "bash_code_execution"), ...by })]);
    await send(store, "Carry on");
    const given = store.project.messages.flatMap((m) => (Array.isArray(m.content) ? (m.content as unknown as Block[]) : [])).filter((b) => b.tool_use_id);
    expect(given).toEqual([expect.objectContaining({ type: "web_search_tool_result", ...by }), expect.not.objectContaining(by)]);
  });
});

describe("a chat with nothing cut short", () => {
  it("is sent byte for byte as it was saved", async () => {
    const healthy = [
      asked,
      claude(thought, server("s1"), { type: "web_search_tool_result", tool_use_id: "s1", content: [] }, call("t1", "check_design"), call("t2", "get_design")),
      user(got("t2"), got("t1"), text("(While you were working, the woodworker said: \"Oak\")")),
      claude(server("s2"), call("t3", "check_design")),
      user(got("t3")),
      claude({ type: "web_search_tool_result", tool_use_id: "s2", content: [] }, text("Done.")),
      user(text("Thanks")),
      user(text("One more thing")),
    ];
    expect(refusal(healthy)).toBeNull();
    const store = reopened(healthy);
    const file = path.join(store.project.dir, "messages.json");
    const bytes = readFileSync(file, "utf8");
    const sent = await send(store, "Make it deeper");
    expect(JSON.stringify(sent.slice(0, healthy.length))).toBe(bytes);
    expect(readFileSync(file, "utf8").startsWith(bytes.slice(0, -1))).toBe(true);
    expect(refusal(sent)).toBeNull();
  });
});
