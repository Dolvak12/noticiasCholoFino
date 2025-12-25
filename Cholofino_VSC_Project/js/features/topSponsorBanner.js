// js/features/topSponsorBanner.js
export function initTopSponsorBanner(options = {}) {
  const {
    href = "contacto.html",
    alt = "TecÑaño Solutions - Creamos tu asistente IA 24/7",
    // Ruta robusta desde este módulo:
    imgUrl = new URL("../../assets/img/sponsors/tecnano-banner.png", import.meta.url).href,
  } = options;

  // Evitar duplicados
  if (document.getElementById("cfTopSponsorBanner")) return;

  // Necesitamos el header sticky para que quede “arriba” como tu screenshot
  const headerWrap = document.querySelector(".header-wrap");
  if (!headerWrap) return;

  const topbar = headerWrap.querySelector(".topbar");

  // Contenedor del banner
  const slot = document.createElement("div");
  slot.className = "cf-top-sponsor";
  slot.id = "cfTopSponsorBanner";

  const a = document.createElement("a");
  a.className = "cf-top-sponsor__link";
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  a.setAttribute("aria-label", alt);
  a.title = alt;

  const img = document.createElement("img");
  img.className = "cf-top-sponsor__img";
  img.src = imgUrl;
  img.alt = alt;
  img.decoding = "async";
  img.loading = "eager";

  a.appendChild(img);
  slot.appendChild(a);

  // Insertar ANTES de la topbar (arriba de “Última actualización…”)
  if (topbar) headerWrap.insertBefore(slot, topbar);
  else headerWrap.prepend(slot);
}
