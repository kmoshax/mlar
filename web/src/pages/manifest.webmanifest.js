import { site } from "../data/site.js";

const icon = (src, size, purpose = "any") => ({ src, sizes: `${size}x${size}`, type: "image/png", purpose });

export function GET() {
  return Response.json({
    id: "./",
    name: site.name,
    description: site.summary,
    lang: "en",
    start_url: "./",
    scope: "./",
    display: "standalone",
    background_color: site.color,
    theme_color: site.color,
    categories: ["education", "entertainment"],
    icons: [icon("icon-192.png", 192), icon("icon-512.png", 512), icon("icon-maskable.png", 512, "maskable")],
  });
}
