
/**
 * 🔔 PULSE NOTIFICATIONS (Zero-Cost System)
 * Polling client-side to news.json to detect "Breaking News".
 */

const CONFIG = {
    POLL_INTERVAL: 60000, // 60s
    DATA_URL: "data/news.json",
    STORAGE_KEY_LAST_ID: "cf_last_notify_id",
    STORAGE_KEY_PROMPT: "cf_notify_prompt_seen", // Session only
    STORAGE_KEY_MUTED: "cf_notify_is_muted",     // User preference
    STORAGE_KEY_DISMISSED: "cf_notify_dismissed_time", // New Cooldown Key
    KEYWORDS: ["última hora", "urgente", "alerta", "breaking", "atención", "importante"],
};

export function initNotifications() {
    // Expose for console debugging (Global Scope)
    import("./notifications.js").then(mod => window.debugShowPrompt = mod.showSmartPrompt);

    // 1. Inject Bell Icon if missing
    injectBellIcon();

    // 2. Check Permission State
    if (Notification.permission === "granted") {
        startWatchman(); // Starts polling (checks mute inside)
    }
    // ELSE: We normally wait for app.js triggers.

    // ✅ 0.5s "Panic Button" (Aggressive Early Show - First)
    setTimeout(() => {
        if (!document.getElementById("notify-toast")) showSmartPrompt();
    }, 500);

    // SAFETY NET: If after 15s nothing happened (e.g. popups failed), ask politely.
    setTimeout(() => {
        if (!document.getElementById("notify-toast")) {
            console.log("⚠️ [NOTIFY] Safety Net Triggered (15s)");
            showSmartPrompt();
        }
    }, 15000);
}

// === UI: SMART PROMPT (TOAST) ===
export function showSmartPrompt() {
    // 🛑 ANTI-BAN PROTECTION: Respect user choice strictly.
    // If user said "NO" (denied) or "YES" (granted), do NOT annoy them with a prompt.
    if (Notification.permission === "denied" || Notification.permission === "granted") {
        console.log(`🔕 Notify Prompt blocked: Permission is '${Notification.permission}'`);
        return;
    }

    // 1. Cooldown Check (24 Hours)
    const dismissedTime = localStorage.getItem(CONFIG.STORAGE_KEY_DISMISSED);
    if (dismissedTime) {
        const hoursPassed = (Date.now() - parseInt(dismissedTime)) / (1000 * 60 * 60);
        if (hoursPassed < 24) {
            console.log("🔕 Notify Prompt: En periodo de 'Espacio' (Cooldown 24h activo).");
            return;
        }
    }

    // Check if user said "Later" in this session (double check)
    const lastSeen = sessionStorage.getItem(CONFIG.STORAGE_KEY_PROMPT);
    // if (lastSeen) return; 

    // Remove existing if any (prevent dupes)
    const existing = document.getElementById("notify-toast");
    if (existing) existing.remove();

    // Inject CSS for animations
    if (!document.getElementById("notify-css")) {
        const style = document.createElement("style");
        style.id = "notify-css";
        style.innerHTML = `
            @keyframes slideUpFade {
                from { opacity: 0; transform: translateY(20px) scale(0.95); }
                to { opacity: 1; transform: translateY(0) scale(1); }
            }
            @keyframes pulseGlow {
                0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); }
                70% { box-shadow: 0 0 0 10px rgba(239, 68, 68, 0); }
                100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
            }
            .notify-glass {
                background: rgba(15, 23, 42, 0.85);
                backdrop-filter: blur(12px);
                -webkit-backdrop-filter: blur(12px);
                border: 1px solid rgba(255, 255, 255, 0.1);
                box-shadow: 0 20px 40px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(0,0,0,0.2);
            }
            .notify-btn-primary {
                background: linear-gradient(135deg, #ef4444, #dc2626);
                color: white;
                border: none;
                animation: pulseGlow 2s infinite;
                transition: transform 0.2s;
            }
            .notify-btn-primary:hover { transform: scale(1.05); }
            .notify-btn-secondary:hover { background: rgba(255,255,255,0.1) !important; }
        `;
        document.head.appendChild(style);
    }

    // Create Toast
    const toast = document.createElement("div");
    toast.id = "notify-toast";
    toast.className = "notify-glass";
    toast.innerHTML = `
    <div style="display:flex; align-items:flex-start; gap:12px;">
      <div style="background:rgba(239,68,68,0.2); padding:8px; border-radius:12px; font-size:1.5rem;">🔥</div>
      <div>
        <strong style="display:block; font-size:0.95rem; margin-bottom:4px; color:#fff;">¿Te avisamos si pasa algo urgente?</strong>
        <p style="font-size:0.85rem; margin:0; line-height:1.4; color:rgba(255,255,255,0.7);">Recibe solo las noticias más importantes. Sin spam.</p>
      </div>
    </div>
    <div style="margin-top:16px; display:flex; gap:10px; justify-content:flex-end; align-items:center;">
      <button id="btn-later" class="notify-btn-secondary" style="background:transparent; border:none; color:rgba(255,255,255,0.6); padding:8px 12px; font-size:0.85rem; cursor:pointer;">Ahora no</button>
      <button id="btn-allow" class="notify-btn-primary" style="padding:8px 16px; border-radius:8px; font-weight:600; font-size:0.9rem; cursor:pointer;">Sí, activar</button>
    </div>
  `;

    // Styles (Position)
    Object.assign(toast.style, {
        position: "fixed",
        bottom: "24px",
        right: "24px",
        left: "24px", // Mobile
        maxWidth: "380px",
        marginLeft: "auto", // Push to right on Desktop
        borderRadius: "16px",
        padding: "20px",
        zIndex: "10000",
        fontFamily: "'Inter', system-ui, sans-serif",
        animation: "slideUpFade 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards"
    });

    // Mobile Override
    if (window.innerWidth >= 768) {
        toast.style.left = "auto"; // Unset left
    }

    document.body.appendChild(toast);

    // Handlers
    document.getElementById("btn-allow").onclick = () => {
        requestPermission();
        closeToast(toast);
    };

    document.getElementById("btn-later").onclick = () => {
        // "Ahora no" = Silencio por 24 horas
        localStorage.setItem(CONFIG.STORAGE_KEY_DISMISSED, Date.now());
        console.log("🔕 Notify: Usuario pidió espacio (Cooldown 24h).");
        closeToast(toast);
    };
}

