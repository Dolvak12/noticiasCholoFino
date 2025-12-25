// js/core/trust.js
import { escapeHtml } from "./dom.js";

function norm(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function fmt(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("es-EC", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return "";
  }
}

function estadoBadge(estadoRaw) {
  const e = norm(estadoRaw);
  if (!e) return "";
  if (e.includes("confirm")) return "badge badge--confirmado";
  if (e.includes("actualiz")) return "badge badge--actualizado";
  if (e.includes("desarroll") || e.includes("en desarrollo")) return "badge badge--en_desarrollo";
  return "badge";
}

export function renderTrustBlock(el, news) {
  if (!el) return;

  const estado = news?.estado || news?.trust?.estado || "";
  const fuente = news?.fuente || news?.source || news?.trust?.fuente || "";
  const publicadoISO = news?.fechaISO || "";
  const actualizadoISO = news?.actualizadoISO || "";

  const estadoCls = estadoBadge(estado);

  el.innerHTML = `
    <div class="trust">
      ${estado ? `<span class="${escapeHtml(estadoCls)}">Estado: ${escapeHtml(estado)}</span>` : ""}
      ${publicadoISO ? `<div class="trust__line"><strong>Publicado:</strong> ${escapeHtml(fmt(publicadoISO))}</div>` : ""}
      ${actualizadoISO ? `<div class="trust__line"><strong>Actualizado:</strong> ${escapeHtml(fmt(actualizadoISO))}</div>` : ""}
      ${fuente ? `<div class="trust__line"><strong>Fuente:</strong> <span class="trust__source">${escapeHtml(fuente)}</span></div>` : ""}
    </div>
  `;
}
