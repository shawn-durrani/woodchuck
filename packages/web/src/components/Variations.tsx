// Colour variations of the piece: the list in the Finish tab, where you
// add, name and delete them, and the bar over the model while they stand
// side by side. Both pick the one you're colouring.

import { useEffect, useState } from "react";
import { MAX_VARIATIONS, MAX_VARIATION_NAME } from "@woodchuck/core";

export interface VariationActions {
  /** A change to them is on its way, so a second click can't act on the next one along. */
  busy: boolean;
  onPick: (name: string) => void;
  onAdd: () => void;
}

function Chips({ names, on, busy, onPick, onAdd }: { names: string[]; on: string | null } & VariationActions) {
  return (
    <div className="open-items" role="group" aria-label="Colour variations">
      {names.map((n) => (
        <button key={n} type="button" className={n === on ? "on" : ""} aria-pressed={n === on} disabled={busy} title={n === on ? "The one you're colouring" : `Colour ${n}`} onClick={() => n !== on && onPick(n)}>
          {n}
        </button>
      ))}
      <button type="button" disabled={busy || names.length >= MAX_VARIATIONS} title={names.length >= MAX_VARIATIONS ? `A design holds up to ${MAX_VARIATIONS}` : "Copy the one you're on, to try other colours"} onClick={onAdd}>
        + Copy
      </button>
    </div>
  );
}

/** The Finish tab's list. With none yet, it offers the first copy. */
export function VariationList({
  names,
  on,
  comparing,
  cantCompare,
  onRename,
  onDelete,
  onCompare,
  ...a
}: {
  names: string[];
  on: string | null;
  comparing: boolean;
  /** Why they can't stand side by side now, or null when they can. */
  cantCompare: string | null;
  onRename: (from: string, to: string) => void;
  onDelete: (name: string) => void;
  onCompare: () => void;
} & VariationActions) {
  const [naming, setNaming] = useState<string | null>(null);
  useEffect(() => setNaming(null), [on]);
  const save = () => {
    const to = naming?.trim();
    if (on && to && to !== on) onRename(on, to);
    setNaming(null);
  };
  return (
    <section className="variations" data-place="variations">
      <h4 className="first">Colour variations</h4>
      {!on ? (
        <p className="small muted">
          Try other colours on a copy, side by side.{" "}
          <button className="link" disabled={a.busy} onClick={a.onAdd}>
            Add a copy
          </button>
        </p>
      ) : (
        <>
          <Chips names={names} on={on} {...a} />
          <p className="small muted">A change of size or shape shows on them all. Colours go on the one you're on.</p>
          {naming === null ? (
            <div className="variation-links small">
              <button className="link" title={cantCompare ?? "Stand them in a row in the 3D view"} disabled={cantCompare !== null} aria-pressed={comparing} onClick={onCompare}>
                {comparing ? "Show one" : "Show side by side"}
              </button>
              <button className="link" disabled={a.busy} onClick={() => setNaming(on)}>
                Rename
              </button>
              <button className="link" disabled={a.busy} title={`Delete ${on}. Undo brings it back`} onClick={() => onDelete(on)}>
                Delete
              </button>
            </div>
          ) : (
            <form
              className="variation-name"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <input autoFocus aria-label="The variation's name" value={naming} maxLength={MAX_VARIATION_NAME} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setNaming(null))} />
              <button type="submit">Save</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

/** The bar over the model while they stand side by side. */
export function CompareBar({ onClose, ...a }: { names: string[]; on: string | null; onClose: () => void } & VariationActions) {
  return (
    <div className="explode-bar open-bar" role="group" aria-label="Compare">
      <div className="explode-head">
        <span className="small open-title">
          <strong>Side by side</strong> <span className="muted">Click one to colour it.</span>
        </span>
        <button className="link explode-close" title="Show just the one you're on" aria-label="Show just the one you're on" onClick={onClose}>
          ×
        </button>
      </div>
      <Chips {...a} />
    </div>
  );
}
