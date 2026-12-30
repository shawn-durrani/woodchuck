// Which drawers and doors stand open as you move along the row, and when a
// named version another chat asked for is the one picked. Free of the page,
// so the tests can hold it.

import { openAfter, type Openable, type OpenNow, type ViewCommand } from "@woodchuck/core";

/** A named version another chat asked for, or "now" for the piece as it is, and what to open on it. */
export type WantedVersion = { version: string } & Pick<ViewCommand, "open" | "openParts">;

/** The one picked is the one asked for. The piece as it is also goes by the name of a version it's just the same as. */
export function isPicked(want: WantedVersion, picked: string | null, nowName: string | null): boolean {
  return picked !== null ? picked === want.version : want.version === "now" || want.version === nowName;
}

/**
 * What stands open on the piece you're on. Just moved to it, the same ones
 * open as on the last, or all of them when it has none of those. One it
 * doesn't have drops out. What was asked for comes first. It gives back the
 * same answer when nothing changes.
 */
export function openHere(items: readonly Openable[], opened: OpenNow | null, moved: boolean, want: WantedVersion | null): OpenNow | null {
  if (want?.open !== undefined) return openAfter(items, moved ? null : opened, want.open, want.openParts);
  if (!opened) return null;
  const kept = opened.ids.filter((id) => items.some((i) => i.id === id));
  if (!items.length) return null;
  // With every one shut, or the slider right back, they stay shut on the next too.
  if (moved && opened.amount > 0 && opened.ids.length) return openAfter(items, null, opened.amount, kept.length ? kept : undefined);
  return kept.length < opened.ids.length ? { ...opened, ids: kept } : opened;
}
