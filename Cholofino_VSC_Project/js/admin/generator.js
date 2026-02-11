// 🚀 MERGER SYSTEM (Direct Upload)
// Simplificamos todo: Pega tu JSON nuevo -> Pega tu News viejo -> Descarga el Fusionado.

const inpNewItem = document.getElementById("inp-new-item"); // Nueva Noticia
const inpBase = document.getElementById("inp-merge-base");  // News.json actual

window.mergeAndExport = function () {
  const newRaw = inpNewItem.value.trim();
  const baseRaw = inpBase.value.trim();

  if (!newRaw) return alert("Pega primero tu Nueva Noticia (JSON).");
  if (!baseRaw) return alert("Pega primero tu news.json actual.");

  try {
    // 1. Parsear Nueva Noticia
    // Puede ser objeto {} o array [{}]
    let newItem = JSON.parse(newRaw);

    // 2. Parsear Base
    let currentItems = [];
    if (!baseRaw.startsWith("[")) {
      currentItems = JSON.parse(`[${baseRaw.replace(/,\s*$/, "")}]`);
    } else {
      currentItems = JSON.parse(baseRaw);
    }
    if (currentItems.items) currentItems = currentItems.items;

    // 3. Fusión (Nueva va primero)
    // Soporte para si el usuario pegó un array de varias noticias nuevas
    let finalArr = [];
    if (Array.isArray(newItem)) {
      finalArr = [...newItem, ...currentItems];
    } else {
      finalArr = [newItem, ...currentItems];
    }

    // 4. Descarga Directa News (JSON)
    const jsonContent = JSON.stringify(finalArr, null, 2);
    downloadStr(jsonContent, "news.json");

    // 5. Generar Sitemap Automático (XML)
    // ✅ SEO: Google indexa "noticia.html?id=ID"
    const sitemapContent = generateSitemap(finalArr);
    downloadStr(sitemapContent, "sitemap.xml");

    // 6. Generar RSS Feed (XML) - NEW!
    // ✅ Syndication: Flipboard, Feedly, Google News
    const rssContent = generateRSS(finalArr);
    downloadStr(rssContent, "feed.xml");

    alert("✅ Fusionado con éxito.\nSe han descargado:\n1. 'news.json' (Contenido)\n2. 'sitemap.xml' (SEO)\n3. 'feed.xml' (RSS/Flipboard)\n\nSube los tres archivos a tu host.");

  } catch (e) {
    alert("Error de sintaxis JSON: " + e.message);
    console.error(e);
  }
};

// Generador de XML SEO-Friendly
function generateSitemap(items) {
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://cholofino.netlify.app/</loc><priority>1.0</priority></url>
  <url><loc>https://cholofino.netlify.app/actualidad.html</loc><priority>0.8</priority></url>
  <url><loc>https://cholofino.netlify.app/politica.html</loc><priority>0.8</priority></url>`;

  const body = items.map(n => {
    // Slug simple para URL legible (opcional en JS pero bueno para Google)
    const slug = (n.titulo || "noticia").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

    // URL Final: noticia.html?id=123&t=titulo-slug
    const url = `https://cholofino.netlify.app/noticia.html?id=${n.id}&t=${slug}`;
    const date = (n.actualizadoISO || n.fechaISO || new Date().toISOString()).split("T")[0]; // YYYY-MM-DD

    return `  <url>
    <loc>${url}</loc>
    <lastmod>${date}</lastmod>
    <priority>0.6</priority>
  </url>`;
  }).join("\n");

  const footer = `\n</urlset>`;

  return head + "\n" + body + footer;
}

// Generador de RSS 2.0 (Compatible con Flipboard/Google News)
function generateRSS(items) {
  const now = new Date().toUTCString();
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Cholofino Noticias</title>
  <link>https://cholofino.netlify.app/</link>
  <description>Noticias de Cuenca y Ecuador. Actualidad, política, negocios, deportes y cultura.</description>
  <language>es-ec</language>
  <lastBuildDate>${now}</lastBuildDate>
  <atom:link href="https://cholofino.netlify.app/feed.xml" rel="self" type="application/rss+xml" />`;

  // Tomamos las últimas 50 noticias para el feed
  const rssItems = items.slice(0, 50).map(n => {
    const slug = (n.titulo || "noticia").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const url = `https://cholofino.netlify.app/noticia.html?id=${n.id}&t=${slug}`;

    // Fecha RFC-822
    const pubDate = n.fechaISO ? new Date(n.fechaISO).toUTCString() : now;

    // Imagen principal (media:content)
    const img = n.imagen ? (n.imagen.startsWith("http") ? n.imagen : `https://cholofino.netlify.app/${n.imagen.replace(/^\.\//, '')}`) : "";
    const mediaTag = img ? `\n    <media:content url="${img}" medium="image" />` : "";

    return `  <item>
    <title><![CDATA[${n.titulo || "Sin Título"}]]></title>
    <link>${url}</link>
    <guid isPermaLink="true">${url}</guid>
    <pubDate>${pubDate}</pubDate>
    <description><![CDATA[${n.resumen || n.summary || ""}]]></description>${mediaTag}
    <category>${n.categoria || "General"}</category>
  </item>`;
  }).join("\n");

  const footer = `\n</channel>\n</rss>`;
  return head + "\n" + rssItems + footer;
}

// Helper de descarga (compartido/duplicado por si acaso)
function downloadStr(content, checkName) {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = checkName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
