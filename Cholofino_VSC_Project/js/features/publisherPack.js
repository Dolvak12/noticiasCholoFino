
/* =========================================================
   PUBLISHER PACK v1.0
   Features: Dynamic SEO, PWA, Social Share, Analytics, Audio
   By: Google Deepmind
   ========================================================= */

// MAIN SETUP
// ---------------------------------------------------------
export function setupPublisherPack(modal) {
    if (!modal || modal.__publisherPackWired) return;
    modal.__publisherPackWired = true;

    // 1. Hook into OPEN to trigger SEO & Analytics
    const originalOpen = modal.open;
    modal.open = (news) => {
        // A. Core Open
        if (typeof originalOpen === 'function') {
            originalOpen.call(modal, news);
        }

        // B. Publisher Features
        try {
            updateSEO(news);
            trackEvent("article_view", { id: news?.id, title: news?.titulo });
            // renderShareBar(news); // Deshabilitado por pedido del usuario
            // renderAudioButton(news); // Deshabilitado junto con la barra
        } catch (e) {
            console.warn("Publisher Pack error:", e);
        }
    };
}

// FEATURE 25: Dynamic SEO
// ---------------------------------------------------------
export function updateSEO(news) {
    if (!news) return;

    const title = news.titulo || "Cholofino - Noticias";
    const desc = news.resumen || news.summary || "Noticias de Cuenca y Ecuador.";
    const img = news.imagen || news.image || "assets/img/choloFinoLogo.webp";
    const url = `${window.location.origin}${window.location.pathname}?n=${news.id}`;

    // 1. Title
    document.title = `${title} - Cholofino`;

    // 2. Meta Tags (Open Graph + Twitter)
    setMeta("property", "og:title", title);
    setMeta("property", "og:description", desc);
    setMeta("property", "og:image", qualifyUrl(img));
    setMeta("property", "og:url", url);

    setMeta("name", "twitter:title", title);
    setMeta("name", "twitter:description", desc);
    setMeta("name", "twitter:image", qualifyUrl(img));

    // 3. Canonical (Avoid Duplicate Content penalty)
    setCanonical(url);
}

function setCanonical(url) {
    let link = document.querySelector("link[rel='canonical']");
    if (!link) {
        link = document.createElement("link");
        link.setAttribute("rel", "canonical");
        document.head.appendChild(link);
    }
    link.setAttribute("href", url);
}

function setMeta(keyAttr, keyName, content) {
    let tag = document.querySelector(`meta[${keyAttr}="${keyName}"]`);
    if (!tag) {
        tag = document.createElement("meta");
        tag.setAttribute(keyAttr, keyName);
        document.head.appendChild(tag);
    }
    tag.setAttribute("content", content);
}

function qualifyUrl(path) {
    if (!path) return "";
    if (path.startsWith("http")) return path;
    // Ensure absolute path
    return `${window.location.origin}/${path.replace(/^\//, "")}`;
}

// FEATURE 27: Social Share Bar
// ---------------------------------------------------------
function renderShareBar(news) {
    const modalInfo = document.querySelector("#newsModal .modal-info");
    if (!modalInfo) return;

    // Remove existing
    const existing = document.getElementById("pubShareBar");
    if (existing) existing.remove();

    if (!news) return;

    const url = `${window.location.origin}${window.location.pathname}?n=${news.id}`;
    const text = `📰 ${news.titulo || 'Noticia'} - Leéla en Cholofino:`;

    const bar = document.createElement("div");
    bar.id = "pubShareBar";
    bar.className = "share-bar";
    bar.style.cssText = `
    display: flex; gap: 8px; margin-top: 10px; margin-bottom: 20px;
    padding: 12px; background: var(--surface-2); border-radius: 12px;
    align-items: center; justify-content: space-around;
    flex-wrap: wrap;
  `;

    // WhatsApp
    bar.appendChild(createShareBtn("WhatsApp", "💚", () => {
        window.open(`https://wa.me/?text=${encodeURIComponent(text + " " + url)}`, "_blank");
        trackEvent("share", { method: "whatsapp", id: news.id });
    }));

    // X (Twitter)
    bar.appendChild(createShareBtn("X", "🖤", () => {
        window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, "_blank");
        trackEvent("share", { method: "twitter", id: news.id });
    }));

    // Copy
    bar.appendChild(createShareBtn("Copiar", "🔗", async () => {
        try {
            await navigator.clipboard.writeText(url);
            alert("Enlace copiado al portapapeles");
            trackEvent("share", { method: "copy", id: news.id });
        } catch {
            prompt("Copia este enlace:", url);
        }
    }));

    // Native Share (Mobile)
    if (navigator.share) {
        bar.appendChild(createShareBtn("Compartir", "📱", () => {
            navigator.share({ title: news.titulo, text: text, url: url }).catch(() => { });
            trackEvent("share", { method: "native", id: news.id });
        }));
    }

    // Insert at top of content
    modalInfo.insertBefore(bar, modalInfo.firstChild);
}

function createShareBtn(label, icon, onClick) {
    const btn = document.createElement("button");
    btn.innerHTML = `<span>${icon}</span> <span style="font-size:0.8rem; margin-left:4px;">${label}</span>`;
    btn.style.cssText = `
    border: none; background: transparent; cursor: pointer; color: var(--text);
    display: flex; align-items: center; padding: 6px 10px; border-radius: 20px;
    transition: background 0.2s;
  `;
    btn.onmouseover = () => btn.style.background = "var(--surface-hover)";
    btn.onmouseout = () => btn.style.background = "transparent";
    btn.onclick = onClick;
    return btn;
}

// FEATURE 28: Analytics
// ---------------------------------------------------------
function trackEvent(name, data) {
    console.log(`[📊 Analytics] ${name}`, data);
}

// FEATURE 29: Audio News (Narrator)
// ---------------------------------------------------------
function renderAudioButton(news) {
    const shareBar = document.getElementById("pubShareBar");
    if (!shareBar) return;

    const btn = createShareBtn("Escuchar", "🔈", () => toggleAudio(news));
    btn.id = "pubAudioBtn";
    shareBar.appendChild(btn);
}

let speaking = false;

function toggleAudio(news) {
    if (speaking) {
        window.speechSynthesis.cancel();
        speaking = false;
        const label = document.querySelector("#pubAudioBtn span:last-child");
        if (label) label.textContent = "Escuchar";
        return;
    }

    if (!news) return;

    const textToRead = `${news.titulo || ''}. ${news.resumen || ''}. ${news.contenido || ''}`;
    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.lang = "es-ES"; // Español
    utterance.rate = 1.0;

    utterance.onend = () => {
        speaking = false;
        const label = document.querySelector("#pubAudioBtn span:last-child");
        if (label) label.textContent = "Escuchar";
    };

    window.speechSynthesis.click; // Unlock audio context if needed
    window.speechSynthesis.cancel(); // Reset
    window.speechSynthesis.speak(utterance);
    speaking = true;

    const label = document.querySelector("#pubAudioBtn span:last-child");
    if (label) label.textContent = "Detener";

    trackEvent("audio_play", { id: news.id });
}
