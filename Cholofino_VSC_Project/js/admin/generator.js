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

    alert("✅ Fusionado con éxito.\nSe han descargado:\n1. 'news.json' (Contenido)\n2. 'sitemap.xml' (SEO Automático)\n\nSube ambos archivos a tu host.");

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
