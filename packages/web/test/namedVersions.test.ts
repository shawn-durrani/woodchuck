// Issue #163: which pieces stand in the row of named versions.

import { describe, expect, it } from "vitest";
import { emptyDesign } from "@woodchuck/core";
import { NOW, versionEntries } from "../src/namedVersions";

const v = (name: string) => ({ design: emptyDesign(name), derived: { parts: [], hardware: [] } });
const named = (n: string) => ({ name: n, sha: n, at: "2026-01-01T00:00:00Z" });
const loaded = new Map([["Tall", v("a")], ["Short", v("b")]]);
const shown = (now: string) => versionEntries([named("Tall"), named("Short")], loaded, v(now)).map((e) => [e.key, e.name]);

describe("the row of named versions", () => {
  it("puts the design as it is last", () => {
    expect(shown("c")).toEqual([["Tall", "Tall"], ["Short", "Short"], [NOW, "Now"]]);
  });
  it("shows a design that's just as a named version once, in that one's place", () => {
    expect(shown("a")).toEqual([[NOW, "Tall"], ["Short", "Short"]]);
  });
  it("leaves out a version that couldn't be read", () => {
    expect(versionEntries([named("Lost"), named("Tall")], loaded, v("c")).map((e) => e.name)).toEqual(["Tall", "Now"]);
  });
});
