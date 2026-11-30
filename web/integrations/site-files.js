import { readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export function siteFiles() {
  return {
    name: "site-files",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const root = fileURLToPath(dir);
        const entries = await readdir(root, { recursive: true, withFileTypes: true });
        const files = entries
          .filter((entry) => entry.isFile() && entry.name !== "sw.js")
          .map((entry) => relative(root, join(entry.parentPath, entry.name)))
          .map((file) => (file === "index.html" ? "./" : file));
        await writeFile(join(root, "site-files.js"), `self.siteFiles = ${JSON.stringify(files)};\n`);
      },
    },
  };
}
