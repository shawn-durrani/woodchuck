// The named versions of the open design, as pieces to stand beside it. Each
// is fetched once and kept, since a version never changes.

import { useEffect, useMemo, useState } from "react";
import { derive, type Derived, type Design } from "@woodchuck/core";
import type { ServerState } from "./api";
import type { RowEntry } from "./row";

type Milestone = ServerState["milestones"][number];
interface Loaded {
  design: Design;
  derived: Pick<Derived, "parts" | "hardware">;
}

/** The key and the name of the design as it is, when no name is on it. */
export const NOW = "now";
const NOW_NAME = "Now";

/**
 * The row's pieces, oldest first, with the design as it is last. When the
 * design is just as a named version was, it stands in that one's place
 * rather than twice.
 */
export function versionEntries(milestones: readonly Milestone[], loaded: ReadonlyMap<string, Loaded>, now: Loaded): RowEntry[] {
  const nowText = JSON.stringify(now.design);
  const here = milestones.findLast((m) => {
    const v = loaded.get(m.sha);
    return !!v && JSON.stringify(v.design) === nowText;
  });
  const entry = (key: string, name: string, v: Loaded): RowEntry => ({
    key,
    name,
    parts: v.derived.parts,
    hardware: v.derived.hardware,
    design: { materials: v.design.materials, ...(v.design.finishes ? { finishes: v.design.finishes } : {}) },
  });
  const rows = milestones.flatMap((m) => {
    if (m === here) return [entry(NOW, m.name, now)];
    const v = loaded.get(m.sha);
    return v ? [entry(m.sha, m.name, v)] : [];
  });
  return here ? rows : [...rows, entry(NOW, NOW_NAME, now)];
}

/** The named versions, once they've come. Null while they're on their way, or while they aren't wanted. */
export function useNamedVersions(slug: string | undefined, milestones: readonly Milestone[], wanted: boolean): ReadonlyMap<string, Loaded> | null {
  const [kept, setKept] = useState<ReadonlyMap<string, Loaded | null>>(new Map());
  const key = (sha: string) => `${slug}:${sha}`;
  const missing = wanted && slug ? milestones.filter((m) => !kept.has(key(m.sha))).map((m) => m.sha) : [];
  const ask = missing.join();
  useEffect(() => {
    if (!ask || !slug) return;
    let live = true;
    void Promise.all(
      ask.split(",").map(async (sha): Promise<[string, Loaded | null]> => {
        try {
          const r = await fetch(`/api/versions/design?slug=${encodeURIComponent(slug)}&sha=${sha}`);
          if (!r.ok) return [sha, null];
          const design = (await r.json()) as Design;
          return [sha, { design, derived: derive(design) }];
        } catch {
          // One that can't be read is left out of the row, and the rest still show.
          return [sha, null];
        }
      }),
    ).then((got) => live && setKept((k) => new Map([...k, ...got.map(([sha, v]): [string, Loaded | null] => [`${slug}:${sha}`, v])])));
    return () => {
      live = false;
    };
  }, [ask, slug]);
  return useMemo(() => {
    if (!wanted || !slug || ask) return null;
    return new Map(milestones.flatMap((m): [string, Loaded][] => {
      const v = kept.get(`${slug}:${m.sha}`);
      return v ? [[m.sha, v]] : [];
    }));
  }, [wanted, slug, ask, milestones, kept]);
}
