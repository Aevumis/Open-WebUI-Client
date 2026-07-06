/**
 * Per-key async mutex.
 *
 * Implemented as a promise chain: each acquirer waits on the previous holder's
 * release before it is considered to hold the lock. This guarantees FIFO,
 * mutually-exclusive access even when many callers contend for the same key.
 *
 * IMPORTANT: the lock is NOT re-entrant. Acquiring the same key again from
 * inside a critical section will deadlock (the nested acquire waits on the
 * outer holder, which is waiting on the nested call). Helpers that need to run
 * inside an already-held lock must be lock-free (see cleanupOutbox in outbox.ts).
 */

// Tail of the promise chain for each key. Resolves when the current holder releases.
const chains = new Map<string, Promise<void>>();

/**
 * Acquires an exclusive lock for a specific key.
 * @param key - The key to lock
 * @param timeoutMs - Max time to wait for the lock before rejecting. Pass <= 0 to wait indefinitely.
 * @returns Promise that resolves to an idempotent release function
 * @throws Error if the lock could not be acquired within timeoutMs
 */
export async function acquireLock(key: string, timeoutMs: number): Promise<() => void> {
  const previous = chains.get(key) ?? Promise.resolve();

  // `current` resolves when THIS holder releases; the next acquirer waits on it.
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });

  // Chain ourselves onto the tail so ordering is FIFO. The chained promise
  // settles once we release, which is what the next acquirer awaits.
  const chained = previous.then(() => current);
  chains.set(key, chained);

  // Prune the map once our slot settles and nobody queued behind us, so keys
  // for one-off hosts don't accumulate forever.
  chained.finally(() => {
    if (chains.get(key) === chained) chains.delete(key);
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      await Promise.race([
        previous,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Lock timeout for key: ${key}`)), timeoutMs);
        }),
      ]);
    } else {
      await previous;
    }
  } catch (err) {
    // We timed out waiting for our turn. Release our slot so the chain isn't
    // wedged for everyone queued behind us, then surface the timeout.
    release();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
  };
}

/**
 * Wraps a function with locking to ensure atomic operations.
 * @param key - The key to lock
 * @param timeoutMs - Timeout in milliseconds
 * @param fn - The async function to execute while holding the lock
 * @returns Promise that resolves with the function's result
 */
export async function withLock<T>(
  key: string,
  timeoutMs: number,
  fn: () => Promise<T>
): Promise<T> {
  const releaseLock = await acquireLock(key, timeoutMs);
  try {
    return await fn();
  } finally {
    releaseLock();
  }
}
