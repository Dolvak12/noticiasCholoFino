/**
 * 📚 ARCHIVER ASSISTANT
 * Analiza un JSON de noticias y ayuda a separarlo por meses.
 */

const inputArea = document.getElementById("archiver-input");
const outputHistory = document.getElementById("out-history");
const outputClean = document.getElementById("out-clean");
const labelMonth = document.getElementById("archiver-month-label");
const resultsBox = document.getElementById("archiver-results");

window.processArchive = function () {
    const raw = inputArea.value.trim();
    if (!raw) return alert("Pega primero el contenido JSON");

    let items = [];
    try {
        // Intentar parsear. Si falla, el usuario quizás pegó solo los objetos sin corchetes [].
        // Intentamos arreglarlo envolviendo en [] si falla.
        if (!raw.startsWith("[")) {
            items = JSON.parse(`[${raw.replace(/,\s*$/, "")}]`);
        } else {
            items = JSON.parse(raw);
        }
    } catch (e) {
        // Si sigue fallando, puede que tenga "comments" o sea un formato inválido.
        // Asumimos formato array válido de objects.
        alert("Error leyendo JSON. Asegúrate de copiar todo el contenido de news.json.");
        console.error(e);
        return;
    }

    if (!Array.isArray(items)) items = items.items || []; // Soporte por si pegó {items:[...]}

    // 1. Identificar Meses Anteriores (Candidatos a archivo)
    const buckets = {};
    const currentMonthKey = new Date().toISOString().substring(0, 7); // "2026-01"

    items.forEach(item => {
        if (!item.fechaISO) return;
        const key = item.fechaISO.substring(0, 7); // YYYY-MM
        if (!buckets[key]) buckets[key] = [];
        buckets[key].push(item);
    });

    const keys = Object.keys(buckets).sort();
    const cleanItems = [];
    const archivedReferences = [];

    // Procesar cada mes encontrado
    keys.forEach(key => {
        if (key === currentMonthKey) {
            // Mes actual: se queda en cleanItems
            cleanItems.push(...buckets[key]);
        } else {
            // Mes pasado: SE ARCHIVA
            const archiveItems = buckets[key];
            const filename = `${key}.json`;

            // 1. Descargar Archivo del Mes (Automático)
            downloadStr(JSON.stringify(archiveItems, null, 2), filename);

            // 2. Guardar referencia para news.json
            archivedReferences.push({
                "meta": "archive",
                "file": filename,
                "count": archiveItems.length,
                "date": new Date().toISOString()
            });
        }
    });

    if (archivedReferences.length === 0) {
        alert("No encontré noticias antiguas para archivar. Todo parece del mes actual.");
        return;
    }

    // Append all references to clean news
    cleanItems.push(...archivedReferences);

    // 3. Descargar news.json limpio (Automático)
    downloadStr(JSON.stringify(cleanItems, null, 2), "news.json");

    alert(`✅ Proceso Completado.\n\nSe han descargado:\n- ${archivedReferences.length} archivos de historial (guárdalos en data/archive/)\n- 1 news.json limpio (reemplaza el original)`);
};

// Helper para descargar strings como archivos
function downloadStr(content, checkName) {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = checkName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
