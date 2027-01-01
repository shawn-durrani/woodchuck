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
// the sheets are laid out to read at the bench.
const BEFORE_SHAPES: Record<string, string> = {
  "record console": "e1f4b6602a48137598d896e4dbdc4e4158b5452b94e2f198c847bb5d6061fcb7",
  butt: "3a67778b5f71677884513247a9967d4e68b51c20590c3ca1af97678ef5535856",
  screws: "6dc74a17695700dbdf349f1dcbcdf8907464591f5c680b50feee56924019dd14",
  pocket_screws: "10119e27d2f6672b199a93e74bcee6bd79dfb8865330d4ab5bb0507871d68b87",
  dowels: "f25be845769368fba6287d48fd083f51c455f6801064b77938326db3c004300e",
  // Added with the joint, after shapes were drawn.
  domino: "b6bc9a87a5c381635fe60e255a0bdafb4abcc35f501611603286c2bb48c9125b",
  dado: "dcb1de216bc05719b6b44db2158f5ef7707405dbf1ab384c4533af4b77ab8cae",
  groove: "c982c239d296f78673757be6044069ae1d670fcc09ab5823a39fc28801e80d4d",
  rabbet: "d024c8c75f0dac12b5b5ac952f8f0cd70c29beb3e81b5faaa37cab6b1b63236a",
  tongue: "d545378da7ce7bc5ba44fe75500ccf4183f80ca5f4ef0dadb0a198f645fd50de",
  // Added with the joint, after shapes were drawn.
  dado_rabbet: "e1b11a294ccdce308ef01e4cd82a37ae621ea970d7f52a98745cc31e0bc09866",
  mortise_tenon: "f4a373eae4875d7b5ed1fc46ad05354553045d89d101afa97fb149a4bf1efcbf",
  half_lap: "3560d931597dbad5f3450627d2d1faae03b98c454835fb431c12adbc4f80a36a",
  box_joint: "9246b0d16d1bbc5fbb9d2ec712536db69618a34ba74ee502264a4f305de01f49",
  through_slot: "470618da481852b8e378cbd7badc2ada776d2f3d4d2a0c1e8cf15e0867ce3d6f",
};

describe("drawings of a design with no cuts", () => {
  it.each(["record console", ...JOINT_TYPES])("write the %s example's PDF exactly as before shapes were drawn", (name) => {
    const design = name === "record console" ? applyOps(emptyDesign("test"), recordConsoleOps()) : jointExample(name as JointType);
    const sheets = workshopDrawings(design, derive(design), { date: "5 October 2026" });
    const pdf = drawingsPdf(sheets, { title: design.name, now: new Date(Date.UTC(2026, 9, 5)), compress: false });
    expect(createHash("sha256").update(pdf).digest("hex")).toBe(BEFORE_SHAPES[name]);
  });
});
