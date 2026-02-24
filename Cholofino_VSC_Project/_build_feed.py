import json
import os
import datetime
import re
from urllib.parse import quote

# CONFIGURACIÓN
NEWS_FILE = "data/news.json"
RSS_FILE = "feed.xml"
SITEMAP_FILE = "sitemap.xml"
BASE_URL = "https://cholofino.netlify.app"
MAX_ITEMS = 50
MIN_CONTENT_LEN = 100  # Configurable: mínima cantidad de caracteres entre resumen y contenido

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
        nid = n.get("id")

        # Anti-thin: ignorar ads y placeholders
        if n.get("esPatrocinado") or nid.startswith("ads-") or "ejemplo" in n.get("titulo", "").lower():
            continue

        # Regla Anti-thin dura: validar longitud y campos requeridos
        content_text = str(n.get("contenido", "") or "") + str(n.get("resumen", "") or "")
        if not n.get("titulo") or not n.get("fechaISO") or len(content_text.strip()) < MIN_CONTENT_LEN:
            continue
        
        title = n.get("titulo", "Sin Título")
        link = f"{BASE_URL}/noticia.html?id={nid}"
        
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
        nid = n.get("id")

        # Anti-thin: ignorar ads y placeholders
        if n.get("esPatrocinado") or nid.startswith("ads-") or "ejemplo" in n.get("titulo", "").lower():
            continue

        # Regla Anti-thin dura: validar longitud y campos requeridos
        content_text = str(n.get("contenido", "") or "") + str(n.get("resumen", "") or "")
        if not n.get("titulo") or not n.get("fechaISO") or len(content_text.strip()) < MIN_CONTENT_LEN:
            continue
        
        title = n.get("titulo", "noticia")
        link = f"{BASE_URL}/noticia.html?id={nid}"
        
        date = n.get("fechaISO") or now_iso
        
        xml.append(f'  <url><loc>{link}</loc><lastmod>{date}</lastmod><priority>0.8</priority></url>')
        count += 1
        
    xml.append('</urlset>')
    return "\n".join(xml)

def generate_news_sitemap(items):
    # Google News Sitemap: Solo noticias de últimas 48 horas
    now = datetime.datetime.now(datetime.timezone.utc)
    limit = now - datetime.timedelta(days=2)
    
    xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">'
    ]
    
    count = 0
    for n in items:
        # 1. Validar fecha (< 48h)
        iso_date = n.get("fechaISO")
        if not iso_date: continue
        
        try:
            pub_dt = datetime.datetime.fromisoformat(iso_date.replace("Z", "+00:00"))
            if pub_dt < limit: continue # Muy antigua para News Sitemap
        except:
            continue
            
        # 2. Datos básicos
        if not n.get("id"): continue
        nid = n.get("id")

        # Anti-thin: ignorar ads y placeholders
        if n.get("esPatrocinado") or nid.startswith("ads-") or "ejemplo" in n.get("titulo", "").lower():
            continue

        # Regla Anti-thin dura: validar longitud y campos requeridos
        content_text = str(n.get("contenido", "") or "") + str(n.get("resumen", "") or "")
        if not n.get("titulo") or not n.get("fechaISO") or len(content_text.strip()) < MIN_CONTENT_LEN:
            continue

        title = n.get("titulo", "Noticia").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
        link = f"{BASE_URL}/noticia.html?id={nid}"
        date_str = iso_date # Formato ISO 8601 es perfecto para sitemaps
        
        # 3. XML Entry
        xml.append(f'  <url>')
        xml.append(f'    <loc>{link}</loc>')
        xml.append(f'    <news:news>')
        xml.append(f'      <news:publication>')
        xml.append(f'        <news:name>Cholofino</news:name>')
        xml.append(f'        <news:language>es</news:language>')
        xml.append(f'      </news:publication>')
        xml.append(f'      <news:publication_date>{date_str}</news:publication_date>')
        xml.append(f'      <news:title>{title}</news:title>')
        xml.append(f'    </news:news>')
        xml.append(f'  </url>')
        
        count += 1
        
    xml.append('</urlset>')
    return "\n".join(xml)

