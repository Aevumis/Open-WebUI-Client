import { acquireLock, withLock } from "../mutex";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mutex", () => {
  it("serializes concurrent holders of the same key (mutual exclusion)", async () => {
    let active = 0;
    let maxActive = 0;
    const order: number[] = [];

    await Promise.all(
      [1, 2, 3].map((n) =>
        withLock("host", 5000, async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          order.push(n);
          await sleep(10);
          active--;
        })
      )
    );

    // Never more than one holder at a time, and FIFO order preserved.
    expect(maxActive).toBe(1);
    expect(order).toEqual([1, 2, 3]);
  });

  it("does not block different keys", async () => {
    let ran = false;
    const releaseA = await acquireLock("A", 5000);
    // Acquiring a different key must not wait on A.
    await withLock("B", 1000, async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    releaseA();
  });

  it("does NOT deadlock when the critical section calls a lock-free helper", async () => {
    // Mirrors the enqueue -> cleanupOutbox pattern: the inner work must not
    // re-acquire the same key. This resolves rather than hanging.
    let completed = false;
    await withLock("host", 2000, async () => {
      // lock-free inner work
      await sleep(1);
      completed = true;
    });
    expect(completed).toBe(true);
  });

  it("rejects a waiter that exceeds the timeout, then recovers", async () => {
    const release = await acquireLock("stuck", 5000); // held, not released yet

    await expect(acquireLock("stuck", 20)).rejects.toThrow(/Lock timeout for key: stuck/);

    // Releasing the holder lets a fresh acquire succeed (chain not wedged).
    release();
    const release2 = await acquireLock("stuck", 500);
    expect(typeof release2).toBe("function");
    release2();
  });

  it("release is idempotent", async () => {
    const release = await acquireLock("idem", 500);
    release();
    expect(() => release()).not.toThrow();

    // Lock is free again.
    let ran = false;
    await withLock("idem", 500, async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it("propagates and unlocks on errors thrown inside the critical section", async () => {
    await expect(
      withLock("errkey", 500, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    // Lock must have been released despite the throw.
    let ran = false;
    await withLock("errkey", 500, async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});
