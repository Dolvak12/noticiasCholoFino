// scripts/update-sitemap.mjs
import fs from "fs";
import path from "path";

const ROOT = process.cwd();
const NEWS_PATH = path.join(ROOT, "data", "news.json");
const SITEMAP_PATH = path.join(ROOT, "sitemap.xml");
const BASE_URL = "https://cholofino.netlify.app";

function generateSitemap(items) {
    const head = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE_URL}/</loc><priority>1.0</priority></url>
  <url><loc>${BASE_URL}/index.html</loc><priority>0.9</priority></url>
  <url><loc>${BASE_URL}/actualidad.html</loc><priority>0.8</priority></url>
  <url><loc>${BASE_URL}/politica.html</loc><priority>0.8</priority></url>
  <url><loc>${BASE_URL}/negocios.html</loc><priority>0.8</priority></url>
  <url><loc>${BASE_URL}/deportes.html</loc><priority>0.8</priority></url>
  <url><loc>${BASE_URL}/cultura.html</loc><priority>0.8</priority></url>
  <url><loc>${BASE_URL}/contacto.html</loc><priority>0.7</priority></url>`;

    const body = items.map(n => {
        const slug = (n.titulo || "noticia").toLowerCase()
            .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

        const url = `${BASE_URL}/noticia.html?id=${n.id}&amp;t=${slug}`;
        const date = (n.actualizadoISO || n.fechaISO || new Date().toISOString()).split("T")[0];

        return `  <url>
    <loc>${url}</loc>
    <lastmod>${date}</lastmod>
    <priority>0.6</priority>
  </url>`;
    }).join("\n");

    const footer = `\n</urlset>`;

    return head + "\n" + body + footer;
}

try {
    console.log("Reading news data...");
    const raw = fs.readFileSync(NEWS_PATH, "utf8");
    const news = JSON.parse(raw);

    console.log(`Generating sitemap for ${news.length} items...`);
    const sitemap = generateSitemap(news);

    fs.writeFileSync(SITEMAP_PATH, sitemap);
    console.log("✅ sitemap.xml updated successfully!");
} catch (e) {
    console.error("❌ Error generating sitemap:", e.message);
    process.exit(1);
}
