param(
  [int]$Limit = 1,
  [switch]$WithVideo = $true,
  [switch]$DryRun = $false
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

# Asegurar rutas de Node, Git y Python en ejecuciones desatendidas del Programador de Tareas
$ExtraPaths = @(
  "C:\Program Files\nodejs",
  "C:\Program Files\Git\cmd",
  (Join-Path $env:USERPROFILE "AppData\Roaming\npm"),
  (Join-Path $env:USERPROFILE "AppData\Local\Programs\Python\Python312"),
  (Join-Path $env:USERPROFILE "AppData\Local\Programs\Python\Python312\Scripts")
)
foreach ($p in $ExtraPaths) {
  if ((Test-Path $p) -and ($env:PATH -notlike "*$p*")) {
    $env:PATH = "$p;$env:PATH"
  }
}

$LogsDir = Join-Path $RepoRoot "logs"
if (-not (Test-Path $LogsDir)) { New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null }
$LogFile = Join-Path $LogsDir ("newsroom-" + (Get-Date -Format "yyyy-MM-dd") + ".log")

function Write-Log([string]$Msg) {
  $line = "[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $Msg
  $line | Tee-Object -FilePath $LogFile -Append | Write-Output
}

function Invoke-NativeStep([string]$Label, [scriptblock]$Command) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $Command 2>&1 | Tee-Object -FilePath $LogFile -Append
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($code -ne 0) {
    Write-Log "ERROR: $Label fallo con codigo $code"
    exit $code
  }
}

# Cargar .env local si existe (nunca versionado en Git)
$EnvPath = Join-Path $RepoRoot ".env"
if (Test-Path $EnvPath) {
  Get-Content $EnvPath | ForEach-Object {
    if ($_ -match '^\s*([^#][^=]+?)\s*=\s*(.*)\s*$') {
      [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2].Trim(), "Process")
    }
  }
}

if (-not $env:LLM_PROVIDER) { $env:LLM_PROVIDER = "gemini" }
if (-not $env:GEMINI_MODEL) { $env:GEMINI_MODEL = "gemini-3.5-flash-lite" }
if (-not $env:SITE_URL) { $env:SITE_URL = "https://cholofino-noticias.vercel.app" }

Write-Log "=== Inicio corrida Cholofino Newsroom L4 (Limit=$Limit, WithVideo=$WithVideo, DryRun=$DryRun) ==="

if (-not $DryRun) {
  try {
    $hm = Invoke-RestMethod -Uri ($env:SITE_URL.TrimEnd("/") + "/api/health-monitor/") -TimeoutSec 10
    if ($null -ne $hm.rss.hoursSinceLatestPubDate) {
      $hrs = [double]($hm.rss.hoursSinceLatestPubDate)
      if ($hrs -lt 5.5) {
        Write-Log "Nivel 1/2 nube activo (ultima nota hace ${hrs}h < 5.5h). Saltando corrida local para evitar spam y duplicados."
        exit 0
      }
    } else {
      Write-Log "Aviso: health-monitor no devolvio hoursSinceLatestPubDate; continuando respaldo local."
    }
  } catch {
    Write-Log "Aviso: no se pudo consultar health-monitor; continuando respaldo local."
  }
}

$prevEapGh = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$tok = (& gh auth token 2>$null)
$ErrorActionPreference = $prevEapGh

if (-not $DryRun) {
  if ($tok) {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:" + $tok.Trim()))
    Invoke-NativeStep "pre-sync git pull rebase (gh token)" { git -c "http.extraheader=AUTHORIZATION: basic $b64" pull --rebase origin main }
  } else {
    Invoke-NativeStep "pre-sync git pull rebase" { git pull --rebase origin main }
  }
}

$flags = @("--", "--limit=$Limit")
if ($WithVideo) { $flags += "--with-video" }
if ($DryRun) { $flags += "--dry-run" }
else { $flags += "--defer-social" }

Invoke-NativeStep "pipeline:run" { npm run pipeline:run @flags }

if ($DryRun) {
  Write-Log "Dry-run completado sin cambios."
  exit 0
}

Invoke-NativeStep "validate" { npm run validate }
Invoke-NativeStep "build" { npm run build }

Invoke-NativeStep "git add" { git add apps/web/src/content/news apps/web/public/images/news apps/web/public/audio data/published-index.json data/used-images.json data/outbox.json }

$prevEapDiff = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$diff = & git diff --staged --name-only
$ErrorActionPreference = $prevEapDiff

if ($diff) {
  Invoke-NativeStep "git commit" { git commit -m "chore(news): publicacion automatica Cholofino" }

  if ($tok) {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:" + $tok.Trim()))
    Invoke-NativeStep "git pull rebase (gh token)" { git -c "http.extraheader=AUTHORIZATION: basic $b64" pull --rebase origin main }
    Invoke-NativeStep "git push (gh token)" { git -c "http.extraheader=AUTHORIZATION: basic $b64" push origin main }
  } else {
    Invoke-NativeStep "git pull rebase" { git pull --rebase origin main }
    Invoke-NativeStep "git push" { git push origin main }
  }

  Invoke-NativeStep "vercel deploy" { vercel deploy --prod --yes --scope dolvak12s-projects }
  Invoke-NativeStep "pipeline:flush-outbox" { npm run pipeline:flush-outbox }
} else {
  Write-Log "Sin noticias nuevas para publicar en esta ventana."
}

$todayStr = Get-Date -Format "yyyy-MM-dd"
$hourNow = (Get-Date).Hour
$digestMarker = Join-Path $LogsDir ("digest-" + $todayStr + ".done")

if ($WithVideo -and ($hourNow -ge 19) -and ($hourNow -le 21) -and (-not (Test-Path $digestMarker))) {
  Write-Log "Generando y subiendo resumen diario Cuenca en 60 segundos..."
  Invoke-NativeStep "pipeline:digest-video" { npm run pipeline:digest-video }
  Set-Content -Path $digestMarker -Value ("OK " + (Get-Date -Format "o"))
}

Write-Log "=== Corrida completada con exito ==="
