// js/features/sponsorSlotsInit.js
import { applySponsorSlots } from "../data/sponsorService.js";

function init() {
  if (window.__CF_SLOTS_INIT__) return;
  window.__CF_SLOTS_INIT__ = true;
  applySponsorSlots();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
