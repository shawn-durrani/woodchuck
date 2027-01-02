// The workshop drawings' PDF writer: a well-formed file, at true size, with
// its text in Helvetica. A shape with holes fills by the even-odd rule, and
// a design with no cuts writes the same bytes it did before shapes.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyOps, derive, emptyDesign, jointExample, JOINT_TYPES, recordConsoleOps, workshopDrawings, type JointType, type Sheet } from "@woodchuck/core";
import { drawingsPdf, paperOf } from "../src/pdf.js";

const design = applyOps(emptyDesign("test"), recordConsoleOps());
const sheets = workshopDrawings(design, derive(design), { date: "3 October 2026" });

describe("the drawings PDF", () => {
  it("points every cross-reference entry at its object", () => {
    const pdf = drawingsPdf(sheets, { title: "Record console", now: new Date(Date.UTC(2026, 9, 3)) }).toString("latin1");
    const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
    expect(pdf.slice(start, start + 4)).toBe("xref");
    const entries = pdf.slice(start).split("\n").slice(3, 3 + 6 + sheets.length * 2 - 1);
    entries.forEach((e, i) => {
      expect(e).toMatch(/^\d{10} 00000 n $/);
      expect(pdf.slice(Number(e.slice(0, 10))).startsWith(`${i + 1} 0 obj\n`)).toBe(true);
    });
    expect(pdf).toContain("/Info 5 0 R");
    expect(pdf).toContain("/Title (Record console) /Producer (Woodchuck) /CreationDate (D:20261003000000Z)");
    expect(pdf).toContain("/PrintScaling /None");
  });

  it("draws in points at true size, with text in Helvetica", () => {
    const sheet: Sheet = {
      kind: "part",
      title: "Test",
      paper: "A4",
      width_mm: 297,
      height_mm: 210,
      scale: 1,
      dims: [],
      marks: [
        { kind: "line", x1_mm: 0, y1_mm: 0, x2_mm: 25.4, y2_mm: 0, stroke_mm: 0.25 },
        { kind: "text", x_mm: 10, y_mm: 20, size_mm: 2.5, text: "Ø 4 × 30 (through)", bold: true },
      ],
    };
    const pdf = drawingsPdf([sheet], { title: "Test", compress: false }).toString("latin1");
    // 25.4 mm is 72 points, and y runs up from the bottom of the A4 page.
    expect(pdf).toContain("0 595.276 m 72 595.276 l S");
    expect(pdf).toContain("/F2 7.087 Tf 1 0 0 1 28.346 538.583 Tm (\\330 4 \\327 30 \\(through\\)) Tj ET");
    expect(pdf).toContain("/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding");
  });

  it("takes A4 or A3 from a request, and nothing else", () => {
    expect(paperOf("A4")).toEqual({ paper: "A4" });
    expect(paperOf("A3")).toEqual({ paper: "A3" });
    expect(paperOf("letter")).toEqual({});
    expect(paperOf(null)).toEqual({});
  });
  it("fills a shape with holes by the even-odd rule, so the holes stay open", () => {
    const sheet: Sheet = {
      kind: "part",
      title: "Test",
      paper: "A4",
      width_mm: 297,
      height_mm: 210,
      scale: 1,
      dims: [],
      marks: [
        {
          kind: "shape",
          points_mm: [
            [0, 0],
            [25.4, 0],
            [25.4, 25.4],
          ],
          holes_mm: [
            [
              [10, 5],
              [20, 15],
              [20, 5],
            ],
          ],
          stroke_mm: 0.35,
          fill: "#ffffff",
        },
        { kind: "shape", points_mm: [[0, 0], [10, 0], [10, 10]], holes_mm: [[[2, 1], [8, 7], [8, 1]]], stroke_mm: 0, fill: "#ffffff" },
        { kind: "shape", points_mm: [[0, 0], [10, 0], [10, 10]], stroke_mm: 0.35, fill: "#ffffff" },
      ],
    };
    const pdf = drawingsPdf([sheet], { title: "Test", compress: false }).toString("latin1");
    // The outline and the hole are one path, two loops, filled and stroked by the even-odd rule.
    expect(pdf).toContain("1 1 1 rg 0 595.276 m 72 595.276 l 72 523.276 l h 28.346 581.102 m 56.693 552.756 l 56.693 581.102 l h B*");
    expect(pdf).toMatch(/ h f\*\n/);
    // A shape with no holes keeps the plain operator.
    expect(pdf).toMatch(/28\.346 566\.929 l h B\n/);
  });
});

