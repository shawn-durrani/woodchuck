// Every check, with an old figure and a new one, and what the note says for
// it. The measured checks run on real boards. The rest carry the words each
// check writes. A check added to core fails here until it has a row.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyOps, compareProblems, derive, didLines, didText, emptyDesign, runChecks, type Issue, type Op } from "../src/index.js";

const set = (name: string, value: number): Op => ({ op: "set_param", name, expr: String(value), unit: "mm" });
const board = (id: string, x: string, y: string, size = "600", material = "ply"): Op =>
  ({ op: "add_panel", id, name: id, material, thickness_axis: "y", grain_axis: "x", x: { start: { at: x }, size }, y: { start: { at: y } }, z: { start: { at: "0" }, size: "depth" } }) as Op;
const WOOD: Op[] = [
  set("depth", 300),
  { op: "define_material", id: "ply", name: "Birch ply", kind: "sheet", thickness_mm: 18, grained: false },
  { op: "define_material", id: "oak", name: "Oak", kind: "solid", thickness_mm: 20, grained: true, board_max_width_mm: 250, species: "white_oak" },
  board("left", "0", "0"),
];
const real = (code: string, ops: Op[]): Issue[] => {
  const d = applyOps(emptyDesign("Fairhaven shelf"), [...WOOD, ...ops]);
  return runChecks(d, derive(d)).issues.filter((i) => i.code === code);
};
const hinge = (y: number): Op => ({ op: "set_hardware", id: "h1", kind: "hinge", name: "AcmeCo hinge", qty: 1, connects: ["left"], spec: { a_mm: 3 }, shape: [{ name: "body", min_mm: [0, 0, 0], max_mm: [40, 40, 40] }], place: { x: "100", y: String(y), z: "10" } }) as Op;
/** The rules the design still has, as the app passes them, so a rule's problem can only be fixed by the piece. */
const RULES = [{ id: "books", expr: "lift >= 240" }];
const say = (was: Issue[], now: Issue[]) => didText(didLines(compareProblems(was, now, RULES)));

/** The checks that give a figure for how far out they are. */
const MEASURED: [code: string, (n: number) => Op[], from: number, to: number, says: string][] = [
  ["overlap", (n) => [board("right", String(600 - n), "0")], 10, 15, "Made worse: left and right run into each other by 15 mm, up from 10 mm."],
  ["hardware_overlap", (n) => [hinge(18 - n)], 9, 12, 'Made worse: "AcmeCo hinge" (h1) runs into left by 12 mm, up from 9 mm.'],
  ["glue_up", (n) => [board("top", "0", "500", "600", "oak"), set("depth", n)], 300, 400, "Made worse: top is 150 mm too wide for one board, up from 50 mm."],
  ["stock_too_small", (n) => [board("top", "0", "500", String(n), "oak"), { op: "set_stock", material: "oak", lengths_mm: [500] } as Op], 600, 700, "Made worse: top is 200 mm too long for any length, up from 100 mm."],
  ["rule_failed", (n) => [set("lift", n), { op: "set_rule", id: "books", expr: "lift >= 240", severity: "error", message: "Alex's books need room" } as Op], 200, 180, "Made worse: Alex's books need room. It's out by 60, up from 40."],
];

/** The checks whose words say which fault it is, so a moved figure is news. The rest stay quiet, or every small edit would bring a note. */
const SAID = new Set(["bevel_joint", "domino_mortise", "fastener_place", "joint_check", "recess_joint", "rule_error"]);

