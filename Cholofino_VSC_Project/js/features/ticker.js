import { $ } from "../core/dom.js";
import { formatDate, safeTs } from "../core/date.js";

export function initTicker({ items, onOpen }) {
  const lastUpdateEl = $("#lastUpdate");
  const tickerWrap = $("#breakingTicker");
  const tickerText = $("#tickerText");

  if (!items || items.length === 0) return;

  // última actualización
  const latest = items.slice().sort((a, b) => safeTs(b.fechaISO) - safeTs(a.fechaISO))[0];
  if (lastUpdateEl && latest?.fechaISO) lastUpdateEl.textContent = formatDate(latest.fechaISO);

  // ticker breaking
  const breaking = items.filter((n) => {
    const b = String(n.badge || "").toLowerCase();
    return b.includes("última") || b.includes("ultima") || b.includes("breaking");
  });

  const topBreaking = breaking.slice().sort((a, b) => safeTs(b.fechaISO) - safeTs(a.fechaISO))[0];
  if (topBreaking && tickerWrap && tickerText) {
    tickerWrap.style.display = "inline-flex";
    tickerWrap.style.cursor = "pointer";
    tickerText.textContent = topBreaking.titulo || "Última hora";
    tickerWrap.addEventListener("click", () => onOpen(topBreaking.id));
  }
}
