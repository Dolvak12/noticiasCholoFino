/**
 * Reading Progress Bar
 * Muestra una barra de progreso en la parte superior basada en el scroll.
 */
export function initReadingProgress() {
    const bar = document.getElementById("readingProgress");
    if (!bar) return;

    const updateProgress = () => {
        const scrollTop = window.scrollY || document.documentElement.scrollTop;
        const height = document.documentElement.scrollHeight - document.documentElement.clientHeight;

        if (height <= 0) {
            bar.style.width = "0%";
            return;
        }

        const scrolled = (scrollTop / height) * 100;
        bar.style.width = `${scrolled}%`;
    };

    window.addEventListener("scroll", () => {
        requestAnimationFrame(updateProgress);
    }, { passive: true });

    // Init
    updateProgress();
}
