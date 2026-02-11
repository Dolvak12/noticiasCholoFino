// js/core/embedGate.js
import { safeUrl as safeUrl2 } from "./dom.js";

function safeUrl(u) {
  return safeUrl2(u, { allowRelative: true }) || "";
}

function clearEl(el) {
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
}

function setText(el, v) {
  if (!el) return;
  el.textContent = String(v ?? "");
}

function makeLink(text, href, className) {
  const a = document.createElement("a");
  if (className) a.className = className;

  const clean = safeUrl(href);
  if (clean) a.href = clean;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  setText(a, text);
  return a;
}

function makeCenterLinkRow(linkEl) {
  const wrap = document.createElement("div");
  wrap.style.marginTop = "10px";
  wrap.style.textAlign = "center";
  wrap.appendChild(linkEl);
  return wrap;
}

function makeIframe(embedUrl, title = "Video") {
  // ✅ Reverting to Autoplay + Music Info strategy
  const src = embedUrl;
  if (!src) return null;

  const iframe = document.createElement("iframe");
  iframe.src = src;
  iframe.title = String(title || "Video");
  iframe.allow =
    "autoplay; fullscreen; clipboard-write; encrypted-media; picture-in-picture";
  iframe.referrerPolicy = "no-referrer-when-downgrade";
  iframe.setAttribute("playsinline", "true");

  return iframe;
}

function makeErrorBox({ label = "Video", message = "Ocurrió un problema.", openUrl = "", buttonText = "" } = {}) {
  const box = document.createElement("div");
  box.className = "video-error-container";
  box.style.height = "100%";

  const h3 = document.createElement("h3");
  setText(h3, label);

  const p = document.createElement("p");
  setText(p, message);

  box.appendChild(h3);
  box.appendChild(p);

  const cleanOpen = safeUrl(openUrl);
  if (cleanOpen) {
    const btn = document.createElement("a");
    btn.className = "btn btn-primary";
    btn.href = cleanOpen;
    btn.target = "_blank";
    btn.rel = "noopener noreferrer";
    setText(btn, buttonText || `Abrir en ${label}`);
    box.appendChild(btn);
  }

  return box;
}

function makeMediaPlayer({ url, mime = "video/mp4", isAudio = false, openUrl = "" } = {}) {
  const cleanUrl = safeUrl(url);
  if (!cleanUrl) return null;

  const cleanMime = String(mime || (isAudio ? "audio/mpeg" : "video/mp4"));

  const el = document.createElement(isAudio ? "audio" : "video");
  el.controls = true;
  el.preload = "metadata";
  el.style.width = "100%";
  el.style.borderRadius = "18px";
  el.style.background = "#000";
  if (!isAudio) el.style.height = "100%";

  const source = document.createElement("source");
  source.src = cleanUrl;
  source.type = cleanMime;

  el.appendChild(source);
  el.appendChild(document.createTextNode(isAudio ? "Tu navegador no soporta audio." : "Tu navegador no soporta video."));

  const wrap = document.createElement("div");
  wrap.appendChild(el);

  const cleanOpen = safeUrl(openUrl);
  if (cleanOpen) {
    const link = makeLink(
      `Abrir ${isAudio ? "audio" : "video"} en otra pestaña`,
      cleanOpen,
      "link--embed"
    );
    wrap.appendChild(makeCenterLinkRow(link));
  }

  return wrap;
}

/**
 * Render bonito: preview + botón "Cargar" + link externo.
 * Si el usuario no quiere embeds, igual puede abrir afuera.
 * ✅ Sin innerHTML (todo nodos)
 */
