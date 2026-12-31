// Bundles page/install.ts into lib/generated/page-script.ts, as a string the WebView can inject.
// Usage: npm run build:page          (write)
//        npm run build:page -- --check (fail if the committed file is out of date)
const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const outFile = path.join(root, "lib/generated/page-script.ts");

const { outputFiles } = esbuild.buildSync({
  stdin: {
    contents: `import { install } from "./install"; return_(install);`,
    resolveDir: path.join(root, "page"),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  target: "es2019",
  minifySyntax: true,
  minifyWhitespace: true,
  charset: "ascii",
});
const code = outputFiles[0].text.trim().replace(/return_\(install\);?$/, "return install;");
if (!code.endsWith("return install;")) throw new Error("Unexpected bundle shape");

const output = `// Generated from page/install.ts by "npm run build:page". Do not edit.
/* eslint-disable */
// prettier-ignore
export const PAGE_SCRIPT: string = ${JSON.stringify(`(function(){${code}})()`)};
`;

if (process.argv.includes("--check")) {
  const current = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
  if (current !== output) {
    console.error('lib/generated/page-script.ts is out of date. Run "npm run build:page".');
    process.exit(1);
  }
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, output);
}
