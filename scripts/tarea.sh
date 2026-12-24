#!/usr/bin/env bash
# Corre una tarea del motor sin dejar npm esperando en memoria.
# "npm run pipeline:run" mantenía abiertos dos npm y un tsx (unos 100 MB) mientras duraba el video. Aquí se busca en
# package.json qué archivo corre esa tarea y se abre directo con Node. Lo que no reconoce, lo corre tal cual.
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "${1:-}" = "npm" ] && [ "${2:-}" = "run" ]; then
  original=("$@")
  shift 2
  [ "${1:-}" = "--silent" ] && shift
  archivo=$(cd "$RAIZ" && NODE_OPTIONS= node -p '
    const raiz = require("./package.json").scripts[process.argv[1]] || "";
    const tarea = (raiz.match(/^npm --workspace @cholofino\/pipeline run (\S+)$/) || [])[1];
    const orden = tarea ? require("./apps/pipeline/package.json").scripts[tarea] || "" : "";
    (orden.match(/^tsx (src\/\S+\.ts)$/) || [])[1] || ""' "${1:-}" 2>/dev/null)
  if [ -n "$archivo" ] && [ -f "$RAIZ/apps/pipeline/$archivo" ]; then
    shift
    [ "${1:-}" = "--" ] && shift
    cd "$RAIZ/apps/pipeline"
    exec node --import tsx "$archivo" "$@"
  fi
  set -- "${original[@]}"
fi
exec "$@"
