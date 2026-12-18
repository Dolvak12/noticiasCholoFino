# Entrenamiento LoRA Destilado 100% en la Nube — `cuencavibes`

Este paquete aplica los hallazgos de investigación open source de **China, Europa, Japón y EE. UU.** para que entrenes tu propio LoRA de estética cuencana **sin tocar la GPU de tu laptop ni la RAM de Oracle**.

## Síntesis técnica aplicada desde laboratorios globales
- **China (`Alibaba Tongyi Lab · Z-Image-Turbo`, `ModelScope`, `ByteDance UNO / USO / DreamO`):**
  - Config lista para **`Tongyi-MAI/Z-Image-Turbo`** (`6B`, 8 pasos destilados) usando el adaptador de de-destilación **`ostris/zimage_turbo_training_adapterV2`** en [z_image_turbo_china.yaml](./z_image_turbo_china.yaml).
  - Separación explícita estilo vs. objeto (**USO / RB-Modulation**): en producción ya limpiamos texto, logos y pose trasera heredados de la imagen de referencia para no copiar letras borrosas en buses.
- **Alemania / Europa (`Black Forest Labs FLUX.2-klein-base-4B`, `B-LoRA`):**
  - Config cuantizada `qfloat8` para **`FLUX.2-klein-base-4B`** en [flux2_klein_4b_t4.yaml](./flux2_klein_4b_t4.yaml), entrenable gratis en una **T4 de 15 GB** en Google Colab o Kaggle.
  - Captions estilo **B-LoRA / Kohya** que describen explícitamente cada escena en [buildCuencaLoraDataset.ts](../../apps/pipeline/src/buildCuencaLoraDataset.ts) para que el trigger `cuencavibes` capture la luz andina, veredas desgastadas, postes y colores reales de Cuenca sin sobreajuste.
- **EE. UU. (`UT Austin / Google RB-Modulation`, `MIT SVDQuant`, `Modal.com`):**
  - Servidor serverless listo en [modal_cuencavibes_server.py](./modal_cuencavibes_server.py) sobre GPU `L4` (`$0` en reposo; cabe dentro de los `$30/mes` de crédito gratuito de Modal configurando un límite estricto de `$30`).

---

## Paso 1: Generar el dataset limpio (ya automatizado)
```bash
npm --workspace @cholofino/pipeline run lora-dataset
```
Esto filtra tus fotos diurnas propias, excluye tomas desde ventanas/interiores, vallas y buses blancos, y deja los JPG + `.txt` listos en `apps/pipeline/out/lora-dataset/cuencavibes/`.

## Paso 2: Entrenar 100% en la nube (sin tarjeta en Colab / Kaggle / ModelScope)
1. **Google Colab / Kaggle (sin tarjeta):** sube [train_cuencavibes_cloud.ipynb](./train_cuencavibes_cloud.ipynb) junto con `cuencavibes_dataset.zip` y ejecuta todas las celdas (~20–30 min en T4 gratis).
2. **Alternativa china sin tarjeta:** en **ModelScope** (`modelscope.cn` Studio), sube la misma carpeta `cuencavibes/` y usa su flujo gratuito para `Z-Image-Turbo` o `FLUX.2`.
3. Exporta tu archivo resultante `cuencavibes.safetensors`.

## Paso 3: Conectar tu LoRA a CholoFino en producción (24/7)
**Opción gratis de uso por lotes:** genera 30–80 escenas cuencanas directo en la última celda del notebook y súbelas con `npm --workspace @cholofino/pipeline run ingest-cuenca`.  
**Opción serverless automática 24/7 en Modal.com:**
```bash
pip install modal
modal volume put cholofino-lora-weights ./cuencavibes.safetensors /cuencavibes.safetensors
modal secret create cholofino-lora-secret CUSTOM_LORA_API_KEY="TU_CLAVE_SEGURA"
modal deploy training/cuenca-lora/modal_cuencavibes_server.py
```
Luego añade en el `.env` de tu VPS Oracle:
```env
CUSTOM_LORA_API_URL=https://TU-SUBDOMINIO--cholofino-cuencavibes-lora-cuencavibesserver-generate.modal.run
CUSTOM_LORA_API_KEY=TU_CLAVE_SEGURA
CUSTOM_LORA_TRIGGER=cuencavibes
```
El pipeline probará primero tu LoRA en la nube para notas de Cuenca y, si alguna vez falla o se agota el cupo, caerá automáticamente a Cloudflare FLUX.2.
