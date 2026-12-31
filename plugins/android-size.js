const {
  withAppBuildGradle,
  withGradleProperties,
  withSettingsGradle,
} = require("expo/config-plugins");

const PROPERTIES = {
  // The app shows no GIF or WebP images itself; the WebView has its own decoders.
  "expo.gif.enabled": "false",
  "expo.webp.enabled": "false",
  // Remove code and resources that nothing uses.
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
};

// One APK per processor type in reactNativeArchitectures, instead of all of them in one. Only for
// APKs (see eas.json): Google Play splits app bundles itself.
const GRADLE = `
android {
    buildTypes {
        release {
            proguardFile rootProject.file("../plugins/keep-rules.pro")
        }
    }
    splits {
        abi {
            enable System.getenv("APK_PER_ABI") == "1"
            reset()
            include(*findProperty("reactNativeArchitectures").split(","))
            universalApk false
        }
    }
}
`;

/** Keeps the Android app small. */
module.exports = (config) => {
  config = withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((p) => p.type !== "property" || !(p.key in PROPERTIES));
    for (const [key, value] of Object.entries(PROPERTIES)) {
      c.modResults.push({ type: "property", key, value });
    }
    return c;
  });
  return withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes("APK_PER_ABI")) c.modResults.contents += GRADLE;
    return c;
  });
};
