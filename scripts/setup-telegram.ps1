param(
  [Parameter(Mandatory = $true)]
  [string]$BotToken,

  [string]$AdminChatId = "",
  [string]$ChannelId = "",
  [string]$SiteUrl = "https://cholofino-noticias.vercel.app"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$EnvPath = Join-Path $RepoRoot ".env"
$SiteClean = $SiteUrl.TrimEnd("/")

Write-Host "=== Configuracion de Telegram para Cholofino Noticias ===" -ForegroundColor Cyan

# 1. Validar Bot Token en Telegram
$me = Invoke-RestMethod -Uri "https://api.telegram.org/bot$BotToken/getMe" -Method Get -TimeoutSec 15
if (-not $me.ok) {
  throw "El BotToken no es valido segun la API de Telegram."
}
Write-Host ("Bot verificado: @{0} (id: {1})" -f $me.result.username, $me.result.id) -ForegroundColor Green

# 2. Generar TELEGRAM_WEBHOOK_SECRET aleatorio de 32 hex chars
$bytes = New-Object byte[] 16
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$WebhookSecret = ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""

function Set-DotEnvVar {
  param([string]$File, [string]$Key, [string]$Val)
  $lines = if (Test-Path $File) { Get-Content $File -Encoding UTF8 } else { @() }
  $updated = $false
  $out = @()
  foreach ($line in $lines) {
    if ($line -match "^$([regex]::Escape($Key))=") {
      $out += "$Key=$Val"
      $updated = $true
    } else {
      $out += $line
    }
  }
  if (-not $updated) {
    $out += "$Key=$Val"
  }
  Set-Content -Path $File -Value $out -Encoding UTF8
}

# 3. Guardar en .env local
Set-DotEnvVar -File $EnvPath -Key "TELEGRAM_BOT_TOKEN" -Val $BotToken
Set-DotEnvVar -File $EnvPath -Key "TELEGRAM_WEBHOOK_SECRET" -Val $WebhookSecret
if ($AdminChatId) {
  Set-DotEnvVar -File $EnvPath -Key "TELEGRAM_ADMIN_CHAT_ID" -Val $AdminChatId
}
if ($ChannelId) {
  Set-DotEnvVar -File $EnvPath -Key "TELEGRAM_CHANNEL_ID" -Val $ChannelId
}
Write-Host "Variables guardadas en .env local." -ForegroundColor Green

# 4. Subir variables a Vercel Production
Push-Location $RepoRoot
try {
  $vars = @{
    "TELEGRAM_BOT_TOKEN"      = $BotToken
    "TELEGRAM_WEBHOOK_SECRET" = $WebhookSecret
  }
  if ($AdminChatId) { $vars["TELEGRAM_ADMIN_CHAT_ID"] = $AdminChatId }
  if ($ChannelId) { $vars["TELEGRAM_CHANNEL_ID"] = $ChannelId }

  foreach ($k in $vars.Keys) {
    Write-Host "Subiendo $k a Vercel Production..." -ForegroundColor Yellow
    npx vercel env rm $k production --yes 2>$null | Out-Null
    $vars[$k] | npx vercel env add $k production | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "No se pudo subir $k automaticamente a Vercel; revisa tu sesion con 'npx vercel whoami'."
    }
  }
} finally {
  Pop-Location
}

# 5. Registrar Webhook en Telegram
$webhookUrl = "$SiteClean/api/telegram-webhook/"
$hookPayload = @{
  url             = $webhookUrl
  secret_token    = $WebhookSecret
  allowed_updates = @("message")
} | ConvertTo-Json

$hookRes = Invoke-RestMethod `
  -Uri "https://api.telegram.org/bot$BotToken/setWebhook" `
  -Method Post `
  -ContentType "application/json" `
  -Body $hookPayload `
  -TimeoutSec 15

if (-not $hookRes.ok) {
  throw ("Error registrando webhook de Telegram: {0}" -f ($hookRes | ConvertTo-Json -Compress))
}

Write-Host "Webhook registrado en Telegram -> $webhookUrl" -ForegroundColor Green
Write-Host "Listo: recuerda desplegar en Vercel ('npx vercel --prod --yes') si agregaste variables por primera vez." -ForegroundColor Cyan
