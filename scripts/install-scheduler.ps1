param(
  [switch]$Uninstall = $false
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$RunnerScript = Join-Path $RepoRoot "scripts\auto-newsroom.ps1"

$Slots = @(
  @{ Name = "CholofinoNewsroom_0545"; Time = "05:45" },
  @{ Name = "CholofinoNewsroom_1145"; Time = "11:45" },
  @{ Name = "CholofinoNewsroom_1645"; Time = "16:45" },
  @{ Name = "CholofinoNewsroom_1930"; Time = "19:30" }
)

if ($Uninstall) {
  foreach ($s in $Slots) {
    Unregister-ScheduledTask -TaskName $s.Name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output ("Eliminada tarea: " + $s.Name)
  }
  exit 0
}

$ArgString = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunnerScript`" -Limit 3 -WithVideo"

foreach ($s in $Slots) {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $ArgString -WorkingDirectory $RepoRoot.Path
  $trigger = New-ScheduledTaskTrigger -Daily -At $s.Time
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskName $s.Name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Output ("Programada $($s.Name) todos los dias a las $($s.Time) ECT")
}

Write-Output "`nListo: 4 corridas diarias x 3 notas = hasta 12 publicaciones diarias automaticas."
