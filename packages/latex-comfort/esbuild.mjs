import { build } from "esbuild";

await Promise.all([
  build({
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["vscode"],
    sourcemap: true,
    logLevel: "info",
  }),
  build({
    entryPoints: ["src/features/papers/webview/main.ts"],
    outfile: "dist/papers-webview.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    sourcemap: true,
    logLevel: "info",
  }),
  build({
    entryPoints: ["src/features/papers/webview/styles.css"],
    outfile: "dist/papers-webview.css",
    bundle: true,
    minify: true,
    logLevel: "info",
  }),
]);