const two = ["side", "shelf"];
/** The checks with no such figure: each one's words with a figure put in, or the same words when it has none to move. */
const WORDS: [code: string, (n: number) => string, parts: string[], more?: Partial<Issue>][] = [
  ["array_error", (n) => `An array needs a count from 1 to 500, not ${n}`, ["shelf"]],
  ["bevel_joint", (n) => `Cut b1 on shelf: the bevel takes wood from joint j1: ${n} of its 4 fasteners. The joint is worked out and drawn as if the bevel weren't there`, two],
  ["bevel_meets_cut", () => "Cut b1 on shelf: cut c1 takes part of the top edge away. The bevel runs straight along the blank's own edge", ["shelf"]],
  ["cut_error", (n) => `Cut c1 on shelf: a corner radius of ${n} mm doesn't fit`, ["shelf"]],
  ["cut_joint", (n) => `Joint j1: cut c1 on shelf takes ${n} × 18 mm of wood from inside the dado, where both parts need all of theirs. Move the cut clear of the joint`, two],
  ["cut_removes_nothing", () => "Cut c1 on shelf: its line misses the wood, so it takes nothing off. Check where it starts and ends", ["shelf"]],
  ["cut_severs", (n) => `The cuts on shelf split it into ${n} pieces. A part has to stay in one piece, so move the cutouts or make each piece a part of its own`, ["shelf"]],
  ["cut_thin", (n) => `Cut c1 on shelf leaves only ${n} mm of wood between it and the front edge. Wood narrower than 9 mm can split`, ["shelf"]],
  ["cut_web", (n) => `Cuts c1 and c2 on shelf leave only ${n} mm of wood between them. Wood narrower than 9 mm can split`, ["shelf"]],
  ["domino_mortise", (n) => `Joint j1: a Domino mortise is ${n} mm from shelf's front edge, and wood that thin breaks out. Leave at least 5 mm, with fewer Dominos or a smaller size`, two],
  ["fastener_place", (n) => `Joint j1: the ${n} mm screws come out through shelf's right face by ${n - 78} mm`, two],
  ["finish_target", () => "The finish on peg#3 has nothing to go on, because there's no peg#3 any more. Clear it or set it again", []],
  ["floating", (n) => `Nothing holds up ${["shelf", "rail", "peg"].slice(0, n).join(", ")}. Join them to the rest with a joint or hardware, or tag a part wall_mounted`, ["shelf"]],
  ["geometry_error", (n) => `shelf: Division by zero in "${n} / 0"`, ["shelf"]],
  ["hardware_error", (n) => `Hardware h1: Division by zero in "${n} / 0"`, [], { of: "h1" }],
  ["hardware_nothing_to_buy", () => "AcmeCo hinge (h1) is on the hardware list with nothing to buy: no library part and no maker's figures", ["shelf"]],
  ["housing_runs_out", (n) => `Joint j1: the dado for shelf in side runs out into cut c1 for ${n} mm, so shelf shows there and has less to hold it`, two],
  ["joint_check", (n) => `j1 (dado joining shelf to side): The dado is ${n} mm deep in 18 mm of material. Keep it to half the thickness or less`, two],
  ["joint_copy_missing", (n) => `Joint j1 names peg#9, but peg has ${n} copies. It joins that one copy, so it can't be placed`, ["side"]],
  ["joint_doubled", () => "Joint j2 cuts the same place in side for shelf as joint j1. Delete one of them", two],
  ["joint_error", (n) => `Joint j1: Division by zero in "${n} / 0"`, two],
  ["joint_not_touching", () => "Joint j1: shelf doesn't touch side, so the dado can't be placed. Position the guest against a face of the host first", two],
  ["joint_on_cut", () => "Joint j1: cut c1 takes away all the wood where shelf meets side, so the dado can't be placed", two],
  ["joint_on_face", () => "Joint j1: shelf meets side with its broad face, so a dado would need shelf thicker than its material", two],
  ["non_positive_size", (n) => `shelf has no room along x: its size works out to ${-n} mm`, ["shelf"]],
  ["param_error", (n) => `Parameter at: Division by zero in "${n} / 0"`, [], { of: "at" }],
  ["recess_joint", (n) => `Cut r1 on shelf: the recess takes wood from joint j1: ${n} of its 4 fasteners. The joint is worked out and drawn as if the recess weren't there`, two],
  ["rule_error", (n) => `Rule books: Division by zero in "${n} / 0"`, [], { of: "books" }],
  ["rule_reads_cut_face", () => "Rule books reads shelf.top, and cut c1 takes wood off that edge", ["shelf"]],
  ["runner_clearance", (n) => `drawer_side has ${n / 10} mm running clearance to rail above it, so the drawer on runner r1 will bind when the timber swells. Leave 0.5 to 1 mm`, two],
  ["runner_fit", (n) => `The groove for runner r1 in side (j1) is only ${n / 100} mm wider than the runner, so the drawer will bind. Give it a fit of 0.5 to 1 mm`, two],
  ["runner_fixed", () => "drawer_side is joined to runner r1 by j1, so it can't slide on it", two],
  ["runner_idle", () => "Nothing slides on runner r1. Rest a drawer side's bottom edge on its top", ["shelf"]],
  ["slide_count", (n) => `The hardware list has ${n} of AcmeCo slide (s1), for 4 drawers. Set its qty to 4 to count in pairs, or 8 to count single runners`, two],
  ["slide_misfit", (n) => `AcmeCo slide (s1) is 450 mm long, but the drawer box at side is ${n} mm deep. Use a shorter slide or a deeper drawer`, ["side"], { of: "s1" }],
  ["stock_too_small", (n) => `shelf (${n} × 300 mm) doesn't fit a 2400 × 1200 mm Birch ply sheet inside its 10 mm trim`, ["shelf"]],
  ["stop_error", (n) => `Joint j1: its front stop works out to ${-n} mm. A stop is how far short of the edge the dado ends, so it can't be below 0`, two],
  ["stop_short_housing", (n) => `Joint j1: the stop leaves ${n} mm of the 300 mm dado for shelf in side, less than half, so shelf has little holding it`, two],
  ["stop_thin", (n) => `Joint j1: the dado stops only ${n} mm from the front, and wood that thin can break out when you square the end`, two],
  ["stop_too_long", (n) => `Joint j1: stopped ${n} mm from the front, the dado has none of its 300 mm left, so nothing would hold shelf`, two],
  ["unverified_present", (n) => `${n} unverified parts (shelf, side). Replace them with real parts before cutting`, ["shelf"]],
];

