# Entrenamiento Sparse MoE / MoLE 100% en la Nube — `cuencavibes`

Este sistema fusiona los hallazgos reales de **China, Corea del Sur, Japón, Europa y EE. UU.** para entrenar y servir estética auténtica de Cuenca **100% en la nube**, sin tocar la GPU de tu laptop ni saturar el VPS Oracle (952 Mi RAM).

**Abrir directo en Google Colab GPU (1 clic):**  
`https://colab.research.google.com/github/Dolvak12/noticiasCholoFino/blob/main/training/cuenca-lora/train_cuencavibes_cloud.ipynb`

---

## Papers arXiv 2025–2026 aplicados e ingeniería en producción

| Región / Laboratorio | Papers / Tecnología 2025–2026 | Qué aplicamos en CholoFino | Archivo |
| :--- | :--- | :--- | :--- |
| **China** (`Alibaba Tongyi-MAI`, `KwaiVGI DiffMoE`, `ByteDance USO/DreamO`, `DeepSeek`, `MeanFlow`) | `Z-Image-Turbo` (arXiv:2511.22699), **`DiffMoE`** (arXiv mar-2025), **`MeanFlow / pMF`** (arXiv may-2025 / ene-2026), **`Flash-DMD`** (arXiv nov-2025), **`USO`** | Enrutador Sparse MoE (`cuenca_base + top-1`), limpieza anti-fuga de texto/logos/poses y config de entrenamiento rápido. | [cuencaMoeVisualRouter.ts](../../apps/pipeline/src/media/cuencaMoeVisualRouter.ts), [z_image_turbo_china.yaml](./z_image_turbo_china.yaml) |
| **Corea del Sur** (`KAIST`, `ETRI`, `Nota AI`) | **`KOALA-700M`** (`etri-vilab/koala-700m`, destilación *self-attention* de SDXL), `BK-SDM` (ECCV) | Backbone por defecto en Colab PEFT: **100% abierto sin gateo**, cacheando latentes y texto fuera de VRAM para entrenar `< 4.5 GB VRAM` en T4 gratis. | [train_cuencavibes_cloud.ipynb](./train_cuencavibes_cloud.ipynb), [koala_korea_lokr_1024.yaml](./koala_korea_lokr_1024.yaml) |
| **Japón** (`Kohya`, `LyCORIS`) | **`LoKr`** (Kronecker) + **`Min-SNR-5`** + **`AdamW8bit`** | Pesado temporal Min-SNR-5 y optimizador 8-bit integrados directo en el entrenamiento PyTorch/PEFT para evitar sobreajuste en 56 fotos. | [train_cuencavibes_cloud.ipynb](./train_cuencavibes_cloud.ipynb) |
| **Europa / Alemania / Italia** (`Black Forest Labs`, `B-LoRA`) | **`FLUX.2-klein-base-4B`**, `B-LoRA`, `LADD` / `DMA2` (sep-2026) | Captions desacoplados estilo B-LoRA + **Calibración Colorimétrica CIE-Lab empírica** (`meanL=49.7, meanA=-0.08, meanB=-0.48`) medida sobre tus 56 fotos reales. | [cuencaColorCalibration.ts](../../apps/pipeline/src/media/cuencaColorCalibration.ts), [flux2_klein_4b_t4.yaml](./flux2_klein_4b_t4.yaml) |
| **EE. UU.** (`UT Austin / Google RB-Modulation`, `MIT rCM/SVDQuant`, `ZipLoRA`, `SiD-DiT`, `OminiControl2`) | `RB-Modulation` (ICLR 2025), **`rCM`** (oct-2025), **`SiD-DiT`** (sep-2025), **`Dense2MoE`** (ICCV 2025), **`MoLE`** (`set_adapters`) | **Edición Delta-Change GPS (85% preservación real)** en `cuencaRef.gpsMatched` + API Serverless Modal multi-experto `$0 idle`. | [aiEditorialImageGenerator.ts](../../apps/pipeline/src/media/aiEditorialImageGenerator.ts), [modal_cuencavibes_server.py](./modal_cuencavibes_server.py) |

### Investigación 2025–2026 verificada: Latinoamérica + Baja VRAM Global

