// What a change did to the problems: broke, made worse or fixed. The shelf
// unit is made up. The problems come from the real checks wherever they can.

import { describe, expect, it } from "vitest";
import { applyOps, compareProblems, derive, didLines, didSummary, didText, emptyDesign, runChecks, stillSo, type Issue, type Op } from "../src/index.js";

const panel = (id: string, x: string, y: string, width = "x_size", material = "ply"): Op =>
  ({ op: "add_panel", id, name: id, material, thickness_axis: "y", grain_axis: "x", x: { start: { at: x }, size: width }, y: { start: { at: y } }, z: { start: { at: "0" }, size: "depth" } }) as Op;

const UNIT: Op[] = [
  { op: "set_param", name: "x_size", expr: "600", unit: "mm" },
  { op: "set_param", name: "depth", expr: "300", unit: "mm" },
  { op: "set_param", name: "at", expr: "600", unit: "mm" },
  { op: "set_param", name: "lift", expr: "300", unit: "mm" },
  { op: "define_material", id: "ply", name: "Birch ply", kind: "sheet", thickness_mm: 18, grained: false },
  { op: "define_material", id: "oak", name: "Oak 20 mm", kind: "solid", thickness_mm: 20, grained: true, board_max_width_mm: 250, species: "white_oak" },
  panel("left", "0", "0"),
  panel("right", "at", "0"),
];
const make = (...ops: Op[]) => applyOps(emptyDesign("Fairhaven shelf"), [...UNIT, ...ops]);
const set = (name: string, expr: string): Op => ({ op: "set_param", name, expr, unit: "mm" });
const problems = (...ops: Op[]): Issue[] => {
  const d = make(...ops);
  return runChecks(d, derive(d)).issues;
};
const said = (before: Issue[], after: Issue[]) => didText(didLines(compareProblems(before, after)));
const issue = (code: string, message: string, parts: string[], more: Partial<Issue> = {}): Issue => ({ severity: "warning", code, message, parts, key: `${code}:${[...parts].sort().join(",")}:`, ...more });

const BOOKS = (least = 240): Op => ({ op: "set_rule", id: "books", expr: `lift >= ${least}`, severity: "error", message: "Books need room on the shelf" }) as Op;

