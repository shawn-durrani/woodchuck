// What Claude is doing and for how long, as the window shows it (issue 212).

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyViewNote, WorkingLine, WorkingSaid } from "../src/components/Working.js";
import { anchored, clock } from "../src/working.js";

const now = (job: string, elapsed_ms: number) => ({ job, stage: "writing the design", line: "writing the design, 6 parts so far", elapsed_ms });
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

describe("the turn's clock", () => {
  it("starts from the server's time, on this window's own clock", () => {
    // A window opened 65 s into the turn, such as after a reload.
    expect(anchored(null, now("u1", 65_000), 1_000_000, 0)!.since).toBe(935_000);
  });

  it("never goes back within a turn, and starts again with the next", () => {
    const first = anchored(null, now("u1", 1_000), 10_000, 0)!;
    const late = anchored(first, now("u1", 2_000), 11_800, 1_800)!;
    expect(late.since).toBe(9_000);
    // A message held up for 12 s is late, not a new start.
    expect(anchored(first, now("u1", 3_000), 24_000, 14_000)!.since).toBe(9_000);
    // This window's clock jumped an hour on, then back, so the computer's time stands.
    const jumped = anchored(first, now("u1", 3_000), 3_612_000, 2_000)!;
    expect(jumped.since).toBe(3_609_000);
    expect(anchored(jumped, now("u1", 4_000), 13_000, 3_000)!.since).toBe(9_000);
    expect(anchored(late, now("u2", 0), 20_000, 10_000)!.since).toBe(20_000);
    expect(anchored(late, null, 20_000, 10_000)).toBeNull();
  });

  it("reads in whole seconds, then minutes", () => {
    expect([-5, 999, 59_999, 60_000, 312_400].map(clock)).toEqual(["0 s", "0 s", "59 s", "1 min 0 s", "5 min 12 s"]);
  });
});

describe("where it shows", () => {
  const working = { ...now("u1", 0), since: Date.now() - 72_500, offset: 0 };
  const html = (e: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(e).replace(/<[^>]*>/g, "");

  it("says the same words and time in the chat and on the empty 3D view", () => {
    expect(html(createElement(WorkingLine, { working }))).toBe("Claude is writing the design, 6 parts so far · 1 min 12 s");
    expect(html(createElement(EmptyViewNote, { working }))).toBe("Claude is writing the design, 6 parts so far1 min 12 s");
    expect(html(createElement(WorkingLine, { working: null }))).toBe("Claude is working…");
    expect(html(createElement(EmptyViewNote, { working: null }))).toBe("Claude is working…");
  });

  it("is quiet on a screen reader: one polite place, which never holds the clock or the count", () => {
    expect(renderToStaticMarkup(createElement(WorkingSaid, { stage: "thinking" }))).toBe('<div class="working-said" role="status"></div>');
    for (const e of [createElement(WorkingLine, { working }), createElement(EmptyViewNote, { working })]) expect(renderToStaticMarkup(e)).not.toMatch(/role=|aria-live/);
    expect(renderToStaticMarkup(createElement(EmptyViewNote, { working }))).toContain('aria-hidden="true"');
  });

  it("is plugged into the app", () => {
    const app = read("../src/App.tsx");
    expect(app).toContain("{empty && state.busy && <EmptyViewNote working={offline ? null : state.working} />}");
    expect(app).toContain("<WorkingSaid stage={state.busy ? (state.working?.stage ?? null) : null} />");
    expect(read("../src/components/ChatPanel.tsx")).toContain("{state.busy && <WorkingLine working={offline ? null : state.working} />}");
    expect(app).toContain("offline={offline}\n          selection=");
    const api = read("../src/api.ts");
    expect(api).toContain("working: anchored(prev?.working, msg.state.working, at, steady)");
    expect(api).toContain("working: anchored(prev.working, msg.working, at, steady)");
  });
});
