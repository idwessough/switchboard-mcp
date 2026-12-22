import { build } from "esbuild";
import { cp } from "node:fs/promises";
await cp("extension", "dist/chrome", { recursive: true });
await build({
  entryPoints: ["src/extension/worker.ts", "src/extension/popup.ts"],
  bundle: true, minify: true, target: "chrome121", outdir: "dist/chrome",
});
