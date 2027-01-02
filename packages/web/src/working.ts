// What Claude is doing now and how long this turn has taken, as the server
// says it. Kept free of React so the tests can hold it.

/** What the server sends while a turn runs. */
export interface WorkingNow {
  /** The message that started the turn. */
  job: string;
  /** What Claude is doing, to follow "Claude is", such as "writing the design". */
  stage: string;
  /** The same, with how far it's got: "writing the design, 6 parts so far". */
  line: string;
  /** How long the turn had taken when this was sent. */
  elapsed_ms: number;
}

/** The same, with the turn's start on this window's own clock. */
export interface Working extends WorkingNow {
  since: number;
  /** How far the time of day was from the page's own steady clock. It moves only when the time of day jumps. */
  offset: number;
}

/** How far the time of day can move against the page's steady clock before it counts as a jump, in ms. */
const JUMP_MS = 5000;

/**
 * Sets the turn's start on this window's clock, which can differ from the
 * computer's. Within a turn the earliest start stands, so a message that was
 * slow to arrive never sets the time back. When this window's clock has
 * jumped, such as after a time change, the turn's start is taken afresh.
 */
export function anchored(was: Working | null | undefined, now: WorkingNow | null | undefined, at: number, steady: number): Working | null {
  if (!now) return null;
  const since = at - now.elapsed_ms;
  const offset = at - steady;
  const same = was?.job === now.job && Math.abs(was.offset - offset) <= JUMP_MS;
  return { ...now, since: same ? Math.min(was.since, since) : since, offset };
}

/** The time so far in whole seconds, such as "8 s" or "1 min 12 s". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
