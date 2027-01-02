// The note over the model that says what your last changes broke, made worse
// or fixed, on Dave's made-up bench.

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { compareProblems, didLines, didSummary, type Op } from "@woodchuck/core";
import type { EffectNote } from "../src/api.js";
import { effectParts } from "../src/checkFixes.js";
import { ChangeNote, NoteSaid, staysAway } from "../src/components/ChangeNote.js";
import { previewChange } from "../src/ghost.js";
import { bench, stateOf } from "./bench.js";

const shelf = (mm: number): Op => ({ op: "set_param", name: "shelf_top", expr: String(mm), unit: "mm" });
const at = (...ops: Op[]) => stateOf(bench(ops));
const noteFor = (before: number, after: number, more: Partial<EffectNote> = {}): EffectNote => {
  const problems = didLines(compareProblems(at(shelf(before)).report.issues, at(shelf(after)).report.issues));
  return { n: 1, lines: didSummary(problems), problems, undo: 4, redo: null, ...more };
};
const noop = () => undefined;
const draw = (note: EffectNote, more = {}) => renderToStaticMarkup(createElement(ChangeNote, { note, canShow: true, canStep: true, resting: false, onShow: noop, onStep: noop, onClose: noop, ...more }));
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

describe("the note about your last changes", () => {
  it("says it in the app's words, with Show me, Undo and a way to put it away", () => {
    expect(plain(draw(noteFor(100, 180)))).toBe("Broke: Under the front rail needs at least 240 mm above the shelf for books. Show me Undo ×");
    expect(plain(draw(noteFor(180, 200)))).toMatch(/^Made worse: Under the front rail needs at least 240 mm above the shelf for books\. It's out by \d+, up from \d+\./);
    expect(plain(draw(noteFor(180, 100, { undo: null, redo: 4 })))).toMatch(/^Fixed: .* Show me Redo ×$/);
  });

  it("is read out without taking the keyboard, and holds its button while Claude works", () => {
    const html = draw(noteFor(100, 180), { canStep: false, canShow: false });
    // One box, always there, reads it out. It starts empty, since the words wait until they hold still.
    expect(html).not.toContain("role=");
    expect(renderToStaticMarkup(createElement(NoteSaid, { note: null }))).toBe('<div class="only-read-out" role="status"></div>');
    expect(renderToStaticMarkup(createElement(NoteSaid, { note: noteFor(100, 180) }))).toBe('<div class="only-read-out" role="status"></div>');
    expect(html).not.toMatch(/autofocus/i);
    expect(html).toMatch(/aria-disabled="true"[^>]*>Undo/);
    expect(html).not.toContain("Show me");
    // Changed again since by something else, it offers neither.
    expect(plain(draw(noteFor(100, 180, { undo: null })))).not.toMatch(/Undo|Redo/);
  });

  it("shows the parts a rule reads, and the bad news before what's fixed", () => {
    const s = at(shelf(180));
    const rule = noteFor(100, 180).problems;
    expect(effectParts(rule, s.design, s.derived.parts)).toContain("rail_front_top");
    const fixed = { kind: "fixed", code: "overlap", message: "x", parts: ["seat"] } as const;
    expect(effectParts([...rule, fixed], s.design, s.derived.parts)).not.toContain("seat");
    expect(effectParts([fixed], s.design, s.derived.parts)).toEqual(["seat"]);
  });

  it("rests every button just after a step", () => {
    const html = draw(noteFor(100, 180), { resting: true });
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
  });

  it("takes one step for a held key, and moves the keyboard to the toolbar only once the key is up", () => {
    const src = readFileSync(new URL("../src/components/ChangeNote.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/if \(e\.repeat && e\.key === "Enter"\) e\.preventDefault\(\)/);
    expect(src).toMatch(/if \(held\.current\) window\.addEventListener\("keyup", move, \{ once: true \}\);\s*else move\(\)/);
  });

  it("stays away once put away, until something is new or worse", () => {
    const [closed, worse] = [noteFor(100, 180), noteFor(100, 200)];
    expect(staysAway(closed, noteFor(100, 180, { undo: null }))).toBe(true);
    // The same problem in other words, or nearer to right, is nothing new.
    expect(staysAway(closed, { ...closed, problems: closed.problems.map((p) => ({ ...p, words: "x", message: "y", off_by: p.off_by! - 1 })) })).toBe(true);
    expect(staysAway(closed, worse)).toBe(false);
    expect(staysAway(closed, { ...closed, problems: [...closed.problems, { ...closed.problems[0]!, code: "overlap" }] })).toBe(false);
    expect(staysAway(closed, { ...closed, n: 2 })).toBe(false);
    expect(staysAway(null, closed)).toBe(false);
  });

  it("is drawn in App from the server's note, in a place of its own over the model", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/state\.effect && !\(noteClosed && staysAway\(noteClosed, state\.effect\)\)/);
    expect(app).toMatch(/<NoteSaid[\s\S]*?<ChangeNote[\s\S]*?<div className=\{`stage/);
    expect(app).toMatch(/if \(v\.changeNote\) setNoteClosed/);
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    // In the layout, never over it.
    expect(/\n\.change-note \{[^}]*\}/.exec(css)![0]).not.toMatch(/position/);
  });

  it("is the same comparison a suggested change shows before you apply it", () => {
    const r = previewChange(at(shelf(180)), [shelf(200)]);
    if ("error" in r) throw new Error(r.error);
    expect(r.newProblems).toEqual([]);
    expect(r.worse).toEqual([noteFor(180, 200).problems.find((p) => p.kind === "worse") && expect.stringContaining("up from")]);
  });
});
