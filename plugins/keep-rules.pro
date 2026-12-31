# Classes that are only looked up by name, which code shrinking can't see.

# Starts the app's JavaScript for background tasks. Named in expo-modules-core's manifest.
-keep class expo.modules.adapters.react.apploader.RNHeadlessAppLoader { *; }

# The system stores these names between runs, so they also have to survive updates of the app.
-keep class expo.modules.taskManager.** { *; }
-keep class expo.modules.backgroundtask.** { *; }
-keep class expo.modules.notifications.** { *; }
