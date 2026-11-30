import svelte from "@astrojs/svelte";
import { defineConfig, fontProviders } from "astro/config";
import { siteFiles } from "./integrations/site-files.js";

export default defineConfig({
  site: "https://kmoshax.github.io",
  base: "/mlar/",
  integrations: [svelte(), siteFiles()],
  vite: { worker: { format: "es" } },
  fonts: [
    {
      provider: fontProviders.local(),
      name: "Excalifont",
      cssVariable: "--font-excalifont",
      fallbacks: ["Comic Sans MS", "cursive"],
      options: { variants: [{ src: ["./src/assets/fonts/excalifont.woff2"], weight: 400, style: "normal" }] },
    },
  ],
});
