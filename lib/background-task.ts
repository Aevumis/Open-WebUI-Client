import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { AppState } from "react-native";
import { runInBackground } from "./background";
import { withTimers } from "./background-timers";
import { BACKGROUND_INTERVAL_MINUTES, BACKGROUND_TASK_LIMIT_MS } from "./constants";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";

const TASK = "sync-and-send";

TaskManager.defineTask(TASK, async () => {
  try {
    // With the app open, the engine of the open server is already doing this.
    if (AppState.currentState !== "active") {
      await withTimers(runInBackground, BACKGROUND_TASK_LIMIT_MS);
    }
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (e) {
    logWarn("background", "task failed", { error: getErrorMessage(e) });
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** The system decides when it actually runs; the interval is only a minimum. */
export async function registerBackgroundTask(): Promise<void> {
  try {
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: BACKGROUND_INTERVAL_MINUTES });
  } catch (e) {
    // For example when background activity is turned off for the app.
    logWarn("background", "not registered", { error: getErrorMessage(e) });
  }
}
