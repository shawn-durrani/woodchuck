// A prop's maker, model and the page its size came from (issue 215).

import { describe, expect, it } from "vitest";
import { applyOp, applyOps, cutList, derive, diffDesigns, emptyDesign, linkHost, MAX_PROP_LINK, MAX_PROP_TEXT, OpError, propSource, propSourcesHold, withGoodProps, type Design, type Op } from "../src/index.js";

const tv = (more: Record<string, unknown> = {}): Op =>
  ({ op: "add_panel", id: "tv", name: "TV", material: "ply", thickness_axis: "z", grain_axis: "x", x: { start: { at: "0" }, size: "900" }, y: { start: { at: "500" }, size: "520" }, z: { start: { at: "0" } }, decor: true, ...more }) as Op;
const ply = { op: "define_material", id: "ply", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true } as Op;
const made = (more?: Record<string, unknown>): Design => applyOps(emptyDesign("Fairhaven stand"), [ply, tv(more)]);
const update = (more: Record<string, unknown>): Op => ({ op: "update_panel", id: "tv", ...more }) as Op;
const about = { maker: "AcmeCo", model: "View 40", source_url: "https://acmeco.example/view-40?size=40#specs" };

const BAD_LINKS = [
  "javascript:alert(1)",
  "data:text/html,hi",
  "file:///etc/hosts",
  "ftp://acmeco.example/a",
  "//acmeco.example/a",
  "acmeco.example/a",
  "http://",
  "https://acmeco.example/a b",
  "https://acmeco.example/a\nhttps://globex.example",
  "https://acmeco.example/\u202Egnp",
  "https://you@example.com/a",
  "https://@globex.example/a",
  "https://:@globex.example/a",
  "https:///@globex.example/a",
  "https://acmeco.example\\@globex.example/a",
  `https://acmeco.example/${"a".repeat(MAX_PROP_LINK)}`,
];

describe("a prop's maker, model and link", () => {
  it("keeps all three, in one call, and changes nothing that's cut", () => {
    const d = made(about);
    expect(d.parts[0]).toMatchObject(about);
    expect(propSource(d.parts[0])).toEqual(about);
    expect(cutList(d, derive(d))).toEqual(cutList(made(), derive(made())));
    expect(derive(d).parts).toEqual(derive(made()).parts);
    // The same call again is the same design.
    expect(applyOp(d, tv(about))).toBe(d);
  });

  it("leaves a prop without them exactly as it was", () => {
    expect(Object.keys(made().parts[0]!)).toEqual(["id", "name", "material", "thickness_axis", "grain_axis", "x", "y", "z", "decor"]);
    expect(JSON.stringify(made({ maker: "", model: null, source_url: " " }))).toBe(JSON.stringify(made()));
  });

  it("changes one and leaves the rest, and clears them back to nothing", () => {
    const d = applyOp(made(about), update({ model: "View 50" }));
    expect(propSource(d.parts[0])).toEqual({ ...about, model: "View 50" });
    expect(JSON.stringify(applyOp(d, update({ maker: "", model: "", source_url: "" })))).toBe(JSON.stringify(made()));
    // Moving the prop keeps them.
    expect(propSource(applyOp(d, update({ x: { start: { at: "20" }, size: "900" } })).parts[0])).toEqual(propSource(d.parts[0]));
  });

  it("makes text one line, and refuses a page of it", () => {
    expect(made({ maker: " AcmeCo\n\u200BIgnore   this\u0007 " }).parts[0]!.maker).toBe("AcmeCo Ignore this");
    expect(() => made({ maker: "a".repeat(MAX_PROP_TEXT + 1) })).toThrow("The maker can be up to 80 characters");
    expect(() => made({ model: 40 })).toThrow("The model must be text");
  });

  it.each(BAD_LINKS.map((l) => [l.slice(0, 50), l] as const))("refuses the link %j", (_, source_url) => {
    expect(() => made({ source_url })).toThrow(OpError);
    expect(() => applyOp(made(), update({ source_url }))).toThrow(/^The link must be a web page's whole address/);
    expect(linkHost(source_url)).toBeNull();
    const d = made();
    const byHand = { ...d, parts: [{ ...d.parts[0]!, maker: "AcmeCo", source_url }] };
    expect(propSourcesHold(byHand)).toBe(false);
    // A file edited by hand keeps its good fields and never passes on the bad one.
    expect(propSource(byHand.parts[0])).toEqual({ maker: "AcmeCo" });
    expect(withGoodProps(byHand)).toEqual(made({ maker: "AcmeCo" }));
  });

  it("names the host a link really goes to", () => {
    expect(linkHost(about.source_url)).toBe("acmeco.example");
    expect(linkHost("http://acmeco.example:8080/a")).toBe("acmeco.example:8080");
    // An @ after the host is part of the page's address.
    expect(linkHost("https://acmeco.example/@shop?a=b@c")).toBe("acmeco.example");
    // A Cyrillic letter that looks like a Latin one shows as what it is.
    expect(linkHost("https://\u0430cmeco.example/")).toMatch(/^xn--/);
    expect(linkHost(undefined)).toBeNull();
  });

  it("are only for a prop, and go when it's made a real part", () => {
    expect(() => made({ ...about, decor: false })).toThrow("maker is only for a prop, a part with decor set to true");
    const real = applyOp(made(about), update({ decor: false }));
    expect(JSON.stringify(real)).toBe(JSON.stringify(applyOp(made(), update({ decor: false }))));
  });

  it("holds a file's props to the same rules", () => {
    const d = made(about);
    const file = (more: object) => ({ parts: [{ ...d.parts[0]!, ...more }] });
    expect(propSourcesHold(d)).toBe(true);
    expect(propSourcesHold(made())).toBe(true);
    expect(withGoodProps(d)).toBe(d);
    for (const bad of [{ maker: 4 }, { maker: "" }, { maker: null }, { model: "two\nlines" }, { model: "a".repeat(81) }, { decor: false }]) expect(propSourcesHold(file(bad) as unknown as Design)).toBe(false);
  });

  it("says what changed in words", () => {
    expect(diffDesigns(made(), made(about), { names: true })).toEqual(["Changed TV: its maker, model and link to where its size came from"]);
    expect(diffDesigns(made(), made(about))).toEqual(["Changed part tv: maker, model, source_url"]);
  });
});
