import { cp, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const output = path.join(root, "dist");

await mkdir(output, { recursive: true });
for (const name of ["index.html", "config.json", "api", "assets", "components", "css", "js", "screens", "state", "styles", "templates", "types"]) {
  await cp(path.join(root, name), path.join(output, name), { recursive: true });
}

const pdfjs = path.dirname(require.resolve("pdfjs-dist/package.json"));
const pdfTarget = path.join(output, "vendor", "pdfjs");
await mkdir(pdfTarget, { recursive: true });
for (const name of ["pdf.mjs", "pdf.worker.mjs"]) {
  await cp(path.join(pdfjs, "build", name), path.join(pdfTarget, name));
}
await cp(path.join(pdfjs, "LICENSE"), path.join(pdfTarget, "LICENSE"));