// The PDF of every example, as main wrote it before shapes were drawn. The
// drawings gained the cutting plan and the cut list's Board column with #78,
// and named each part's sides as they sit in the piece with #80. A narrow
// gap at either end of a row writes its number past the end since #86. The
// Domino example's mortises changed with #89, when every one in the host
// took the play. Since #92 a Domino mortise is placed by its centre, and a
// part laid out evenly along its length by its middle. Since #94 each part
// sheet names its face side and face edge and measures from them. Since
// #96 the notes are left off unless asked, a V marks the face edge, and
// every Domino gets a detail with its machine setup. Since #98 the Domino
// example's drawings name its settings in Festool's words and list them on
// a sheet of their own. Since #128 the record console's drawer fronts are
// screwed on from inside the box, near the corners. Since #183 a part
// that was drawn as a mirror image is turned the right way round. Since #182
// the sheets are laid out to read at the bench. Since #185 the cutting
// plan numbers its cuts. Since #191 the note on a design that is not ready to
// cut names the Check tab.
// Since #194 the record console's hardware list says what its slides come to.
// Since #192 a part sheet gives every cut's depth with the notes off, the
// hardware list counts the joints' screws and dowels, and the set ends with
// how the piece goes together.
// Since #205 a part sheet has its drawer slides' screw holes, and the set says
// what to cut and drill before the glue goes on.
const BEFORE_SHAPES: Record<string, string> = {
  "record console": "5d334eafa584f8004b40c2e9f1e6e04079b160e5003b9ddf800e9f361b9b5654",
  butt: "8b9481f96f2ec37c6a19b0b53fd66fe5c95018f59151c649101d369fd39b2533",
  screws: "97e0b10a3e49754d0b6f09b2ff13ad1d9da1cadc32b10f7727357b7c573de4e8",
  pocket_screws: "8dd514856505b03f55bac435aea7a87a9a91b9c0dc55d8055c546ddcde12e710",
  dowels: "7709fc13ccb3a75757d292f1fd9bff84107820e55be70085da9c82e3fe737c6e",
  // Added with the joint, after shapes were drawn.
  domino: "96298820a081160f30c1b0a45ad4f548c32c1ff55a4b067a8b41b92a7a52ea93",
  dado: "9f7aaa3d714cddd9d32257aad111457d7917582a865d88e677b832eb38a273a5",
  groove: "8857b445b39e562bac5b4865a91e0e3f1efd287971d56f96ffd8af53e1a4317e",
  rabbet: "ba0db0f44f1480d2726b9cd521ae1dc5ab2da9578ba7ec09ada38b056807d745",
  tongue: "09cf2a7c7ac53e3ed51569baf9070de57237396640ae631f7d17d80b48bf759b",
  // Added with the joint, after shapes were drawn.
  dado_rabbet: "86085bc7b650ef46ab20b4d675081bc8fc9eccc3bcb3626abd99fde5f3be6fc3",
  mortise_tenon: "dc1fbde3f7bb74e732474493707bb02b7b68d5213c787296f658eb426164c605",
  half_lap: "36386a4f314db966f4fb1707a1274abff1e85852429b5c963bb9809cc458ef89",
  box_joint: "d98681722aff2d4d3a7db4726ccb47b21420f8099d7100d13968415a8a68e885",
  through_slot: "7a05d771b81115c493b1c37257690f0ae2889cad6b39d8729c1bd1a25b8ccfa9",
};

describe("drawings of a design with no cuts", () => {
  it.each(["record console", ...JOINT_TYPES])("write the %s example's PDF exactly as before shapes were drawn", (name) => {
    const design = name === "record console" ? applyOps(emptyDesign("test"), recordConsoleOps()) : jointExample(name as JointType);
    const sheets = workshopDrawings(design, derive(design), { date: "5 October 2026" });
    const pdf = drawingsPdf(sheets, { title: design.name, now: new Date(Date.UTC(2026, 9, 5)), compress: false });
    expect(createHash("sha256").update(pdf).digest("hex")).toBe(BEFORE_SHAPES[name]);
  });
});
