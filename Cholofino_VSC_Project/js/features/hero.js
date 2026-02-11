// js/features/hero.js
import { $ } from "../core/dom.js";
import { formatDate, safeTs } from "../core/date.js";

function badgeClassFrom(badge = "", esPatrocinado = false) {
  const b = String(badge || "").toLowerCase();

  if (esPatrocinado) return "badge badge--sponsored";
  if (b.includes("última") || b.includes("ultima") || b.includes("breaking")) return "badge badge--breaking";
  if (b.includes("dest") || b.includes("principal")) return "badge badge--featured";
  return "badge";
}

function pickHero(items = []) {
  const list = Array.isArray(items) ? items.slice() : [];
  if (!list.length) return null;

  // 1) Evitar patrocinados si hay editoriales
  const editorial = list.filter((n) => !n?.esPatrocinado);
  const pool = editorial.length ? editorial : list;

  // 2) Prioridad por badge
  const byBadge =
    pool.find((n) => String(n.badge || "").toLowerCase().includes("dest")) ||
    pool.find((n) => String(n.badge || "").toLowerCase().includes("principal"));

  if (byBadge) return byBadge;

  // 3) Prioridad por zona (si no hay destacado/principal)
  const byZone =
    pool.find((n) => n.zona === "Cuenca") ||
    pool.find((n) => n.zona === "Ecuador") ||
    pool.find((n) => n.zona === "Quito") ||
    pool.find((n) => n.zona === "Guayaquil");

  if (byZone) return byZone;

  // 4) Si nada, usar el más reciente por fecha
  return pool.slice().sort((a, b) => safeTs(b.fechaISO) - safeTs(a.fechaISO))[0];
}

export function initHero({ items, onOpen }) {
  const hero = $("#hero");
  if (!hero) return;

  const heroImg = $("#heroImg");
  const heroBadge = $("#heroBadge");
  const heroTitle = $("#heroTitle");
  const heroSummary = $("#heroSummary");
  const heroMeta = $("#heroMeta");
  const heroOpen = $("#heroOpen");

  const n = pickHero(items);
  if (!n) {
    // si no hay items, ocultar hero para evitar “Cargando…”
    hero.style.display = "none";
    return;
  }

  hero.style.display = "block";

  // Imagen
  if (heroImg) {
    heroImg.src = n.imagen || "assets/img/choloFinoLogo.webp";
    heroImg.alt = n.titulo || "Noticia principal";
    heroImg.loading = "eager";
    heroImg.decoding = "async";
    heroImg.setAttribute("fetchpriority", "high");
    heroImg.onerror = () => {
      heroImg.src = "assets/img/choloFinoLogo.webp";
    };
  }

  // Badge
  if (heroBadge) {
    heroBadge.className = badgeClassFrom(n.badge, n.esPatrocinado);
    heroBadge.textContent = n.badge || (n.esPatrocinado ? "Patrocinado" : "Principal");
  }

  // Texto
  if (heroTitle) heroTitle.textContent = n.titulo || "";
  if (heroSummary) heroSummary.textContent = n.resumen || "";

  // Meta (sin emojis para no romper tu estilo)
  if (heroMeta) {
    const parts = [
      n.zona,
      n.categoria,
      n.autor ? `Por ${n.autor}` : "",
      n.fechaISO ? formatDate(n.fechaISO) : "",
    ].filter(Boolean);
    heroMeta.textContent = parts.join(" • ");
  }

  const open = () => {
    if (typeof onOpen === "function") onOpen(n.id);
  };

  // Evitar duplicar listeners si initHero corre más de una vez
  hero.onclick = open;
  if (heroOpen) heroOpen.onclick = (e) => {
    e.stopPropagation();
    open();
  };
}
