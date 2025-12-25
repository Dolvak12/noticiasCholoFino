// js/features/readMode.js
import { storage } from "../core/storage.js";

const KEY = "cholofino.readmode";
const CLASS = "read-mode";

let _headerBtn = null;

function ensureHeaderButton() {
  // Si ya existe, úsalo
  let btn = document.getElementById("readToggle");
  if (btn) {
    _headerBtn = btn;
    return btn;
  }

  // Insertar en topbar-right si existe
  const right = document.querySelector(".topbar-right");
  if (!right) return null;

  btn = document.createElement("button");
  btn.id = "readToggle";
  btn.type = "button";
  btn.className = "topbar-link read-btn";
  btn.setAttribute("aria-pressed", "false");
  btn.setAttribute("aria-label", "Activar modo lectura");
  btn.title = "Modo lectura";
  btn.textContent = "Modo lectura";

  // Si existe themeToggle, lo ponemos al lado
  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn && themeBtn.parentElement === right) {
    themeBtn.insertAdjacentElement("afterend", btn);
  } else {
    right.prepend(btn);
  }

  _headerBtn = btn;
  return btn;
}

function paintHeaderButton(on) {
  const btn = _headerBtn || document.getElementById("readToggle");
  if (!btn) return;

  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.setAttribute("aria-label", on ? "Desactivar modo lectura" : "Activar modo lectura");
  btn.title = on ? "Salir de modo lectura" : "Modo lectura";
  btn.textContent = on ? "Salir de modo lectura" : "Modo lectura";
}

function ensureFab() {
  let fab = document.getElementById("readModeFab");
  if (fab) return fab;

  fab = document.createElement("div");
  fab.id = "readModeFab";
  fab.className = "readmode-fab hide";
  fab.innerHTML = `
   <button type="button" class="readmode-fab__btn" id="readModeExit"
        aria-label="Salir de modo lectura" title="Salir de modo lectura">
  Salir de modo lectura
   </button>
  `;
  document.body.appendChild(fab);
  return fab;
}

function paintFab(on) {
  const fab = document.getElementById("readModeFab");
  if (!fab) return;

  // Si no está activo, ocultar siempre
  if (!on) {
    fab.classList.add("hide");
    return;
  }

  // Si existe el botón del header y está visible, NO muestres el FAB
  const headerBtn = document.getElementById("readToggle");
  const headerVisible =
    headerBtn &&
    headerBtn.offsetParent !== null &&
    getComputedStyle(headerBtn).display !== "none" &&
    getComputedStyle(headerBtn).visibility !== "hidden";

  fab.classList.toggle("hide", !!headerVisible);
}

function setState(on) {
  document.documentElement.classList.toggle(CLASS, !!on);
  storage.set(KEY, on ? "on" : "off");
  paintHeaderButton(!!on);
  paintFab(!!on);
}

export function initReadMode() {
  const btn = ensureHeaderButton();
  ensureFab();

  // =========
  // A) FORZAR SIEMPRE MODO NORMAL AL INICIAR
  // - Ignora el valor guardado
  // - Evita que vuelva en bfcache (pageshow)
  // =========
  setState(false);

  const toggle = () => {
    const nowOn = document.documentElement.classList.contains(CLASS);
    setState(!nowOn);
  };

  // Click del botón en topbar (si existe)
  if (btn && !btn.dataset.bound) {
    btn.addEventListener("click", toggle);
    btn.dataset.bound = "1";
  }

  // Botón flotante para salir (siempre existe)
  const exitBtn = document.getElementById("readModeExit");
  if (exitBtn && !exitBtn.dataset.bound) {
    exitBtn.addEventListener("click", () => setState(false));
    exitBtn.dataset.bound = "1";
  }

  // Si el navegador restaura desde caché (back/forward), igual iniciamos normal
  window.addEventListener("pageshow", () => {
    setState(false);
  });

  return {
    isOn: () => document.documentElement.classList.contains(CLASS),
    setOn: (v) => setState(!!v),
    toggle,
  };
}
