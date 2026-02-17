
/**
 * 🌦️ Smart Weather Widget (Neural Geo-Location v2.1 - Robust)
 * Uses multi-provider consensus and smarter fallbacks.
 */

const CACHE_KEY = "cf_weather_v4_neural";
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes

function getWeatherIcon(code) {
    if (code === 0) return "☀️";
    if (code >= 1 && code <= 3) return "⛅";
    if (code >= 45 && code <= 48) return "🌫️";
    if (code >= 51 && code <= 67) return "🌧️";
    if (code >= 71 && code <= 77) return "❄️";
    if (code >= 80 && code <= 82) return "🌦️";
    if (code >= 95) return "⛈️";
    return "🌤️";
}

async function resolveLocation() {
    const sources = [
        {
            name: "ipwho.is",
            url: "https://ipwho.is/",
            parse: (j) => j.success ? { lat: j.latitude, lon: j.longitude, city: j.city || j.region } : null
        },
        {
            name: "geojs.io",
            url: "https://get.geojs.io/v1/ip/geo.json",
            parse: (j) => ({ lat: parseFloat(j.latitude), lon: parseFloat(j.longitude), city: j.city || j.region })
        }
    ];

    for (const src of sources) {
        try {
            console.log(`📡 Probing Signal: ${src.name}...`);
            const controller = new AbortController();
            const id = setTimeout(() => controller.abort(), 5000); // 5s timeout (more generous)

            const req = await fetch(src.url, { signal: controller.signal });
            clearTimeout(id);

            if (!req.ok) continue;
            const raw = await req.json();
            const data = src.parse(raw);

            if (data && data.lat && data.lon) {
                console.log(`✅ Signal Locked (${src.name}): ${data.city}`);
                return data;
            }
        } catch (e) {
            console.warn(`⚠️ Signal Lost (${src.name}):`, e);
        }
    }
    throw new Error("Geolocation failed");
}

const GPS_CACHE_KEY = "cf_weather_gps_coords";

export async function initWeather() {
    const el = document.getElementById("weatherPill");
    if (!el) return;

    // Interaction: Click to refine location
    el.style.cursor = "pointer";
    el.title = "Click para actualizar ubicación precisa (GPS)";
    el.onclick = () => refineLocation();

    const txt = document.getElementById("weatherText");
    const icon = document.getElementById("weatherIcon");

    const cached = getCachedData();
    if (cached) {
        render(cached, txt, icon);
        return;
    }

    let lat, lon, city = "Cuenca";

    try {
        txt.textContent = "Analizando...";

        // Step 1: Check for saved GPS Override first
        const savedGPS = localStorage.getItem(GPS_CACHE_KEY);
        if (savedGPS) {
            const parsed = JSON.parse(savedGPS);
            lat = parsed.lat;
            lon = parsed.lon;
            city = "Tu Ubicación"; // Generic name for GPS
            console.log("📍 Using saved GPS coordinates");
            el.classList.remove("weather-needs-gps"); // Remove prompt
            el.title = "Ubicación precisa (GPS)";
        } else {
            // Step 1b: IP Geo Fallback
            const geo = await resolveLocation();
            lat = geo.lat;
            lon = geo.lon;
            city = geo.city || "Cuenca";

            // Add visual prompt if defaulting to generic IP
            el.classList.add("weather-needs-gps");
            el.title = `Ubicación aproximada (${city}). Click para mejorar con GPS.`;
        }

        // Step 2: Weather
        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true&timezone=auto`;
        const wReq = await fetch(weatherUrl);
        if (!wReq.ok) throw new Error("Weather API fail");

        const wData = await wReq.json();
        const temp = Math.round(wData.current_weather.temperature);
        const code = wData.current_weather.weathercode;
        const wIcon = getWeatherIcon(code);

        const data = { city, temp, wIcon, ts: Date.now() };
        saveCache(data);
        render(data, txt, icon);

    } catch (e) {
        console.warn("⚠️ Weather Logic Partial Failure:", e);
        txt.textContent = `${city}: --°C`;
        icon.textContent = "🌤️";
    }
}

// 📍 Manual Refinement (GPS)
function refineLocation() {
    // 1. Legal/Context Check
    const userConsent = confirm(
        "📍 Mejora tu Ubicación\n\n" +
        "Tu proveedor de internet te ubica en un nodo central (ej. La Troncal).\n" +
        "¿Deseas usar el GPS de tu dispositivo para mostrar el clima exacto de tu cantón?\n\n" +
        "Nota: Esto guardará tus coordenadas solo en tu navegador."
    );

    if (!userConsent) return;

    // 2. Technical Check
    if (!navigator.geolocation) {
        alert("Tu navegador no soporta geolocalización.");
        return;
    }

    const txt = document.getElementById("weatherText");
    if (txt) txt.textContent = "📍 Localizando...";

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const coords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
            localStorage.setItem(GPS_CACHE_KEY, JSON.stringify(coords));
            localStorage.removeItem(CACHE_KEY); // Clear old IP cache
            initWeather(); // Reload with new coords
            // Optional: Feedback visual suave en lugar de alert
            console.log("✅ Ubicación actualizada con precisión GPS.");
        },
        (err) => {
            console.warn("GPS Error:", err);
            // Fallback silencioso o mensaje suave
            if (txt) txt.textContent = "Error GPS";
            setTimeout(() => initWeather(), 2000);
        },
        { timeout: 10000, maximumAge: 0, enableHighAccuracy: true }
    );
}

function render(data, txtEl, iconEl) {
    if (txtEl) txtEl.textContent = `${data.city}: ${data.temp}°C`;
    if (iconEl) iconEl.textContent = data.wIcon;
}

function getCachedData() {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (Date.now() - data.ts > CACHE_DURATION) return null;
        return data;
    } catch { return null; }
}

function saveCache(data) {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
}
