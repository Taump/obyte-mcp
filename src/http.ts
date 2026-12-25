/**
 * Runs `run` with an AbortSignal that fires after `timeoutMs`. The timer covers
 * exactly the work done inside `run`, so callers choose whether reading the
 * response body is part of the deadline by doing it inside or outside.
 *
 * On timeout the rejection is whatever `run` throws for an aborted signal;
 * with fetch that is an AbortError, which `isAbortError` recognises.
 */
export async function withTimeout<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
