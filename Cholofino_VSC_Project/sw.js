/**
 * ⚡ Service Worker - Cholofino PWA
 * Enables offline access and "Add to Home Screen"
 */

const CACHE_NAME = "cholofino-v1";
const ASSETS = [
    "./",
    "./index.html",
    "./noticia.html",
    "./offline.html", // NEW: Cache fallback page
    "./css/base.css",
    "./css/components.css",
    "./css/pages/section.css",
    "./css/overrides-ui.css",
    "./js/app.js",
    "./js/core/media.js",
    "./js/core/embedGate.js",
    "./js/features/notifications.js",
    "./js/features/uiImprovements.js",
    "./assets/img/choloFinoLogo.webp"
];

// 1. INSTALL: Cache core assets
self.addEventListener("install", (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
    );
});

// 2. ACTIVATE: Cleanup old caches
self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys.map((key) => {
                    if (key !== CACHE_NAME) return caches.delete(key);
                })
            )
        )
    );
});

// 3. FETCH: Network First (Fresh content) -> Fallback to Cache (Offline)
self.addEventListener("fetch", (e) => {
    const url = new URL(e.request.url);

    // Skip chrome-extension schemes or non-http
    if (!url.protocol.startsWith("http")) return;

    // Stale-While-Revalidate for static assets (Images/CSS/JS)
    if (url.pathname.match(/\.(css|js|png|jpg|svg|webp|ico)$/)) {
        e.respondWith(
            caches.match(e.request).then((cached) => {
                const fetchPromise = fetch(e.request).then((netRes) => {
                    // Only cache valid responses
                    if (netRes && netRes.status === 200 && netRes.type === 'basic') {
                        try {
                            const clone = netRes.clone();
                            caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
                        } catch (err) {
                            // Silent fail: sometimes body is used/locked, skip caching
                        }
                    }
                    return netRes;
                });
                return cached || fetchPromise;
            })
        );
        return;
    }

    // Network First for HTML and JSON (News)
    e.respondWith(
        fetch(e.request)
            .then((res) => {
                const clone = res.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
                return res;
            })
            .catch(() => {
                // FALLBACK: If network fails
                return caches.match(e.request).then((cached) => {
                    if (cached) return cached;

                    // If it's a navigation request (HTML), show offline.html
                    if (e.request.mode === 'navigate') {
                        return caches.match('./offline.html');
                    }

                    return null;
                });
            })
    );
});

// 4. PUSH NOTIFICATIONS (Background)
self.addEventListener("push", (e) => {
    // Basic payload handler
    let data = { title: "Cholofino", body: "Nueva noticia disponible", url: "/" };

    try {
        if (e.data) {
            data = e.data.json();
        }
    } catch {
        if (e.data) data.body = e.data.text();
    }

    const options = {
        body: data.body,
        icon: "./assets/img/choloFinoLogo.webp",
        badge: "./assets/img/choloFinoLogo.webp",
        vibrate: [100, 50, 100],
        data: {
            url: data.url || "/"
        },
        actions: [
            { action: "explore", title: "Ver Noticia" }
        ]
    };

    e.waitUntil(
        self.registration.showNotification(data.title, options)
    );
});

// 5. NOTIFICATION CLICK
self.addEventListener("notificationclick", (e) => {
    e.notification.close();

    const urlToOpen = e.notification.data.url;

    e.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
            // If tab is already open, focus it
            for (const client of clientList) {
                if (client.url === urlToOpen && "focus" in client) {
                    return client.focus();
                }
            }
            // Otherwise open new tab
            if (clients.openWindow) {
                return clients.openWindow(urlToOpen);
            }
        })
    );
});
