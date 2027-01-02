// The Print window: tick the cutting plan, the part drawings, the lists, the
// assembly sheets or the lot, choose the paper and the notes, and open one PDF. The Share
// menu, the Make tab, the 2D views, the cut layout and a view command from
// outside all open this one window.

import { useEffect, useRef } from "react";
import { DRAWING_PARTS, type DrawingPart } from "@woodchuck/core";
import { savedNote } from "../signals";
import type { Paper } from "../toolbar";

export const PRINT_CHOICES: { id: DrawingPart; label: string; about: string }[] = [
  { id: "plan", label: "Cutting plan", about: "Every board and sheet to cut, with each part placed on it." },
  { id: "parts", label: "Part drawings", about: "Plans of the whole piece, then a sheet for each part." },
  { id: "lists", label: "Cut, drilling and hardware lists", about: "What to cut, where to drill and what to buy." },
  { id: "assembly", label: "Assembly and slides", about: "What to cut and drill before you glue, the piece pulled apart, the order to put it together, and where the drawer slides go." },
];

const NOTHING_YET = "Nothing to draw yet. Ask Claude to build something first.";
const NOTHING_TICKED = "Tick something to print.";

/** Where a PDF of the ticked parts opens from. Notes are only for the part drawings. */
export function drawingsUrl(paper: Paper, notes = false, only: readonly DrawingPart[] = DRAWING_PARTS): string {
  const ticked = DRAWING_PARTS.filter((p) => only.includes(p));
  const some = ticked.length < DRAWING_PARTS.length;
  return `/api/drawings.pdf?paper=${paper}${notes && ticked.includes("parts") ? "&notes=1" : ""}${some ? `&only=${ticked.join(",")}` : ""}`;
}

/** The button that opens the window, on the Make tab and over the 2D views. */
export function PrintButton({ empty, onPrint }: { empty: boolean; onPrint: () => void }) {
  return (
    <button type="button" className="primary print-button" disabled={empty} title={empty ? NOTHING_YET : "Print the cutting plan, part drawings, lists or assembly sheets"} onClick={onPrint}>
      Print…
    </button>
  );
}

export interface PrintWindowProps {
  slug: string;
  ticked: readonly DrawingPart[];
  onTicked: (ticked: DrawingPart[]) => void;
  paper: Paper;
  onPaper: (p: Paper) => void;
  notes: boolean;
  onNotes: (on: boolean) => void;
  /** The design has no parts yet. */
  empty: boolean;
  onSaved: (text: string) => void;
  onClose: () => void;
}

export function PrintWindow({ slug, ticked, onTicked, paper, onPaper, notes, onNotes, empty, onSaved, onClose }: PrintWindowProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // A modal dialog keeps the focus inside and the app behind it still.
  useEffect(() => {
    const el = ref.current!;
    const back = document.activeElement as HTMLElement | null;
    el.showModal();
    // The window itself, not a tick, so a space typed as another chat opens it changes nothing.
    el.focus();
    return () => {
      el.close();
      // A menu item that opened it has gone with its menu, so Share takes the focus.
      const to = back?.isConnected && back !== document.body ? back : document.querySelector<HTMLElement>('[data-control="share"]');
      to?.focus();
    };
  }, []);
  const why = empty ? NOTHING_YET : ticked.length ? null : NOTHING_TICKED;
  const drawings = ticked.includes("parts");
  const notesWhy = drawings ? null : "Notes go on the part drawings.";
  const notesAbout = "Adds numbered notes on each cut: where it starts, where it ends and what it fits.";
  return (
    <dialog
      ref={ref}
      className="print-window"
      tabIndex={-1}
      aria-labelledby="print-heading"
      // The app's shortcuts wait while it's open.
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      // A click on the dimmed page behind lands on the dialog itself.
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="print-body">
        <div className="print-head">
          <h2 id="print-heading">Print</h2>
          <button type="button" className="link" title="Close (Esc)" onClick={onClose}>
            Close
          </button>
        </div>
        <fieldset className="print-choices" aria-label="What to print">
          {PRINT_CHOICES.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                name={c.id}
                checked={ticked.includes(c.id)}
                onChange={(e) => onTicked(DRAWING_PARTS.filter((p) => (p === c.id ? e.target.checked : ticked.includes(p))))}
              />
              <span>
                <strong>{c.label}</strong>
                <span className="small muted">{c.about}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="print-options">
          <label>
            Paper
            <select value={paper} onChange={(e) => onPaper(e.target.value as Paper)}>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
            </select>
          </label>
          <label title={notesWhy ?? "Cut widths and depths print either way. Left off, the sheet has more room for its details."}>
            <input type="checkbox" name="notes" checked={notes} disabled={!drawings} onChange={(e) => onNotes(e.target.checked)} />
            With notes
          </label>
          <span className="small muted">{notesWhy ?? notesAbout}</span>
        </div>
        <p className="small muted">Print at 100%, actual size, not fit to page.</p>
        <div className="print-actions">
          {why ? (
            <button type="button" className="primary" disabled title={why}>
              Open PDF
            </button>
          ) : (
            <a className="button primary-link" href={drawingsUrl(paper, notes, ticked)} target="_blank" rel="noreferrer noopener" title="Opens in a new tab, ready to print">
              Open PDF
            </a>
          )}
          {!empty && (
            <a className="print-csv" href="/api/cutlist.csv" title="The cut list as a spreadsheet" onClick={() => onSaved(savedNote("the cut list", `${slug}-cut-list.csv`))}>
              Download the cut list spreadsheet
            </a>
          )}
        </div>
        {why && (
          <p className="small print-why" role="status">
            {why}
          </p>
        )}
      </div>
    </dialog>
  );
}
