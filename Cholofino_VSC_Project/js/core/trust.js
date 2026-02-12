// js/core/trust.js
import { clearEl, setText } from "./dom.js";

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

function estadoBadgeClass(estadoRaw) {
  const e = norm(estadoRaw);
  if (!e) return "";
  if (e.includes("confirm")) return "badge badge--confirmado";
  if (e.includes("actualiz")) return "badge badge--actualizado";
  if (e.includes("desarroll") || e.includes("en desarrollo")) return "badge badge--en_desarrollo";
  return "badge";
}

function trustLine(label, value) {
  const line = document.createElement("div");
  line.className = "trust__line";

  const strong = document.createElement("strong");
  strong.textContent = `${label}: `;

  const span = document.createElement("span");
  span.textContent = String(value ?? "");

  line.appendChild(strong);
  line.appendChild(span);
  return line;
}

export function renderTrustBlock(el, news) {
  if (!el) return;

  const estado = news?.estado || news?.trust?.estado || "";
  const fuente = news?.fuente || news?.source || news?.trust?.fuente || "";
  const publicadoISO = news?.fechaISO || "";
  const actualizadoISO = news?.actualizadoISO || "";

  clearEl(el);

  const wrap = document.createElement("div");
  wrap.className = "trust";

  if (estado) {
    const badge = document.createElement("span");
    badge.className = estadoBadgeClass(estado) || "badge";
    badge.textContent = `Estado: ${String(estado)}`;
    wrap.appendChild(badge);
  }

  if (publicadoISO) wrap.appendChild(trustLine("Publicado", fmt(publicadoISO)));
  if (actualizadoISO) wrap.appendChild(trustLine("Actualizado", fmt(actualizadoISO)));

  if (fuente) {
    const line = document.createElement("div");
    line.className = "trust__line";

    const strong = document.createElement("strong");
    strong.textContent = "Fuente: ";

    const source = document.createElement("span");
    source.className = "trust__source";
    setText(source, fuente, { max: 500 });

    line.appendChild(strong);
    line.appendChild(source);
    wrap.appendChild(line);
    wrap.appendChild(line);
  }

  // ✅ TRUST: Vínculo directo a garantías editoriales
  const trustLink = document.createElement("a");
  trustLink.href = "sobre.html#editorial";
  trustLink.className = "trust__link";
  trustLink.textContent = "🛡️ Por qué confiar en Cholofino";
  trustLink.style.display = "block";
  trustLink.style.marginTop = "8px";
  trustLink.style.fontSize = "0.85rem";
  trustLink.style.color = "var(--primary)";
  trustLink.style.textDecoration = "none";
  trustLink.style.fontWeight = "600";

  wrap.appendChild(trustLink);

  el.appendChild(wrap);
}
