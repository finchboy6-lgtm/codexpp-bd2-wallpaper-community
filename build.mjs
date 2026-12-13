import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const root = import.meta.dirname;
const manifest = JSON.parse(await fs.readFile(path.join(root, "manifest.template.json"), "utf8"));
const outdir = path.join(root, "dist", manifest.id);
await fs.mkdir(path.join(outdir, "tools"), { recursive: true });
await fs.mkdir(path.join(outdir, "assets"), { recursive: true });
await build({
  absWorkingDir: root, entryPoints: ["src/player.js", "src/library-window.js"],
  bundle: true, minify: true, format: "iife", outdir, entryNames: "[name].bundle",
  legalComments: "inline"
});
const files = {
  "src/bd2-backend.mjs": "backend.mjs",
  "src/library-window-server.mjs": "library-window-server.mjs",
  "src/library-window.html": "library-window.html",
  "src/skill-backend.mjs": "skill-backend.mjs",
  "src/import-layer.mjs": "tools/import-layer.mjs"
};
for (const file of ["README.md", "NOTICE.md", manifest.preview, ...manifest.screenshots]) files[file] = file;
for (const [src, dest] of Object.entries(files)) await fs.copyFile(path.join(root, src), path.join(outdir, dest));
await fs.copyFile(path.join(root, "manifest.template.json"), path.join(outdir, "codexpp.json"));
console.log(`Built for personal use: ${outdir}`);
