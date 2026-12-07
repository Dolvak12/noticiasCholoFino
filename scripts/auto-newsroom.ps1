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
  $ecTz = [TimeZoneInfo]::FindSystemTimeZoneById("SA Pacific Standard Time")
  $ecNow = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ecTz)
  $ecMins = $ecNow.Hour * 60 + $ecNow.Minute
  if ($ecMins -lt 315 -or $ecMins -gt 1290) {
    Write-Log ("Horario nocturno/transicion ECT (" + $ecNow.ToString("HH:mm") + " ECT). Saltando corrida local para evitar duplicados.")
    exit 0
  }

  $hrs = $null
  $siteBase = $env:SITE_URL.TrimEnd("/")
  try {
    $hm = Invoke-RestMethod -Uri ($siteBase + "/api/health-monitor/") -TimeoutSec 10
    if ($null -ne $hm.rss.hoursSinceLatestPubDate) {
      $hrs = [double]($hm.rss.hoursSinceLatestPubDate)
    }
  } catch {
    Write-Log "Aviso: no se pudo consultar health-monitor; probando fallback /rss.xml."
  }
  if ($null -eq $hrs) {
    try {
      $rssResp = Invoke-WebRequest -Uri ($siteBase + "/rss.xml") -UseBasicParsing -TimeoutSec 10
      if ($rssResp.Content -match '<item>[\s\S]*?<pubDate>([^<]+)</pubDate>') {
        $pubDto = [DateTimeOffset]::Parse($Matches[1])
        $hrs = [Math]::Round(([Math]::Max(0, ([DateTimeOffset]::UtcNow - $pubDto).TotalHours)), 2)
      }
    } catch {
      Write-Log "Aviso: tampoco se pudo leer /rss.xml; continuando respaldo local."
    }
  }
  if ($null -ne $hrs -and $hrs -lt 6.0) {
    Write-Log "Niveles 1-3 nube activos (ultima nota hace ${hrs}h < 6.0h). Saltando corrida local para evitar spam y duplicados."
    exit 0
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

  Invoke-NativeStep "git add outbox sync" { git add apps/web/src/content/news data/outbox.json }
  $prevEapOutboxDiff = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $outboxDiff = & git diff --staged --name-only
  $ErrorActionPreference = $prevEapOutboxDiff
  if ($outboxDiff) {
    Invoke-NativeStep "git commit outbox" { git commit -m "chore(news): actualizar outbox y estado FB" }
    if ($tok) {
      $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:" + $tok.Trim()))
      Invoke-NativeStep "git pull rebase outbox (gh token)" { git -c "http.extraheader=AUTHORIZATION: basic $b64" pull --rebase origin main }
      Invoke-NativeStep "git push outbox (gh token)" { git -c "http.extraheader=AUTHORIZATION: basic $b64" push origin main }
    } else {
      Invoke-NativeStep "git pull rebase outbox" { git pull --rebase origin main }
      Invoke-NativeStep "git push outbox" { git push origin main }
    }
  }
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
