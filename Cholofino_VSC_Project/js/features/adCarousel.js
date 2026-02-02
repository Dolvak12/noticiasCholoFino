/**
 * 🎡 AD CAROUSEL
 * Maneja el pase automático de los banners de publicidad.
 * Soporta múltiples carruseles en la página (Top, Sidebar, etc).
 */

export function initAdCarousel({ intervalMs = 3000 } = {}) {
    const tracks = document.querySelectorAll(".ad-carousel-track");
    if (!tracks.length) return;

    tracks.forEach((track) => {
        // Si solo hay 1 item, no hacemos nada
        if (track.children.length <= 1) return;

        let index = 0;
        let autoScrollTimer = null;

        const next = () => {
            index++;
            // Si llegamos al final, volvemos al inicio
            if (index >= track.children.length) {
                index = 0;
            }
            scrollToIndex(index);
        };

        const scrollToIndex = (i) => {
            const itemWidth = track.clientWidth;
            track.scrollTo({
                left: itemWidth * i,
                behavior: "smooth",
            });
        };

        const start = () => {
            if (autoScrollTimer) return;
            autoScrollTimer = setInterval(next, intervalMs);
        };

        const stop = () => {
            if (autoScrollTimer) {
                clearInterval(autoScrollTimer);
                autoScrollTimer = null;
            }
        };

        // Iniciar
        start();

        // ✋ Pausar si el usuario pasa el mouse o toca (para que pueda hacer clic tranquilo)
        track.addEventListener("mouseenter", stop, { passive: true });
        track.addEventListener("mouseleave", start, { passive: true });
        track.addEventListener("touchstart", stop, { passive: true });
        track.addEventListener("touchend", () => setTimeout(start, 2000), { passive: true });
    });
}
