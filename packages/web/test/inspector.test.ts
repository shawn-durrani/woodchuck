// What you type in the Edit tab belongs to the part you picked.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// A field only takes a new value when its value changes, so two parts that
// share one have to have fields of their own. The tests run without a page,
// so this reads that they do.
describe("the picked part's fields", () => {
  it("are each part's own, so a size typed for one never reaches another", () => {
    const inspector = read("../src/components/Inspector.tsx");
    const row = inspector.slice(inspector.indexOf("AXES.map("), inspector.indexOf('className="axis-head"'));
    expect(row).toContain("key={`${d.id}:${a}`}");
    expect(inspector).toContain("<ShapeSection key={panel.id}");
  });

  it("are each design's own, as two designs can name a part or a size alike", () => {
    expect(read("../src/components/SidePanel.tsx")).toContain('<div key={state.project.slug} className="panel-body edit-tab">');
  });
});
