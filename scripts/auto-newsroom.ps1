param(
  [int]$Limit = 3,
  [switch]$WithVideo = $true,
  [switch]$DryRun = $false
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

$LogsDir = Join-Path $RepoRoot "logs"
if (-not (Test-Path $LogsDir)) { New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null }
$LogFile = Join-Path $LogsDir ("newsroom-" + (Get-Date -Format "yyyy-MM-dd") + ".log")

function Write-Log([string]$Msg) {
  $line = "[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $Msg
  $line | Tee-Object -FilePath $LogFile -Append | Write-Output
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

Write-Log "=== Inicio corrida Cholofino Newsroom (Limit=$Limit, WithVideo=$WithVideo, DryRun=$DryRun) ==="

$flags = @("--", "--limit=$Limit")
if ($WithVideo) { $flags += "--with-video" }
if ($DryRun) { $flags += "--dry-run" }

& npm run pipeline:run @flags 2>&1 | Tee-Object -FilePath $LogFile -Append
if ($LASTEXITCODE -ne 0) {
  Write-Log "ERROR: pipeline:run fallo con codigo $LASTEXITCODE"
  exit $LASTEXITCODE
}

if ($DryRun) {
  Write-Log "Dry-run completado sin cambios."
  exit 0
}

& npm run validate 2>&1 | Tee-Object -FilePath $LogFile -Append
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& npm run build 2>&1 | Tee-Object -FilePath $LogFile -Append
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& git add apps/web/src/content/news apps/web/public/images/news data/published-index.json
$diff = & git diff --staged --name-only
if (-not $diff) {
  Write-Log "Sin noticias nuevas para publicar en esta ventana."
  exit 0
}

& git commit -m "chore(news): publicacion automatica Cholofino" 2>&1 | Tee-Object -FilePath $LogFile -Append
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$tok = (& gh auth token 2>$null)
if ($tok) {
  $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:" + $tok.Trim()))
  & git -c "http.extraheader=AUTHORIZATION: basic $b64" push origin main 2>&1 | Tee-Object -FilePath $LogFile -Append
} else {
  & git push origin main 2>&1 | Tee-Object -FilePath $LogFile -Append
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& vercel deploy --prod --yes --scope dolvak12s-projects 2>&1 | Tee-Object -FilePath $LogFile -Append
Write-Log "=== Corrida completada con exito ==="
