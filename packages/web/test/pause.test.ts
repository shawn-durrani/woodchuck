import { afterEach, expect, it, vi } from "vitest";
import { pause } from "../src/pause.js";

afterEach(() => vi.useRealTimers());

it("waits its time in a hidden tab, where timers are held back", async () => {
  // No timer ever goes off here, as in a tab Chrome has slowed right down.
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const from = performance.now();
  await pause(40, true);
  expect(performance.now() - from).toBeGreaterThanOrEqual(40);
});

it("uses an ordinary timer in a tab you can see", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let over = false;
  void pause(40, false).then(() => (over = true));
  await vi.advanceTimersByTimeAsync(39);
  expect(over).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(over).toBe(true);
});
