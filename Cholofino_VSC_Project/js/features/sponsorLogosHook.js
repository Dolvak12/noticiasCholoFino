// js/features/sponsorLogosHook.js
import { forceSponsorPopupNow } from "./sponsorPopup.js";

function isCholofinoLogo(img) {
  if (!img) return false;
  const alt = String(img.alt || "").toLowerCase();
  const src = String(img.getAttribute("src") || "").toLowerCase();
  return alt.includes("cholofino") || src.includes("cholofino-popup");
}

function init() {
  const box = document.querySelector(".sponsor-logos");
  if (!box) return;

  box.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;

    const img = a.querySelector("img");
    if (!isCholofinoLogo(img)) return;

    e.preventDefault();
    forceSponsorPopupNow();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
