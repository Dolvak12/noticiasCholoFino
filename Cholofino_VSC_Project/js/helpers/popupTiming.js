/* =========================
  HELPERS: Secuenciación de Popups
========================= */
function waitOverlayClosed(overlay) {
    return new Promise((resolve) => {
        const isClosed = () =>
            !overlay.classList.contains("is-open") &&
            !document.body.classList.contains("modal-open");

        if (isClosed()) return resolve();

        const obs = new MutationObserver(() => {
            if (isClosed()) {
                obs.disconnect();
                resolve();
            }
        });
        obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
        obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    });
}

function waitOverlayOpenedThenClosed(overlay) {
    return new Promise((resolve) => {
        // 1. Esperar a que se ABRA
        const waitOpen = () => {
            return new Promise((r) => {
                if (overlay.classList.contains("is-open")) return r();
                const obs = new MutationObserver(() => {
                    if (overlay.classList.contains("is-open")) {
                        obs.disconnect();
                        r();
                    }
                });
                obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
                // Timeout de seguridad por si nunca abre
                setTimeout(() => { obs.disconnect(); r(); }, 5000);
            });
        };

        // 2. Una vez abierto, esperar a que se CIERRE
        waitOpen().then(() => {
            waitOverlayClosed(overlay).then(resolve);
        });
    });
}

window.waitOverlayClosed = waitOverlayClosed;
window.waitOverlayOpenedThenClosed = waitOverlayOpenedThenClosed;
