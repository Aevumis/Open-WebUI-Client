const { withAndroidManifest, AndroidConfig } = require("expo/config-plugins");

/** Allows http:// servers, which are common on home networks. Android blocks them by default. */
module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app.$["android:usesCleartextTraffic"] = "true";
    return c;
  });
