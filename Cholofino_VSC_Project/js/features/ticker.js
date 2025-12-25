// js/features/ticker.js
import { $ } from "../core/dom.js";
import { formatDate, safeTs } from "../core/date.js";

function pickLastUpdateISO(items) {
  const editorial = (items || []).filter((n) => n && !n.esPatrocinado);
  const base = editorial.length ? editorial : (items || []);

  const sorted = [...base].sort((a, b) => {
    const da = safeTs(a.actualizadoISO || a.fechaISO);
    const db = safeTs(b.actualizadoISO || b.fechaISO);
    return db - da;
  });

  return sorted[0]?.actualizadoISO || sorted[0]?.fechaISO || null;
}

export function initTicker({ items, onOpen }) {
  const lastUpdateEl = $("#lastUpdate");
  const tickerWrap = $("#breakingTicker");
  const tickerText = $("#tickerText");

  if (!items || items.length === 0) return;

  // ✅ última actualización: prioriza editorial y usa actualizadoISO si existe
  const iso = pickLastUpdateISO(items);
  if (lastUpdateEl && iso) lastUpdateEl.textContent = formatDate(iso);

  // ticker breaking (puede ser patrocinado o no; tú decides)
  const breaking = items.filter((n) => {
    const b = String(n.badge || "").toLowerCase();
    return b.includes("última") || b.includes("ultima") || b.includes("breaking");
  });

  const topBreaking = breaking
    .slice()
    .sort((a, b) => safeTs(b.actualizadoISO || b.fechaISO) - safeTs(a.actualizadoISO || a.fechaISO))[0];

  if (topBreaking && tickerWrap && tickerText) {
    tickerWrap.style.display = "inline-flex";
    tickerWrap.style.cursor = "pointer";
    tickerText.textContent = topBreaking.titulo || "Última hora";
    tickerWrap.addEventListener("click", () => onOpen(topBreaking.id));
  }
}
