// The space between pieces side by side, in the bar over the model. The
// pieces move as you drag, and letting go keeps the space with the design.

import { useEffect, useRef } from "react";
import { ROW_SPACING } from "@woodchuck/core";

export function SpacingSlider({ gap, chosen, onMove, onKeep }: { gap: number; /** You've set it, so there's a usual one to go back to. */ chosen: boolean; onMove: (mm: number) => void; onKeep: (mm: number | "usual") => void }) {
  const held = useRef(false);
  const moved = useRef<number | null>(null);
  const keys = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(onKeep);
  latest.current = onKeep;
  const keep = () => {
    clearTimeout(keys.current);
    if (moved.current !== null) latest.current(moved.current);
    moved.current = null;
  };
  // While the slider is held, the view waits to frame the row again until it's let go.
  const hold = (on: boolean) => {
    if (held.current !== on) document.body.classList.toggle("dragging", on);
    held.current = on;
    if (!on) keep();
  };
  useEffect(
    () => () => {
      // Put away part way through, the last one still counts.
      keep();
      if (held.current) document.body.classList.remove("dragging");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <label className="explode-slider">
      <span className="small muted">Space</span>
      <input
        type="range"
        min={ROW_SPACING.min}
        max={ROW_SPACING.max}
        step={10}
        value={gap}
        aria-label="Space between them"
        aria-valuetext={gap ? `${gap} mm` : "Touching"}
        onPointerDown={() => hold(true)}
        onPointerUp={() => hold(false)}
        onPointerCancel={() => hold(false)}
        onBlur={() => hold(false)}
        onChange={(e) => {
          moved.current = Number(e.target.value);
          onMove(moved.current);
          // The arrow keys have no letting go, so it's kept once they rest.
          clearTimeout(keys.current);
          if (!held.current) keys.current = setTimeout(keep, 400);
        }}
      />
      <span className="small spacing-size">{gap ? `${gap} mm` : "Touching"}</span>
      {/* It keeps its place while there's nothing to go back to, so the slider's length never changes under your finger. */}
      <button type="button" className="link small" style={{ visibility: chosen ? "visible" : "hidden" }} title="Go back to a space that suits their size" onClick={() => onKeep("usual")}>
        Usual
      </button>
    </label>
  );
}
