// Issue #168: opening one piece in the row while the rest stay beside it.

import { describe, expect, it } from "vitest";
import type { Openable } from "@woodchuck/core";
import { isPicked, openHere } from "../src/rowOpen";
import { describeWindow, type WindowView } from "../src/screenshot";

const items = (...ids: string[]) => ids.map((id) => ({ id, label: id, needs: [] })) as unknown as Openable[];

describe("opening along the row", () => {
  it("opens the same ones on the next piece, or all of them when it has none of those", () => {
    const opened = { amount: 0.5, ids: ["drawer"] };
    expect(openHere(items("drawer", "door"), opened, true, null)).toEqual(opened);
    expect(openHere(items("door", "lid"), opened, true, null)).toEqual({ amount: 0.5, ids: ["door", "lid"] });
    expect(openHere([], opened, true, null)).toBeNull();
    expect(openHere(items("door"), null, true, null)).toBeNull();
    expect(openHere(items("door"), { amount: 1, ids: [] }, true, null)).toEqual({ amount: 1, ids: [] });
    expect(openHere(items("door"), { amount: 0, ids: ["door"] }, true, null)).toEqual({ amount: 0, ids: ["door"] });
  });

  it("drops one the piece loses, and otherwise changes nothing", () => {
    const opened = { amount: 1, ids: ["drawer", "door"] };
    expect(openHere(items("drawer", "door"), opened, false, null)).toBe(opened);
    expect(openHere(items("door"), opened, false, null)).toEqual({ amount: 1, ids: ["door"] });
  });

  it("opens what another chat asked for, the same when it's asked twice", () => {
    const want = { version: "Long top", open: 1, openParts: ["door"] };
    const once = openHere(items("drawer", "door"), { amount: 1, ids: ["drawer"] }, true, want);
    expect(once).toEqual({ amount: 1, ids: ["door"] });
    expect(openHere(items("drawer", "door"), once, false, want)).toEqual(once);
    expect(openHere(items("door"), once, false, { version: "now", open: 0 })).toBeNull();
  });

  it("knows the piece as it is by the name of the version it's the same as", () => {
    expect(isPicked({ version: "Long top" }, null, "Long top")).toBe(true);
    expect(isPicked({ version: "now" }, null, "Long top")).toBe(true);
    expect(isPicked({ version: "now" }, "First idea", "Now")).toBe(false);
    expect(isPicked({ version: "First idea" }, "First idea", "Now")).toBe(true);
    expect(isPicked({ version: "First idea" }, null, "Now")).toBe(false);
  });

  it("says in a screenshot which piece is open, and still which one is the piece as it is", () => {
    const view: WindowView = { design: "Cabinet", mode: "3d", view: "iso", planView: "front", look: "finished", seeThrough: false, explode: null, open: { names: ["Door"], amount: 1 }, row: { what: "versions", names: ["Old", "Now"], on: "Now", picked: "Old" }, joint: null, section: null, picked: [], inPhoto: false, withPhoto: false };
    expect(describeWindow(view)).toContain('"Old", "Now", the piece as it is, with only "Old" open');
    expect(describeWindow({ ...view, open: null })).toContain('the piece as it is, with "Old" picked');
  });
});
