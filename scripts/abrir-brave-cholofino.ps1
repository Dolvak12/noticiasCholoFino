param(
  [string]$Url = "https://www.facebook.com/profile.php?id=61596934272297",
  [int]$Port = 9222
)

$ErrorActionPreference = "Stop"

$braveCandidates = @(
  "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
  "${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe",
  "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application\brave.exe"
)
$chromeCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

$exe = ($braveCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1)
$isBrave = $true
if (-not $exe) {
  $exe = ($chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1)
  $isBrave = $false
}

if (-not $exe) {
  Write-Error "No se encontró Brave ni Chrome instalado en las rutas estándar."
  exit 1
}

$profileDir = if ($isBrave) {
  Join-Path $env:LOCALAPPDATA "BraveSoftware\Cholofino-Profile"
} else {
  Join-Path $env:LOCALAPPDATA "Google\Chrome\Cholofino-Profile"
}

if (-not (Test-Path $profileDir)) {
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
}

Write-Host "Abriendo navegador real ($exe)"
Write-Host "Perfil persistente Cholofino: $profileDir"
Write-Host "Puerto CDP: $Port"

Start-Process -FilePath $exe -ArgumentList @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=`"$profileDir`"",
  "--no-first-run",
  "--no-default-browser-check",
  $Url
)

Start-Sleep -Seconds 2

try {
  $ver = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 5
  Write-Host "CDP ACTIVO OK -> Browser=$($ver.Browser) WebSocket=$($ver.webSocketDebuggerUrl)"
} catch {
  Write-Warning "Brave abrió, pero aún no responde http://127.0.0.1:$Port/json/version ($($_.Exception.Message)). Si ya tenías ese mismo perfil abierto sin --remote-debugging-port, ciérralo y vuelve a correr este script."
}
