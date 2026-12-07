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
  "CholofinoNewsroom_2200"
)

# 9 ventanas diarias cada 2 horas (05:00 a 22:00 ECT)
$Slots = @(
  @{ Name = "CholofinoNewsroom_0500"; Time = "05:00" },
  @{ Name = "CholofinoNewsroom_0700"; Time = "07:00" },
  @{ Name = "CholofinoNewsroom_0900"; Time = "09:00" },
  @{ Name = "CholofinoNewsroom_1100"; Time = "11:00" },
  @{ Name = "CholofinoNewsroom_1300"; Time = "13:00" },
  @{ Name = "CholofinoNewsroom_1500"; Time = "15:00" },
  @{ Name = "CholofinoNewsroom_1700"; Time = "17:00" },
  @{ Name = "CholofinoNewsroom_1900"; Time = "19:00" },
  @{ Name = "CholofinoNewsroom_2100"; Time = "21:00" }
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

Write-Output "`nListo: 9 corridas diarias cada 2h (05:00-22:00 ECT) x 2 notas = hasta 18 noticias + videos diarios."
