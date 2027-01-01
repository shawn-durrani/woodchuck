// Issue #191: the line at the top of Check says what's true. It gives the
// warnings left to read, names what holds the design back, and waits for
// Claude before it goes green.

import { describe, expect, it } from "vitest";
import { verdict, type ClaudeNow } from "../src/ready.js";

const free: ClaudeNow = { busy: false, waiting: [] };
const of = (issues: { severity: "error" | "warning"; code: string }[], ready_to_cut: boolean) => {
  const errors = issues.filter((i) => i.severity === "error").length;
  return { issues, errors, warnings: issues.length - errors, ready_to_cut };
};
const warning = (code: string) => ({ severity: "warning" as const, code });

describe("the line at the top of Check", () => {
  it("says every check passes only when one didn't fail", () => {
    expect(verdict(of([], true), free)).toMatchObject({ ok: true, text: "Ready to cut: every check passes." });
    expect(verdict(of([warning("floating")], true), free)).toMatchObject({ ok: true, text: "Ready to cut, with 1 warning to read first." });
    expect(verdict(of([warning("floating"), warning("glue_up")], true), free).text).toBe("Ready to cut, with 2 warnings to read first.");
  });

  it("says why it isn't ready", () => {
    expect(verdict(of([warning("stock_too_small"), warning("slide_misfit")], false), free)).toMatchObject({
      ok: false,
      text: "Not ready to cut yet: a part fits no sheet or board, and a drawer slide doesn't fit.",
    });
    expect(verdict(of([{ severity: "error", code: "overlap" }, warning("floating")], false), free).text).toBe("Not ready to cut yet: 1 error to fix.");
    expect(verdict(of([], false), free).text).toBe("Not ready to cut yet: there's nothing to cut.");
  });

  it("waits for Claude before it goes green", () => {
    expect(verdict(of([], true), { busy: true, waiting: [] })).toMatchObject({ ok: false, text: "Claude is working, so the design can still change." });
    expect(verdict(of([], true), { busy: false, waiting: ["plan"] })).toMatchObject({ ok: false, text: "Claude is waiting for your answer, which can change the design." });
  });

  it("says what the checks leave to you", () => {
    expect(verdict(of([], true), free).note).toBe("The checks don't work out strength or load, and they don't cover the makers' fitting instructions.");
  });
});
