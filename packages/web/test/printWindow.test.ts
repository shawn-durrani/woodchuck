// The Print window: tick the cutting plan, the part drawings or the lists,
// choose the paper and the notes, and open one PDF. Issue #96 keeps each
// part sheet's machining notes off unless With notes is ticked.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DRAWING_PARTS, type DrawingPart } from "@woodchuck/core";
import { drawingsUrl, PrintButton, PrintWindow, type PrintWindowProps } from "../src/components/PrintWindow.js";

const nothing = () => undefined;
const html = (over: Partial<PrintWindowProps> = {}) =>
  renderToStaticMarkup(
    createElement(PrintWindow, { slug: "hall-table", ticked: DRAWING_PARTS, onTicked: nothing, paper: "A4", onPaper: nothing, notes: false, onNotes: nothing, empty: false, onSaved: nothing, onClose: nothing, ...over }),
  );
const box = (markup: string, name: string) => markup.match(new RegExp(`<input[^>]* name="${name}"[^>]*>`))![0];

describe("the Print window", () => {
  it("opens from a button that waits for something to print", () => {
    expect(renderToStaticMarkup(createElement(PrintButton, { empty: false, onPrint: nothing }))).toContain("Print…");
    expect(renderToStaticMarkup(createElement(PrintButton, { empty: true, onPrint: nothing }))).toMatch(/disabled="" title="Nothing to draw yet/);
  });

  it("asks for just what's ticked, with notes only where there are part drawings", () => {
    expect(drawingsUrl("A4")).toBe("/api/drawings.pdf?paper=A4");
    expect(drawingsUrl("A3", true)).toBe("/api/drawings.pdf?paper=A3&notes=1");
    expect(drawingsUrl("A4", true, ["plan"])).toBe("/api/drawings.pdf?paper=A4&only=plan");
    expect(drawingsUrl("A4", true, ["lists", "parts"])).toBe("/api/drawings.pdf?paper=A4&notes=1&only=parts,lists");
    expect(drawingsUrl("A4", false, ["assembly"])).toBe("/api/drawings.pdf?paper=A4&only=assembly");
  });

  it("starts with what it's given ticked, and one link to open it all", () => {
    const all = html();
    for (const part of DRAWING_PARTS) expect(box(all, part)).toContain('checked=""');
    expect(all).toContain('href="/api/drawings.pdf?paper=A4" target="_blank"');
    expect(all).toContain('href="/api/cutlist.csv"');
    expect(box(all, "notes")).not.toContain("disabled");
    const plan = html({ ticked: ["plan"] });
    expect(box(plan, "plan")).toContain('checked=""');
    expect(box(plan, "parts")).not.toContain("checked");
    expect(plan).toContain('href="/api/drawings.pdf?paper=A4&amp;only=plan"');
    expect(box(plan, "notes")).toContain('disabled=""');
    expect(plan).toContain("Notes go on the part drawings.");
  });

  it("says in a few words what the notes add, and has a tick for the assembly sheets", () => {
    const all = html();
    expect(all).toContain("Adds numbered notes on each cut: where it starts, where it ends and what it fits.");
    expect(all).toContain("Assembly and slides");
    // What was ticked before there was an assembly tick still opens as it was.
    const old = html({ ticked: ["plan", "parts", "lists"] });
    expect(box(old, "assembly")).not.toContain("checked");
    expect(old).toContain("only=plan,parts,lists");
  });

  it("greys Open PDF out with the reason when there's nothing to print", () => {
    const cases: [Partial<PrintWindowProps>, string][] = [
      [{ ticked: [] as DrawingPart[] }, "Tick something to print."],
      [{ empty: true }, "Nothing to draw yet. Ask Claude to build something first."],
    ];
    for (const [over, why] of cases) {
      const markup = html(over);
      expect(markup).toContain(`<button type="button" class="primary" disabled="" title="${why}">Open PDF</button>`);
      expect(markup).not.toContain("drawings.pdf");
    }
  });
});
