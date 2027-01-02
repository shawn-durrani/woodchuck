// A design with no cuts derives and checks exactly as it did before cuts
// existed. The digests below are SHA-256 of the JSON that derive, the cut
// list and the checks gave for each example on main before shapes were
// added. A change that means to alter what these examples give updates them
// in the same pull request, and one that doesn't must leave them alone.
// The dowels and tongue cut lists call a cut into a part's end its end
// since #80. Screw, dowel and pocket holes carry their centres since #128,
// the cut list gives a screw's or dowel's, and the record console's drawer
// fronts are screwed on from inside the box, near the corners. Its slides say
// what they come to on the cut list since #194.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyOp, applyOps, cutList, derive, emptyDesign, jointExample, recordConsoleOps, runChecks, toPlain, type Design, type JointType, type Op } from "../src/index.js";

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** [derive, cut list] for each example. */
const BEFORE_CUTS: Record<string, [string, string]> = {
  "record console": ["831f400a4e9415e4ed37d69424c303be902a2ade1ce9b194dadc115f079e1e33", "b2f3512a14cb9d7424d4411c235bfe0fec01705c47c9e914a97e96ba3e524119"],
  butt: ["9fc9e407b0a83eb245d6730ff47c16e0d9a0ac8da37f45b705fff15bdb373b73", "3cd9539d64341570588caf8047afae57115d71938775e179a9d7def801e60374"],
  screws: ["80a8a45af574f119a5ff05a8c21ca4caf3547f97f2a4787d65bfd32f261f7089", "92efc87bb1f4de2593646bc60a54a37d2b8e6110dc29082d793f0ec2fdcc86b8"],
  pocket_screws: ["0b1e4993c4bd828e33324227fe7b5a56d6d5f581076b4f416a6f3d9844f4e1c0", "fa43849cea8f3af97c28435a96f25f12c78d9c0cc059071c58e7e0b22b627a4a"],
  dowels: ["291dcb969a149bd9bfce961d0c74d02cd53291f25285e1431e492ff8db25a428", "5a45b23926bd0e4441fe64d399873740e92210a32c8ddc9beca9cccbccb28889"],
  dado: ["124414c526ffa8be6361a128cc9effe88a3ff4a6b0f5c9a71d42cb2b375bfa1f", "2309a1fc5de3239d29da84d1ce74f8981b2af7727296bbf2e4d856388d17bd16"],
  groove: ["6ec0c5a53b49aa71fa59c12d952502e053ff34b4a559bb5a406101a588260309", "4616c4f4dd643c164611a09984eaba3cafd6778929c95b97b9278d2963bf1af1"],
  rabbet: ["11db3754b7abd3f66157be5c75da23ae7d244a0e3e434ee450ff5a5b50018857", "58a2275236f7e04ff4408692cbc5cac4e0d941a21a133e022a4715425106fb67"],
  tongue: ["6b64b854645edaac3b0b3d570fef73efc2b3ca9e48acd87b2066882c0af92044", "039412c09d5b1009c64a4aa9c19ffcb7b3ec2d196d67dc5345388c382f780ccb"],
  mortise_tenon: ["a78e580dbace3d3e1353e7a3cfbc373b77c9dd0900a5873fa8af702e444ba382", "61fe2b3af0d178893235fffd1fc82cf6b0c7d769e04f881facb42cc816999cd8"],
  half_lap: ["cc17fce149e29f4fb9efe22e69f32c085e6b0aea9a9c5996388268b07c8b5481", "b5c156e34446cf69ccbb216c2579b5795dcc8897b6275aa13e3614e367d3b154"],
  box_joint: ["d8ae3c03621ea757936ab6f267fef8ededf72aeb4de2337e44be1be09f4062ca", "6675b2be2e692a8c502c83d823e556156ca7c7b08662f442328de6edff7078c0"],
  through_slot: ["6a6f922db9801020384c41cd57e5335b4c0107b5222a7f78c2c37e2004c8189a", "dc6a0f7ece55947e9ca6553e3ac4d862c69f9e9dcca3da502bb65837f00241f8"],
};

const designFor = (name: string): Design =>
  name === "record console" ? applyOps(emptyDesign("test"), recordConsoleOps()) : jointExample(name as JointType);

