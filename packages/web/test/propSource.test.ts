// A prop's maker, model and link in the Edit tab (issue 215).

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, type Design, type Op } from "@woodchuck/core";
import { Inspector, PropFields } from "../src/components/Inspector.js";

const made = (more: object): Design =>
  applyOps(emptyDesign("Fairhaven stand"), [
    { op: "define_material", id: "ply", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true } as Op,
    { op: "add_panel", id: "tv", name: "TV", material: "ply", thickness_axis: "z", grain_axis: "x", x: { start: { at: "0" }, size: "900" }, y: { start: { at: "0" }, size: "520" }, z: { start: { at: "0" } }, ...more } as unknown as Op,
  ]);
const html = (design: Design) => {
  const d = derive(design);
  const nothing = () => undefined;
  return renderToStaticMarkup(createElement(Inspector, { design, parts: d.parts, joints: d.joints, selection: ["tv"], onShowJoint: nothing, onExplodeJoint: nothing, onSelect: nothing }));
};

describe("a prop in the Edit tab", () => {
  it("shows its maker, model and link to change, and the link's host beside its size", () => {
    const page = html(made({ decor: true, maker: "AcmeCo", model: "View 40", source_url: "https://acmeco.example/view-40" }));
    for (const v of ["AcmeCo", "View 40", "https://acmeco.example/view-40"]) expect(page).toContain(`value="${v}"`);
    expect(page).toContain('<a class="prop-link" href="https://acmeco.example/view-40" target="_blank" rel="noreferrer noopener" title="https://acmeco.example/view-40" aria-label="acmeco.example, opens in a new tab">acmeco.example</a>');
  });

  it("sits below the sizes, with the link beside them", () => {
    const page = html(made({ decor: true, source_url: "https://acmeco.example/view-40" }));
    const at = ["prop-link", "z (back", "prop-source", "Delete part"].map((x) => page.indexOf(x));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("starts its fields afresh for each prop picked, so text typed for one never lands on another", () => {
    const fields = (id: string) => PropFields({ id, panel: { ...made({ decor: true }).parts[0]!, id }, canEdit: true, errorAt: () => null, onSave: async () => true });
    expect(fields("tv").key).toBeTruthy();
    expect(fields("lamp").key).not.toBe(fields("tv").key);
    expect(fields("tv").key).toBe(fields("tv").key);
  });

  it("offers empty fields and no link on a prop with none, and nothing on a part", () => {
    const prop = html(made({ decor: true }));
    expect(prop).toContain("link to the page its size came from");
    expect(prop).not.toContain("<a ");
    expect(html(made({}))).not.toContain("link to the page");
  });

  it("never links to an address that isn't a web page, even from a damaged file", () => {
    const d = made({ decor: true });
    d.parts[0]!.source_url = "javascript:alert(1)";
    expect(html(d)).not.toContain("<a ");
  });
});
