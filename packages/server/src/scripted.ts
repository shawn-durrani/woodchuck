// A stand-in for Claude that plays back fixed replies. Tests use it, and
// WOODCHUCK_SCRIPT=file.json runs the app with it, so the plan and question
// flows can be tried without an API key or any cost.
//
// A block of type "delay" with "ms" holds that reply back that long, so a
// long build can be tried too. A block of type "gate" with "until", a
// promise, holds it back until the promise settles, so a test decides when
// each reply arrives and timing never matters. A block of type "usage" sets
// the reply's token counts, such as input_tokens.
//
// A block of type "pause", with "ms" or "until", stops the reply where it
// sits, between two blocks. One of type "pace" streams every block in pieces
// of "chars" characters with "ms" between them, the way a slow reply comes.
// None of these reaches the conversation.
//
// A request for a summary of the chat takes its reply from a second list,
// so it never uses up a turn's reply. A reply there with a compaction block
// is a summary, and one without is a summary that failed. With the list
// empty, no summary comes back.

import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import type { MessagesClient } from "./agent.js";

export type ScriptBlock = Record<string, unknown>;

export function scriptedClient(
  replies: ScriptBlock[][],
  summaries: ScriptBlock[][] = [],
): MessagesClient & { sent: Anthropic.Beta.MessageCreateParamsStreaming[]; summarised: Anthropic.Beta.MessageCreateParamsStreaming[] } {
  const sent: Anthropic.Beta.MessageCreateParamsStreaming[] = [];
  const summarised: Anthropic.Beta.MessageCreateParamsStreaming[] = [];
  return {
    sent,
    summarised,
    stream(body) {
      const summary = (body as { compaction?: unknown }).compaction !== undefined;
      (summary ? summarised : sent).push(structuredClone(body));
      const reply = (summary ? summaries.shift() : replies.shift()) ?? (summary ? [] : [{ type: "text", text: "(The script has no more replies.)" }]);
      const wait = reply.filter((b) => b.type === "delay").reduce((ms, b) => ms + Number(b.ms ?? 0), 0);
      const gates = reply.filter((b) => b.type === "gate").map((b) => b.until as Promise<unknown>);
      const { type: _, ...tokens } = reply.find((b) => b.type === "usage") ?? { type: "usage" };
      const content = reply.filter((b) => b.type !== "delay" && b.type !== "gate" && b.type !== "usage" && b.type !== "pause" && b.type !== "pace");
      const pace = reply.find((b) => b.type === "pace");
      let onEvent: ((e: Anthropic.Beta.BetaRawMessageStreamEvent) => void) | undefined;
      /** Waits for a time or a promise, or until the reply is stopped. */
      const hold = async (ms: number, until?: Promise<unknown>) => {
        await new Promise<void>((resolve) => {
          stop = resolve;
          if (until) void until.then(() => resolve());
          else setTimeout(resolve, ms);
        });
        if (aborted) throw new Error("Request was aborted.");
      };
      /** Sends a reply's blocks as the API streams them: each one's start, its pieces and its stop. */
      const play = async () => {
        let index = 0;
        const send = (e: object) => onEvent?.({ ...e, index } as Anthropic.Beta.BetaRawMessageStreamEvent);
        for (const b of reply) {
          if (b.type === "pause") await hold(Number(b.ms ?? 0), b.until as Promise<unknown> | undefined);
          if (!content.includes(b)) continue;
          const call = b.type === "tool_use" || b.type === "server_tool_use";
          const said = b.type === "thinking" ? String(b.thinking) : b.type === "text" ? String(b.text) : call ? JSON.stringify(b.input ?? {}) : "";
          const empty = b.type === "thinking" ? { thinking: "" } : b.type === "text" ? { text: "" } : call ? { input: {} } : {};
          send({ type: "content_block_start", content_block: { ...b, ...empty } });
          const size = pace ? Math.max(1, Number(pace.chars ?? 20)) : said.length || 1;
          for (let at = 0; at < said.length; at += size) {
            if (pace) await hold(Number(pace.ms ?? 0));
            const piece = said.slice(at, at + size);
            send({ type: "content_block_delta", delta: b.type === "thinking" ? { type: "thinking_delta", thinking: piece } : b.type === "text" ? { type: "text_delta", text: piece } : { type: "input_json_delta", partial_json: piece } });
            if (!call) handlers[String(b.type)]?.(piece);
          }
          send({ type: "content_block_stop" });
          index++;
        }
      };
      const handlers: Record<string, (d: string) => void> = {};
      let stop: (() => void) | null = null;
      let aborted = false;
      return {
        on(event: string, cb: (d: string) => void) {
          handlers[event] = cb;
          return this;
        },
        onEvent(cb) {
          onEvent = cb;
        },
        async finalMessage() {
          if (wait > 0 || gates.length) {
            await new Promise<void>((resolve) => {
              let timer: ReturnType<typeof setTimeout> | undefined;
              stop = () => {
                clearTimeout(timer);
                resolve();
              };
              void Promise.all(gates).then(() => {
                timer = setTimeout(resolve, wait);
              });
            });
          }
          if (aborted) throw new Error("Request was aborted.");
          await play();
          const toolUse = content.some((b) => b.type === "tool_use");
          // A summary's tokens come as an iteration, and its top-level counts are zero.
          const stopReason = summary ? (content.some((b) => b.type === "compaction") ? "compaction" : "end_turn") : toolUse ? "tool_use" : "end_turn";
          const usage = summary
            ? { input_tokens: 0, output_tokens: 0, iterations: [{ type: "compaction", input_tokens: 0, output_tokens: 0, ...tokens }] }
            : { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, ...tokens };
          return {
            id: "msg_script",
            type: "message",
            role: "assistant",
            model: "script",
            content,
            stop_reason: stopReason,
            stop_sequence: null,
            usage,
          } as unknown as Anthropic.Beta.BetaMessage;
        },
        abort() {
          aborted = true;
          stop?.();
        },
      };
    },
  };
}

export function scriptFromFile(file: string): MessagesClient {
  return scriptedClient(JSON.parse(readFileSync(file, "utf8")) as ScriptBlock[][]);
}
