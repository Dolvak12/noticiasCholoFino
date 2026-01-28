/**
 * 📱 PWA INSTALLER FEATURE
 * Maneja la lógica para el botón "Instalar App" personalizado.
 */

export function initPWAInstaller() {
    let deferredPrompt;
    const DISMISS_KEY = 'cholofino_pwa_dismissed';
    const COOLDOWN_HOURS = 24; // Tiempo de silencio si le da a X

    // Verificar si está en "tiempo de silencio"
    const dismissedTime = localStorage.getItem(DISMISS_KEY);
    if (dismissedTime) {
        const hoursPassed = (Date.now() - parseInt(dismissedTime)) / (1000 * 60 * 60);
        if (hoursPassed < COOLDOWN_HOURS) {
            console.log("📱 PWA: Usuario pidió no molestar por ahora.");
            return;
        }
    }

    // Contenedor Flotante (Diseño "Sexy" Premium)
    const container = document.createElement('div');
    container.id = 'pwa-container';
    container.style.cssText = `
        display: none;
        position: fixed;
        bottom: 24px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 9999;
        display: flex;
        align-items: center;
        gap: 12px;
        background: rgba(15, 23, 42, 0.85); /* Dark Slate translúcido */
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        padding: 8px 16px;
        border-radius: 20px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        box-shadow: 
            0 10px 25px -5px rgba(0, 0, 0, 0.6), 
            0 0 15px -3px rgba(56, 189, 248, 0.3); /* Glow azul sutil */
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        animation: slideUpFade 0.6s cubic-bezier(0.16, 1, 0.3, 1);
        max-width: 90%;
        white-space: nowrap;
    `;

    // Icono App (Mini logo)
    const icon = document.createElement('span');
    icon.innerHTML = '📱';
    icon.style.filter = 'drop-shadow(0 0 5px rgba(56,189,248,0.5))';

    // Texto / Botón
    const mainBtn = document.createElement('button');
    mainBtn.innerHTML = 'Instalar App';
    mainBtn.style.cssText = `
        background: none;
        border: none;
        color: #e0f2fe; /* Blanco azulado */
        font-weight: 600;
        font-size: 14px;
        cursor: pointer;
        padding: 0;
        letter-spacing: 0.3px;
        text-shadow: 0 1px 2px rgba(0,0,0,0.5);
    `;

    // Botón Cerrar (X muy sutil)
    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    closeBtn.style.cssText = `
        background: rgba(255,255,255,0.05);
        border: none;
        color: #94a3b8;
        border-radius: 50%;
        width: 22px;
        height: 22px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        margin-left: 4px;
        transition: all 0.2s;
        opacity: 0.7;
    `;
    closeBtn.onmouseover = () => { closeBtn.style.background = 'rgba(255,255,255,0.15)'; closeBtn.style.color = 'white'; closeBtn.style.opacity = '1'; };
    closeBtn.onmouseout = () => { closeBtn.style.background = 'rgba(255,255,255,0.05)'; closeBtn.style.color = '#94a3b8'; closeBtn.style.opacity = '0.7'; };

    // Keyframes
    const styleSheet = document.createElement("style");
    styleSheet.innerText = `
      @keyframes slideUpFade { 
        from { transform: translate(-50%, 40px); opacity: 0; } 
        to { transform: translate(-50%, 0); opacity: 1; } 
      }
    `;
    document.head.appendChild(styleSheet);

    container.appendChild(icon);
    container.appendChild(mainBtn);
    container.appendChild(closeBtn);
    document.body.appendChild(container);

    // Ocultar inicialmente
    container.style.display = 'none';

    // 4. LÓGICA DIVIDIDA (STRICT SEPARATION)
    // "Si es Android no corre lo de iOS, si es iOS no corre lo de Android"

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;

    // --- RAMA IOS (Manual / Instrucciones) ---
    if (isIOS && !isStandalone) {
        // Chequear cooldown manual porque no hay evento
        const dismissedTime = localStorage.getItem(DISMISS_KEY);
        let show = true;

        if (dismissedTime) {
            const hoursPassed = (Date.now() - parseInt(dismissedTime)) / (1000 * 60 * 60);
            if (hoursPassed < COOLDOWN_HOURS) show = false;
        }

        if (show) {
            container.style.display = 'flex';
            mainBtn.innerHTML = 'Instalar en iPhone';

            // Listener exclusivo iOS
            mainBtn.addEventListener('click', () => {
                mainBtn.innerHTML = '👆 Toca "Compartir" y "Añadir a Inicio"';
                mainBtn.style.color = '#fbbf24';
                setTimeout(() => {
                    mainBtn.innerHTML = 'Instalar en iPhone';
                    mainBtn.style.color = '#e0f2fe';
                }, 6000);
            });
            console.log("📱 PWA: Modo iOS Activado.");
        }
    }

    // --- RAMA ANDROID / PC (Nativa / Automatica) ---
    else {
        // Listener exclusivo Nativo
        mainBtn.addEventListener('click', async () => {
            // Animación salida
            container.style.animation = 'slideUpFade 0.3s reverse forwards';
            setTimeout(() => container.style.display = 'none', 300);

            if (!deferredPrompt) return;
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            console.log(`📱 PWA: Resultado Nativo: ${outcome}`);
            deferredPrompt = null;
        });

        // Esperar evento del sistema
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPrompt = e;
            container.style.display = 'flex';
            console.log("📱 PWA: Modo Nativo Activado (Android/PC).");
        });
    }

    // 5. Global: Cerrar (Común para ambos)
    closeBtn.addEventListener('click', () => {
        container.style.animation = 'slideUpFade 0.3s reverse forwards';
        setTimeout(() => container.style.display = 'none', 300);
        localStorage.setItem(DISMISS_KEY, Date.now().toString());
    });

    // 6. Global: Ya instalado
    window.addEventListener('appinstalled', () => {
        container.style.display = 'none';
    });
}
