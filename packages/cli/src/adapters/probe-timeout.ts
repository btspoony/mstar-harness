type AbortablePromise<T> = Promise<T> & { abort?: () => void };

/** Independently cut off a probe runner that ignores its timeout hint. */
export function withProbeAbort<T>(pending: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abortable = pending as AbortablePromise<T>;
  const timeout = Promise.withResolvers<never>();
  timer = setTimeout(() => {
    let cause: unknown;
    try {
      abortable.abort?.();
    } catch (error) {
      cause = error;
    }
    const failure = Object.assign(new Error(`Probe timed out after ${timeoutMs}ms`), { code: "ETIMEDOUT", cause });
    timeout.reject(failure);
  }, timeoutMs);
  // The losing branch must never surface as an unhandled rejection.
  // see docs/knowledge/tooling-decisions/opencode-v2-host-presence-and-generation.md
  timeout.promise.catch(() => {});
  return Promise.race([pending, timeout.promise]).finally(() => clearTimeout(timer));
}
