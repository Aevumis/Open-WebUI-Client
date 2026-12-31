const { withEntitlementsPlist } = require("expo/config-plugins");

/**
 * expo-notifications always requests the push entitlement. We only show notifications created on
 * the device, and the entitlement would need a push-enabled provisioning profile.
 * Has to come first in app.json's plugins, because the last plugin's changes are applied first.
 */
module.exports = (config) =>
  withEntitlementsPlist(config, (c) => {
    delete c.modResults["aps-environment"];
    return c;
  });
