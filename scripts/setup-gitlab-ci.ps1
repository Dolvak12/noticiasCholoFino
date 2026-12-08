param(
  [string]$GitLabToken = $env:GITLAB_TOKEN,
  [string]$ProjectSlug = "noticias-cholo-fino",
  [switch]$TriggerNow = $false
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

if (-not $GitLabToken) {
  $sec = Read-Host "Pega tu GitLab Personal Access Token (con scopes api + write_repository)" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $GitLabToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

$GitLabToken = ($GitLabToken | Out-String).Trim()
if (-not $GitLabToken) {
  throw "Se requiere un GitLab Personal Access Token valido."
}

# Cargar .env local sin imprimir secretos
$EnvPath = Join-Path $RepoRoot ".env"
if (Test-Path $EnvPath) {
  Get-Content $EnvPath | ForEach-Object {
    if ($_ -match '^\s*([^#][^=]+?)\s*=\s*(.*)\s*$') {
      [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2].Trim(), "Process")
    }
  }
}

$GeminiKey = ($env:GEMINI_API_KEY + "").Trim()
$WebhookUrl = ($env:ZAPIER_VIDEO_WEBHOOK_URL + "").Trim()
$GithubTok = (& gh auth token 2>$null | Out-String).Trim()
if (-not $GithubTok) { $GithubTok = ($env:GITHUB_TOKEN + "").Trim() }

if (-not $GeminiKey -or -not $GithubTok -or -not $WebhookUrl) {
  throw "Faltan variables locales requeridas en .env / gh auth token (GEMINI_API_KEY, GITHUB_TOKEN, ZAPIER_VIDEO_WEBHOOK_URL)."
}

$glHeaders = @{
  "PRIVATE-TOKEN" = $GitLabToken
  "Content-Type"  = "application/json"
}

Write-Output "1/5 Consultando usuario en GitLab..."
$glUser = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/user" -Headers $glHeaders -Method Get
$username = $glUser.username
Write-Output "Conectado a GitLab como: $username"

$encodedPath = [Uri]::EscapeDataString("$username/$ProjectSlug")
$altEncodedPath = [Uri]::EscapeDataString("$username/noticiasCholoFino")
$project = $null
try {
  $project = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$encodedPath" -Headers $glHeaders -Method Get
  Write-Output "2/5 Proyecto existente encontrado en GitLab: $($project.web_url)"
} catch {
  try {
    $project = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$altEncodedPath" -Headers $glHeaders -Method Get
    $ProjectSlug = $project.path
    Write-Output "2/5 Proyecto existente encontrado en GitLab: $($project.web_url)"
  } catch {
    $bodyCreate = @{
      name       = "noticiasCholoFino"
      path       = $ProjectSlug
      visibility = "private"
      description = "Espejo automatizado Nivel 2 (Respaldo CI) para Cholofino Noticias Cuenca"
    } | ConvertTo-Json
    $project = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects" -Headers $glHeaders -Method Post -Body $bodyCreate
    Write-Output "2/5 Proyecto creado en GitLab: $($project.web_url)"
  }
}

$projId = $project.id

Write-Output "3/5 Subiendo rama main hacia GitLab (en memoria, sin guardar credenciales en .git/config)..."
$b64Gl = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("oauth2:" + $GitLabToken))
$glRemoteUrl = "https://gitlab.com/$username/$ProjectSlug.git"
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& git -c "http.extraheader=AUTHORIZATION: basic $b64Gl" push $glRemoteUrl main --force
$pushCode = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if ($pushCode -ne 0) {
  throw "Error al hacer git push hacia GitLab (codigo $pushCode). Verifica que el token tenga scope write_repository."
}

function Set-GitLabCiVar([string]$Key, [string]$Value, [bool]$Masked) {
  $payload = @{
    key       = $Key
    value     = $Value
    protected = $false
    masked    = $Masked
    raw       = $true
  } | ConvertTo-Json
  try {
    Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$projId/variables" -Headers $glHeaders -Method Post -Body $payload | Out-Null
    Write-Output "  + Variable creada: $Key (masked=$Masked)"
  } catch {
    $putPayload = @{
      value     = $Value
      protected = $false
      masked    = $Masked
      raw       = $true
    } | ConvertTo-Json
    Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$projId/variables/$Key" -Headers $glHeaders -Method Put -Body $putPayload | Out-Null
    Write-Output "  ~ Variable actualizada: $Key (masked=$Masked)"
  }
}

Write-Output "4/5 Cargando variables CI/CD enmascaradas en GitLab..."
Set-GitLabCiVar "GEMINI_API_KEY" $GeminiKey $true
Set-GitLabCiVar "GITHUB_TOKEN" $GithubTok $true
Set-GitLabCiVar "ZAPIER_VIDEO_WEBHOOK_URL" $WebhookUrl $false

$optionalSecretVars = @("FB_PAGE_TOKEN", "CRON_SECRET", "PIXABAY_API_KEY", "PEXELS_API_KEY", "GROQ_API_KEY", "HF_TOKEN", "CLOUDFLARE_API_TOKEN", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
foreach ($varName in $optionalSecretVars) {
  $val = ([Environment]::GetEnvironmentVariable($varName) + "").Trim()
  if ($val) { Set-GitLabCiVar $varName $val $true }
}

$optionalConfigVars = @("FB_PAGE_ID", "FB_GRAPH_VERSION", "CLOUDFLARE_ACCOUNT_ID", "R2_ENDPOINT", "R2_BUCKET", "R2_PUBLIC_BASE_URL", "TTS_VOICE")
foreach ($varName in $optionalConfigVars) {
  $val = ([Environment]::GetEnvironmentVariable($varName) + "").Trim()
  if ($val) { Set-GitLabCiVar $varName $val $false }
}

Write-Output "5/5 Verificando Pipeline Schedule cada 2 horas (04:15-22:15 ECT)..."
$schedules = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$projId/pipeline_schedules" -Headers $glHeaders -Method Get
$existingSched = $schedules | Where-Object { $_.description -like "*Cholofino Respaldo 2h*" } | Select-Object -First 1

if (-not $existingSched) {
  $schedBody = @{
    description   = "Cholofino Respaldo 2h (04:15-22:15 ECT)"
    ref           = "main"
    cron          = "15 4,6,8,10,12,14,16,18,20,22 * * *"
    cron_timezone = "America/Guayaquil"
    active        = $true
  } | ConvertTo-Json
  $existingSched = Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$projId/pipeline_schedules" -Headers $glHeaders -Method Post -Body $schedBody
  Write-Output "  + Schedule creado ID=$($existingSched.id) activo=$($existingSched.active)"
} else {
  Write-Output "  = Schedule ya existe ID=$($existingSched.id) activo=$($existingSched.active)"
}

if ($TriggerNow) {
  Invoke-RestMethod -Uri "https://gitlab.com/api/v4/projects/$projId/pipeline_schedules/$($existingSched.id)/play" -Headers $glHeaders -Method Post | Out-Null
  Write-Output "  > Corrida manual disparada en GitLab CI."
}

Write-Output "`nLISTO Nivel 2 (GitLab CI gratis) configurado en: $($project.web_url)/-/pipeline_schedules"
