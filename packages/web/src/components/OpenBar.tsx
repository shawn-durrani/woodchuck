// The bar over the 3D view while Open is on. It lists every drawer and door
// by name, and a click opens or closes one while the rest stay as they are.
// The slider says how far the open ones are out. Something behind a door
// opens the door too, and the bar says so.

import { useRef } from "react";

export interface OpenBarItem {
  id: string;
  label: string;
  open: boolean;
  /** What has to open first, by name. */
  needs: string[];
}

const join = (xs: string[], word: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs.at(-1)}`);

/** What opening some of them opens too, in plain words, with one line for all that wait on the same doors. */
export function needsWords(items: readonly Pick<OpenBarItem, "label" | "needs">[]): string[] {
  const by = new Map<string, string[]>();
  for (const i of items) {
    if (!i.needs.length) continue;
    const first = join(i.needs, "and");
    by.set(first, [...(by.get(first) ?? []), i.label]);
  }
  return [...by].map(([first, labels]) => `Opening ${join(labels, "or")} opens ${first} too.`);
}

export function OpenBar({
  of = null,
  items,
  amount,
  onToggle,
  onAmount,
  onClose,
}: {
  /** Which piece they belong to, when several stand side by side. */
  of?: string | null;
  items: OpenBarItem[];
  amount: number;
  onToggle: (id: string) => void;
  onAmount: (amount: number) => void;
  onClose: () => void;
}) {
  // While the slider is held, the view waits to frame the piece again until it's let go.
  const held = useRef(false);
  const hold = (on: boolean) => {
    if (held.current === on) return;
    held.current = on;
    document.body.classList.toggle("dragging", on);
  };
  const none = items.every((i) => !i.open);
  return (
    <div className="explode-bar open-bar" role="group" aria-label="Drawers and doors">
      <div className="explode-head">
        <span className="small open-title">
          <strong>Open{of ? `: ${of}` : ""}</strong> <span className="muted">{items.length > 1 ? "Click one to open or close it." : ""}</span>
        </span>
        <button className="link explode-close" title="Close everything (O)" aria-label="Close everything" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="open-items">
        {items.map((i) => (
          <button key={i.id} type="button" className={i.open ? "on" : ""} aria-pressed={i.open} title={needsWords(i.open ? [] : [i])[0] ?? `${i.open ? "Close" : "Open"} it. The rest stay as they are.`} onClick={() => onToggle(i.id)}>
            {i.label}
          </button>
        ))}
      </div>
      <label className="explode-slider">
        <span className="small muted">Closed</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={amount}
          disabled={none}
          aria-label="How far open"
          onPointerDown={() => hold(true)}
          onPointerUp={() => hold(false)}
          onPointerCancel={() => hold(false)}
          onBlur={() => hold(false)}
          onChange={(e) => onAmount(Number(e.target.value))}
        />
        <span className="small muted">Open</span>
      </label>
      {needsWords(items).map((said) => (
        <div key={said} className="small muted">
          {said}
        </div>
      ))}
    </div>
  );
}
