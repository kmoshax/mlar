export function GET({ site }) {
  const home = new URL(import.meta.env.BASE_URL, site).href;
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${home}</loc></url>
</urlset>
`,
    { headers: { "Content-Type": "application/xml" } },
  );
}
