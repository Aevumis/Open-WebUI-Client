package expo.modules.backgroundtimers

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** See lib/background-timers.ts. */
class BackgroundTimersModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackgroundTimers")

    /** Starts the headless task of this name. React Native runs timers until it has finished. */
    AsyncFunction("startTask") { name: String, timeoutMs: Double ->
      val context = appContext.reactContext as ReactApplicationContext
      HeadlessJsTaskContext.getInstance(context).startTask(
        HeadlessJsTaskConfig(name, Arguments.createMap(), timeoutMs.toLong(), true)
      )
    }.runOnQueue(Queues.MAIN)
  }
}
