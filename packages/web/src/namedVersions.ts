// The named versions of the open design, as pieces to stand beside it. Each
// is fetched once and kept, since a version never changes.

import { useEffect, useMemo, useState } from "react";
import { derive, type Derived, type Design } from "@woodchuck/core";
import type { ServerState } from "./api";
import type { RowEntry } from "./row";

type Milestone = ServerState["milestones"][number];
interface Loaded {
  design: Design;
  derived: Pick<Derived, "parts" | "joints" | "hardware">;
}

/** The key and the name of the design as it is, when no name is on it. */
export const NOW = "now";
const NOW_NAME = "Now";

/**
 * The row's pieces, oldest first, with the design as it is last. When the
 * design is just as a named version was, given as here, it stands in that
 * one's place rather than twice.
 */
export function versionEntries(milestones: readonly Milestone[], loaded: ReadonlyMap<string, Loaded>, now: Loaded, here: string | null): RowEntry[] {
  const entry = (key: string, name: string, v: Loaded): RowEntry => ({
    key,
    name,
    parts: v.derived.parts,
    joints: v.derived.joints,
    hardware: v.derived.hardware,
    design: { materials: v.design.materials, ...(v.design.finishes ? { finishes: v.design.finishes } : {}) },
  });
  const rows = milestones.flatMap((m) => {
    if (m.sha === here) return [entry(NOW, m.name, now)];
    const v = loaded.get(m.sha);
    return v ? [entry(m.sha, m.name, v)] : [];
  });
  return milestones.some((m) => m.sha === here) ? rows : [...rows, entry(NOW, NOW_NAME, now)];
}

export interface NamedVersions {
  /** Those that have come, by version. */
  loaded: ReadonlyMap<string, Loaded>;
  loading: boolean;
  /** How many couldn't be read. Showing the row again asks for them again. */
  failed: number;
}

const FAILED = "failed";

/** The named versions, fetched while they're wanted. */
export function useNamedVersions(slug: string | undefined, milestones: readonly Milestone[], wanted: boolean): NamedVersions {
  const [kept, setKept] = useState<ReadonlyMap<string, Loaded | typeof FAILED>>(new Map());
  const ask = wanted && slug ? milestones.filter((m) => !kept.has(`${slug}:${m.sha}`)).map((m) => m.sha).join() : "";
  useEffect(() => {
    if (!ask || !slug) return;
    let live = true;
    const one = async (sha: string): Promise<[string, Loaded | typeof FAILED]> => {
      const key = `${slug}:${sha}`;
      try {
        const r = await fetch(`/api/versions/design?slug=${encodeURIComponent(slug)}&sha=${sha}`);
        if (!r.ok) return [key, FAILED];
        const design = (await r.json()) as Design;
        return [key, { design, derived: derive(design) }];
      } catch {
        return [key, FAILED];
      }
    };
    void Promise.all(ask.split(",").map(one)).then((got) => live && setKept((k) => new Map([...k, ...got])));
    return () => {
      live = false;
    };
  }, [ask, slug]);
  // One that failed, as while the server restarts, gets another go next time.
  useEffect(() => {
    if (!wanted) setKept((k) => ([...k.values()].includes(FAILED) ? new Map([...k].filter(([, v]) => v !== FAILED)) : k));
  }, [wanted]);
  return useMemo(() => {
    const got = milestones.map((m) => [m.sha, kept.get(`${slug}:${m.sha}`)] as const);
    return {
      loaded: new Map(got.flatMap(([sha, v]): [string, Loaded][] => (v && v !== FAILED ? [[sha, v]] : []))),
      loading: ask !== "",
      failed: got.filter(([, v]) => v === FAILED).length,
    };
  }, [slug, ask, milestones, kept]);
}