describe("what the note says for every check", () => {
  it.each(MEASURED)("%s says how much worse, on real boards", (code, ops, from, to, says) => {
    const [was, now] = [real(code, ops(from)), real(code, ops(to))];
    expect(was).toHaveLength(1);
    expect(say(was, now)).toBe(says);
    expect(say(now, was)).toBe("");
    expect(say([], now)).toMatch(/^Broke: /);
    expect(say(now, [])).toMatch(/^Fixed: /);
  });

  it.each(WORDS)("%s makes a note when its figure moves, either way, only if its words say which fault it is", (code, words, parts, more = {}) => {
    const at = (n: number): Issue => ({ severity: "warning", code, message: words(n), parts, key: "", ...more });
    const [was, now] = [at(2), at(3)];
    for (const [a, b] of [[was, now], [now, was]] as const) {
      const said = say([a], [b]);
      if (SAID.has(code)) expect(said.startsWith(`Changed: ${b.message.slice(0, 190)}`), said).toBe(true);
      else expect(said).toBe("");
    }
    expect(say([], [now])).toMatch(/^Broke: /);
    expect(say([now], [])).toMatch(/^Fixed: /);
  });

  it("gives each piece of hardware a key of its own, so one's fault never stands for another's", () => {
    const hits = real("hardware_overlap", [hinge(9), { ...hinge(9), id: "h2" } as Op]);
    expect(hits.map((i) => i.key)).toEqual(["hardware_overlap:left:h1", "hardware_overlap:left:h2"]);
  });

  it("has a row for each check in core", () => {
    const src = new URL("../src/", import.meta.url);
    const text = readdirSync(src).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(new URL(f, src), "utf8")).join("\n");
    const codes = [...text.matchAll(/\bcode: "([a-z_]+)"|"(?:error|warning)",\s*"([a-z]+_[a-z_]+)"|"((?:cut|bevel|recess)_(?:thin|web|joint|meets_cut))"/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
    expect([...new Set(codes)].sort()).toEqual([...new Set([...MEASURED, ...WORDS].map(([code]) => code))].sort());
  });
});