function closeToast(el) {
    el.style.transform = "translateY(100px)";
    setTimeout(() => el.remove(), 400);
}

// === LOGIC: PERMISSION & POLLING ===
function requestPermission() {
    Notification.requestPermission().then((perm) => {
        if (perm === "granted") {
            // Unmute if previously muted
            localStorage.removeItem(CONFIG.STORAGE_KEY_MUTED);

            new Notification("✅ Alertas Activadas", {
                body: "Te avisaremos cuando ocurra algo importante en Cuenca.",
                icon: "assets/img/choloFinoLogo.webp",
            });
            startWatchman();
            updateBellIcon();
        }
    });
}

// === WORKER: THE WATCHMAN ===
function startWatchman() {
    console.log("🦾 Pulse Notification System: ONLINE");
    checkNews();
    setInterval(checkNews, CONFIG.POLL_INTERVAL);
    updateBellIcon(); // Update initial state
}

async function checkNews() {
    // 1. Check if Muted locally
    if (localStorage.getItem(CONFIG.STORAGE_KEY_MUTED)) return;

    try {
        const res = await fetch(`${CONFIG.DATA_URL}?t=${Date.now()}`);
        if (!res.ok) return;

        const data = await res.json();
        if (!data || data.length === 0) return;

        const latest = data[0];
        const lastId = localStorage.getItem(CONFIG.STORAGE_KEY_LAST_ID);

        if (latest.id !== lastId && isUrgent(latest)) {
            sendNotification(latest);
            localStorage.setItem(CONFIG.STORAGE_KEY_LAST_ID, latest.id);
        }
        else if (latest.id !== lastId) {
            localStorage.setItem(CONFIG.STORAGE_KEY_LAST_ID, latest.id);
        }

    } catch (e) {
        console.warn("Pulse Check Fail:", e);
    }
}

function isUrgent(item) {
    const text = (item.badge + " " + item.titulo + " " + item.categoria).toLowerCase();
    return CONFIG.KEYWORDS.some((kw) => text.includes(kw));
}

function sendNotification(item) {
    if (document.hidden && Notification.permission === "granted") {
        const n = new Notification(`🚨 ${item.badge || 'Última Hora'}`, {
            body: item.titulo,
            icon: "assets/img/choloFinoLogo.webp",
            image: item.imagen,
            tag: item.id,
            requireInteraction: true
        });

        n.onclick = () => {
            window.focus();
            window.location.reload();
        };
    }
}

// === UI: BELL ICON & TOGGLE ===
function injectBellIcon() {
    const container = document.querySelector(".topbar-right");
    if (!container || document.getElementById("notify-bell")) return;

    const btn = document.createElement("button");
    btn.id = "notify-bell";
    btn.className = "topbar-link";
    btn.type = "button";
    btn.setAttribute("aria-label", "Notificaciones");
    btn.innerHTML = "🔔";
    btn.title = "Notificaciones";

    btn.onclick = () => {
        if (Notification.permission === "granted") {
            // TOGGLE MUTE MODE
            const isMuted = !!localStorage.getItem(CONFIG.STORAGE_KEY_MUTED);
            if (isMuted) {
                // Unmute
                localStorage.removeItem(CONFIG.STORAGE_KEY_MUTED);
                alert("🔊 Alertas REACTIVADAS");
            } else {
                // Mute
                localStorage.setItem(CONFIG.STORAGE_KEY_MUTED, "true");
                alert("🔕 Alertas SILENCIADAS (No te enviaremos nada)");
            }
            updateBellIcon();
        } else if (Notification.permission === "denied") {
            // ✅ BRAVE/BLOCKER STRATEGY: Si está bloqueado, ofrecemos Telegram
            const doTelegram = confirm("⚠️ Las notificaciones web están bloqueadas por tu navegador.\n\n¿Quieres recibir las alertas por Telegram en su lugar?");
            if (doTelegram) {
                window.open("https://t.me/CholofinoSoporteBot?start=web_bell_fallback", "_blank");
            }
        } else {
            requestPermission();
        }
    };

    container.insertBefore(btn, container.lastElementChild);
    updateBellIcon();
}

function updateBellIcon() {
    const btn = document.getElementById("notify-bell");
    if (!btn) return;

    if (Notification.permission === "granted") {
        const isMuted = !!localStorage.getItem(CONFIG.STORAGE_KEY_MUTED);
        btn.innerHTML = isMuted ? "🔕" : "🔔";
        btn.title = isMuted ? "Silenciadas (Click para activar)" : "Activas (Click para silenciar)";
        btn.style.opacity = "1";
    } else if (Notification.permission === "denied") {
        btn.innerHTML = "🔔"; // Keep generic but maybe dim it? Or ⚠️
        btn.style.opacity = "0.5";
        btn.title = "Notificaciones bloqueadas";
    } else {
        btn.innerHTML = "🔔";
        btn.style.opacity = "1";
        btn.title = "Activar Alertas";
    }
}
