// js/features/pager.js
// Control de paginación para #pager, #btnPrev, #btnNext, #pagerInfo
import { $ } from "../core/dom.js";

export function initPager({
  pagerId = "pager",
  infoId = "pagerInfo",
  prevId = "btnPrev",
  nextId = "btnNext",
  pageSize = 18,
  onPageItems = () => {},
} = {}) {
  const pagerEl = document.getElementById(pagerId);
  const infoEl = document.getElementById(infoId);
  const btnPrev = document.getElementById(prevId);
  const btnNext = document.getElementById(nextId);

  let items = [];
  let page = 1;

  const totalPages = () => Math.max(1, Math.ceil((items.length || 0) / pageSize));

  const sliceForPage = (p) => {
    const start = (p - 1) * pageSize;
    const end = start + pageSize;
    return items.slice(start, end);
  };

  const paint = () => {
    const tp = totalPages();
    page = Math.min(Math.max(1, page), tp);

    const start = items.length ? (page - 1) * pageSize + 1 : 0;
    const end = Math.min(page * pageSize, items.length);

    if (infoEl) infoEl.textContent = items.length ? `Mostrando ${start}–${end} de ${items.length}` : "Sin resultados";

    if (btnPrev) btnPrev.disabled = page <= 1;
    if (btnNext) btnNext.disabled = page >= tp;

    // Mostrar/ocultar el bloque pager
    if (pagerEl) {
      pagerEl.classList.toggle("hide", items.length <= pageSize);
    }

    onPageItems(sliceForPage(page), { page, pageSize, totalPages: tp, totalItems: items.length });
  };

  const setItems = (newItems = []) => {
    items = Array.isArray(newItems) ? newItems : [];
    page = 1;
    paint();
  };

  const next = () => {
    page += 1;
    paint();
  };

  const prev = () => {
    page -= 1;
    paint();
  };

  btnNext?.addEventListener("click", next);
  btnPrev?.addEventListener("click", prev);

  return {
    setItems,
    setPageSize(n) {
      const v = Number(n);
      if (Number.isFinite(v) && v > 0) pageSize = v;
      page = 1;
      paint();
    },
    getPage: () => page,
    getTotalPages: totalPages,
  };
}
