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
  "CholofinoNewsroom_1930",
  "CholofinoNewsroom_0600",
  "CholofinoNewsroom_0800",
  "CholofinoNewsroom_1000",
  "CholofinoNewsroom_1200",
  "CholofinoNewsroom_1400",
  "CholofinoNewsroom_1600",
  "CholofinoNewsroom_1800",
  "CholofinoNewsroom_2000",
  "CholofinoNewsroom_2200",
  "CholofinoNewsroom_0500",
  "CholofinoNewsroom_0700",
  "CholofinoNewsroom_0900",
  "CholofinoNewsroom_1100",
  "CholofinoNewsroom_1300",
  "CholofinoNewsroom_1500",
  "CholofinoNewsroom_1700",
  "CholofinoNewsroom_1900",
  "CholofinoNewsroom_2100"
)

# 10 ventanas diarias cada 2 horas (04:00 a 00:00 ECT)
$Slots = @(
  @{ Name = "CholofinoNewsroom_0400"; Time = "04:00" },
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

Write-Output "`nListo: 10 corridas diarias cada 2h (04:00-00:00 ECT) x 2 notas = hasta 20 noticias + videos diarios."
