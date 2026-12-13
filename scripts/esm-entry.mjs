// Finishes the build: marks dist/cjs as CommonJS (the package is "type": "module"), then writes
// dist/esm/index.js, the ES module entry, as a thin wrapper over the CommonJS build. Both entries
// then load one copy of the SDK, so `instanceof APIError` holds in an app that imports it in one
// place and requires it in another (Node's documented dual-package approach). The wrapper's
// exports are read from the CommonJS build itself, so the two can't drift apart.
//
//   node scripts/esm-entry.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const commonjs = join(root, "dist", "cjs");
const esm = join(root, "dist", "esm");

writeFileSync(join(commonjs, "package.json"), `${JSON.stringify({ type: "commonjs" })}\n`);

const sdk = createRequire(import.meta.url)(join(commonjs, "index.js"));
const names = Object.keys(sdk).sort();
const unfit = names.filter((name) => !IDENTIFIER.test(name) || name === "default");
if (names.length === 0 || unfit.length > 0) {
  throw new Error(`The CommonJS build's exports can't be written as ES module exports: ${JSON.stringify(unfit)}`);
}

mkdirSync(esm, { recursive: true });
writeFileSync(
  join(esm, "index.js"),
  [
    "// The ES module entry: the CommonJS build's exports, so `import` and `require` share one copy",
    "// of the SDK. Written by scripts/esm-entry.mjs. A namespace import, because the CommonJS build",
    "// sets __esModule: a tool that honours it (Babel, SWC, TypeScript's esModuleInterop, Parcel)",
    "// gives the module itself and no default, while Node and Bun give module.exports as the default.",
    'import * as commonjs from "../cjs/index.js";',
    "",
    "const sdk = commonjs.default ?? commonjs;",
    "",
    ...names.map((name) => `export const ${name} = sdk.${name};`),
    "",
  ].join("\n")
);
writeFileSync(join(esm, "index.d.ts"), ['// The ES module entry\'s types: the CommonJS build\'s. Written by scripts/esm-entry.mjs.', 'export * from "../cjs/index.js";', ""].join("\n"));
