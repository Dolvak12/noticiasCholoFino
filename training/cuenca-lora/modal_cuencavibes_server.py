import hmac
import io
import os
import modal
from fastapi import Header, HTTPException, Response
from pydantic import BaseModel

# API Serverless en GPU con Enrutamiento Sparse MoLE (Mixture of LoRA Experts)
# Soporta 3 backbones destilados seleccionables via CUENCAVIBES_BACKBONE:
#   - flux2_klein_4b (Alemania, 4 pasos, por defecto)
#   - z_image_turbo  (China Alibaba Tongyi-MAI 6B, 8 pasos)
#   - koala_700m     (Corea del Sur KAIST/ETRI 700M, nativo 1024x1024 ultra-ligero)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "torch",
        "torchvision",
        "transformers",
        "accelerate",
        "sentencepiece",
        "protobuf",
        "peft",
        "lycoris-lora",
        "pillow",
        "safetensors",
        "fastapi[standard]",
        "git+https://github.com/huggingface/diffusers.git",
    )
)

volume = modal.Volume.from_name("cholofino-lora-weights", create_if_missing=True)
app = modal.App("cholofino-cuencavibes-lora", image=image)

WEIGHTS_DIR = "/weights"
BACKBONE_KIND = os.environ.get("CUENCAVIBES_BACKBONE", "flux2_klein_4b").strip().lower()
EXPERT_FILES = {
    "cuenca_base": os.environ.get("LORA_FILE_BASE", "cuenca_base.safetensors"),
    "cuenca_transit": os.environ.get("LORA_FILE_TRANSIT", "cuenca_transit.safetensors"),
    "cuenca_centro": os.environ.get("LORA_FILE_CENTRO", "cuenca_centro.safetensors"),
    "cuenca_rios": os.environ.get("LORA_FILE_RIOS", "cuenca_rios.safetensors"),
    "cuenca_barrios": os.environ.get("LORA_FILE_BARRIOS", "cuenca_barrios.safetensors"),
    "default": os.environ.get("CUENCAVIBES_LORA_FILE", "cuencavibes.safetensors"),
}


class ExpertSpec(BaseModel):
    name: str
    weight: float = 0.75
    role: str = "routed"


class GenerateRequest(BaseModel):
    prompt: str
    width: int = 1024
    height: int = 576
    steps: int = 4
    guidance_scale: float = 1.0
    lora_scale: float = 0.88
    routing_domain: str | None = None
    experts: list[ExpertSpec] | None = None
    seed: int | None = None


@app.cls(
    gpu="L4",
    volumes={WEIGHTS_DIR: volume},
    scaledown_window=120,
    secrets=[modal.Secret.from_name("cholofino-lora-secret")],
)
class CuencaVibesServer:
    @modal.enter()
    def load_model(self):
        import torch

        if BACKBONE_KIND == "koala_700m":
            from diffusers import StableDiffusionXLPipeline

            self.pipe = StableDiffusionXLPipeline.from_pretrained(
                "etri-vilab/koala-700m",
                torch_dtype=torch.float16,
            ).to("cuda")
        elif BACKBONE_KIND == "z_image_turbo":
            from diffusers import DiffusionPipeline

            self.pipe = DiffusionPipeline.from_pretrained(
                "Tongyi-MAI/Z-Image-Turbo",
                torch_dtype=torch.bfloat16,
            ).to("cuda")
        else:
            from diffusers import Flux2KleinPipeline

            self.pipe = Flux2KleinPipeline.from_pretrained(
                os.environ.get("CUENCAVIBES_BASE_MODEL", "black-forest-labs/FLUX.2-klein-4B"),
                torch_dtype=torch.bfloat16,
            ).to("cuda")

        self.loaded_adapters: list[str] = []
        for adapter_name, filename in EXPERT_FILES.items():
            full_path = os.path.join(WEIGHTS_DIR, filename)
            if os.path.exists(full_path):
                try:
                    self.pipe.load_lora_weights(
                        WEIGHTS_DIR,
                        weight_name=filename,
                        adapter_name=adapter_name,
                    )
                    self.loaded_adapters.append(adapter_name)
                    print(f"[CuencaVibes MoLE] Experto cargado: {adapter_name} <- {filename}")
                except Exception as exc:
                    print(f"[CuencaVibes MoLE] Omitiendo {adapter_name}: {exc}")

    @modal.fastapi_endpoint(method="POST")
    def generate(
        self,
        req: GenerateRequest,
        authorization: str | None = Header(default=None),
    ):
        import torch

        expected = os.environ.get("CUSTOM_LORA_API_KEY", "").strip()
        if expected:
            supplied = (authorization or "").replace("Bearer ", "").strip()
            if not hmac.compare_digest(supplied, expected):
                raise HTTPException(status_code=401, detail="Unauthorized")

        active_names: list[str] = []
        active_weights: list[float] = []
        if req.experts:
            for exp in req.experts:
                if exp.name in self.loaded_adapters:
                    active_names.append(exp.name)
                    active_weights.append(max(0.1, min(1.3, float(exp.weight))))
        if not active_names:
            fallback_name = (
                "cuenca_base"
                if "cuenca_base" in self.loaded_adapters
                else ("default" if "default" in self.loaded_adapters else None)
            )
            if fallback_name:
                active_names = [fallback_name]
                active_weights = [req.lora_scale]

        if active_names and hasattr(self.pipe, "set_adapters"):
            self.pipe.set_adapters(active_names, adapter_weights=active_weights)

        generator = (
            torch.Generator("cuda").manual_seed(req.seed) if req.seed is not None else None
        )
        width = max(512, min(1280, req.width - (req.width % 16)))
        height = max(512, min(1280, req.height - (req.height % 16)))

        steps = req.steps
        guidance = req.guidance_scale
        if BACKBONE_KIND == "koala_700m":
            steps = max(18, steps)
            guidance = 5.0 if guidance <= 1.0 else guidance
        elif BACKBONE_KIND == "z_image_turbo":
            steps = 8
            guidance = 0.0

        out = self.pipe(
            prompt=req.prompt,
            width=width,
            height=height,
            num_inference_steps=max(4, min(30, steps)),
            guidance_scale=guidance,
            generator=generator,
        ).images[0]

        buf = io.BytesIO()
        out.save(buf, format="WEBP", quality=86)
        return Response(content=buf.getvalue(), media_type="image/webp")
