# Monitoreo Destilado en Tiempo Real — RSSHub + changedetection.io (PR #155)

Arquitectura ligera de **cero navegadores pesados** (sin Chrome/Puppeteer) y **cero cookies personales de Meta**, diseñada para destilar ruido social y cambios HTML antes de gastar tokens del LLM.

## Componentes (red interna Docker, sin puertos públicos)

| Servicio | Imagen | Límite RAM | Función destilada |
|---|---|---|---|
| `rsshub` | `diygod/rsshub:latest` | `384m` | Convierte rutas públicas (`cronicacuenca`, `Azuay24`, `GuardiaCiudadanaCuenca`, `BomberosCuenca`, `@cronica_cuenca_`, `@cuenca360ec`, `@PrimiciasEC`, `@AlertaEcuador`) a RSS con `CACHE_TYPE=memory` (`600s`). |
| `changedetection` | `ghcr.io/dgtlmoon/changedetection.io:latest` | `256m` | Vigila 7 portales públicos (`bomberos.gob.ec`, `funcionjudicial.gob.ec`, `ecu911.gob.ec`, `emov.gob.ec`, `guardiaciudadanacuenca.gob.ec`, `gestionderiesgos.gob.ec/category/noticias/`, `cronicacuenca.com`) con `FETCH_BACKEND=html_requests` cada 20 min. |
| Destilador CPU | `apps/pipeline/src/ingest/signalDistiller.ts` | `<2ms/ítem` | Filtra menús/cookies, decodifica leetspeak (`rob4do`, `4rmados`), bloquea **Cuenca (España)** (respetando *Avenida España*), exige territorio Cuenca/Azuay y puntúa `0–100` (`>=55` para entrar). |
| Conector fail-open | `apps/pipeline/src/ingest/sidecarFeedRadar.ts` | caché 15 min | Consume ambos sidecars desde `run.ts`, fuerza `imageUrl: undefined` en redes y nunca bloquea el ciclo si Meta/TikTok responde 403/429. |

## Activación en Oracle Cloud VPS (cuando haya acceso SSH por datos móviles)

```bash
ssh -i "$env:USERPROFILE\.ssh\cholofino_oracle_ed25519" ubuntu@IP_DEL_SERVIDOR
cd /opt/cholofino && git pull --ff-only origin main
docker compose -f docker-compose.worker.yml up -d
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Image}}"
```

Al arrancar `cholofino-video-worker`, `scripts/worker-loop.sh` ejecuta `npm run seed:changedetection --workspace=@cholofino/pipeline` de forma idempotente en segundo plano para registrar los 7 portales en `changedetection`.

## Límites reales honestos
- `RSSHub` corre **sin cookies personales** (`FACEBOOK_COOKIE` vacío). Si Meta aplica muro de login o límite de IP a una ruta de Facebook desde Oracle, esa ruta falla en abierto (`fail-open`) y se mantiene el respaldo pasivo de Tavily + fuentes directas (`el-mercurio-sucesos-wp`, `fiscalia-ecuador-azuay`, radares Bing 7d).
- `changedetection` usa `html_requests` (ultra ligero) y no renderiza JavaScript pesado; si un portal migra a SPA pura, requeriría un backend headless opcional fuera del contenedor principal.
- Se mantiene `ENABLE_CUSTOM_LORA_PROD` sin definir (IA generativa de imágenes aislada fuera de producción).
