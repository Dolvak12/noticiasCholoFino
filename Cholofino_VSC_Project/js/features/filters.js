// js/features/filters.js
import { $, normalize } from "../core/dom.js";
import { safeTs } from "../core/date.js";

export function initFilters({ baseItems = [], onChange = () => {} } = {}) {
  const qEl = $("#q");
  const zoneEl = $("#zone");
  const sortEl = $("#sort");
  const resetEl = $("#btnReset");

  const state = {
    q: "",
    zone: "Todos",
    sort: "new",
  };

  const apply = () => {
    const q = normalize(state.q);
    const zone = normalize(state.zone);
    const sort = state.sort;

    let view = Array.isArray(baseItems) ? baseItems.slice() : [];

    // Zona
    if (zone && zone !== "todos") {
      view = view.filter((n) => normalize(n.zona) === zone);
    }

    // Búsqueda
    if (q) {
      view = view.filter((n) => {
        const hay = [
          n.titulo, n.resumen, n.contenido, n.autor, n.fuente, n.categoria, n.zona,
          ...(Array.isArray(n.tags) ? n.tags : []),
        ]
          .join(" ");
        return normalize(hay).includes(q);
      });
    }

    // Orden
    view.sort((a, b) => {
      const da = safeTs(a.fechaISO);
      const db = safeTs(b.fechaISO);
      return sort === "old" ? (da - db) : (db - da);
    });

    onChange(view);
  };

  // Inicializar valores desde DOM
  if (qEl) state.q = qEl.value || "";
  if (zoneEl) state.zone = zoneEl.value || "Todos";
  if (sortEl) state.sort = sortEl.value || "new";

  qEl?.addEventListener("input", () => {
    state.q = qEl.value || "";
    apply();
  });

  zoneEl?.addEventListener("change", () => {
    state.zone = zoneEl.value || "Todos";
    apply();
  });

  sortEl?.addEventListener("change", () => {
    state.sort = sortEl.value || "new";
    apply();
  });

  resetEl?.addEventListener("click", () => {
    state.q = "";
    state.zone = "Todos";
    state.sort = "new";

    if (qEl) qEl.value = "";
    if (zoneEl) zoneEl.value = "Todos";
    if (sortEl) sortEl.value = "new";

    apply();
  });

  // Primer render
  apply();

  return { apply };
}
