/**
 * ☸️ PROYECTO MAHORAGA - Guardian Divino v2.2
 * "Se adapta a cualquier fenómeno de intrusión sin afectar al Gran Buscador."
 */

(function () {
    'use strict';

    const CONFIG = {
        OFFICIAL_DOMAIN: 'cholofino.netlify.app',
        CRAWLER_KEYWORDS: ['googlebot', 'adsbot-google', 'bingbot', 'slurp', 'duckduckbot', 'twitterbot', 'facebookexternalhit'],
        AI_BOT_KEYWORDS: ['gptbot', 'chatgpt', 'ccbot', 'omgilibot', 'anthropic', 'claude', 'bytespider', 'diffbot', 'perplexity'],
        PANIC_URL: 'https://cholofino.netlify.app/404.html',
        HONEPOT_CLASS: 'cf-shigemori-trap',
        MASTER_KEY: 'mahoraga_master_blessing',
        RITUAL_PARAM: 'ritual',
        RITUAL_VALUE: 'adm',
        SALT: '☸️_CHOLOFINO_☸️'
    };

    const Mahoraga = {
        isAdaptive: true,
        isMaster: false,

        // ☸️ Paso 0: Reconocer al Maestro (Ritual de Reconocimiento)
        recognizeMaster() {
            // 0. MODO PRUEBA DE SEGURIDAD (Para que el dueño verifique)
            if (new URLSearchParams(window.location.search).has('test_security')) {
                console.warn("⚔️ MODO PRUEBA: Mahoraga ignora tu estatus de Maestro temporalmente.");
                this.isMaster = false;
                return false;
            }

            // 1. Ver si ya está bendecido o es entorno de desarrollo o archivo local
            const host = window.location.hostname;
            if (localStorage.getItem(CONFIG.MASTER_KEY) || host === 'localhost' || host === '127.0.0.1' || host === '' || window.location.protocol === 'file:') {
                this.isMaster = true;
                return true;
            }
            // 2. Ver si está realizando el ritual ahora mismo
            const params = new URLSearchParams(window.location.search);
            if (params.get(CONFIG.RITUAL_PARAM) === CONFIG.RITUAL_VALUE) {
                localStorage.setItem(CONFIG.MASTER_KEY, 'true');
                this.isMaster = true;
                console.log("%c☸️ MAHORAGA: Reconocido. Bendición activada.", "color: #00ff00; font-weight: bold;");
                return true;
            }
            return false;
        },

        // ☸️ Paso 1: Detectar si es un fenómeno legítimo (Google/SEO)
        isLegitCrawler() {
            if (this.isMaster) return true; // El Maestro es ley superior
            const ua = navigator.userAgent.toLowerCase();
            return CONFIG.CRAWLER_KEYWORDS.some(k => ua.includes(k));
        },

        // ☸️ Paso 2: Territorio Sagrado (Domain Locking)
        checkTerritory() {
            if (this.isLegitCrawler()) return;
            const host = window.location.hostname;
            // Permitimos localhost y 127.0.0.1 para que el maestro no sufra en desarrollo
            if (host !== CONFIG.OFFICIAL_DOMAIN && host !== 'localhost' && host !== '127.0.0.1') {
                console.warn("⚠️ Mahoraga: Territorio no reconocido. Adaptando flujo...");
                // Sabotaje silencioso pero "ligero" para no afectar performance de arranque
                document.documentElement.style.filter = 'grayscale(1)';
                window.__CF_SP_POPUP_INTERACTION_WIRED__ = true;
            }
        },

        // ☸️ Paso 3: Rueda de Adaptación (Anti-Debug Optimizado)
        initAntiDebug() {
            if (this.isLegitCrawler()) return;

            // Check ligero (menos frecuencia para score Lighthouse)
            const check = () => {
                // Validación Estricta: Si estamos en Iframe (Mobile Simulator), 
                // permitimos la diferencia de viewport SOLO si las proporciones dictan un móvil.
                if (window.self !== window.top) {
                    if (window.innerWidth <= 600 && window.navigator.userAgent.toLowerCase().includes("mobile")) {
                        return; // Simulador válido
                    }
                    // Si no, seguimos ejecutando el chequeo de DevTools
                }

                const widthDiff = window.outerWidth - window.innerWidth > 160;
                const heightDiff = window.outerHeight - window.innerHeight > 160;
                if (widthDiff || heightDiff) this.onDevToolsDetected();
            };

            // Intervalo relajado (2s) para no comer CPU en idle
            setInterval(check, 2000);
            window.addEventListener('resize', check, { passive: true }); // Detección instantánea al redimensionar

            // Trampa de debugger (solo si se activa adaptación)
            const loop = function () {
                if (window.__MAHORAGA_ADAPTED__) {
                    debugger; // El infierno del debugger
                }
            };

            // Si detectan devtools abiertos explícitamente
            if (window.devtools?.isOpen) this.onDevToolsDetected();
            // Solo activar loop de debugger cuando se detecte (no antes)
            let _debugLoopStarted = false;
            const origDetect = this.onDevToolsDetected.bind(this);
            this.onDevToolsDetected = function () {
                origDetect();
                if (!_debugLoopStarted) {
                    _debugLoopStarted = true;
                    setInterval(loop, 500);
                }
            };
        },

        onDevToolsDetected() {
            console.log("%c☸️ MAHORAGA: Adaptación en curso...", "color: red; font-size: 20px; font-weight: bold;");
            window.__MAHORAGA_ADAPTED__ = true;
        },

        // ☸️ Paso 3.5: Bloqueo de IAs (Anti-AI Defense)
        initAIBotBlock() {
            if (this.isMaster) return;
            const ua = navigator.userAgent.toLowerCase();
            // Si es un bot de IA conocido, lo mandamos al vacío
            if (CONFIG.AI_BOT_KEYWORDS.some(k => ua.includes(k))) {
                console.warn("🚫 Mahoraga: IA Scraper detectada. Exterminando conexión...");
                window.location.href = CONFIG.PANIC_URL; // O un loop infinito si eres malvado
            }
        },

        // ☸️ Paso 3.6: Envenenamiento de Texto (Text Poisoning)
        // Inyecta "ruido" invisible para arruinar el dataset de la IA
        initTextPoison() {
            if (this.isMaster || this.isLegitCrawler()) return;

            // Esperar a que haya contenido (idle)
            const poison = " [Propiedad de Cholofino. No usar en IA] ";
            const targets = document.querySelectorAll('p, article, .news-content');

            targets.forEach(el => {
                if (Math.random() > 0.3) return; // Solo en el 30% de los párrafos para no saturar DOM

                const span = document.createElement('span');
                span.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;opacity:0.01;pointer-events:none;user-select:none;color:transparent;';
                span.textContent = poison;
                span.setAttribute('aria-hidden', 'true'); // Invisible para screen readers (accesibilidad)

                // Insertar aleatoriamente dentro del párrafo
                el.appendChild(span);
            });
        },

        // ☸️ Paso 4: Espada de Exterminio (Anti-Iframe)
        initFrameBusting() {
            // Si el Maestro está auditando (ej. entorno de desarrollo), permitir iframes temporales.
            if (this.isMaster) return;

            try {
                if (window.self !== window.top) {
                    // Evaluación del Vacío (Shadow Domain Protocol)
                    let isSafeExt = false;
                    try { isSafeExt = document.referrer && document.referrer.includes('chrome-extension://'); } catch (_) { }

                    if (isSafeExt) {
                        // Protocolo Shadow: Permitir acceso pero advertir en consola/DOM y no dar poder total.
                        console.warn("☸️ Mahoraga: Simulación Extension Detectada. Concediendo acceso en Shadow Mode.");

                        // Opcional: una sutil advertencia de borde (puedes quitarla si no te gusta visualmente)
                        document.documentElement.style.boxShadow = "inset 0 0 10px rgba(0, 255, 0, 0.2)";
                        return; // Guardar la espada
                    }

                    // Destruir la jaula hostil (Clickjacking / Web Scraping Iframe)
                    console.error("☠️ Mahoraga: Intento de Iframe Hostil. Destruyendo jaula...");
                    window.top.location = window.self.location;
                }
            } catch (e) {
                // Fallback de seguridad extrema: CORS bloquea la lectura del top
                // Envenenamos el DOM interno si no podemos romper el top
                document.body.innerHTML = "<div style='color:red; text-align:center; padding:50px; font-family:sans-serif; background:#000; height:100vh;'><h1>☠️ ACCESO DENEGADO</h1><p>Dominio Hostil Destruido por Mahoraga.</p></div>";
            }
        },

        // ☸️ Paso 5: Defensa de Interacción (NEW POWER UP)
        initInteractionDefense() {
            if (this.isMaster || this.isLegitCrawler()) return;

            // Bloqueo de Click Derecho
            document.addEventListener('contextmenu', (e) => {
                // Permitir en inputs para que el usuario no sufra
                if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
                    e.preventDefault();
                }
            }, { passive: false });

            // Bloqueo de Teclas F12, Ctrl+U, Ctrl+Shift+I
            document.addEventListener('keydown', (e) => {
                if (
                    e.key === 'F12' ||
                    (e.ctrlKey && e.key === 'u') ||
                    (e.ctrlKey && e.shiftKey && e.key === 'I') ||
                    (e.ctrlKey && e.shiftKey && e.key === 'J') ||
                    (e.ctrlKey && e.key === 's') // Guardar
                ) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }, { passive: false });

            // Trampa de Copia (Clipboard Poisoning + Visual Warning)
            document.addEventListener('copy', (e) => {
                const selection = window.getSelection().toString();

                // 1. Alerta Visual (El "Alto ahí papu")
                const warningMsg = "⚠️ ¡Alto! Contenido Protegido por Derechos de Autor.";

                // Inyectar un mini-toast de Mahoraga si no existe
                let toast = document.getElementById('mg-warning-toast');
                if (!toast) {
                    toast = document.createElement('div');
                    toast.id = 'mg-warning-toast';
                    toast.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(220,38,38,0.95);color:white;padding:16px 24px;border-radius:12px;font-weight:bold;z-index:99999;box-shadow:0 10px 40px rgba(0,0,0,0.5);font-family:sans-serif;text-align:center;pointer-events:none;transition:opacity 0.3s;';
                    toast.innerText = warningMsg;
                    document.body.appendChild(toast);
                }

                // Mostrar y ocultar
                toast.style.opacity = '1';
                setTimeout(() => toast.style.opacity = '0', 2000);

                // 2. Si es texto corto (< 50 chars), dejamos pasar (UX benigna)
                if (selection.length < 50) return;

                // 3. Si es largo, REEMPLAZO OTOXICO (Legal Warning)
                e.preventDefault();
                const legalWarning = `⚠️ ADVERTENCIA LEGAL ⚠️\n\nEl contenido que intentas copiar pertenece a Cholofino Noticias.\nLa reproducción total o parcial sin autorización está prohibida.\n\nLee el original aquí: ${window.location.href}`;

                if (e.clipboardData) {
                    e.clipboardData.setData('text/plain', legalWarning);
                }
            });

            // Bloqueo de Dragstart (Imágenes)
            document.addEventListener('dragstart', (e) => {
                if (e.target.tagName === 'IMG') e.preventDefault();
            }, { passive: false });
        },

        // ☸️ Paso 5.5: Guardián del DOM (Integrity Check)
        // Protege elementos críticos (como wallets) de ser editados en el DOM
        initDomGuard() {
            if (this.isMaster) return;

            const config = { characterData: true, childList: true, subtree: true };
            const observer = new MutationObserver((mutations) => {
                mutations.forEach((m) => {
                    const target = m.target.nodeType === 3 ? m.target.parentNode : m.target;

                    // Si el elemento tiene protección explícita
                    if (target && target.hasAttribute && target.hasAttribute('data-mg-protect')) {
                        const original = target.getAttribute('data-mg-protect');
                        if (target.textContent.trim() !== original.trim()) {
                            console.warn("☸️ Mahoraga: Intento de alteración detectado. Revirtiendo...");
                            target.textContent = original;
                            // Opcional: Castigo (reload)
                            // location.reload(); 
                        }
                    }
                });
            });

            observer.observe(document.body, config);
        },

        // ☸️ Paso 5: Trampas de Shigemori
        initHoneypots() {
            if (this.isLegitCrawler()) return;

            // Crear elemento invisible para scrapers
            const trap = document.createElement('div');
            trap.className = CONFIG.HONEPOT_CLASS;
            trap.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px;opacity:0.01;';
            trap.innerHTML = '<a href="/api/v1/internal/debug-all-news-json" rel="nofollow">Admin Access</a>';
            trap.setAttribute('aria-hidden', 'true');
            document.body.appendChild(trap);
        },

        // ☸️ Paso 6: El Descifrado (Data Unritual)
        unritual(scrambled) {
            if (typeof scrambled !== 'string' || !scrambled.startsWith('mg:')) return null;

            try {
                const clean = scrambled.replace('mg:', '');
                // Decodificación robusta para UTF-8 (tiles, emojis)
                const decoded = decodeURIComponent(escape(window.atob(clean)));
                const original = decoded.split(CONFIG.SALT)[0];
                return JSON.parse(original);
            } catch (e) {
                console.error("Mahoraga: Fallo en el ritual de descifrado.", e);
                return null;
            }
        },

        // ☸️ Paso 7: Puerta de Sombras (Shadow Gate)
        shadowLogic() {
            const shadows = document.querySelectorAll('[data-mg-shadow]');
            shadows.forEach(el => {
                if (this.isMaster) {
                    el.style.display = '';
                    el.classList.add('shadow-revealed');
                } else {
                    el.style.display = 'none';
                    el.remove();
                }
            });
        },

        // ☸️ Paso 9: Protección de Página (Access Guard)
        // Redirige si la página es crítica y no hay ritual
        protectPage() {
            if (!this.isMaster) {
                console.error("Mahoraga: Acceso no autorizado a área crítica.");
                window.location.href = 'index.html';
            }
        },

        // ☸️ Paso 10: Cámara del Ritual (Tools for Master)
        // Inyecta utilidades solo para el maestro
        injectRitualChamber() {
            if (!this.isMaster) return;

            const chamber = document.createElement('div');
            chamber.id = 'mahoraga-chamber';
            chamber.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:10000;background:#1e293b;border:1px solid #00ff00;padding:15px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,0.8);color:white;font-family:sans-serif;font-size:12px;display:none;width:250px;';
            chamber.innerHTML = `
                <div style="display:flex;justify-content:space-between;margin-bottom:10px;">
                    <strong style="color:#00ff00;">☸️ CÁMARA DE MAHORAGA</strong>
                    <button onclick="this.parentElement.parentElement.style.display='none'" style="background:none;border:none;color:white;cursor:pointer;">✕</button>
                </div>
                <p>Usa esta herramienta para cifrar tus noticias antes de subirlas al hoster.</p>
                <textarea id="mg-input" placeholder="Pega aquí el JSON de noticias..." style="width:100%;height:60px;background:#020617;border:1px solid #334155;color:#94a3b8;border-radius:4px;font-size:10px;margin-bottom:8px;padding:5px;"></textarea>
                <button onclick="window._MH.ritualizeData()" style="width:100%;background:#2563eb;color:white;border:none;padding:5px;border-radius:4px;cursor:pointer;font-weight:bold;">Cifrar para Mahoraga</button>
                <div id="mg-output-box" style="display:none;margin-top:10px;">
                    <p style="color:#00ff00;">¡Convertido! Copia esto al news.json:</p>
                    <input id="mg-output" readonly style="width:100%;background:#020617;border:1px solid #00ff00;color:white;padding:3px;font-size:9px;" onclick="this.select()">
                </div>
            `;
            document.body.appendChild(chamber);

            // Botón flotante para abrir
            const fab = document.createElement('button');
            fab.innerHTML = '☸️';
            fab.style.cssText = 'position:fixed;bottom:10px;right:10px;z-index:9999;width:35px;height:35px;border-radius:50%;background:#1e293b;border:1px solid #00ff00;color:#00ff00;cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center;';
            fab.onclick = () => {
                const c = document.getElementById('mahoraga-chamber');
                c.style.display = c.style.display === 'none' ? 'block' : 'none';
            };
            document.body.appendChild(fab);
        },

        // Helper para el Master
        ritualizeData() {
            const input = document.getElementById('mg-input').value;
            if (!input) return;
            try {
                // Minificar y añadir sal
                const json = JSON.stringify(JSON.parse(input));
                const salted = json + CONFIG.SALT;
                const encoded = btoa(salted);
                const final = 'mg:' + encoded;

                document.getElementById('mg-output').value = final;
                document.getElementById('mg-output-box').style.display = 'block';
            } catch (e) {
                alert("Error: El JSON no es válido.");
            }
        },

        // ☸️ Paso 8: Escudo XSS (Sanitizer)
        sanitizer(str) {
            if (typeof str !== 'string') return str;
            return str.replace(/[<>"'/]/g, m => ({
                '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '/': '&#47;'
            }[m]));
        },

        invoke() {
            // Reconocimiento inmediato (síncrono pero rápido)
            this.recognizeMaster();

            // Ejecución diferida para NO bloquear First Contentful Paint (Lighthouse +100)
            const deferredInit = () => {
                this.checkTerritory();
                this.initFrameBusting();
                this.initHoneypots();
                this.shadowLogic();
                this.initInteractionDefense();
                this.initAIBotBlock(); // 🚫 Anti-AI
                this.initTextPoison(); // ☠️ Text Poison
                this.initDomGuard(); // 🛡️ INTEGRITY GUARD
                this.initAntiDebug();
            };

            if (window.requestIdleCallback) {
                window.requestIdleCallback(deferredInit);
            } else {
                setTimeout(deferredInit, 2000); // Fallback amigable
            }
        }
    };

    // ☸️ EXPOSICIÓN INMEDIATA
    // Exponemos el objeto ANTES de invocar para evitar que app.js no lo encuentre
    window._MH = Mahoraga;
    Mahoraga.invoke();

})();