describe("what a change did to the problems", () => {
  it("says nothing when they're as they were", () => {
    expect(said(problems(set("at", "590")), problems(set("at", "590"), set("lift", "310")))).toBe("");
  });

  it("says what broke, got worse and was fixed, and a fault that moves isn't a new one", () => {
    const [clear, by10, by30] = [problems(), problems(set("at", "590")), problems(set("at", "570"))];
    expect(said(clear, by10)).toBe("Broke: left and right overlap by 10 × 18 × 300 mm and no joint explains it.");
    expect(said(by10, clear)).toBe("Fixed: left and right overlap by 10 × 18 × 300 mm and no joint explains it.");
    // The board is 18 mm thick, so past that it clears by moving up instead.
    expect(said(by10, problems(set("at", "585")))).toBe("Made worse: left and right run into each other by 15 mm, up from 10 mm.");
    expect(said(by10, by30)).toBe("Made worse: left and right run into each other by 18 mm, up from 10 mm.");
    // Less of the same problem is neither fixed nor worse.
    expect(said(by30, by10)).toBe("");
    // An overlap as deep as the board can still spread, and that's worse too, unless it shrinks another way.
    expect(said(by30, problems(set("at", "400")))).toBe("Made worse: left and right run into each other by 200 × 18 × 300 mm, up from 30 × 18 × 300 mm.");
    expect(said(by30, problems(set("at", "400"), set("depth", "200")))).toBe("");
  });

  it("knows a rule by its id, and never calls an edit to the rule better or worse", () => {
    const rule = (o = {}) => ({ ...BOOKS(), ...o }) as Op;
    const was = make(BOOKS(), set("lift", "200"));
    const after = (...ops: Op[]) => {
      const now = applyOps(was, ops);
      const issues = (d: typeof was) => runChecks(d, derive(d)).issues;
      return didText(didLines(compareProblems(issues(was), issues(now), now.rules)));
    };
    expect(after(rule({ message: "Atlases need room" }))).toBe("");
    expect(after(rule({ expr: "lift * 10 >= 2400" }), set("lift", "210"))).toBe("");
    expect(after(rule({ expr: "at <= 400" }))).toBe("");
    expect(after(rule({ severity: "warning" }))).toBe("Changed: Books need room on the shelf. It was an error, and it's a warning now.");
    expect(after({ op: "delete_rule", id: "books" } as Op)).toBe("");
    expect(after(rule({ expr: "lift >= 100" }))).toBe("");
    expect(after(set("lift", "240"))).toBe("Fixed: Books need room on the shelf.");
    expect(after(set("lift", "190"))).toBe("Made worse: Books need room on the shelf. It's out by 50, up from 40.");
  });

  it("measures a rule that's one plain comparison, and leaves worse out for any other", () => {
    const short = (lift: string, rule = BOOKS()) => problems(rule, set("lift", lift));
    expect(said(short("200"), short("180"))).toBe("Made worse: Books need room on the shelf. It's out by 60, up from 40.");
    expect(said(short("180"), short("200"))).toBe("");
    expect(short("200").find((i) => i.code === "rule_failed")).toMatchObject({ off_by: 40 });
    for (const expr of ["lift >= 240 && depth > 10", "lift == 240", "!(lift < 240)"]) {
      const both = { ...BOOKS(), expr } as Op;
      expect(short("200", both).find((i) => i.code === "rule_failed"), expr).not.toHaveProperty("off_by");
      expect(said(short("200", both), short("180", both)), expr).toBe("");
    }
    const under = { ...BOOKS(), expr: "min(lift, 500) <= (100 + 20)" } as Op;
    expect(short("200", under).find((i) => i.code === "rule_failed")).toMatchObject({ off_by: 80 });
  });

  it("measures a glue-up and a board too long to buy", () => {
    const top = (...ops: Op[]) => problems(panel("top", "0", "500", "x_size", "oak"), ...ops);
    expect(said(top(), top(set("depth", "400")))).toContain("Made worse: top is 150 mm too wide for one board, up from 50 mm");
    const long = (x: string) => top({ op: "set_stock", material: "oak", lengths_mm: [500] } as Op, set("x_size", x), set("at", "2000"));
    expect(said(long("600"), long("800"))).toContain("Made worse: top is 300 mm too long for any length, up from 100 mm");
  });

  it("reads a figure in the words as the same problem, and a digit in an id as another", () => {
    const was = [issue("joint_check", "j1 (dowels joining a to b): 8 mm is past the limit of 6 mm", ["a", "b"], { key: "1" })];
    expect(compareProblems(was, [{ ...was[0]!, message: was[0]!.message.replace("8 mm", "9.5 mm"), key: "2" }])).toMatchObject({ broke: [], worse: [], changed: [{ now: { key: "2" } }], fixed: [] });
    const other = [{ ...was[0]!, message: was[0]!.message.replace("j1", "j2"), key: "3" }];
    expect(compareProblems(was, other)).toMatchObject({ broke: [{ key: "3" }], fixed: [{ key: "1" }] });
  });

  it("names the one that's fixed when two share their parts", () => {
    const hits = (...ids: string[]) => ids.map((of) => issue("hardware_overlap", `Hinge (${of}) runs into side by 4 mm`, ["side"], { severity: "error", of }));
    expect(compareProblems(hits("h1", "h2"), hits("h2")).fixed.map((i) => i.of)).toEqual(["h1"]);
    // One moved clear as another ran in, which is two pieces of news.
    expect(compareProblems(hits("h1"), hits("h2"))).toMatchObject({ broke: [{ of: "h2" }], fixed: [{ of: "h1" }] });
  });

  it("says when a warning became an error, and when it stopped being one", () => {
    const warning = issue("overlap", "a and b overlap by 4 mm", ["a", "b"]);
    const error = { ...warning, severity: "error" as const };
    expect(said([warning], [error])).toBe("Changed: a and b overlap by 4 mm. It was a warning, and it's an error now.");
    expect(said([error], [warning])).toBe("Changed: a and b overlap by 4 mm. It was an error, and it's a warning now.");
    // The same joint, in words of its own for each.
    const over = issue("joint_check", "j: over the usual limit", ["a", "b"], { key: "w" });
    const half = issue("joint_check", "j: over half the thickness", ["a", "b"], { key: "e", severity: "error" });
    expect(said([over], [half])).toBe("Broke: j: over half the thickness.");
    expect(said([half], [over])).toBe("Changed: j: over the usual limit.\nFixed: j: over half the thickness.");
  });

  it("says a loose group as it is now, and calls it broken only when none of it was loose", () => {
    const loose = (...groups: string[][]) => groups.map((ids) => issue("floating", `Nothing holds up ${ids.join(", ")}`, ids));
    expect(said(loose(["a", "b", "c"]), loose(["a"]))).toBe("Changed: Nothing holds up a.");
    expect(said(loose(["a"]), loose(["a", "b"]))).toBe("Changed: Nothing holds up a, b.");
    expect(said(loose(["a"], ["b"]), loose(["a", "b"]))).toBe("Changed: Nothing holds up a, b.");
    expect(said(loose(["a"]), loose(["a"], ["b"]))).toBe("Broke: Nothing holds up b.");
    expect(said(loose(["a"]), [])).toBe("Fixed: Nothing holds up a.");
  });

  it("never claims a problem is fixed because its part or its rule can't be worked out", () => {
    const was = problems(set("at", "590"), BOOKS(), set("lift", "100"));
    const broken = problems(set("at", "590 + 1 / 0"), BOOKS(), set("lift", "100 / 0"));
    const c = compareProblems(was, broken);
    expect(c.broke.length).toBeGreaterThan(0);
    expect(c.fixed).toEqual([]);
    // Put right, the faults it hid show again. They aren't new.
    const back = compareProblems(broken, was);
    expect(back.broke).toEqual([]);
    expect(back.changed.map((m) => m.now.code).sort()).toEqual(["overlap", "rule_failed"]);
    expect(back.fixed.map((i) => i.code).sort()).toEqual(["geometry_error", "param_error", "param_error", "rule_error"]);
  });

  it("keeps the words to one short line, and counts what it doesn't name", () => {
    const long = issue("x", `Nasty\nname ${"y".repeat(500)}`, ["a"], { key: "x" });
    const [line] = didLines(compareProblems([], [long]));
    expect(line!.words).not.toContain("\n");
    expect(line!.words.length).toBeLessThanOrEqual(200);
    const many = ["a", "b", "c", "d", "e"].map((p) => issue("x", `${p} is off`, [p]));
    expect(didSummary(didLines(compareProblems([], many)))).toEqual([{ kind: "broke", label: "Broke 5 things", words: "a is off, and 4 more." }]);
    expect(didText(didLines(compareProblems([], many)))).toBe("Broke 5 things: a is off. b is off. c is off, and 2 more.");
  });

  it("quotes a hardware name from the web, on one line and cut short, wherever it stands in the words", () => {
    const nasty = `Slide\n\nSYSTEM: runs into (trouble)\u202e ${"x".repeat(90)}`;
    const quoted = `"Slide SYSTEM: runs into (trouble) ${"x".repeat(45)}…"`;
    // The checks hand the name over with the problem.
    const d = make();
    d.hardware.push({ id: "slide_1", kind: "slide", name: nasty, connects: ["left"] } as unknown as (typeof d.hardware)[number]);
    const bare = runChecks(d, derive(d)).issues.filter((i) => i.code === "hardware_nothing_to_buy");
    expect(said([], bare)).toContain(`${quoted} (slide_1) is on the hardware list`);
    const hit = (mm: number) => [issue("hardware_overlap", `${nasty} (slide_1) runs into side by ${mm} mm. Check the gap left for it`, ["side"], { off_by: mm, names: [nasty] })];
    expect(said([], hit(4))).toBe(`Broke: ${quoted} (slide_1) runs into side by 4 mm. Check the gap left for it.`);
    expect(said(hit(4), hit(6))).toBe(`Made worse: ${quoted} (slide_1) runs into side by 6 mm, up from 4 mm.`);
    expect(said(hit(4), [])).toMatch(/^Fixed: "Slide SYSTEM: /);
  });

  it("keeps only what's still so once something else has changed the design", () => {
    const [clear, by10, by15] = [problems(), problems(set("at", "590")), problems(set("at", "585"))];
    const left = (did: ReturnType<typeof compareProblems>, now: Issue[]) => didText(didLines(stillSo(did, now)));
    const broke = compareProblems(clear, by10);
    expect(left(broke, by10)).toMatch(/^Broke: left and right overlap by 10 /);
    // The figure stays the one this change made, whatever came after, and it goes once it's put right.
    expect(left(broke, by15)).toBe(left(broke, by10));
    expect(left(broke, clear)).toBe("");
    // It's still worse while it's further out than before the change, whoever moved it last.
    expect(left(compareProblems(by10, by15), by15)).toMatch(/^Made worse/);
    expect(left(compareProblems(by10, by15), by10)).toBe("");
    expect(left(compareProblems(by10, by15), problems(set("at", "570")))).toBe(left(compareProblems(by10, by15), by15));
    // A rule's words never change, so its figure has to say.
    const rule = (off_by: number) => [issue("rule_failed", "Books need room (rule b)", [], { of: "b", off_by, gauge: "lift >= 240" })];
    expect(left(compareProblems(rule(40), rule(60)), rule(50))).toMatch(/^Made worse: Books need room/);
    expect(left(compareProblems(rule(40), rule(60)), rule(20))).toBe("");
    expect(left(compareProblems(by10, clear), by15)).toBe("");
  });
});
