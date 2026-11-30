import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";

// Lists every built file in sw.js, so the service worker can cache the whole site for offline use.
const precache = {
  name: "precache",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const root = fileURLToPath(dir);
      const entries = await readdir(root, { recursive: true, withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile() && entry.name !== "sw.js")
        .map((entry) => relative(root, join(entry.parentPath, entry.name)))
        .map((file) => (file === "index.html" ? "./" : file));
      const sw = new URL("sw.js", dir);
      const code = await readFile(sw, "utf8");
      await writeFile(sw, code.replace("const files = [];", `const files = ${JSON.stringify(files)};`));
    },
  },
};

export default defineConfig({
  site: "https://kmoshax.github.io",
  base: "/mlar/",
  integrations: [svelte(), precache],
});
