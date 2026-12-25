/**
 * Error of a wait for a sub-agent that ended because the waiting call was stopped. The person can
 * see it in the notes of the finished task.
 */
export const WAIT_STOPPED = "Stopped waiting for the sub-agent, which was left running";

/** Sleeps between two looks at a sub-agent. An abort of the waiting call ends it at once. */
export function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    signal?.addEventListener("abort", wake, { once: true });
  });
}

/** Only the wait was stopped (Wrap up): the sub-agent did not fail and is left as it is. */
export function stoppedWaitResult(handle: string) {
  return {
    success: false,
    status: "cancelled",
    message: `Stopped waiting for agent ${handle}. The agent itself was not stopped and may still be running.`,
    error: WAIT_STOPPED,
  };
}
