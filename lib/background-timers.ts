import { requireOptionalNativeModule } from "expo";
import { AppRegistry } from "react-native";

const NAME = "with-timers";
const native = requireOptionalNativeModule<{
  startTask(name: string, timeoutMs: number): Promise<void>;
}>("BackgroundTimers");

let running: Promise<unknown> = Promise.resolve();
AppRegistry.registerHeadlessTask(NAME, () => async () => {
  await running.catch(() => {});
});

/**
 * Runs `work` with timers that also fire while the app isn't visible. Android stops them then, and
 * without them not even `fetch` returns. It keeps them for as long as a headless task is running.
 */
export async function withTimers<T>(work: () => Promise<T>, timeoutMs: number): Promise<T> {
  // Nothing before this may wait for a timer.
  let done = () => {};
  running = new Promise<void>((resolve) => (done = resolve));
  try {
    await native?.startTask(NAME, timeoutMs);
    return await work();
  } finally {
    done();
  }
}
