const { withAndroidManifest } = require("expo/config-plugins");

const ACTIONS = ["android.media.action.IMAGE_CAPTURE", "android.media.action.VIDEO_CAPTURE"];

/** Lets the page open the camera app. Android hides other apps unless we say what we look for. */
module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const { manifest } = c.modResults;
    manifest.queries = manifest.queries ?? [];
    manifest.queries.push({
      intent: ACTIONS.map((name) => ({ action: [{ $: { "android:name": name } }] })),
    });
    return c;
  });
