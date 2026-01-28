// 🚀 MERGER SYSTEM (Direct Upload)
// Simplificamos todo: Pega tu JSON nuevo -> Pega tu News viejo -> Descarga el Fusionado.

const inpNewItem = document.getElementById("inp-new-item"); // Nueva Noticia
const inpBase = document.getElementById("inp-merge-base");  // News.json actual

window.mergeAndExport = function () {
  const newRaw = inpNewItem.value.trim();
  const baseRaw = inpBase.value.trim();

  if (!newRaw) return alert("Pega primero tu Nueva Noticia (JSON).");
  if (!baseRaw) return alert("Pega primero tu news.json actual.");

  try {
    // 1. Parsear Nueva Noticia
    // Puede ser objeto {} o array [{}]
    let newItem = JSON.parse(newRaw);

    // 2. Parsear Base
    let currentItems = [];
    if (!baseRaw.startsWith("[")) {
      currentItems = JSON.parse(`[${baseRaw.replace(/,\s*$/, "")}]`);
    } else {
      currentItems = JSON.parse(baseRaw);
    }
    if (currentItems.items) currentItems = currentItems.items;

    // 3. Fusión (Nueva va primero)
    // Soporte para si el usuario pegó un array de varias noticias nuevas
    let finalArr = [];
    if (Array.isArray(newItem)) {
      finalArr = [...newItem, ...currentItems];
    } else {
      finalArr = [newItem, ...currentItems];
    }

    // 4. Descarga Directa
    const jsonContent = JSON.stringify(finalArr, null, 2);
    downloadStr(jsonContent, "news.json");

    alert("✅ Fusionado con éxito.\nSe ha descargado el nuevo 'news.json'. Reemplaza el original.");

  } catch (e) {
    alert("Error de sintaxis JSON: " + e.message);
    console.error(e);
  }
};

// Helper de descarga (compartido/duplicado por si acaso)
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
