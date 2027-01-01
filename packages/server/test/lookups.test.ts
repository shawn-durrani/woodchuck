// Web look-ups in a long chat (issue 190). A look-up's call and its result
// can land in two replies, and a summary written part way through a look-up
// means the chat is sent from the second one. The API refuses half a
// look-up, and it would refuse every message after it too. The fake API here
// refuses what the real one refused, in its own words.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusedLookup, sendable, Turn, wholeChat, wholeLookups, withoutLookups, type MessagesClient } from "../src/agent.js";
import { scriptedClient } from "../src/scripted.js";
import { Store, type Compaction } from "../src/store.js";

type Message = Anthropic.Beta.BetaMessageParam;
type Block = Record<string, unknown>;

const text = (t: string): Block => ({ type: "text", text: t });
const thought: Block = { type: "thinking", thinking: "Slides next.", signature: "sig-1" };
const code = (id: string, name = "code_execution"): Block => ({ type: "server_tool_use", id, name, input: {}, caller: { type: "direct" } });
const coded = (id: string, name = "code_execution"): Block => ({ type: `${name}_tool_result`, tool_use_id: id, content: {} });
const search = (id: string, from: string): Block => ({ type: "server_tool_use", id, name: "web_search", input: { query: "AcmeCo slide" }, caller: { type: "code_execution_20260120", tool_id: from } });
const found = (id: string, from: string): Block => ({ type: "web_search_tool_result", tool_use_id: id, content: [], caller: { type: "code_execution_20260120", tool_id: from } });
const call = (id: string, name = "get_design"): Block => ({ type: "tool_use", id, name, input: {}, caller: { type: "direct" } });
const got = (id: string): Block => ({ type: "tool_result", tool_use_id: id, content: "Done" });
const summary: Block = { type: "compaction", content: "A sideboard for Alex.", signature: "sig-c" };
const user = (...content: Block[]) => ({ role: "user", content }) as unknown as Message;
const claude = (...content: Block[]) => ({ role: "assistant", content }) as unknown as Message;

/** What the API refuses about look-ups, in the words it used, or null. */
function refusal(messages: readonly Message[]): string | null {
  const calls = new Set<unknown>();
  for (const [i, m] of messages.entries()) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const [j, b] of (m.content as unknown as Block[]).entries()) {
      const from = (b.caller as Block | undefined)?.tool_id;
      if (from && !calls.has(from)) return `source tool \`${String(from)}\` not found for tool use block \`${String(b.id ?? b.tool_use_id)}\``;
      if (b.type === "server_tool_use") calls.add(b.id);
      if (!b.tool_use_id) continue;
      if (!calls.has(b.tool_use_id)) return `messages.${i}.content.${j}: unexpected \`tool_use_id\` found in \`${String(b.type)}\` blocks: ${String(b.tool_use_id)}`;
      if (b.caller && !/^web_/.test(String(b.type))) return `messages.${i}.content.${j}.${String(b.type)}.caller: Extra inputs are not permitted`;
    }
  }
  return null;
}
const refuse = (message: string) => new Anthropic.BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message } }, message, new Headers());

/** A chat whose look-up spans two replies, with the summary in the second. */
const split = [
  user(text("A sideboard with slides")),
  claude(thought, call("t1"), code("s1")),
  user(got("t1")),
  claude(search("s2", "s1"), found("s2", "s1"), coded("s1"), code("s3"), coded("s3"), summary, thought, text("It takes 400 mm slides.")),
  user(text("Talk me through building it")),
];

