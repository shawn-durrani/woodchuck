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
const BEFORE_SHAPES: Record<string, string> = {
  "record console": "15dab55217cbbc2751475a543bece11f1c2ba9dcff92ac8651b08123d567d494",
  butt: "62c7fd75f5804da398622bc817d3f3a2124ad03553fae64ddfe23c9d0be8bcc1",
  screws: "5956579fe6de06d40f8107a94f2da3e46f6125840a5ad010a686997a31e13cf2",
  pocket_screws: "1a0be99c672623a8d531337a2bb4968fad7c8d65b1bbcccdac88107a53007c8a",
  dowels: "7cc071cb68cfff537d4a6224cfc5f6b12b28a950758f792e9c6a3f5fd005dd53",
  // Added with the joint, after shapes were drawn.
  domino: "e0e2ad196fe381c96157bcf867069e6ca04a809474159914e7c947e8973f6f85",
  dado: "bf02bb616950bdc3b943d87aac418fe5325c8b8a054d1ea91308d3697b8a18ec",
  groove: "3ac5a999cee1d1efa6fe89c40fbdb52ba9c74c75be9cedf65a1688fb513efd10",
  rabbet: "8d9731a012dec963761aa503bb1c80e505298a89f544d080eb2a556f99b94037",
  tongue: "185e3283153d1073fe06a7539ce2765b870b6d426ee2fbb9310aafc97a61755c",
  // Added with the joint, after shapes were drawn.
  dado_rabbet: "f7dca24b751415eeafbd1c73b97b7c903f5d668fd7f7bc8fcf76930187b8b9a6",
  mortise_tenon: "9373edb012ccf8d5ea7ac30bd8e496af45d9a46c02209888d7371f2c62871f28",
  half_lap: "b34123bded463a9747d9121f84fd9d2339f4bbb61aa7fe075c7a45b8ad662fc8",
  box_joint: "6ccdef39aa2dd8b5cd2dbfb660b79b59501f84a2f8c7f4a5f6d3987a1baef518",
  through_slot: "63d371481ee1705c8c771c2949f63c932ca605f08e2ca175e1dfe63dbcb0c5a8",
};

describe("drawings of a design with no cuts", () => {
  it.each(["record console", ...JOINT_TYPES])("write the %s example's PDF exactly as before shapes were drawn", (name) => {
    const design = name === "record console" ? applyOps(emptyDesign("test"), recordConsoleOps()) : jointExample(name as JointType);
    const sheets = workshopDrawings(design, derive(design), { date: "5 October 2026" });
    const pdf = drawingsPdf(sheets, { title: design.name, now: new Date(Date.UTC(2026, 9, 5)), compress: false });
    expect(createHash("sha256").update(pdf).digest("hex")).toBe(BEFORE_SHAPES[name]);
  });
});