describe("designs with no cuts", () => {
  it.each(Object.keys(BEFORE_CUTS))("derive the %s example exactly as before cuts existed", (name) => {
    const d = designFor(name);
    const r = derive(d);
    expect([sha(toPlain(r)), sha(cutList(d, r))]).toEqual(BEFORE_CUTS[name]);
  });

  it("derive the same with an empty list of cuts, or a cut made and taken off", () => {
    const d = designFor("record console");
    const plain = JSON.stringify(toPlain(derive(d)));
    const empty: Design = { ...d, parts: d.parts.map((p) => ({ ...p, cuts: [] })) };
    expect(JSON.stringify(toPlain(derive(empty)))).toBe(plain);
    const undone = applyOps(d, [
      { op: "set_edge_cut", id: "drawer_side_l", cut: "slope", edge: "top", start: { face: "drawer_side_l.top" }, end: { face: "drawer_side_l.top", offset: "-60" } },
      { op: "delete_cut", id: "drawer_side_l", cut: "slope" },
    ]);
    expect(undone).toEqual(d);
  });

  it("change nothing but the cut part, and the screws into what the cut took", () => {
    const d = designFor("record console");
    const before = toPlain(derive(d));
    const cut = applyOp(d, {
      op: "set_edge_cut",
      id: "partition",
      cut: "chamfer",
      edge: "front",
      start: { face: "partition.front" },
      start_along: { face: "partition.top", offset: "-20" },
      end: { face: "partition.front", offset: "-20" },
    });
    const after = toPlain(derive(cut));
    const changed = after.parts.filter((p, i) => JSON.stringify(p) !== JSON.stringify(before.parts[i])).map((p) => p.id);
    expect(changed).toEqual(["top", "partition", "partition#2", "partition#3", "partition#4"]);
    const notTop = (r: typeof before) => r.parts.filter((p) => p.id !== "top");
    expect(notTop(after).map(({ profile: _, ...p }) => p)).toEqual(notTop(before));
    // The chamfer takes 20 mm off the front of each partition's top end, so the screws into the top spread over the rest.
    const top = (r: typeof before) => r.parts.find((p) => p.id === "top")!;
    const screws = (r: typeof before) => top(r).machining.filter((m) => m.joint.startsWith("partition_to_top")).map((m) => m.length_mm);
    expect(screws(before)).toEqual([511, 511, 511, 511]);
    expect(screws(after)).toEqual([491, 491, 491, 491]);
    expect({ ...top(after), machining: [] }).toEqual({ ...top(before), machining: [] });
    expect(after.issues).toEqual(before.issues);
  });
});

/** The checks' report for each example, and for each with its joints taken out, so overlaps and contact get checked too. */
const CHECKS_BEFORE_CUTS: Record<string, string> = {
  "record console": "e9716086db017dfd8b62b9dfc39d0fd0b0a1fc2bbf65e901acdf65283af2156a",
  "record console, no joints": "e9716086db017dfd8b62b9dfc39d0fd0b0a1fc2bbf65e901acdf65283af2156a",
  "record console, no slide gap": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  butt: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "butt, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  screws: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "screws, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  pocket_screws: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "pocket_screws, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  dowels: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "dowels, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  dado: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "dado, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  groove: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "groove, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  rabbet: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "rabbet, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  tongue: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "tongue, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  mortise_tenon: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "mortise_tenon, no joint": "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  half_lap: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "half_lap, no joint": "74957142fb619f92edf82b6483e02322ebcd59bb73126938c848498496207129",
  box_joint: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "box_joint, no joint": "c75ed4e209e6df745f6d459e39b849ac8660b161f1e22a8aac13131ea411d870",
  through_slot: "87a5cbe9dff1df107d6f78aa812ccd47b2b33f8aa37e043465348890f55b9dab",
  "through_slot, no joint": "d260b7f63f0979b91678aafd115dc2e62e1ff773c8bf26278fad400a4ca843ff",
  "loose boards": "d15dcbfe59f85b2002bc8961210660e1d6cbfd4353afe5618dc8bff1fbd32377",
};

/** Boards that overlap, rest on each other, float and meet a bracket, so every box check has something to say. */
const looseBoards = (): Design => {
  const board = (id: string, y0: number, decor = false): Op => ({
    op: "add_panel",
    id,
    name: id,
    material: "ply18",
    thickness_axis: "y",
    grain_axis: "x",
    x: { start: { at: "0" }, size: "400" },
    y: { start: { at: String(y0) } },
    z: { start: { at: "0" }, size: "300" },
    ...(decor ? { decor: true } : {}),
  });
  return applyOps(emptyDesign("Loose boards"), [
    { op: "define_material", id: "ply18", name: "18 mm ply", kind: "sheet", thickness_mm: 18, grained: true },
    board("floor_board", 0),
    board("resting", 18),
    board("hovering", 100),
    board("prop", 10, true),
    {
      op: "set_hardware",
      id: "bracket",
      kind: "bracket",
      name: "Shelf bracket",
      connects: ["floor_board"],
      qty: 1,
      spec: { length_mm: 50 },
      shape: [{ name: "plate", min_mm: [0, 0, 0], max_mm: [50, 30, 20] }],
      place: { x: "100", y: "5", z: "100" },
    },
  ]);
};

const withoutJoints = (d: Design) => d.joints.reduce((x, j) => applyOp(x, { op: "delete_joint", id: j.id }), d);

const checkedDesign = (name: string): Design => {
  if (name === "loose boards") return looseBoards();
  if (name === "record console, no slide gap") return applyOp(designFor("record console"), { op: "set_param", name: "slide_gap", expr: "0", unit: "mm" });
  const [base, variant] = name.split(", ");
  const d = designFor(base!);
  return variant ? withoutJoints(d) : d;
};

describe("checks on designs with no cuts", () => {
  it.each(Object.keys(CHECKS_BEFORE_CUTS))("report the %s example exactly as before cuts reached the checks", (name) => {
    const d = checkedDesign(name);
    // What a comparison needs came later: how far out a problem is, and what it's about, which is in hardware's key too.
    // The digests leave those out and hold everything else.
    const report = runChecks(d, derive(d));
    expect(sha({ ...report, issues: report.issues.map(({ off_by: _off, gauge: _gauge, sizes: _sizes, names: _names, of, ...i }) => ({ ...i, key: of && i.code !== "rule_failed" ? i.key.replace(`:${of}`, ":") : i.key })) })).toBe(CHECKS_BEFORE_CUTS[name]);
  });
});
