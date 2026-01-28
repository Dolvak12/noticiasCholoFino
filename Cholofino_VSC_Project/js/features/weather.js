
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

export async function initWeather() {
    const el = document.getElementById("weatherPill");
    if (!el) return;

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

        // Step 1: Geo
        const geo = await resolveLocation();
        lat = geo.lat;
        lon = geo.lon;
        city = geo.city || "Cuenca";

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
        // Fallback inteligente: si tenemos la ciudad pero falló el clima, mostrar la ciudad
        txt.textContent = `${city}: --°C`;
        icon.textContent = "🌤️";
    }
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
