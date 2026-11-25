import { defineConfig } from "tsup";
import pkg from "./package.json" with { type: "json" };

const define = { __SDK_VERSION__: JSON.stringify(pkg.version) };

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: true,
    target: "es2020",
    define,
  },
  {
    entry: { feedbackos: "src/script-tag.ts" },
    format: ["iife"],
    globalName: "FeedbackOS",
    outExtension: () => ({ js: ".iife.js" }),
    minify: true,
    sourcemap: true,
    target: "es2020",
    define,
  },
]);