describe("the chat a request carries", () => {
  it("starts at the summary itself, with no half of a look-up before it", () => {
    expect(refusal(split.slice(3))).toMatch(/source tool `s1` not found/);
    expect(refusal(sendable(split))).toBeNull();
    expect(sendable(split)).toEqual([claude(summary, thought, text("It takes 400 mm slides.")), split[4]]);
  });

  it("keeps a look-up that's whole after the summary, even across two replies", () => {
    const later = [...split.slice(0, 3), claude(coded("s1"), summary, call("t2"), code("s4", "bash_code_execution")), user(got("t2")), claude(coded("s4", "bash_code_execution"), text("Done."))];
    expect(sendable(later)).toEqual([claude(summary, call("t2"), code("s4", "bash_code_execution")), later[4], later[5]]);
    expect(refusal(sendable(later))).toBeNull();
  });

  it("drops what a summary written between turns left half of", () => {
    const written = [{ upto: 3, block: summary }] as unknown as Compaction[];
    const chat = [...split.slice(0, 3), claude(search("s2", "s1"), found("s2", "s1"), coded("s1"), text("Here's the list."))];
    expect(sendable(chat, written)).toEqual([claude(summary), claude(text("Here's the list."))]);
    // A reply with nothing else in it goes too.
    expect(sendable([...chat.slice(0, 3), claude(coded("s1")), user(text("Thanks"))], written)).toEqual([claude(summary), user(text("Thanks"))]);
  });

  it("takes a caller off a result the API won't have it on, and leaves it on a search", () => {
    const mended = [claude(code("s1", "bash_code_execution")), claude({ ...coded("s1", "bash_code_execution"), caller: { type: "direct" } })];
    expect(refusal(mended)).toMatch(/caller: Extra inputs are not permitted/);
    expect(wholeLookups(mended)).toEqual([mended[0], claude(coded("s1", "bash_code_execution"))]);
    const whole = [claude(code("s1"), search("s2", "s1"), found("s2", "s1"), coded("s1"))];
    expect(wholeLookups(whole)[0]).toBe(whole[0]);
  });

  it("drops a call whose result never came, and keeps one still running", () => {
    const open = [user(text("Slides?")), claude(call("t1"), code("s1"))];
    expect(wholeLookups([...open, user(got("t1"))])[1]).toBe(open[1]);
    expect(wholeLookups(open)[1]).toBe(open[1]);
    // Anything said after it, or another reply without the result, ends it.
    expect(wholeLookups([...open, user(got("t1"), text("Make it oak"))])[1]).toEqual(claude(call("t1")));
    expect(wholeLookups([...open, user(got("t1")), claude(text("Done."))])[1]).toEqual(claude(call("t1")));
    // What it had looked up by then goes with it, and so does a reply left with only thinking.
    expect(wholeLookups([open[0]!, claude(thought, code("s1"), search("s2", "s1"), found("s2", "s1")), user(text("Hello?"))])).toEqual([open[0], user(text("Hello?"))]);
  });

  it("keeps a design tool's call that comes before the summary in the same reply", () => {
    const chat = [user(text("Hi")), claude(call("t1"), summary, text("Going on.")), user(got("t1"))];
    expect(sendable(chat)).toEqual(chat.slice(1));
  });

  it("can go without its look-ups and keep everything said and done", () => {
    expect(split.map(withoutLookups)).toEqual([split[0], claude(thought, call("t1")), split[2], claude(summary, thought, text("It takes 400 mm slides.")), split[4]]);
  });
});

