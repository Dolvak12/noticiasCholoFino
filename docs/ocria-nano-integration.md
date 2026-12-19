# Evaluación e Integración de `OCRia-nano-1.5` (LlamaIndex LiteParse)

## Qué es (verificado en documentación oficial y Hugging Face)
- **Modelo:** `llamaindex/OCRia-nano` (v1.5 ≈ **32M parámetros**; v1 ≈ 8.1M).
- **Arquitectura:** Pipeline ONNX optimizado para **CPU** (sin requerir GPU dedicada): detector de líneas, enrutador de escritura y `LayoutNet` para estructura de documento y tablas.
- **Ejecutor:** `liteparse` (CLI, Python, Node.js o WebAssembly). Extrae texto nativo primero y activa OCR solo en páginas escaneadas o sin capa de texto.
- **Estado actual en el servidor:** **No instalado aún** en el contenedor de Oracle; el adaptador [ocrDocumentParser.ts](../apps/pipeline/src/ingest/ocrDocumentParser.ts) detecta la disponibilidad real del binario y falla de forma segura (`runtime_unavailable`, `requiresHumanReview: true`) sin inventar resultados.

## Instalación en worker CPU (Oracle ARM64 / Linux)
```bash
pip install liteparse
python3 -c "from liteparse import models; models.pull('ocria-nano')"
```

## Reglas editoriales obligatorias para documentos OCR
1. Deduplicar siempre por `sha256` antes de procesar.
2. Registrar `sourceUrl`, `institution` y `documentDate` en los metadatos.
3. **Prohibido** publicar cifras, multas o presupuestos extraídos por OCR sin revisión humana cuando `confidenceEstimate < 0.72` o en tablas numéricas complejas.
4. Tratar el texto OCR como insumo documental para el redactor/benchmark, nunca como verdad verificada automáticamente.