export function renderEmbedGate(host, media, { title = "Video", poster = "" } = {}) {
  if (!host) return;

  const m = media || {};
  const kind = String(m.kind || "none");
  const label = String(m.label || "Video");

  const url = safeUrl(m.url);
  const openUrl = safeUrl(m.openUrl || m.url);
  const embedUrl = safeUrl(m.embedUrl);

  clearEl(host);

  // FILE: directo (no gate)
  if (kind === "file" || kind === "mp4") {
    if (!url) {
      host.appendChild(
        makeErrorBox({
          label,
          message: "No hay un archivo válido para reproducir.",
          openUrl: openUrl,
          buttonText: `Abrir en ${label}`,
        })
      );
      return;
    }

    const mime = String(m.mime || "video/mp4");
    const isAudio = /^audio\//i.test(mime);
    const player = makeMediaPlayer({ url, mime, isAudio, openUrl });
    if (!player) {
      host.appendChild(
        makeErrorBox({
          label,
          message: "No hay un archivo válido para reproducir.",
          openUrl,
          buttonText: `Abrir en ${label}`,
        })
      );
      return;
    }
    host.appendChild(player);
    return;
  }

  // Sin embed posible: solo link externo
  if (!embedUrl) {
    host.appendChild(
      makeErrorBox({
        label,
        message: "Este enlace no se puede incrustar aquí. Ábrelo afuera.",
        openUrl,
        buttonText: `Abrir en ${label}`,
      })
    );
    return;
  }

  // Gate bonito usando tu CSS (SIN innerHTML)
  const gateHost = document.createElement("div");
  gateHost.className = "embed-gate-host";

  const gate = document.createElement("div");
  gate.className = "embed-gate";
  gate.dataset.role = "gate";

  // Cover (poster)
  const cleanPoster = safeUrl(poster);
  let cover = null;
  if (cleanPoster) {
    cover = document.createElement("img");
    cover.className = "embed-gate__cover";
    cover.src = cleanPoster;
    cover.alt = "Vista previa";

    // Fallback si falla el poster
    cover.addEventListener(
      "error",
      () => {
        const fallback = "assets/img/choloFinoLogo.webp";
        if (cover.getAttribute("data-fallback") === "1") {
          cover.remove();
          return;
        }
        cover.setAttribute("data-fallback", "1");
        cover.src = fallback;
      },
      { once: true }
    );

    gate.appendChild(cover);
  }

  const scrim = document.createElement("div");
  scrim.className = "embed-gate__scrim";
  gate.appendChild(scrim);

  const panel = document.createElement("div");
  panel.className = "embed-gate__panel";

  const pill = document.createElement("div");
  pill.className = "embed-gate__pill";
  setText(pill, `${label} \u2022 Vista previa`);

  const btn = document.createElement("button");
  btn.className = "btn btn-primary embed-gate__btn";
  btn.type = "button";
  btn.dataset.action = "load";
  setText(btn, `Cargar ${label}`);

  const note = document.createElement("div");
  note.className = "embed-gate__note";
  setText(note, "Si no carga por restricciones del navegador, abre el enlace externo.");

  panel.appendChild(pill);
  panel.appendChild(btn);
  panel.appendChild(note);

  if (openUrl) {
    const out = makeLink(`Ver en ${label} (abrir afuera)`, openUrl, "embed-gate__link");
    panel.appendChild(out);
  }

  gate.appendChild(panel);
  gateHost.appendChild(gate);
  host.appendChild(gateHost);

  // Click: reemplaza gate por iframe + link externo (SIN innerHTML)
  btn.addEventListener("click", (e) => {
    // ✅ Remove stopPropagation to ensure "User Activation" propagates to the iframe


    clearEl(host);

    const iframe = makeIframe(embedUrl, title || label);
    if (!iframe) {
      host.appendChild(
        makeErrorBox({
          label,
          message: "No se pudo generar el embed. Abre el enlace externo.",
          openUrl,
          buttonText: `Abrir en ${label}`,
        })
      );
      return;
    }

    host.appendChild(iframe);

    if (openUrl) {
      const link = makeLink(
        `Abrir en ${label} (si el embed falla)`,
        openUrl,
        "link--embed"
      );
      host.appendChild(makeCenterLinkRow(link));
    }

    // ✅ TikTok: Controles de audio + FIX de layout
    if (embedUrl.includes("tiktok.com")) {
      host.classList.add("is-tiktok-active");

      // ── IFRAME styles ──
      iframe.style.setProperty("position", "relative", "important");
      iframe.style.setProperty("display", "block", "important");
      iframe.style.setProperty("width", "100%", "important");
      iframe.style.setProperty("height", "620px", "important");
      iframe.style.setProperty("z-index", "1", "important");

      // ── Host (.video-container): desbloquear altura ──
      host.style.setProperty("height", "auto", "important");
      host.style.setProperty("max-height", "none", "important");
      host.style.setProperty("display", "block", "important");
      host.style.setProperty("overflow", "visible", "important");

      // ── Padre (.modal-media): desbloquear altura ──
      const mediaEl = host.parentElement;
      if (mediaEl) {
        mediaEl.classList.add("is-tiktok-active");
        mediaEl.style.setProperty("height", "auto", "important");
        mediaEl.style.setProperty("max-height", "none", "important");
        mediaEl.style.setProperty("display", "block", "important");
        mediaEl.style.setProperty("flex", "none", "important");
        mediaEl.style.setProperty("overflow", "visible", "important");
      }

      // ── Crear controles TikTok ──
      const audioBtn = document.createElement("button");
      audioBtn.className = "btn btn-primary";
      audioBtn.type = "button";
      audioBtn.style.cssText = "margin-top:10px;font-size:0.75rem;padding:6px 12px;min-height:auto;";
      audioBtn.textContent = "Activar audio";

      const hint = document.createElement("div");
      hint.className = "embed-gate__note";
      hint.style.cssText = "margin-top:8px;margin-bottom:16px;";
      hint.textContent = "En m\u00f3vil, toca \u201cActivar audio\u201d si el video se reproduce sin sonido.";

      function tiktokPost(type) {
        try {
          iframe.contentWindow?.postMessage({ type, "x-tiktok-player": true }, "*");
        } catch { }
      }
      audioBtn.addEventListener("click", () => {
        tiktokPost("unMute");
        tiktokPost("play");
      });

      // ── FIX NUCLEAR: Mover controles a .modal-info ──
      // .video-container tiene CSS con altura fija (min(520px,65vh))
      // que NO se puede override de forma fiable. Movemos los controles
      // al siguiente hermano (.modal-info) para que queden en el flujo
      // normal del texto, DEBAJO del video.
      const infoEl = mediaEl?.nextElementSibling;
      if (infoEl && infoEl.classList.contains("modal-info")) {
        const ctrlWrap = document.createElement("div");
        ctrlWrap.className = "tiktok-controls";
        ctrlWrap.style.cssText = "margin-bottom:12px;padding:25px 0 8px;opacity:1 !important;transform:none !important;";

        // Mover el link "Abrir en TikTok" si ya fue insertado en host
        const linkRow = host.querySelector(".link--embed");
        if (linkRow && linkRow.parentElement) {
          ctrlWrap.appendChild(linkRow.parentElement);
        }
        ctrlWrap.appendChild(audioBtn);
        ctrlWrap.appendChild(hint);

        // Insertar al inicio de .modal-info (antes del t\u00edtulo)
        infoEl.insertBefore(ctrlWrap, infoEl.firstChild);
      } else {
        // Fallback: si no encontramos .modal-info, dejar en host
        host.appendChild(audioBtn);
        host.appendChild(hint);
      }
    }
  });
}
