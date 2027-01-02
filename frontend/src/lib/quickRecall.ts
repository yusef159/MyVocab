export const QUICK_RECALL_SECONDS = [2, 3, 5] as const;
export type QuickRecallSeconds = typeof QUICK_RECALL_SECONDS[number];
export const DEFAULT_QUICK_RECALL_SECONDS = 3;

export function createQuickRecallWindow(now = () => performance.now()) {
  let startedAt: number | undefined;
  let limitMs = 0;
  let expiration: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    clearTimeout(expiration);
    expiration = undefined;
    startedAt = undefined;
  };

  return {
    start(seconds: QuickRecallSeconds) {
      stop();
      startedAt = now();
      limitMs = seconds * 1000;
      // Include the cutoff itself. The timestamp check also handles delayed timers.
      expiration = setTimeout(stop, limitMs + 1);
    },
    stop,
    finish(): number | undefined {
      const elapsedMs = startedAt === undefined ? undefined : now() - startedAt;
      stop();
      return elapsedMs !== undefined && elapsedMs <= limitMs ? elapsedMs : undefined;
    },
  };
}
