// Mends a step that was cut short. Claude's reply is saved before its tools
// run, so if Woodchuck stops in between, the saved chat holds a tool call
// with no result. The API refuses a chat like that, and it would refuse
// every message after it too.
//
// A turn mends the chat before it adds the woodworker's message. The step is
// never run again. Its calls get an error that says what happened, which
// goes in straight after Claude's last reply. Claude has written nothing
// since then, so no thinking depends on what the mend moves, and everything
// up to and including that reply stays as it was.

import type Anthropic from "@anthropic-ai/sdk";
import type { Project } from "./store.js";

type Message = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;
type Result = Anthropic.Beta.BetaToolResultBlockParam;

/** What Claude is told about a tool call that was cut short. */
export const INTERRUPTED =
  "Interrupted: Woodchuck stopped before this step's result was saved, so it may or may not have taken effect. Read the design before you do it again.";

const blocksOf = (m: Message): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);

/**
 * The result for a web tool that Anthropic's side never got to run. Only
 * the API runs those, and its own error result is the one form it takes. A
 * search or a page read says who called it. The API refuses that on the
 * result of any other tool.
 */
function neverRan(call: Anthropic.Beta.BetaServerToolUseBlockParam): Block {
  return {
    type: `${call.name}_tool_result`,
    tool_use_id: call.id,
    content: { type: `${call.name}_tool_result_error`, error_code: "unavailable" },
    ...(call.caller && (call.name === "web_search" || call.name === "web_fetch") ? { caller: call.caller } : {}),
  } as unknown as Block;
}

/**
 * Gives every call in Claude's last reply a result, if a stop left any
 * without one. Returns whether it changed the chat. A chat with nothing
 * missing isn't touched, and neither is one waiting on the woodworker's
 * answer to a question, plan, part or preview.
 */
export function mendInterrupted(project: Project): boolean {
  const { messages } = project;
  const at = messages.findLastIndex((m) => m.role === "assistant");
  const reply = at < 0 ? [] : blocksOf(messages[at]!);
  const after = messages.slice(at + 1);
  const calls = reply.flatMap((b) => (b.type === "tool_use" ? [b.id] : []));
  const given = after.flatMap((m) => (m.role === "user" ? blocksOf(m) : [])).filter((b): b is Result => b.type === "tool_result");
  const answered = new Set(given.map((r) => r.tool_use_id));

  if (project.pending) {
    const { held, waiting } = project.pending;
    if (![...held, ...waiting].some((w) => answered.has(w.tool_use_id))) return false;
    // The answer was saved, and Woodchuck stopped before it saved that nothing waits any more.
    project.pending = null;
  }

  const lost = calls.filter((id) => !answered.has(id)).map((id): Result => ({ type: "tool_result", tool_use_id: id, content: INTERRUPTED, is_error: true }));
  const resolved = new Set(reply.flatMap((b) => ("tool_use_id" in b ? [b.tool_use_id] : [])));
  const paused = reply.filter((b): b is Anthropic.Beta.BetaServerToolUseBlockParam => b.type === "server_tool_use" && !resolved.has(b.id));
  if (!lost.length && !paused.length) return false;

  // Results go first, together. A web tool's error follows them as Claude's
  // side of the chat, and then whatever the woodworker said.
  const results = [...given, ...lost].sort((a, b) => calls.indexOf(a.tool_use_id) - calls.indexOf(b.tool_use_id));
  const said = after.flatMap((m): Message[] => {
    if (m.role !== "user" || !blocksOf(m).some((b) => b.type === "tool_result")) return [m];
    const content = blocksOf(m).filter((b) => b.type !== "tool_result");
    return content.length ? [{ ...m, content }] : [];
  });
  project.messages = [
    ...messages.slice(0, at + 1),
    ...(results.length ? [{ role: "user" as const, content: results }] : []),
    ...(paused.length ? [{ role: "assistant" as const, content: paused.map(neverRan) }] : []),
    ...said,
  ];
  return true;
}
