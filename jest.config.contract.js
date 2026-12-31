// Run through scripts/contract-test.sh, which starts the server.
module.exports = {
  ...require("./jest.config"),
  testMatch: ["<rootDir>/contract/open-webui.contract.ts"],
  testTimeout: 60000,
};
