// A wait that a tab in the background keeps to. Chrome holds a hidden tab's
// timers back to once a second, and after a few minutes to once a minute,
// which is longer than another chat waits for a picture. Messages to
// yourself aren't held back, so a hidden tab counts the time with those.

/** Waits this many milliseconds, and lets everything else waiting have its turn. */
export function pause(ms: number, hidden = document.hidden): Promise<void> {
  if (!hidden) return new Promise((done) => setTimeout(done, ms));
  const end = performance.now() + ms;
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      if (performance.now() < end) return port2.postMessage(null);
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}
