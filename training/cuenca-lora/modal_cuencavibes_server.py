import base64
import hmac
import io
import os
import modal
from fastapi import Header, HTTPException, Response
from pydantic import BaseModel

# API Serverless en GPU para Cholofino (cuesta $0 cuando está en reposo;
# entra en los $30/mes de crédito gratuito recurrente de Modal configurando un límite estricto de $30).
# Sirve el LoRA `cuencavibes.safetensors` sobre FLUX.2 Klein 4B en 2–4 segundos por imagen.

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
        "pillow",
        "safetensors",
        "fastapi[standard]",
        "git+https://github.com/huggingface/diffusers.git",
    )
)

volume = modal.Volume.from_name("cholofino-lora-weights", create_if_missing=True)
app = modal.App("cholofino-cuencavibes-lora", image=image)

WEIGHTS_DIR = "/weights"
DEFAULT_LORA_FILE = os.environ.get("CUENCAVIBES_LORA_FILE", "cuencavibes.safetensors")
BASE_MODEL_ID = os.environ.get("CUENCAVIBES_BASE_MODEL", "black-forest-labs/FLUX.2-klein-4B")


class GenerateRequest(BaseModel):
    prompt: str
    width: int = 1024
    height: int = 576
    steps: int = 4
    guidance_scale: float = 1.0
    lora_scale: float = 0.88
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
        from diffusers import Flux2KleinPipeline

        self.pipe = Flux2KleinPipeline.from_pretrained(
            BASE_MODEL_ID,
            torch_dtype=torch.bfloat16,
        )
        self.pipe.to("cuda")

        lora_path = os.path.join(WEIGHTS_DIR, DEFAULT_LORA_FILE)
        self.lora_loaded = False
        if os.path.exists(lora_path):
            self.pipe.load_lora_weights(WEIGHTS_DIR, weight_name=DEFAULT_LORA_FILE)
            self.lora_loaded = True
            print(f"[CuencaVibes] LoRA cargado desde {lora_path}")
        else:
            print(f"[CuencaVibes] Aviso: no se encontró {lora_path}; usando base destilado.")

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

        if self.lora_loaded:
            try:
                self.pipe.set_adapters(["default_0"], adapter_weights=[req.lora_scale])
            except Exception:
                pass

        generator = (
            torch.Generator("cuda").manual_seed(req.seed) if req.seed is not None else None
        )
        width = max(512, min(1280, req.width - (req.width % 16)))
        height = max(512, min(1280, req.height - (req.height % 16)))

        out = self.pipe(
            prompt=req.prompt,
            width=width,
            height=height,
            num_inference_steps=max(4, min(28, req.steps)),
            guidance_scale=req.guidance_scale,
            generator=generator,
        ).images[0]

        buf = io.BytesIO()
        out.save(buf, format="WEBP", quality=86)
        return Response(content=buf.getvalue(), media_type="image/webp")
