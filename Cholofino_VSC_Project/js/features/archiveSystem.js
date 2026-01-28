
// ... (Previous imports/code) 
// Actually I need to include the imports if I overwrite the whole file. 
// I viewed the file content in Step 2657. It had NO imports visible at the top, just comments "// ... (Previous imports/code)".
// Wait, Step 2657 showed lines 1-117. 
// Line 2 was `// ... (Previous imports/code)`.
// This means the file I viewed WAS ALREADY TRUNCATED or the user provided a snippet?
// NO, `view_file` shows "Total Lines: 117".
// Ah, `js/app.js` IMPORTED it.
// If `archiveSystem.js` relies on `fetchNews` being passed in (dependency injection), it might not need imports.
// BUT `initArchiveSystem` uses `document.querySelector`.
// Let's look at Step 2657 content again.
// It exports `initArchiveSystem` and `tryRecoverNewsId`.
// It uses `fetch`.
// It uses `document`.
// It seems standalone except for the args passed to `init`.

// Wait, if I overwrite it, I must preserve EVERYTHING.
// Step 2697 showed the file has lines 1-139.
// But lines 1-3 were comments.
// Did I miss imports?
// "The above content shows the entire, complete file contents of the requested file." says the tool output.
// So there are NO imports at the top.
// Okay, I will write the file EXACTLY as it should be.

// === ARCHIVE SYSTEM (Hemeroteca) ===

// Feature 21: Archive Loader & Link Recovery
export async function initArchiveSystem({ fetchNews, renderCards, currentNewsId, openModal }) {
    const ARCHIVE_INDEX = "data/archive/index.json";

    // 1. Load Index
    let months = [];
    try {
        const r = await fetch(ARCHIVE_INDEX);
        if (r.ok) months = await r.json();
    } catch (e) {
        console.warn("No archive index found.");
        // Non-critical, UI just won't show the dropdown
    }

    // Only inject UI if we have an index (optional) OR if we want to show "Current"
    // Actually, let's always inject UI if we want the "Hemeroteca" section to appear even empty
    // But original code returned if empty.
    if (!Array.isArray(months) || months.length === 0) {
        // Fallback: check window refs? 
        // For UI dropdown, we really need the index.json or we'd just list "Archivados" generically.
        // Let's keep original behavior: return if no index.
        // But the user might want to generate the index too?
        // That's a separate task. For now, preserve behavior.
        return;
    }

    // 2. Inject UI (Sidebar Dropdown)
    injectArchiveUI(months, fetchNews, renderCards);

    // 3. Link Recovery (Crucial for user workflow) is handled by app.js calling tryRecoverNewsId
}

function injectArchiveUI(months, fetchNews, renderCards) {
    // ✅ FIX: No inyectar en páginas estáticas (AdsPolicy, Términos, etc.)
    const currentCat = document.body.dataset.category;
    const BLACKLIST = ["AdsPolicy", "Sobre", "Terminos", "Privacidad", "Cookies", "Contacto", "Anúnciate"];
    if (BLACKLIST.includes(currentCat)) return;

    const sidebar = document.querySelector(".sidebar-box"); // Append to first sidebar box or create new
    if (!sidebar) return;

    const container = document.createElement("div");
    container.className = "archive-box";
    container.style.marginTop = "24px";

    container.innerHTML = `
    <h3>🏛️ Archivo Histórico</h3>
    <select id="archiveSelect" class="form-select" style="width:100%; padding:8px; border-radius:8px; border:1px solid var(--border); background:var(--surface);">
      <option value="">Selecciona un mes...</option>
      <option value="current">📍 Volver a Portada (Actual)</option>
      <optgroup label="Archivos Disponibles">
        ${months.map(m => `<option value="${m}">${formatMonth(m)}</option>`).join('')}
      </optgroup>
    </select>
  `;

    sidebar.appendChild(container);

    const select = container.querySelector("#archiveSelect");
    select.addEventListener("change", async (e) => {
        const month = e.target.value;
        if (!month) return;

        try {
            document.body.classList.add("loading");

            // Logic: Current vs Archive
            let items;
            const h1 = document.querySelector("header h1");

            if (month === "current") {
                items = await fetchNews("data/news.json"); // Main feed
                if (h1) h1.innerHTML = `Cholofino <span style="font-weight:300; opacity:0.7">| Portada</span>`;
            } else {
                items = await fetchNews(`data/archive/${month}.json`);
                if (h1) h1.innerHTML = `Cholofino <span style="font-weight:300; opacity:0.7">| Archivo ${month}</span>`;
            }

            renderCards(items);

        } catch (err) {
            alert("No se pudo cargar el contenido: " + err.message);
        } finally {
            document.body.classList.remove("loading");
        }
    });
}

function formatMonth(yyyy_mm) {
    const [y, m] = yyyy_mm.split("-");
    const date = new Date(parseInt(y), parseInt(m) - 1, 1);
    return date.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
}

export async function tryRecoverNewsId(id, fetchNews, openModal) {
    if (!id) return false;

    // 1. Smart Source (from news.json metadata)
    const smartSources = window.__ARCHIVE_REFS || [];

    // 2. Fallback Source (index.json)
    const ARCHIVE_INDEX = "data/archive/index.json";

    let candidates = [...smartSources];

    // If no smart sources, try fetching index
    if (candidates.length === 0) {
        try {
            const r = await fetch(ARCHIVE_INDEX);
            if (r.ok) {
                const months = await r.json();
                if (Array.isArray(months)) candidates = months;
            }
        } catch (e) {
            console.warn("Archive index unreachable");
        }
    }

    // 3. Scan Candidates
    // Scan latest first
    for (const file of candidates.reverse()) {
        // Ensure standard path format "2025-12.json" -> "data/archive/2025-12.json" if needed
        // But our system might store just "2025-12".
        // Let's normalize:
        let path = file;
        if (!path.includes("/")) path = `data/archive/${path.endsWith('.json') ? path : path + '.json'}`;

        try {
            const items = await fetchNews(path);
            const found = items.find(n => n.id === id);
            if (found) {
                console.log(`Recovered news ${id} from archive ${file}`);
                openModal(found);
                return true;
            }
        } catch (e) { continue; }
    }

    return false;
}
