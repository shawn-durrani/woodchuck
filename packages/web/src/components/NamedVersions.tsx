// Named versions: the list in the History tab, where you name one, rename
// it or take its name off, and the bar over the model while they stand
// beside the piece as it is.

import { useState } from "react";
import { post, type ServerState } from "../api";
import type { RowEntry } from "../row";

const NAME_LENGTH = 40;
const WAIT = "Claude is working. Wait or stop it first.";
const day = (at: string) => new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });

/** A box to type a name in. */
export function NameForm({ start = "", label, onSave, onCancel }: { start?: string; label: string; onSave: (name: string) => void; onCancel?: () => void }) {
  const [name, setName] = useState(start);
  return (
    <form
      className="variation-name"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <input
        autoFocus={!!onCancel}
        aria-label={label}
        placeholder={label}
        value={name}
        maxLength={NAME_LENGTH}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !onCancel) return;
          e.stopPropagation();
          onCancel();
        }}
      />
      <button type="submit" disabled={!name.trim()}>
        Save
      </button>
    </form>
  );
}

/** Goes back to a version, once you've said yes. Returns what went wrong, if anything did. */
export async function restoreVersion(sha: string, called: string): Promise<string | null> {
  if (!confirm(`Go back to ${called}? It's a change you can undo.`)) return null;
  const r = await post("/api/versions/restore", { sha });
  return r.ok ? null : (r.error ?? "Couldn't restore");
}

/** The History tab's list of named versions. */
export function NamedVersionList({ state, comparing, cantCompare, onCompare }: { state: ServerState; comparing: boolean; cantCompare: string | null; onCompare: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saves, setSaves] = useState(0);
  const named = state.milestones;
  const now = named.find((m) => m.sha === state.milestone_now);
  const ask = async (body: Record<string, unknown>) => {
    const r = await post("/api/milestones", body);
    setError(r.ok ? null : (r.error ?? "That didn't work"));
    if (r.ok) {
      setRenaming(null);
      setSaves((n) => n + 1);
    }
  };
  return (
    <section className="named-versions" data-place="named-versions">
      <h4 className="first">Named versions</h4>
      <p className="muted small">Name the piece as it is now, to compare it with what it becomes. A named version never changes.</p>
      {state.versions.length > 0 && !now && !state.busy && <NameForm key={saves} label="Name it as it is now" onSave={(name) => void ask({ action: "name", name })} />}
      {named.length > 0 && (
        <ol className="versions">
          {named.map((m) => (
            <li key={m.sha} className="version">
              {renaming === m.sha ? (
                <NameForm start={m.name} label="The version's name" onSave={(to) => void ask({ action: "rename", name: m.name, to })} onCancel={() => setRenaming(null)} />
              ) : (
                <div>
                  <strong>{m.name}</strong>
                  {m === now && <span className="badge">now</span>}
                </div>
              )}
              <div className="row">
                <span className="muted small">{day(m.at)}</span>
                <span>
                  <button className="link" onClick={() => setRenaming(m.sha)}>
                    Rename
                  </button>
                  <button className="link" title="Takes the name off. The version stays in the list below" onClick={() => void ask({ action: "remove", name: m.name })}>
                    Remove name
                  </button>
                  {m !== now && (
                    <button className="link" disabled={state.busy} title={state.busy ? WAIT : undefined} onClick={async () => setError(await restoreVersion(m.sha, `"${m.name}"`))}>
                      Restore
                    </button>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      {named.length > 0 && (
        <button className="link" disabled={cantCompare !== null} title={cantCompare ?? "Stand them in a row in the 3D view"} aria-pressed={comparing} onClick={onCompare}>
          {comparing ? "Show just the piece as it is" : "Show side by side"}
        </button>
      )}
      {error && <div className="form-error">{error}</div>}
    </section>
  );
}

/** The bar over the model while the named versions stand beside the piece. */
export function VersionBar({
  entries,
  on,
  chosen,
  loading,
  failed,
  busy,
  onChoose,
  onError,
  onClose,
}: {
  entries: readonly RowEntry[];
  /** The piece as it is, by key. */
  on: string;
  /** The version you clicked, by key. */
  chosen: string | null;
  loading: boolean;
  failed: number;
  busy: boolean;
  onChoose: (key: string) => void;
  onError: (error: string) => void;
  onClose: () => void;
}) {
  const note = failed
    ? `Couldn't get ${failed} of them. Close this and show them again to retry.`
    : loading
      ? "Getting them."
      : entries.length < 2
        ? "Just this one so far. Change the piece, and the two stand side by side."
        : null;
  const picked = entries.find((e) => e.key === chosen && e.key !== on);
  return (
    <div className="explode-bar open-bar" role="group" aria-label="Named versions side by side">
      <div className="explode-head">
        <span className="small open-title">
          <strong>Versions</strong> {!note && <span className="muted">Click one to go back to it.</span>}
        </span>
        <button className="link explode-close" title="Show just the piece as it is" aria-label="Show just the piece as it is" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="open-items" role="group" aria-label="Versions">
        {picked && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            title={busy ? WAIT : "Makes the piece as it was then. It's a change you can undo"}
            onClick={async () => {
              const wrong = await restoreVersion(picked.key, `"${picked.name}"`);
              if (wrong) onError(wrong);
            }}
          >
            Go back to {picked.name}
          </button>
        )}
        {entries.map((e) => (
          <button key={e.key} type="button" className={e.key === (picked?.key ?? on) ? "on" : ""} aria-pressed={e.key === (picked?.key ?? on)} title={e.key === on ? "The piece as it is" : undefined} onClick={() => onChoose(e.key)}>
            {e.parts.length ? e.name : `${e.name} (empty)`}
          </button>
        ))}
        {note && <span className="small muted version-note">{note}</span>}
      </div>
    </div>
  );
}
