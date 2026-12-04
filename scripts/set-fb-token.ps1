param(
  [string]$FbPageToken = $env:FB_PAGE_TOKEN,
  [string]$PageId = "1540779625777323"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

if (-not $FbPageToken) {
  $sec = Read-Host "Pega tu FB_PAGE_TOKEN permanente de Meta (no se mostrara en pantalla)" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    $FbPageToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

$FbPageToken = ($FbPageToken | Out-String).Trim()
if (-not $FbPageToken) {
  throw "FB_PAGE_TOKEN vacio."
}

Write-Output "1/4 Verificando token directo contra Meta Graph API v22.0..."
$verifyRes = Invoke-RestMethod -Uri ("https://graph.facebook.com/v22.0/" + $PageId + "?fields=id,name&access_token=" + [Uri]::EscapeDataString($FbPageToken)) -Method Get
Write-Output ("Token valido para pagina: " + $verifyRes.name + " (" + $verifyRes.id + ")")

Write-Output "2/4 Guardando FB_PAGE_TOKEN en .env local..."
$EnvPath = Join-Path $RepoRoot ".env"
$txt = if (Test-Path $EnvPath) { Get-Content $EnvPath -Raw } else { "" }
if ($txt -match '(?m)^FB_PAGE_TOKEN=.*$') {
  $txt = [Regex]::Replace($txt, '(?m)^FB_PAGE_TOKEN=.*$', "FB_PAGE_TOKEN=$FbPageToken")
} else {
  $txt = $txt.TrimEnd() + "`nFB_PAGE_TOKEN=$FbPageToken`n"
}
[IO.File]::WriteAllText($EnvPath, $txt)

Write-Output "3/4 Cargando FB_PAGE_TOKEN en Vercel Production (dolvak12s-projects)..."
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& vercel env rm FB_PAGE_TOKEN production --yes --scope dolvak12s-projects 2>$null | Out-Null
$FbPageToken | & vercel env add FB_PAGE_TOKEN production --scope dolvak12s-projects | Out-Null
$ErrorActionPreference = $prevEap

Write-Output "4/4 Re-desplegando Vercel y probando estado..."
& vercel deploy --prod --yes --scope dolvak12s-projects | Out-Null
$health = Invoke-RestMethod -Uri "https://cholofino-noticias.vercel.app/api/health-monitor/" -Method Get
Write-Output ("fbPageToken=" + $health.envReady.fbPageToken + " | fbStoryReady=" + $health.envReady.fbStoryReady)
