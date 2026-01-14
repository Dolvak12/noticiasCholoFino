// validate-data.mjs
import fs from "fs";
import path from "path";

const ROOT = process.cwd();
const STRICT = process.env.STRICT === "1"; // STRICT=1 node validate-data.mjs
const MAX_FEED_CONTENIDO_CHARS = 900; // recomendado 600–1200


// -------------------- utils --------------------
function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function readJson(filePath) {
  const raw = readText(filePath);
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`JSON inválido en ${filePath}: ${e.message}`);
  }
}

// Acepta varias formas comunes: array directo, {items:[]}, {data:[]}, {news:[]}
function asArray(maybe) {
  if (Array.isArray(maybe)) return maybe;
  if (maybe && Array.isArray(maybe.items)) return maybe.items;
  if (maybe && Array.isArray(maybe.data)) return maybe.data;
  if (maybe && Array.isArray(maybe.news)) return maybe.news;
  return null;
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function normalizeFileName(file) {
  const f = String(file || "").trim();
  if (!f) return "";
  return f.endsWith(".json") ? f : `${f}.json`;
}

function baseName(p) {
  return path.basename(p || "");
}

function isMonthlyFileName(name) {
  return /^\d{4}-\d{2}\.json$/.test(name);
}

// Fecha principal: en tu proyecto usas actualizadoISO/fechaISO
function parseDateValue(news) {
  const raw =
    news?.actualizadoISO ??
    news?.fechaISO ??
    news?.fecha ??
    news?.updatedAt ??
    null;

  if (!raw) return { ok: false, value: null, reason: "No tiene actualizadoISO/fechaISO" };

  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return { ok: false, value: raw, reason: "Fecha no parseable" };
  return { ok: true, value: raw, date: d };
}

// -------------------- index normalization --------------------
// Normaliza index.json a mapping { [id]: "YYYY-MM.json" }
function normalizeIndex(indexObj) {
  // Caso 1: objeto directo { "id1": "2025-12.json", ... } (o envuelto)
  if (indexObj && typeof indexObj === "object" && !Array.isArray(indexObj)) {
    const candidate =
      indexObj.map ?? indexObj.index ?? indexObj.byId ?? indexObj.mapping ?? indexObj;

    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      const keys = Object.keys(candidate);
      const looksLikeMap =
        keys.length > 0 && keys.every((k) => typeof candidate[k] === "string");

      if (looksLikeMap) return candidate;
    }
  }

  // Caso 2: array de entries [{id, file}, ...] o [{id, month}, ...]
  if (Array.isArray(indexObj)) {
    const map = {};
    for (const it of indexObj) {
      if (!it || typeof it !== "object") continue;
      const id = it.id ?? it.newsId ?? it.key ?? null;
      const file = it.file ?? it.month ?? it.archive ?? it.value ?? null;
      if (!isNonEmptyString(id) || !isNonEmptyString(file)) continue;
      map[id.trim()] = normalizeFileName(file);
    }
    return map;
  }

  // Caso 3: array envuelto
  if (indexObj && typeof indexObj === "object") {
    const arr = asArray(indexObj);
    if (arr) return normalizeIndex(arr);
  }

  return {};
}

// -------------------- file listing --------------------
function listMonthlyFiles(archiveDir) {
  if (!exists(archiveDir)) return [];
  return fs
    .readdirSync(archiveDir)
    .filter((f) => isMonthlyFileName(f))
    .map((f) => path.join(archiveDir, f));
}

// -------------------- report helpers --------------------
function summarize(errors, warnings) {
  if (errors.length === 0) {
    console.log("\n✅ VALIDACIÓN OK: No se encontraron errores críticos.\n");
  } else {
    console.log(`\n❌ Errores (${errors.length}):\n`);
    for (const e of errors) console.log(" - " + e);
    console.log();
  }

  if (warnings.length) {
    console.log(`⚠️ Advertencias (${warnings.length}):\n`);
    for (const w of warnings) console.log(" - " + w);
    console.log();
  }
}

