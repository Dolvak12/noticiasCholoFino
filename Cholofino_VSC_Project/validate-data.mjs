// validate-data.mjs
import fs from "fs";
import path from "path";

const ROOT = process.cwd();

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`JSON inválido en ${filePath}: ${e.message}`);
  }
}

// Acepta varias formas comunes: array directo, {items:[]}, {data:[]}
function asArray(maybe) {
  if (Array.isArray(maybe)) return maybe;
  if (maybe && Array.isArray(maybe.items)) return maybe.items;
  if (maybe && Array.isArray(maybe.data)) return maybe.data;
  if (maybe && Array.isArray(maybe.news)) return maybe.news;
  return null;
}

function parseDate(news) {
  const v = news.fechaISO ?? news.actualizadoISO ?? news.fecha ?? news.updatedAt ?? null;
  if (!v) return { ok: false, value: null, reason: "No tiene fechaISO/actualizadoISO" };
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return { ok: false, value: v, reason: "Fecha no parseable" };
  return { ok: true, value: v, date: d };
}

// Intenta normalizar index.json a un mapping { [id]: "YYYY-MM.json" }
function normalizeIndex(indexObj) {
  let map = {};

  // Caso 1: objeto directo { "id1": "2025-12.json", ... }
  if (indexObj && !Array.isArray(indexObj) && typeof indexObj === "object") {
    // Si viene envuelto
    const candidate =
      indexObj.map ?? indexObj.index ?? indexObj.byId ?? indexObj.mapping ?? indexObj;

    if (candidate && !Array.isArray(candidate) && typeof candidate === "object") {
      // Si el candidate ya luce como {id: "YYYY-MM.json"}
      const keys = Object.keys(candidate);
      // Heurística: si los valores son strings y hay >0 keys
      const looksLikeMap = keys.length > 0 && keys.every(k => typeof candidate[k] === "string");
      if (looksLikeMap) {
        map = candidate;
        return map;
      }
    }
  }

  // Caso 2: array de entries [{id, file}, ...] o [{id, month}, ...]
  if (Array.isArray(indexObj)) {
    for (const it of indexObj) {
      if (!it) continue;
      const id = it.id ?? it.newsId ?? it.key ?? null;
      let file = it.file ?? it.month ?? it.archive ?? it.value ?? null;
      if (!id || !file) continue;
      if (!String(file).endsWith(".json")) file = `${file}.json`;
      map[id] = file;
    }
    return map;
  }

  // Caso 3: array envuelto
  if (indexObj && typeof indexObj === "object") {
    const arr = asArray(indexObj);
    if (arr) return normalizeIndex(arr);
  }

  return map;
}

function listMonthlyFiles(archiveDir) {
  if (!exists(archiveDir)) return [];
  return fs.readdirSync(archiveDir)
    .filter(f => /^\d{4}-\d{2}\.json$/.test(f))
    .map(f => path.join(archiveDir, f));
}

function summarizeErrors(errors) {
  if (errors.length === 0) {
    console.log("\n✅ VALIDACIÓN OK: No se encontraron errores críticos.\n");
    return;
  }
  console.log(`\n❌ Se encontraron ${errors.length} problema(s):\n`);
  for (const e of errors) console.log(" - " + e);
  console.log();
}

