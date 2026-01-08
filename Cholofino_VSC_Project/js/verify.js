// js/verify.js
function ok(msg, extra = "") {
  console.log(`✅ ${msg}`, extra || "");
}
function warn(msg, extra = "") {
  console.warn(`⚠️ ${msg}`, extra || "");
}
function fail(msg, extra = "") {
  console.error(`❌ ${msg}`, extra || "");
}

async function checkFetch(path) {
  try {
  const r = await fetch(FEED_URL, { cache: "no-cache" });
    if (!r.ok) {
      fail(`No se pudo cargar: ${path}`, `status=${r.status}`);
      return false;
    }
    ok(`Cargó: ${path}`, `status=${r.status}`);
    return true;
  } catch (e) {
    fail(`Error cargando: ${path}`, e);
    return false;
  }
}

function checkEl(sel, name) {
  const el = document.querySelector(sel);
  if (!el) warn(`Falta elemento: ${name}`, sel);
  else ok(`Existe elemento: ${name}`, sel);
  return el;
}

(function runVerify() {
  ok("VERIFY iniciado", location.href);

  // 1) DOM crítico (por tus HTML)
  checkEl("#themeToggle", "Botón tema");
  checkEl("#newsGrid", "Grid noticias");
  checkEl("#modalOverlay", "Overlay modal");
  checkEl("#newsModal", "Modal");
  checkEl("#tickerText", "Ticker texto");
  checkEl("#heroTitle", "Hero título");
  checkEl("#heroOpen", "Hero botón");

  // 2) Señales de doble-init (no es perfecto, pero detecta lo común)
  // Si ves que cambias tema y el evento se dispara doble, aquí suele notarse:
  const btn = document.querySelector("#themeToggle");
  if (btn) {
    btn.addEventListener("click", () => {
      ok("Click tema capturado (verify)");
    }, { once: true });
  }

  // 3) Rutas de data (requiere servidor local; con file:// puede fallar)
  Promise.all([
  checkFetch("data/news.json"),
  checkFetch("data/sponsor.json"),
  checkFetch("js/core/dom.js"),
]).then(() => ok("VERIFY finalizado"));
})();
