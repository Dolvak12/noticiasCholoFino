
/**
 * js/features/smartEmbed.js
 * 
 * Estrategia "Smart Embed":
 * 1. Busca elementos .embed-gate (placeholders de TikTok).
 * 2. Extrae la URL real del video (data-url o href).
 * 3. Consulta la API OEmbed de TikTok para obtener la portada real.
 * 4. Reemplaza la imagen genérica con la real + transición suave.
 */

import { $$, $ } from "../core/dom.js";

// Cache simple para no repetir requests en la misma sesión
const thumbnailCache = new Map();

export function initSmartEmbeds() {
    // Observador para detectar cuando se abren modales o se inyectan nuevos gates
    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.addedNodes.length) {
                scanAndEnhance(m.target);
            }
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    // Escaneo inicial
    scanAndEnhance(document.body);
}

function scanAndEnhance(root) {
    // Buscar gates que aún no han sido "smartified"
    const gates = $$(".embed-gate:not([data-smart])", root);

    gates.forEach(gate => {
        gate.setAttribute("data-smart", "true"); // Marcar como procesado
        enhanceGate(gate);
    });
}

async function enhanceGate(gate) {
    const link = $(".embed-gate__link", gate);
    if (!link) return;

    const url = link.href;
    if (!url || !url.includes("tiktok.com")) return; // Solo TikTok por ahora

    // Si ya tenemos la imagen en cache
    if (thumbnailCache.has(url)) {
        applyThumbnail(gate, thumbnailCache.get(url));
        return;
    }

    try {
        // Fetch a OEmbed
        // Nota: TikTok OEmbed es público y soporta CORS o JSONP a veces. 
        // Usamos fetch directo, si falla por CORS (raro en producción public), 
        // podríamos necesitar un proxy, pero probemos directo primero.
        const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;

        // TikTok requiere User-Agent real a veces, fetch simple puede fallar en local.
        // Intentamos. Si falla, el fallback es la imagen que ya tiene (logo).
        const res = await fetch(oembedUrl);

        if (!res.ok) throw new Error("OEmbed fail");

        const data = await res.json();
        const thumb = data.thumbnail_url;

        if (thumb) {
            thumbnailCache.set(url, thumb);
            applyThumbnail(gate, thumb);
        }

    } catch (e) {
        // console.warn("SmartEmbed: No se pudo cargar thumb real", e);
        // Fallback silencioso: se queda la imagen genérica que ya funciona.
    }
}

function applyThumbnail(gate, url) {
    const img = $(".embed-gate__cover", gate);
    if (!img) return;

    // Preload
    const temp = new Image();
    temp.src = url;
    temp.onload = () => {
        // Optimización: Transición más rápida (300ms) y sin timeout artificial
        img.style.transition = "opacity 0.3s ease";

        // Aplicar inmediatamente
        requestAnimationFrame(() => {
            img.src = url;
            // Configurar para contener la imagen vertical sin cortarla
            img.style.opacity = "1";
            img.style.filter = "none";
            img.style.objectFit = "contain";

            // Efecto Blur Background
            gate.style.setProperty('--bg-image', `url('${url}')`);
        });
    };

    // Actualizar botón para que sea más invitante
    const btn = $(".action-btn", gate) || $(".embed-gate__btn", gate);
    if (btn) {
        btn.innerHTML = "Reproducir TikTok"; // Texto más natural
        btn.style.background = "rgba(0,0,0,0.6)"; // Más contraste
        btn.style.borderColor = "rgba(255,255,255,0.8)";
    }
};
}
