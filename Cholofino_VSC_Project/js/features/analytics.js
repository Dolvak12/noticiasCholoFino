/**
 * 📊 Cholofino Analytics (Growth Engine)
 * Integra Google Analytics 4 para auditoría de clics de patrocinadores.
 */

// Configuración Global
const CONFIG = {
    GA_MEASUREMENT_ID: 'G-XXXXXXXXXX', // ⚠️ PENDIENTE: ID Real del Cliente
    DEBUG: true // Poner en false para producción
};

/**
 * Inicializa el Tag de Google (gtag.js)
 * Se inyecta dinámicamente para no bloquear el render inicial.
 */
export function initAnalytics() {
    if (window.__CF_ANALYTICS_LOADED__) return;

    // 1. Inyectar Script Oficial de Google
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${CONFIG.GA_MEASUREMENT_ID}`;
    document.head.appendChild(script);

    // 2. Configurar Data Layer
    window.dataLayer = window.dataLayer || [];
    function gtag() { dataLayer.push(arguments); }
    window.gtag = gtag;

    gtag('js', new Date());
    gtag('config', CONFIG.GA_MEASUREMENT_ID, {
        'send_page_view': true,
        'anonymize_ip': true // Privacidad por defecto
    });

    window.__CF_ANALYTICS_LOADED__ = true;
    console.log("📊 Analytics: Motor Iniciado (Modo Espera de ID)");
}

/**
 * Registra un evento de clic en un Patrocinador
 * @param {string} sponsorName - Nombre del cliente (ej: TecÑaño)
 * @param {string} type - Tipo de interacción (whatsapp, map, web, video)
 * @param {string} source - Ubicación (popup, sidebar, banner)
 */
export function trackSponsorClick(sponsorName, type, source = 'popup') {
    if (!window.gtag) return;

    // Evento estándar de GA4
    window.gtag('event', 'sponsor_click', {
        'event_category': 'monetization',
        'sponsor_name': sponsorName,
        'interaction_type': type,
        'source_context': source,
        'timestamp': new Date().toISOString()
    });

    if (CONFIG.DEBUG) {
        console.log(`📡 [Tracking] Click enviado: ${sponsorName} -> ${type} (${source})`);
    }
}

// Inicializar automáticamente si se importa
initAnalytics();
