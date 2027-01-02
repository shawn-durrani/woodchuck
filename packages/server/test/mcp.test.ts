// The Woodchuck MCP server's words: what it tells another chat about the
// design and about what Woodchuck's Claude said and did. The app works out
// the design's answers in answers.ts, and mcp-tools.test.ts calls the tools
// themselves against a running app.

import { readFileSync } from "node:fs";
import { describe as group, expect, it } from "vitest";
import { applyOps, emptyDesign, recordConsoleOps } from "@woodchuck/core";
import { colourCards, designText, readText, READ_PARTS, summarise, type AppState } from "../src/answers.js";
import { describe, drawingsText, itemsAfter, localOnly, pictureText } from "../src/mcp.js";

group("the Woodchuck MCP server", () => {
  const chat = [
    { id: "u1", kind: "user", text: "Try Wien posts" },
    { id: "t1", kind: "tool", name: "set_finish" },
    { id: "t2", kind: "tool", name: "check_design" },
    { id: "v1", kind: "preview", title: "Dark posts", explanation: "Posts in Wien.", status: "proposed" },
    { id: "a1", kind: "assistant", text: "Here's a darker scheme." },
  ];

  it("reports only what came after your message", () => {
    expect(itemsAfter(chat, "u1").map((c) => c.id)).toEqual(["t1", "t2", "v1", "a1"]);
    expect(itemsAfter(chat, "gone")).toHaveLength(5);
  });

  it("says what Claude said and that a preview is waiting", () => {
    const text = describe(itemsAfter(chat, "u1"), false);
    expect(text).toContain("Here's a darker scheme.");
    expect(text).toContain('showing a preview, "Dark posts"');
    expect(text).toContain("woodchuck_preview");
    expect(text).toContain("drawn on the model in the Woodchuck window");
    expect(text).toContain("It used 2 tools.");
    expect(describe([], true)).toContain("still working. Call woodchuck_reply for the rest once it's done.");
    // A message sent mid-build isn't something Claude said.
    expect(describe([{ id: "u2", kind: "user", text: "Make it oak", during: true }], false)).toBe("Woodchuck's Claude didn't say anything.");
  });

  it("sums up the design's timber and finishes", () => {
    const design = applyOps(applyOps(emptyDesign("t"), recordConsoleOps()), [
      { op: "set_finish", targets: ["material:front_18"], finish: "wien" },
      { op: "set_finish", targets: ["top"], finish: "3044" },
    ]);
    const s: AppState = {
      busy: false,
      waiting: ["preview"],
      design,
      project: { slug: "console", name: "Record console" },
      report: { errors: 1, warnings: 0, ready_to_cut: false },
      chat: [],
    };
    const text = summarise(s);
    expect(text).toContain("Design: Record console");
    expect(text).toContain("1 errors and 0 warnings");
    expect(text).toMatch(/18 mm drawer-front panel \(front_18\): Birch plywood, 1 Wien/);
    expect(text).toContain("- Osmo 3044 Raw: top");
    expect(text).toContain("waiting for an answer to a preview");
    // Issue #66: the joints' ids, for pulling one apart in the window.
    expect(text).toMatch(/^Joints, by id: bottom_in_left, bottom_in_right, .*front_to_box$/m);
  });

  it("caps each list in the design's lines, with how many more there are", () => {
    const ops = Array.from({ length: 30 }, (_, i) => ({ op: "set_param" as const, name: `shelf_${i + 1}`, expr: String(200 + i), unit: "mm" as const }));
    const s: AppState = {
      busy: false,
      waiting: ["question"],
      design: applyOps(emptyDesign("Shelf wall"), ops),
      project: { slug: "shelves", name: "Shelf wall" },
      report: { errors: 0, warnings: 0, ready_to_cut: false },
      chat: [],
    };
    const lines = designText(s).split("\n");
    expect(lines).toContain("Woodchuck's Claude is waiting for an answer to a question.");
    expect(lines).toContain("It has no parts yet.");
    expect(lines).toContain("- shelf_19 = 218 mm");
    expect(lines).not.toContain("- shelf_20 = 219 mm");
    expect(lines).toContain("- and 11 more");
  });

  it("lists both colour cards by number and name", () => {
    const cards = colourCards();
    expect(cards).toContain("- 13 Amsterdam #2b3a3a");
    expect(cards).toContain("- 3044 Raw: Keeps pale timber looking bare, with a matt sheen");
    expect(cards).toMatch(/Osmo Polyx-Oil \(modelled/);
  });
});

group("links another chat can use", () => {
  // Issue #82: a picture linked at 127.0.0.1 showed as a broken image on a phone.
  it("knows an address that opens only on this computer", () => {
    for (const base of ["http://127.0.0.1:8905", "http://localhost:8905", "http://[::1]:8905", "http://woodchuck.localhost"]) expect(localOnly(base), base).toBe(true);
    for (const base of ["https://my-mac.my-tailnet.ts.net", "http://192.168.1.20:8905"]) expect(localOnly(base), base).toBe(false);
  });

  it("offers a picture's link for a reply only when it opens elsewhere too", () => {
    const here = pictureText("Hall table", false, "http://127.0.0.1:8905/api/renders/1.png", true);
    expect(here).toBe(
      "Here's Hall table. The picture comes with this result, so a chat that shows a tool's pictures already shows it to the woodworker. Its link, http://127.0.0.1:8905/api/renders/1.png, opens only on the computer Woodchuck runs on, so don't put it in a reply.",
    );
    expect(here).not.toContain("![");
    const shared = pictureText("Hall table", true, "https://my-mac.my-tailnet.ts.net/api/renders/1.png", false);
    expect(shared).toContain("Here's Hall table with the preview's change, not yet applied.");
    expect(shared).toMatch(/put this line in your reply, on its own, to show it:\n\n!\[Hall table\]\(https:\/\/my-mac\.my-tailnet\.ts\.net\/api\/renders\/1\.png\)$/);
  });

  it("says the drawings' links open only on this computer when they do", () => {
    const titles = ["General arrangement", "Part 1: Top"];
    expect(drawingsText("Hall table", titles, "A4", "http://127.0.0.1:8905", true).split("\n")).toEqual([
      "Workshop drawings for Hall table, on A4, in 2 sheets:",
      "- Sheet 1: General arrangement",
      "- Sheet 2: Part 1: Top",
      "Give sheet, by its number, to get that sheet as a picture. woodchuck_read with what parts gives the part sheets' words.",
      "To print at 100%: http://127.0.0.1:8905/api/drawings.pdf?paper=A4",
      "Cutting plan alone, to print and take to the saw: http://127.0.0.1:8905/api/cutting-plan.pdf?paper=A4",
      "Cut list, as a spreadsheet file: http://127.0.0.1:8905/api/cutlist.csv",
      "These links open only on the computer Woodchuck runs on, so they're no use in a reply to someone on another device.",
    ]);
    expect(drawingsText("Hall table", titles, "A3", "https://my-mac.my-tailnet.ts.net", false)).not.toContain("only on the computer");
  });
});

group("woodchuck_read's words", () => {
  const s: AppState = {
    busy: false,
    waiting: [],
    design: applyOps(emptyDesign("t"), recordConsoleOps()),
    project: { slug: "console", name: "Record console" },
    report: { errors: 1, warnings: 0, ready_to_cut: false },
    chat: [],
  };
  const lines = (what: (typeof READ_PARTS)[number], part?: string) => readText(s, what, part).split("\n");

  it("reads a part's sheet as the drawing says it, with the sides it's measured from", () => {
    // Issue #81: another chat asked which face a cut was in, and could only guess.
    expect(lines("parts", "right_side")).toEqual([
      "The part sheets in Record console's workshop drawings:",
      "",
      "Sheet 4, part 3: Right side. Make 1 (right_side).",
      "Cut to 400 long × 520 wide × 30 thick, 30 mm carcass panel, grain along the length.",
      "Face side: the right face. Face edge: the front edge.",
      "Views: left face, front edge and top end.",
      "1. rabbet 30 wide × 10 deep × 520 long in the left face for bottom. At 0 to 30 along, 0 to 520 from the face edge.",
      "2. groove 9 wide × 10 deep × 370 long in the left face for back. At 30 to 400 along, 511 to 520 from the face edge.",
      "Along is from the bottom end. Across is from the face edge and through is from the face side.",
    ]);
    // Every part, by its sheet, with one that has nothing to cut saying so.
    const all = lines("parts");
    expect(all.filter((l) => l.startsWith("Sheet "))).toHaveLength(12);
    expect(all).toContain("Sheet 5, part 4: Partition. Make 4 (partition, partition#2, partition#3, partition#4).");
    expect(all).toContain("No machining. Cut it to size.");
  });

  it("reads what to buy for parts no sheet holds, and warns of a slide count that suits no drawer", () => {
    // Issue #194: the material went missing, and 12 slides a drawer passed.
    const design = applyOps(s.design, [
      { op: "set_stock", material: "carcass_30", sheet_mm: [900, 600] },
      { op: "set_hardware", id: "slides", kind: "drawer_slide", name: "AcmeCo slide", connects: ["drawer_side_l", "drawer_side_r", "bottom"], qty: 12, spec: { length_mm: 450 } },
    ]);
    const now = { ...s, design };
    expect(readText(now, "cutting_plan")).toMatch(/\nTo buy: .*30 mm carcass panel, not counted in the sheets: 1 part fits no 900 × 600 sheet and needs one at least 2020 × 540 mm, trim included/);
    expect(readText(now, "hardware")).toContain("- AcmeCo slide: 60. 5 drawers need 5 pairs (10 runners). Spec: length_mm 450");
    expect(readText(now, "checks")).toContain("- Warning: The hardware list has 60 of AcmeCo slide (slides), for 5 drawers. That's neither 5 pairs nor 10 single runners.");
  });

  it("narrows to a part by its id, an array copy, its row number or its name", () => {
    expect(readText(s, "parts", "3")).toBe(readText(s, "parts", "right_side"));
    expect(readText(s, "parts", "Right side")).toBe(readText(s, "parts", "right_side"));
    expect(readText(s, "parts", "partition#3")).toContain("Sheet 5, part 4: Partition.");
    expect(lines("joints", "3")).toEqual([
      "Record console's joints, by id:",
      "- bottom_in_right: rabbet, bottom into right_side; depth 10, fit 0, with fit from the library.",
      "- back_in_right: groove, back into right_side; depth 10, fit 0, with fit from the library.",
      "- top_to_right: screws, right_side into top; diameter 4, length 55, count 3, with diameter and length from the library.",
    ]);
    expect(readText(s, "parts", "shelf")).toMatch(/^There's no part "shelf" in Record console\. Parts, by id: left_side, right_side, bottom, /);
    expect(readText(s, "drilling", "right_side")).toBe(`right_side has no holes to drill in ${s.project.name}.`);
  });

  it("reads the cut list, the cutting plan, the drilling and hardware lists, every check and the file", () => {
    const cut = lines("cut_list");
    expect(cut[0]).toContain("A cut's (x, y, z) is its corner nearest the part's left, bottom and back");
    expect(cut).toContain("3. Right side ×1: 400 × 520 × 30, 30 mm carcass panel, grain along the length. Parts: right_side.");
    expect(cut).toContain("  - groove 9 wide × 10 deep × 370 long in the left face for back at (0,30,0)");
    expect(cut[0]).toContain("a Domino mortise's or a screw or dowel hole's is the middle of its mouth");
    expect(cut).toContain("  - 4 screw holes, 4 mm, through the back face for false_front centred at (35,31,0), (291.6,31,0), (35,309,0), (291.6,309,0)");
    expect(lines("cutting_plan").slice(0, 2)).toEqual(["Record console's cutting plan:", "Saw kerf 3 mm, sheet trim 10 mm. Parts are named by cut-list row. A sheet to buy loses its trim at every edge first. Each size in the cuts is what to leave, measured from the edge before that cut."]);
    expect(lines("drilling")).toContain(
      "- 12. Top ×1: 3 screw holes each for left_side, Ø4, right through, in the top face. Centres: 15 along, 86.7 from the face edge; 15 along, 260 from the face edge; 15 along, 433.3 from the face edge.",
    );
    expect(lines("hardware")[1]).toBe("- Side-mount slide pair, 450 mm: 5. 5 pairs (10 runners), for 5 drawers. Spec: clearance_per_side_mm 12.7, length_mm 450, load_kg 45");
    // Then the joints' own screws, and what goes with them.
    expect(lines("hardware")).toEqual(expect.arrayContaining(["- Countersunk screw, 4 × 30 mm: 20", "- Countersunk screw, 4 × 55 mm: 14", "Screws for the slides: see the maker's sheet. They aren't counted here.", "Wood glue, for the glued joints."]));
    expect(lines("checks")).toEqual([
      "Checks for Record console: 1 error and no warnings, not ready to cut yet:",
      "- Error: 12-inch LPs need at least lp_clear inside each drawer (rule lp_fit)",
      "The checks don't work out strength or load, and they don't cover the makers' fitting instructions.",
    ]);
    const file = lines("file");
    expect(file[0]).toBe("Record console's file, as JSON:");
    expect(JSON.parse(file[1]!)).toEqual(s.design);
  });
});

group("the MCP server only relays", () => {
  // Issue #88: a chat app keeps the MCP server running, so an answer it
  // worked out itself stayed on old code after Woodchuck updated. Every
  // answer now comes from the app.
  const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  /** Each import a module runs, with the names it takes, leaving out types. */
  const imports = (code: string) =>
    [...code.matchAll(/^import (?!type )([\s\S]*?) from "([^"]+)";/gm)].map(([, names, from]) => ({
      from: from!,
      names: names!.replace(/[{}\s]/g, "").split(",").filter((n) => n && !n.startsWith("type")),
    }));

  it("runs none of Woodchuck's woodworking code, beyond its tools' fixed inputs", () => {
    const own = imports(source("mcp.ts"));
    // A chat app reads a tool's inputs once, when it connects, so they're the one thing this server keeps.
    expect(own.find((i) => i.from === "@woodchuck/core")?.names.sort()).toEqual(["DRAWING_PARTS", "JOINT_TYPES", "MAX_FADE_COLOURS", "MAX_VARIATION_NAME", "ORBIT_SPEED", "ROW_SPACING", "SIDE_TABS", "STANDS"]);
    const local = own.filter((i) => i.from.startsWith("./")).map((i) => i.from).sort();
    expect(local).toEqual(["./progress.js", "./reads.js"]);
    for (const file of local) expect(imports(source(file.replace(/\.js$/, ".ts")))).toEqual([]);
  });
});
