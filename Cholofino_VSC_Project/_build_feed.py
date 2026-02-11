import json
import os
import datetime
from urllib.parse import quote

# CONFIGURACIÓN
NEWS_FILE = "data/news.json"
RSS_FILE = "feed.xml"
SITEMAP_FILE = "sitemap.xml"
BASE_URL = "https://cholofino.netlify.app"
MAX_ITEMS = 50

def load_news():
    if not os.path.exists(NEWS_FILE):
        print(f"❌ Error: No se encontró {NEWS_FILE}")
        return []
    try:
        with open(NEWS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"❌ Error leyendo JSON: {e}")
        return []

def clean_slug(text):
    if not text: return "noticia"
    slug = text.lower()
    slug = "".join(c if c.isalnum() else "-" for c in slug)
    slug = "-".join(filter(None, slug.split("-")))
    return slug

def generate_rss(items):
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")
    
    xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">',
        '<channel>',
        '  <title>Cholofino Noticias</title>',
        f'  <link>{BASE_URL}/</link>',
        '  <description>Noticias de Cuenca y Ecuador. Actualidad, política, negocios, deportes y cultura.</description>',
        '  <language>es-ec</language>',
        f'  <lastBuildDate>{now}</lastBuildDate>',
        f'  <atom:link href="{BASE_URL}/{RSS_FILE}" rel="self" type="application/rss+xml" />'
    ]

    count = 0
    for n in items:
        if count >= MAX_ITEMS: break
        
        # Ignorar borradores o items sin ID
        if not n.get("id"): continue
        
        title = n.get("titulo", "Sin Título")
        slug = clean_slug(title)
        nid = n.get("id")
        link = f"{BASE_URL}/noticia.html?id={nid}&t={slug}"
        
        # Fecha
        iso_date = n.get("fechaISO")
        pub_date = now
        if iso_date:
            try:
                dt = datetime.datetime.fromisoformat(iso_date.replace("Z", "+00:00"))
                pub_date = dt.strftime("%a, %d %b %Y %H:%M:%S GMT")
            except:
                pass
                
        # Imagen
        img_url = ""
        raw_img = n.get("imagen")
        if raw_img:
            if raw_img.startswith("http"):
                img_url = raw_img
            else:
                clean_path = raw_img.lstrip("./")
                img_url = f"{BASE_URL}/{clean_path}"

        description = n.get("resumen") or n.get("summary") or ""
        category = n.get("categoria", "General")

        item = [
            '  <item>',
            f'    <title><![CDATA[{title}]]></title>',
            f'    <link>{link}</link>',
            f'    <guid isPermaLink="true">{link}</guid>',
            f'    <pubDate>{pub_date}</pubDate>',
            f'    <description><![CDATA[{description}]]></description>',
            f'    <category>{category}</category>'
        ]
        
        if img_url:
            item.append(f'    <media:content url="{img_url}" medium="image" />')
            
        item.append('  </item>')
        xml.extend(item)
        count += 1

    xml.append('</channel>')
    xml.append('</rss>')
    
    return "\n".join(xml)

def generate_sitemap(items):
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    
    xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    ]
    
    # Home
    xml.append(f'  <url><loc>{BASE_URL}/</loc><lastmod>{now_iso}</lastmod><priority>1.0</priority></url>')
    
    count = 0
    for n in items:
        if count >= MAX_ITEMS: break
        if not n.get("id"): continue
        
        title = n.get("titulo", "noticia")
        slug = clean_slug(title)
        link = f"{BASE_URL}/noticia.html?id={n.get('id')}&t={slug}"
        
        date = n.get("fechaISO") or now_iso
        
        xml.append(f'  <url><loc>{link}</loc><lastmod>{date}</lastmod><priority>0.8</priority></url>')
        count += 1
        
    xml.append('</urlset>')
    return "\n".join(xml)

def main():
    print("🔄 Leyendo noticias...")
    items = load_news()
    if not items: return

    # Ordenar por fecha (más reciente primero)
    try:
        items.sort(key=lambda x: x.get("fechaISO", ""), reverse=True)
    except:
        pass

    print(f"✅ {len(items)} noticias cargadas.")

    # Generar Feed
    rss = generate_rss(items)
    with open(RSS_FILE, "w", encoding="utf-8") as f:
        f.write(rss)
    print(f"🔥 Generado: {RSS_FILE}")

    # Generar Sitemap
    sitemap = generate_sitemap(items)
    with open(SITEMAP_FILE, "w", encoding="utf-8") as f:
        f.write(sitemap)
    print(f"🗺️ Generado: {SITEMAP_FILE}")

if __name__ == "__main__":
    main()
