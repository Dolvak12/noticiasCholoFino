param(
  [switch]$Uninstall = $false
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$RunnerScript = Join-Path $RepoRoot "scripts\auto-newsroom.ps1"

$LegacySlots = @(
  "CholofinoNewsroom_0545",
  "CholofinoNewsroom_1145",
  "CholofinoNewsroom_1645",
  "CholofinoNewsroom_1930"
)

# 9 ventanas diarias cada 2 horas (06:00 a 22:00 ECT)
$Slots = @(
  @{ Name = "CholofinoNewsroom_0600"; Time = "06:00" },
  @{ Name = "CholofinoNewsroom_0800"; Time = "08:00" },
  @{ Name = "CholofinoNewsroom_1000"; Time = "10:00" },
  @{ Name = "CholofinoNewsroom_1200"; Time = "12:00" },
  @{ Name = "CholofinoNewsroom_1400"; Time = "14:00" },
  @{ Name = "CholofinoNewsroom_1600"; Time = "16:00" },
  @{ Name = "CholofinoNewsroom_1800"; Time = "18:00" },
  @{ Name = "CholofinoNewsroom_2000"; Time = "20:00" },
  @{ Name = "CholofinoNewsroom_2200"; Time = "22:00" }
)

foreach ($old in $LegacySlots) {
  Unregister-ScheduledTask -TaskName $old -Confirm:$false -ErrorAction SilentlyContinue
}

if ($Uninstall) {
  foreach ($s in $Slots) {
    Unregister-ScheduledTask -TaskName $s.Name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output ("Eliminada tarea: " + $s.Name)
  }
  exit 0
}

$ArgString = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunnerScript`" -Limit 2 -WithVideo"

foreach ($s in $Slots) {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $ArgString -WorkingDirectory $RepoRoot.Path
  $trigger = New-ScheduledTaskTrigger -Daily -At $s.Time
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskName $s.Name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Output ("Programada $($s.Name) todos los dias a las $($s.Time) ECT")
}

Write-Output "`nListo: 9 corridas diarias cada 2h (06:00-22:00 ECT) x 2 notas = hasta 18 noticias + videos diarios."