def generate_meta_json(items):
    out_dir = "data"
    if not os.path.exists(out_dir):
        os.makedirs(out_dir)
    
    meta_list = []
    for n in items:
        if not n.get("id"): continue
        nid = n.get("id")

        if n.get("esPatrocinado") or nid.startswith("ads-") or "ejemplo" in n.get("titulo", "").lower():
            continue

        content_text = str(n.get("contenido", "") or "") + str(n.get("resumen", "") or "")
        if not n.get("titulo") or not n.get("fechaISO") or len(content_text.strip()) < MIN_CONTENT_LEN:
            continue
            
        title = n.get("titulo", "").replace("<", "&lt;").replace(">", "&gt;")
        desc = (n.get("resumen") or n.get("contenido", ""))[:150].replace('"', "&quot;").strip()
        iso_date = n.get("fechaISO", "")
        img_url = ""
        raw_img = n.get("imagen")
        if raw_img:
            img_url = raw_img if raw_img.startswith("http") else f"{BASE_URL}/{raw_img.lstrip('./')}"
        else:
            img_url = f"{BASE_URL}/assets/img/seo_cover.webp"

        meta_list.append({
            "id": nid,
            "titulo": title,
            "resumenCorto": desc,
            "fechaISO": iso_date,
            "imagen": img_url,
            "fuente": n.get("fuente", n.get("autor", "Cholofino"))
        })

    with open(os.path.join(out_dir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta_list, f, ensure_ascii=False)
    print(f"⚡ Generado: meta.json con {len(meta_list)} items")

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

    # Generar Google News Sitemap
    news_map = generate_news_sitemap(items)
    with open("news-sitemap.xml", "w", encoding="utf-8") as f:
        f.write(news_map)
    print(f"📰 Generado: news-sitemap.xml (Solo < 48h)")

    # MetaFastLane Build
    generate_meta_json(items)

    # 🆕 Generar IndexNow JSON (Bing)
    # Lista simple de URLs modificadas recientemente para ping
    indexnow_data = {
        "host": "cholofino.netlify.app",
        "key": "4de76885df404c009951119532889243",
        "keyLocation": "https://cholofino.netlify.app/4de76885df404c009951119532889243.txt",
        "urlList": []
    }

    # Agregamos Home
    indexnow_data["urlList"].append(f"{BASE_URL}/")

    # Agregamos noticias (últimas 10 para no spammear, o todas si es primera vez)
    # Para consistencia, enviamos las 50 más recientes que tenemos en el feed
    for n in items[:50]:
        if not n.get("id"): continue
        nid = n.get("id")

        # Anti-thin: ignorar ads y placeholders
        if n.get("esPatrocinado") or nid.startswith("ads-") or "ejemplo" in n.get("titulo", "").lower():
            continue

        # Regla Anti-thin dura: validar longitud y campos requeridos
        content_text = str(n.get("contenido", "") or "") + str(n.get("resumen", "") or "")
        if not n.get("titulo") or not n.get("fechaISO") or len(content_text.strip()) < MIN_CONTENT_LEN:
            continue

        title = n.get("titulo", "noticia")
        link = f"{BASE_URL}/noticia.html?id={nid}"
        indexnow_data["urlList"].append(link)

    with open("indexnow.json", "w", encoding="utf-8") as f:
        json.dump(indexnow_data, f, indent=2)
    print(f"🚀 Generado: indexnow.json ({len(indexnow_data['urlList'])} URLs para Bing)")

    # Crear archivo de validación (clave)
    with open("4de76885df404c009951119532889243.txt", "w", encoding="utf-8") as f:
        f.write("4de76885df404c009951119532889243")
    print(f"🔑 Generado: Key file para IndexNow")

if __name__ == "__main__":
    main()
