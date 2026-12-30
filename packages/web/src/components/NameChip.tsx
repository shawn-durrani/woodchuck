// One piece's name in a side by side bar. Click it to move to that piece.
// Click the one you're on, and its name turns into a box to type a new one.

import { useEffect, useRef, useState } from "react";

export function NameChip({
  name,
  on,
  shown = name,
  start = name,
  max,
  busy = false,
  title,
  onPick,
  onRename,
}: {
  name: string;
  on: boolean;
  /** What the button says, when that's more than the name. */
  shown?: string;
  /** What the box starts with. */
  start?: string;
  max: number;
  busy?: boolean;
  title: string;
  onPick: () => void;
  onRename: (to: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => {
    if (!on) setTyped(null);
  }, [on]);
  const at = useRef<HTMLElement | null>(null);
  // On a phone the names are one row to swipe, so the one you're on comes into view.
  useEffect(() => {
    const row = at.current?.parentElement;
    if (on && row && row.scrollWidth > row.clientWidth) row.scrollLeft += at.current!.getBoundingClientRect().left - row.getBoundingClientRect().left;
  }, [on, typed === null]);
  if (typed === null) {
    return (
      <button ref={(e) => void (at.current = e)} type="button" className={on ? "on" : ""} aria-pressed={on} disabled={busy} title={on ? "Click to name it" : title} onClick={() => (on ? setTyped(start) : onPick())}>
        {shown}
        {on && (
          <span className="name-pencil" aria-hidden="true">
            ✎
          </span>
        )}
      </button>
    );
  }
  const to = typed.trim();
  return (
    <form
      ref={(e) => void (at.current = e)}
      className="variation-name name-chip"
      onSubmit={(e) => {
        e.preventDefault();
        if (to && to !== start) onRename(to);
        setTyped(null);
      }}
    >
      <input
        autoFocus
        aria-label={`A name for ${name}`}
        placeholder="Name it"
        value={typed}
        maxLength={max}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          setTyped(null);
        }}
      />
      <button type="submit" disabled={busy || !to}>
        Save
      </button>
    </form>
  );
}