- **Latinoamérica (Brasil):**
  - **UFMG — `SymLoRA` (`arXiv:2504.03719`):** adaptadores simétricos de bajo rango que reducen ~50% el tamaño de los pesos entrenables sin pérdida relevante de calidad.
  - **UNICAMP — `Fisher Information Geodesic Pruning` (`arXiv:2609.16129`):** poda estructural guiada por distancia geodésica en métrica de Fisher, útil para comprimir Vision Transformers y capas densas bajo presupuesto mínimo.
- **EE. UU. + China (`MIT Han Lab` + `Tsinghua` + `NVIDIA`):**
  - **`SVDQuant` & motor `Nunchaku` (`ICLR 2025 Spotlight`):** migra outliers de activaciones a pesos y los absorbe en una rama SVD de alta precisión mientras cuantiza el resto a **W4A4 (4-bit)**, recortando **~3.5×** la VRAM de modelos FLUX con soporte nativo para LoRAs sin re-cuantizar.
  - **`SANA-Sprint` (`NVIDIA / MIT / Tsinghua`, Apache 2.0 abierto):** destilación continua de consistencia (`sCM`) + `LADD` sobre modelos 0.6B/1.6B que comprime 20+ pasos a **1–4 pasos**.
- **China (`Tsinghua / Zhejiang / ByteDance / Alibaba`):** **`FourTune`** (entrenamiento LoRA nativo **W4A4G4** 4-bit end-to-end), **`MPQ-DM`** (`arXiv:2412.11549`, cuantización mixta 2–4 bits con destilación temporal), **`TR-DQ`** (`arXiv:2503.06564`, rotaciones dinámicas por paso), **`Hyper-SD`** (ByteDance) y **`Z-Image-Turbo`** (Alibaba, Apache 2.0 abierto).
- **Europa / Alemania (`Black Forest Labs`):** **`FLUX.2-klein-base-4B` y `FLUX.2-klein-4B`** verificados como **Apache 2.0 abiertos (`gated=False`)** — entrenables directo en Colab Pro L4 (24 GB) en `bf16 + qfloat8`.

### Fix verificado en `KOALA-700M` (corrupción RGB y `FrozenDict`)
El primer intento con `etri-vilab/koala-700m` produjo ruido RGB puro y una excepción `FrozenDict`:
1. `scheduler/scheduler_config.json` usa **`EulerDiscreteScheduler`**, pero reutilizarlo con `add_noise` en entrenamiento rompe el escalado de ruido. Fix: **`DDPMScheduler.from_config(pipe.scheduler.config)`**.
2. `vae/config.json` trae **`"force_upcast": false`** dentro de un `FrozenDict` (`__setattr__` lanza excepción) y desborda en `float16`. Fix: cargar UNet en **`bfloat16`** (cuando L4/Ampere+ lo soporta), convertir **`pipe.vae.to(dtype=torch.float32)`** sin mutar `vae.config`, y en inferencia pedir `output_type='latent'` para decodificar `latents.to(torch.float32) / vae.config.scaling_factor` evitando choque `BFloat16` vs `float32`.
3. **Estabilizadores para modelos destilados:** pérdida **Huber (`delta=0.1`) + Min-SNR-5** + **Offset Noise (`0.05`)** + `GRAD_ACCUM=2` + `clip_grad_norm_(1.0)` con warmup y coseno.

### Entrenamiento `FLUX.2-klein-base-4B` + Dataset Balanceado (`84` fotos de Cuenca, Ecuador)
- **Dataset balanceado v1 (`cuencavibes_balanced_dataset.zip` en R2):** `56` fotos diurnas propias + **`28` fotos diurnas de Cuenca, Ecuador curadas visualmente desde Wikimedia Commons (`CC BY-SA 2.0 / 3.0 / 4.0`)** (`cuenca_transit: 31`, `cuenca_centro: 21`, `cuenca_rios: 16`, `cuenca_barrios: 16`), corrigiendo la falta de datos reales del Río Tomebamba, El Barranco, Puente Roto y barrios.
- **Esquema `ostris/ai-toolkit` verificado en Colab L4:** requiere `type: "sd_trainer"`, `noise_scheduler: "flowmatch"`, `dtype: bf16` (`qfloat8` + `adamw8bit`), desinstalar `kernels` (`0.19.3` choca con `transformers==5.5.3`) y mantener `av` en Python 3.13. Con `600` pasos en L4 entrenó en `26m 23s` produciendo `cuenca_flux2_klein_4b.safetensors` (`46.2 MB`, `AI_TOOLKIT_EXIT_CODE=0`).