// -------------------- main --------------------
function main() {
  const errors = [];
  const warnings = [];

  const newsPath = path.join(ROOT, "data", "news.json");
  const indexPath = path.join(ROOT, "data", "archive", "index.json");
  const archiveDir = path.join(ROOT, "data", "archive");

  if (!exists(newsPath)) errors.push(`No existe ${newsPath}`);
  if (!exists(indexPath)) errors.push(`No existe ${indexPath}`);
  if (!exists(archiveDir)) errors.push(`No existe ${archiveDir}`);

  if (errors.length) {
    summarize(errors, warnings);
    process.exit(1);
  }

  // -------------------- NEWS FEED --------------------
  let newsArr = null;
  try {
    const newsRaw = readJson(newsPath);
    newsArr = asArray(newsRaw);
  } catch (e) {
    errors.push(e.message);
  }

  const feedIds = new Set();
  const feedIdToRow = new Map();

  if (!newsArr) {
    errors.push(
      `news.json no es array ni {items/data/news}. Estructura no reconocida.`
    );
  } else {
    for (let i = 0; i < newsArr.length; i++) {
      const n = newsArr[i];
      const where = `news.json[${i}]`;

      if (!n || typeof n !== "object") {
        errors.push(`${where}: item no es objeto`);
        continue;
      }

      const id = n.id;
      if (!isNonEmptyString(id)) {
        errors.push(`${where}: falta id (string no vacío)`);
      } else {
        const idTrim = id.trim();
        if (feedIds.has(idTrim)) {
          errors.push(`${where}: id duplicado "${idTrim}" (ya existe en ${feedIdToRow.get(idTrim)})`);
        } else {
          feedIds.add(idTrim);
          feedIdToRow.set(idTrim, where);
        }
      }

      if (!isNonEmptyString(n.titulo)) warnings.push(`${where}: falta titulo (string)`);
      if (!isNonEmptyString(n.categoria) && !isNonEmptyString(n.category)) warnings.push(`${where}: falta categoria (string)`);
      if (!isNonEmptyString(n.zona)) warnings.push(`${where}: falta zona (string)`);
            // Mantener el FEED liviano: contenido corto o vacío
      if (typeof n.contenido === "string") {
        const len = n.contenido.trim().length;
        if (len > MAX_FEED_CONTENIDO_CHARS) {
          warnings.push(
            `${where}: contenido muy largo (${len} chars). Recomendado mover el cuerpo completo al archivo mensual y dejar solo resumen en news.json.`
          );
        }
      }


      // Fechas
      const dt = parseDateValue(n);
      if (!dt.ok) warnings.push(`${where}: fecha problemática (${dt.reason}) valor=${dt.value ?? "null"}`);

      // Si hay fechaISO y actualizadoISO, revisa coherencia básica
      if (isNonEmptyString(n.fechaISO) && isNonEmptyString(n.actualizadoISO)) {
        const a = new Date(n.actualizadoISO);
        const f = new Date(n.fechaISO);
        if (!Number.isNaN(a.getTime()) && !Number.isNaN(f.getTime()) && a.getTime() < f.getTime()) {
          warnings.push(`${where}: actualizadoISO es menor que fechaISO (posible inconsistencia)`);
        }
      }

      // Flags booleanos (si existen)
      for (const f of ["esPatrocinado", "esUltimaHora", "esDestacado"]) {
        if (f in n && typeof n[f] !== "boolean") warnings.push(`${where}: ${f} debería ser boolean`);
      }
    }
  }

  // -------------------- ARCHIVE INDEX --------------------
  let map = {};
  try {
    const indexRaw = readJson(indexPath);
    map = normalizeIndex(indexRaw);
  } catch (e) {
    errors.push(e.message);
  }

  const mapIds = Object.keys(map);

  if (mapIds.length === 0) {
    errors.push(`archive/index.json: no pude inferir mapping id -> archivo (vacío o estructura rara).`);
  } else {
    for (const id of mapIds) {
      const file = map[id];

      if (!isNonEmptyString(id)) {
        errors.push(`index.json: tiene una key vacía/ inválida`);
        continue;
      }
      if (!isNonEmptyString(file)) {
        errors.push(`index.json: id="${id}" apunta a valor vacío`);
        continue;
      }

      const fileName = normalizeFileName(file);

      // Recomendación: que sea YYYY-MM.json
      if (!isMonthlyFileName(fileName)) {
        warnings.push(`index.json: id="${id}" apunta a "${fileName}" (no es YYYY-MM.json). Recomendado usar meses.`);
      }

      const full = path.join(archiveDir, fileName);
      if (!exists(full)) {
        errors.push(`index.json: id="${id}" apunta a "${fileName}" pero el archivo no existe en data/archive/`);
      }
    }
  }

  // -------------------- MONTHLY FILES: load + id checks --------------------
  const monthlyFiles = listMonthlyFiles(archiveDir);

  const idsInArchive = new Map(); // id -> filePath
  const archiveFileToIds = new Map(); // filePath -> Set(ids)

  for (const f of monthlyFiles) {
    let items = null;

    try {
      const raw = readJson(f);
      const arr = asArray(raw) ?? raw;
      items = Array.isArray(arr) ? arr : null;
    } catch (e) {
      errors.push(e.message);
      continue;
    }

    if (!items) {
      warnings.push(`${baseName(f)}: no es array (ni {items/data/news}) — estructura no reconocida`);
      continue;
    }

    const set = new Set();
    archiveFileToIds.set(f, set);

    for (let i = 0; i < items.length; i++) {
      const n = items[i];
      const where = `${baseName(f)}[${i}]`;

      if (!n || typeof n !== "object") {
        warnings.push(`${where}: item no es objeto`);
        continue;
      }

      const id = n.id;
      if (!isNonEmptyString(id)) {
        warnings.push(`${where}: item sin id`);
        continue;
      }

      const idTrim = id.trim();
      if (set.has(idTrim)) {
        errors.push(`${baseName(f)}: id duplicado dentro del mismo mes "${idTrim}"`);
      } else {
        set.add(idTrim);
      }

      // Duplicado entre archivos mensuales
      if (idsInArchive.has(idTrim)) {
        errors.push(
          `Archivo mensual: id duplicado "${idTrim}" aparece en ${baseName(idsInArchive.get(idTrim))} y también en ${baseName(f)}`
        );
      } else {
        idsInArchive.set(idTrim, f);
      }

      // Huérfano: está en archivo mensual pero no en index.json
      if (mapIds.length > 0 && !(idTrim in map)) {
        warnings.push(`Huérfano: id="${idTrim}" está en ${baseName(f)} pero NO está en archive/index.json`);
      }

      // Duplicado con FEED (esto rompe expectativas: puede “ganar” feed)
      if (feedIds.has(idTrim)) {
        warnings.push(`Colisión: id="${idTrim}" existe en feed (news.json) y también en archive (${baseName(f)}). Evita duplicarlos.`);
      }

      // Fecha recomendada (no obligatoria)
      const dt = parseDateValue(n);
      if (!dt.ok) warnings.push(`${where}: fecha problemática (${dt.reason}) valor=${dt.value ?? "null"}`);
    }
  }

  // -------------------- index -> contenido real --------------------
  if (mapIds.length > 0) {
    for (const id of mapIds) {
      const fileName = normalizeFileName(map[id]);
      const full = path.join(archiveDir, fileName);
      if (!exists(full)) continue; // ya reportado

      let items = null;
      try {
        const raw = readJson(full);
        const arr = asArray(raw) ?? raw;
        items = Array.isArray(arr) ? arr : null;
      } catch (e) {
        errors.push(e.message);
        continue;
      }

      if (!items) {
        warnings.push(`${fileName}: estructura no reconocida para validar ids del index`);
        continue;
      }

      const ok = items.some((n) => n && typeof n === "object" && String(n.id || "").trim() === id.trim());
      if (!ok) {
        errors.push(`index.json inconsistente: id="${id}" apunta a ${fileName} pero NO existe dentro de ese archivo`);
      }
    }
  }

  // -------------------- strict mode --------------------
  if (STRICT && warnings.length) {
    for (const w of warnings) errors.push(`[STRICT] ${w}`);
    warnings.length = 0;
  }

  summarize(errors, warnings);

  process.exit(errors.length ? 1 : 0);
}
function isSafeId(id) {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(String(id || "").trim());
}
if (isNonEmptyString(id) && !isSafeId(id)) {
  warnings.push(`${where}: id contiene caracteres no recomendados (usa [a-zA-Z0-9_-])`);
}

main();