function main() {
  const errors = [];
  const warnings = [];

  const newsPath = path.join(ROOT, "data", "news.json");
  const indexPath = path.join(ROOT, "data", "archive", "index.json");
  const archiveDir = path.join(ROOT, "data", "archive");

  if (!exists(newsPath)) errors.push(`No existe ${newsPath}`);
  if (!exists(indexPath)) errors.push(`No existe ${indexPath}`);

  if (errors.length) {
    summarizeErrors(errors);
    process.exit(1);
  }

  // --- NEWS ---
  const newsRaw = readJson(newsPath);
  const newsArr = asArray(newsRaw);
  if (!newsArr) {
    errors.push(`news.json no es un array ni {items:[]}/{data:[]}/{news:[]}. Estructura no reconocida.`);
  } else {
    const idSet = new Set();
    for (let i = 0; i < newsArr.length; i++) {
      const n = newsArr[i];
      const where = `news.json[${i}]`;

      if (!n || typeof n !== "object") {
        errors.push(`${where}: item no es objeto`);
        continue;
      }

      const id = n.id;
      if (!id || typeof id !== "string") errors.push(`${where}: falta id (string)`);
      else {
        if (idSet.has(id)) errors.push(`${where}: id duplicado "${id}"`);
        idSet.add(id);
      }

      if (!n.titulo || typeof n.titulo !== "string") warnings.push(`${where}: falta titulo (string)`);
      if (!n.categoria || typeof n.categoria !== "string") warnings.push(`${where}: falta categoria (string)`);
      if (!n.zona || typeof n.zona !== "string") warnings.push(`${where}: falta zona (string)`);

      const dt = parseDate(n);
      if (!dt.ok) warnings.push(`${where}: fecha problemática (${dt.reason}) valor=${dt.value ?? "null"}`);

      // Flags booleanos (si existen)
      for (const f of ["esPatrocinado","esUltimaHora","esDestacado"]) {
        if (f in n && typeof n[f] !== "boolean") warnings.push(`${where}: ${f} debería ser boolean`);
      }
    }
  }

  // --- ARCHIVE INDEX ---
  const indexRaw = readJson(indexPath);
  const map = normalizeIndex(indexRaw);
  const mapIds = Object.keys(map);

  if (mapIds.length === 0) {
    errors.push(`archive/index.json: no pude inferir un mapping id -> archivo. Revisa su estructura.`);
  } else {
    // Verificar duplicados no aplica porque es objeto final, pero sí valores raros
    for (const id of mapIds) {
      const file = map[id];
      if (typeof file !== "string") {
        errors.push(`index.json: mapping inválido para id=${id} (valor no string)`);
        continue;
      }
      const fileName = file.endsWith(".json") ? file : `${file}.json`;
      const full = path.join(archiveDir, fileName);
      if (!exists(full)) {
        errors.push(`index.json: id="${id}" apunta a "${fileName}" pero el archivo no existe en data/archive/`);
      }
    }
  }

  // --- MONTHLY FILES: ids contenidos vs mapping ---
  const monthlyFiles = listMonthlyFiles(archiveDir);
  const idsInArchive = new Map(); // id -> file
  for (const f of monthlyFiles) {
    const raw = readJson(f);
    const arr = asArray(raw) ?? raw; // muchos archivos mensuales suelen ser array directo
    const items = Array.isArray(arr) ? arr : null;

    if (!items) {
      warnings.push(`${path.basename(f)}: no es array (ni {items/data/news}) — estructura no reconocida`);
      continue;
    }

    for (let i = 0; i < items.length; i++) {
      const n = items[i];
      if (!n || typeof n !== "object") continue;
      const id = n.id;
      if (!id || typeof id !== "string") {
        warnings.push(`${path.basename(f)}[${i}]: item sin id`);
        continue;
      }

      if (idsInArchive.has(id)) {
        errors.push(`Archivo mensual: id duplicado "${id}" aparece en ${path.basename(idsInArchive.get(id))} y también en ${path.basename(f)}`);
      } else {
        idsInArchive.set(id, f);
      }

      // Si el id archivado no está en index.json, queda huérfano para loadById
      if (map && Object.keys(map).length > 0) {
        if (!(id in map)) {
          warnings.push(`Huérfano: id="${id}" está en ${path.basename(f)} pero NO está en archive/index.json`);
        }
      }
    }
  }

  // --- Verificar que cada id del index exista dentro del archivo mensual indicado ---
  if (mapIds.length > 0) {
    for (const id of mapIds) {
      const fileName = map[id].endsWith(".json") ? map[id] : `${map[id]}.json`;
      const full = path.join(archiveDir, fileName);
      if (!exists(full)) continue; // ya reportado arriba

      // si el archivo existe, confirmamos que contiene ese id
      const raw = readJson(full);
      const arr = asArray(raw) ?? raw;
      const items = Array.isArray(arr) ? arr : null;
      if (!items) {
        warnings.push(`${fileName}: estructura no reconocida para validar ids`);
        continue;
      }
      const ok = items.some(n => n && typeof n === "object" && n.id === id);
      if (!ok) {
        errors.push(`index.json inconsistente: id="${id}" apunta a ${fileName} pero NO existe dentro de ese archivo`);
      }
    }
  }

  // --- Output ---
  summarizeErrors(errors);

  if (warnings.length) {
    console.log(`⚠️ Advertencias (${warnings.length}):\n`);
    for (const w of warnings) console.log(" - " + w);
    console.log();
  }

  // Exit code
  process.exit(errors.length ? 1 : 0);
}

main();
