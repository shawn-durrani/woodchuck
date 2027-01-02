// What Claude is doing now, with the turn's time: a line at the foot of the
// chat, a note on the 3D view while there's nothing there to see, and words
// for a screen reader. Only the clock itself redraws each second.

import { useEffect, useState } from "react";
import { clock, type Working } from "../working";

function TurnClock({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return <span className="turn-clock">{clock(now - since)}</span>;
}

/** The chat's line, which stays one line long however much Claude is looking up. With nothing known, such as offline, there's no clock. */
export function WorkingLine({ working }: { working: Working | null | undefined }) {
  if (!working) return <div className="working">Claude is working…</div>;
  return (
    <div className="working">
      <span className="working-words" title={`Claude is ${working.line}`}>
        Claude is {working.line}
      </span>{" "}
      · <TurnClock since={working.since} />
    </div>
  );
}

/** The note on an empty 3D view. The chat and WorkingSaid have the same words, so a screen reader skips it. */
export function EmptyViewNote({ working }: { working: Working | null | undefined }) {
  return (
    <div className="empty-view-note" aria-hidden="true">
      <div>
        <span className="follow-dot" />
        <span className="working-words">{working ? `Claude is ${working.line}` : "Claude is working…"}</span>
        {working && <TurnClock since={working.since} />}
      </div>
    </div>
  );
}

/** How long Claude has to stay on something before a screen reader hears of it, in ms. */
const SAY_AFTER_MS = 1000;

/** Says each new thing Claude does, politely, without the time or the count, and skips ones over in a moment. */
export function WorkingSaid({ stage }: { stage: string | null }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!stage) return setSaid("");
    const t = setTimeout(() => setSaid(`Claude is ${stage}`), SAY_AFTER_MS);
    return () => clearTimeout(t);
  }, [stage]);
  return (
    <div className="working-said" role="status">
      {said}
    </div>
  );
}