### Entrenamiento `FLUX.2-klein-base-4B` v2 (Desacople `cuencabus`/`cuencatram`/`cuencario`)
- **Dataset v2 (`cuencavibes_balanced_v2_dataset.zip` en R2):** `60` muestras deduplicadas con separación estricta de conceptos (`cuencabus: 14`, `cuencatram: 6`, `cuencario: 14`, `cuenca_centro/barrios: 26`), eliminando las `22` ráfagas de Tranvía que contaminaban la franja blanca central de los buses urbanos y filtrando tomas oscuras del río.
- **Resultado verificado en Colab L4 (`800` pasos, `35m 07s`, `lr: 1e-4` `constant`):** produjo `cuenca_flux2_klein_4b_v2.safetensors` (`46.2 MB`, `AI_TOOLKIT_EXIT_CODE=0`) guardado en R2 CDN (`lora-weights/cuenca_flux2_klein_4b_v2.safetensors`).
- **Auditoría visual honesta A/B:**
  - **Río Tomebamba / El Barranco (`flux2_v2_rio_lora.webp`, 9/10):** eliminó por completo la estética de cañón oscuro tropical; parque lineal amplio de césped verde, sauces llorones, cauce pedregoso, sendero ribereño y fachadas claras de El Barranco en lo alto.
  - **Bus urbano (`flux2_v2_bus_lora.webp`, 7.5/10):** separó el bus del Tranvía, pero `v2` todavía forzó una franja blanca horizontal al medio y tapó el guardabarros delantero con una sola puerta.
  - **Corrección real de diseño SITP Cuenca (para producción y `v3`):** los buses urbanos reales de Cuenca llevan **~70% delantero y medio en rojo carmesí sólido** (sin franja blanca horizontal en medio), **corte diagonal gris/plateado a la altura de la rueda trasera**, **~30% trasero en bloque blanco sólido** hasta el techo, **3 puertas derechas con marco negro** y **pasos de rueda circulares abiertos**.

### Flujo iterativo `v2 -> v3 -> v4` sin olvido catastrófico
- **Nunca reentrenes un LoRA antiguo metiendo solo fotos nuevas encima:** en modelos de difusión eso provoca *catastrophic forgetting* y deforma los buses/fachadas ya aprendidos.
- **Protocolo correcto en cada ronda nueva de fotos:**
  1. Mantén el peso `.safetensors` vigente (`v1`, `v2`, ...) versionado en Cloudflare R2 como respaldo e inferencia activa para poder volver atrás al instante.
  2. Agrega las fotos nuevas diurnas limpias al dataset maestro en R2 (`balanced_v3` o subiéndolas y activando `DATASET_MODE = 'custom'` con `CUSTOM_R2_ZIP_URL` / `CUSTOM_R2_MANIFEST_URL` en el notebook) y reentrena un LoRA limpio desde `black-forest-labs/FLUX.2-klein-base-4B` (~35 min en Colab L4), o entrena expertos MoLE modulares (`EXPERTO = 'cuenca_transit'` / `'cuenca_rios'`).

---

## Flujo automatizado en la nube
1. **Generar y publicar dataset limpio en Cloudflare R2 CDN:**
   ```bash
   npm --workspace @cholofino/pipeline run lora-dataset -- --upload-r2
   ```
   Publica `cuencavibes_dataset.zip` y `moe_manifest.json` en Cloudflare R2 para que Google Colab o Kaggle los descarguen directo en segundos sin subir nada desde tu laptop.
2. **Entrenar en GPU T4 gratis en Google Colab:** abre el link de arriba -> Entorno de ejecución **GPU T4** -> **Ejecutar todo**. El loop con `etri-vilab/koala-700m` cachea latentes y encoders primero, entrena el LoRA PEFT en **~3–6 minutos** y guarda `cuenca_base.safetensors` en Google Drive.
3. **Servir en Modal.com (límite estricto en `$30` gratis/mes):**
   ```bash
   modal volume put cholofino-lora-weights ./cuenca_base.safetensors /cuenca_base.safetensors
   modal secret create cholofino-lora-secret CUSTOM_LORA_API_KEY="TU_CLAVE"
   CUENCAVIBES_BACKBONE=koala_700m modal deploy training/cuenca-lora/modal_cuencavibes_server.py
   ```
