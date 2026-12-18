# Entrenamiento Sparse MoE / MoLE 100% en la Nube — `cuencavibes`

Este sistema fusiona los hallazgos reales de **China, Corea del Sur, Japón, Europa y EE. UU.** para entrenar y servir estética auténtica de Cuenca a **alta resolución y bajo costo en la nube**, sin tocar la GPU de tu laptop ni saturar el VPS Oracle (952 Mi RAM).

## Matriz de ingeniería global aplicada en CholoFino

| Región / Laboratorio | Ingeniería / Modelo | Qué aporta en nuestro proyecto | Archivo |
| :--- | :--- | :--- | :--- |
| **China** (`Alibaba Tongyi-MAI`, `KwaiVGI DiffMoE`, `EfficientMoE`, `ByteDance USO`, `DeepSeek`) | **`Z-Image-Turbo` (`6B`, 8 pasos)** + **Sparse MoE (`1 compartido + top-1 enrutado`)** + **Desacoplamiento USO** | Modelo ultra-rápido con adaptador `ostris/zimage_turbo_training_adapterV2`, arquitectura `cuenca_base + experto` y limpieza de texto/pose en refs. | [z_image_turbo_china.yaml](./z_image_turbo_china.yaml), [cuencaMoeVisualRouter.ts](../../apps/pipeline/src/media/cuencaMoeVisualRouter.ts) |
| **Corea del Sur** (`KAIST`, `ETRI`, `Nota AI`) | **`KOALA-700M`** (`etri-vilab/koala-700m`, destilación *self-attention* de SDXL, 69% menos parámetros) | Genera **1024×1024 nativo** en <8 GB VRAM (ideal para entrenar y servir barato o rápido en Colab/Kaggle/Modal). | [koala_korea_lokr_1024.yaml](./koala_korea_lokr_1024.yaml) |
| **Japón** (`Kohya`, `LyCORIS`) | **`LyCORIS LoKr`** (factorización por producto de Kronecker) + `AdamW8bit` + `Min-SNR` | Captura texturas finas de calles, tejas y latonería de Cuenca con archivos compactos y cero colapso en datasets de 15–56 fotos. | [koala_korea_lokr_1024.yaml](./koala_korea_lokr_1024.yaml) |
| **Europa / Alemania / Italia** (`Black Forest Labs`, `B-LoRA`) | **`FLUX.2-klein-base-4B`** cuantizado `qfloat8` + captions desacoplados estilo **B-LoRA** | Cabe justo en una **Colab T4 gratis (15 GB)** y separa objetos de textura andina. | [flux2_klein_4b_t4.yaml](./flux2_klein_4b_t4.yaml), [buildCuencaLoraDataset.ts](../../apps/pipeline/src/buildCuencaLoraDataset.ts) |
| **EE. UU.** (`UT Austin / Google RB-Modulation`, `ZipLoRA`, `MoLE`, `Modal.com`) | **Fusión dinámica multi-experto (`set_adapters` MoLE)** + `Modal.com` `$0 idle` | Permite mezclar en vivo `cuenca_base` (0.65) + experto dominante (`0.85`) según la noticia. | [modal_cuencavibes_server.py](./modal_cuencavibes_server.py), [aiEditorialImageGenerator.ts](../../apps/pipeline/src/media/aiEditorialImageGenerator.ts) |

---

## Arquitectura Sparse MoE / MoLE en Producción

Cada nota de Cuenca pasa primero por `routeCuencaVisualExperts(...)`:
- **`cuenca_base`** *(Experto Compartido)*: luz nublada andina neutra, calzada, postes, veredas y estética cotidiana anti-postal.
- **Top-1 Experto Enrutado:**
  - `cuenca_transit` -> buses rojos `#B81D24` con franja blanca y Tranvía sin textos inventados.
  - `cuenca_rios` -> Tomebamba, Yanuncay, orillas de piedra, quebradas, lluvias y arbolado andino (sin buses colados).
  - `cuenca_centro` -> adoquín andino oscuro, teja envejecida, aleros de madera, fachadas encaladas reales.
  - `cuenca_barrios` -> comercios cotidianos con puertas enrollables (*lanfor*), ladrillo/cemento y cables aéreos.

## Pasos para entrenar y conectar en la nube
1. **Generar datasets particionados (`cuencavibes/` + `experts/`):**
   ```bash
   npm --workspace @cholofino/pipeline run lora-dataset
   ```
2. **Entrenar gratis en la nube:** abre [train_cuencavibes_cloud.ipynb](./train_cuencavibes_cloud.ipynb) en **Google Colab** o **Kaggle** (o sube la carpeta a **ModelScope** en China) y entrena primero `cuenca_base` y luego los expertos deseados.
3. **Servir en Modal.com (con límite de gasto estricto en `$30`):**
   ```bash
   modal volume put cholofino-lora-weights ./cuenca_base.safetensors /cuenca_base.safetensors
   modal volume put cholofino-lora-weights ./cuenca_transit.safetensors /cuenca_transit.safetensors
   modal secret create cholofino-lora-secret CUSTOM_LORA_API_KEY="TU_CLAVE"
   modal deploy training/cuenca-lora/modal_cuencavibes_server.py
   ```
4. **Activar en Oracle `.env`:** añade `CUSTOM_LORA_API_URL` y `CUSTOM_LORA_API_KEY`. Mientras no se configuren, el worker en Oracle sigue operando gratis 24/7 con Cloudflare FLUX.2 usando la misma micro-directiva MoE por dominio.