describe("a chat the API refuses", () => {
  let dir: string;
  let logged: string[];
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "woodchuck-lookups-"));
    logged = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void logged.push(line));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Claude on an API that refuses a request `why` says it should. */
  function strict(why: (messages: Message[]) => string | null) {
    const inner = scriptedClient([[text("Start with the sides.")]]);
    const asked: Message[][] = [];
    const client: MessagesClient = {
      ...inner,
      stream: (body, ...rest) => {
        asked.push(structuredClone(body.messages));
        const no = why(body.messages);
        if (!no) return inner.stream(body, ...rest);
        const failed = { on: () => failed, abort() {}, finalMessage: () => Promise.reject(refuse(no)) };
        return failed as unknown as ReturnType<MessagesClient["stream"]>;
      },
    };
    return { client, asked };
  }
  async function send(messages: Message[], client: MessagesClient) {
    const store = new Store(dir);
    store.project.messages = messages;
    store.project.save();
    await new Turn(store, client, { chat() {}, delta() {}, changed() {} }, () => Buffer.from("png")).run({ text: "Carry on", selection: [] });
    return store.project;
  }
  const errors = (project: { chat: { kind: string; text?: string }[] }) => project.chat.filter((c) => c.kind === "error").map((c) => c.text);

  it("works again at the next message when it was stuck on half a look-up", async () => {
    const { client, asked } = strict(refusal);
    const project = await send([...split], client);
    expect(asked).toHaveLength(1);
    expect(errors(project)).toEqual([]);
    // The saved chat keeps every word and look-up it had.
    expect(JSON.parse(readFileSync(path.join(project.dir, "messages.json"), "utf8")).slice(0, split.length)).toEqual(split);
  });

  const whole = [user(text("Slides?")), claude(code("s1"), search("s2", "s1"), found("s2", "s1"), coded("s1"), text("400 mm.")), user(text("Good"))];

  it("leaves out a look-up the API refuses for another reason, and remembers to", async () => {
    const { client, asked } = strict((m) => (JSON.stringify(m).includes('"s2"') ? "messages.1.content.0.server_tool_use.input: bad" : null));
    const project = await send(whole, client);
    expect(asked).toHaveLength(2);
    expect(errors(project)).toEqual([]);
    expect(logged.join("\n")).toMatch(/left out from now on/);
    expect(project.refused).toMatchObject({ messages: 0, compactions: 0, lookups: 4 });
    // A look-up made since keeps its place, and the saved chat keeps them all.
    const later = [...project.messages, claude(code("s5"), coded("s5"), text("Found it.")), user(text("Thanks"))];
    const sent = JSON.stringify(sendable(later, [], project.refused));
    expect(sent).toContain('"s5"');
    expect(sent).not.toContain('"s2"');
    expect(JSON.stringify(project.messages)).toContain('"s2"');
  });

  it("gets past a look-up and a summary that are both refused", async () => {
    const both = [user(text("Slides?")), claude(text("Looking.")), user(text("Good")), claude({ type: "compaction", content: "A sideboard." }, code("s1"), coded("s1"), text("400 mm.")), user(text("And?"))];
    const { client, asked } = strict((m) => {
      const t = JSON.stringify(m);
      return t.includes('"s1"') ? "server_tool_use: bad" : t.includes('"compaction"') ? "a `compaction` block requires its signature" : null;
    });
    const project = await send(both, client);
    expect(asked).toHaveLength(3);
    expect(errors(project)).toEqual([]);
    expect(JSON.stringify(asked[2])).toContain("Looking.");
  });

  it("says so in plain words when nothing helps, and keeps the API's words for the log", async () => {
    const { client, asked } = strict(() => "messages.0.content.0: unexpected `tool_use_id` found in `web_search_tool_result` blocks");
    const project = await send([user(text("Slides?"))], client);
    expect(asked).toHaveLength(1);
    expect(errors(project)).toEqual([expect.stringMatching(/^Claude couldn't read this chat.*Your design is safe/)]);
    expect(errors(project).join()).not.toMatch(/tool_use_id|400|\{/);
    expect(logged.join("\n")).toMatch(/unexpected `tool_use_id`/);
  });

  it("leaves the same look-ups out of a summary of the whole chat", () => {
    expect(JSON.stringify(wholeChat(whole, 3))).toContain('"s2"');
    expect(JSON.stringify(wholeChat(whole, 3, { messages: 0, compactions: 0, lookups: 3, at: "" }))).not.toContain('"s2"');
    expect(wholeChat(split, 4).flatMap((m) => m.content as unknown as Block[])).not.toContainEqual(summary);
  });

  it("never blames a look-up for a design tool's call", () => {
    expect(refusedLookup(refuse("messages.2: `tool_use` ids were found without `tool_result` blocks immediately after: t1"))).toBe(false);
    for (const why of ["source tool `s1` not found for tool use block `s2`", "messages.2.content.0.bash_code_execution_tool_result.caller: Extra inputs are not permitted", "unexpected `tool_use_id` found in `code_execution_tool_result` blocks: s1"])
      expect(refusedLookup(refuse(why))).toBe(true);
  });

  it("leaves other refusals in the API's own words, without the rest of its reply", async () => {
    expect(refusedLookup(refuse("Your credit balance is too low"))).toBe(false);
    const project = await send([user(text("Slides?"))], strict(() => "Your credit balance is too low").client);
    expect(errors(project)).toEqual(["Claude's API returned an error (400): Your credit balance is too low"]);
  });
});
