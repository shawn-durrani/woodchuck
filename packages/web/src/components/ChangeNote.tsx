// What your last changes did to the design's problems: what they broke, made
// worse, changed and fixed. The app works the words out, so another chat gets
// the same ones. It has a strip of its own over the model, so it covers no
// control.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { gotWorse } from "@woodchuck/core";
import type { EffectNote } from "../api";

/** How long the buttons rest after a step, in ms, so a double click takes one step and its second click lands nowhere. */
export const REST_MS = 500;
/** How long the words hold still before they're read out, in ms. */
const SAY_MS = 1000;

/** Whether a note put away stays away: nothing is new since, and nothing got worse. */
export function staysAway(closed: EffectNote | null, now: EffectNote): boolean {
  return (
    closed?.n === now.n &&
    now.problems.every((p) => p.kind === "fixed" || closed.problems.some((c) => c.kind === p.kind && c.code === p.code && c.of === p.of && c.parts.join() === p.parts.join() && !gotWorse(c, p)))
  );
}

/** Moves the keyboard to the toolbar's Undo, or what's next to it while Undo has nothing to do, unless it's somewhere else by now. */
const toToolbar = () => document.activeElement === document.body && document.querySelector<HTMLElement>(":is(.undo-button, .redo-button, .topbar .status):not(:disabled)")?.focus({ preventScroll: true });

/** A button that hands the keyboard to the toolbar if it goes while it has it. After a click or a tap it doesn't, so a key pressed next can't undo more. Resting, it keeps the keyboard and does nothing. */
function NoteButton({ resting, onClick, children, ...more }: { resting: boolean; onClick: () => void; children: ReactNode; className?: string; title?: string; "aria-label"?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const held = useRef(false);
  useLayoutEffect(() => {
    const button = ref.current;
    return () => {
      if (!button?.matches(":focus-visible")) return;
      const move = () => setTimeout(toToolbar, 60);
      // A key still down repeats, and would press the toolbar's Undo as well.
      if (held.current) window.addEventListener("keyup", move, { once: true });
      else move();
    };
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      className="link"
      {...more}
      aria-disabled={resting || undefined}
      onKeyDown={(e) => {
        held.current = true;
        // A held key presses once.
        if (e.repeat && e.key === "Enter") e.preventDefault();
      }}
      onKeyUp={() => (held.current = false)}
      onBlur={() => (held.current = false)}
      onClick={() => !resting && onClick()}
    >
      {children}
    </button>
  );
}

/** resting holds every button just after a step, and canStep is false while Claude works too. */
export function ChangeNote({ note, canShow, canStep, resting, onShow, onStep, onClose }: { note: EffectNote; canShow: boolean; canStep: boolean; resting: boolean; onShow: () => void; onStep: () => void; onClose: () => void }) {
  return (
    <div className="change-note">
      <div className="change-note-words">
        {note.lines.map((l) => (
          <div key={l.kind} className={l.kind === "broke" || l.kind === "worse" ? "bad-text" : undefined} title={l.words}>
            <b>{l.label}:</b> {l.words}
          </div>
        ))}
      </div>
      <div className="change-note-actions">
        {canShow && (
          <NoteButton title="Pick these parts and bring them into view" resting={resting} onClick={onShow}>
            Show me
          </NoteButton>
        )}
        {(note.undo !== null || note.redo !== null) && (
          <NoteButton resting={resting || !canStep} onClick={onStep}>
            {note.undo !== null ? "Undo" : "Redo"}
          </NoteButton>
        )}
        <NoteButton className="link change-note-close" aria-label="Dismiss" title="Dismiss" resting={resting} onClick={onClose}>
          ×
        </NoteButton>
      </div>
    </div>
  );
}

/** The note's words for a screen reader. The box is always in the page, and fills once the words hold still, so a run of changes is read out once. */
export function NoteSaid({ note }: { note: EffectNote | null }) {
  const words = note?.lines.map((l) => `${l.label}: ${l.words}`).join(" ") ?? "";
  const [said, setSaid] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSaid(words), SAY_MS);
    return () => clearTimeout(t);
  }, [words]);
  return (
    <div className="only-read-out" role="status">
      {said}
    </div>
  );
}
