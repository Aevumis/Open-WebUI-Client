// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const prettierPlugin = require("eslint-plugin-prettier");
const prettierConfig = require("eslint-config-prettier");

module.exports = defineConfig([
  expoConfig,
  {
    plugins: {
      prettier: prettierPlugin,
    },
    rules: {
      "prettier/prettier": "error",
    },
  },
  prettierConfig,
  {
    files: ["jest-setup.js", "__mocks__/**"],
    languageOptions: { globals: { jest: "readonly" } },
  },
  {
    files: ["scripts/**/*.js", "contract/**/*.js"],
    languageOptions: { globals: { __dirname: "readonly" } },
  },
  {
    ignores: ["dist/*", "app-example/*", "lib/generated/*", "contract/.build/*", "expo-env.d.ts"],
  },
]);
