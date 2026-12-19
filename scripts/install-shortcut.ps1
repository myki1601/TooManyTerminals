# Creates Start Menu and Desktop shortcuts for TooManyTerminals (no admin rights needed).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) { throw "Electron not found at $electron. Run 'npm install' first." }

$shell = New-Object -ComObject WScript.Shell
$targets = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'TooManyTerminals.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'TooManyTerminals.lnk')
)
foreach ($lnkPath in $targets) {
  $lnk = $shell.CreateShortcut($lnkPath)
  $lnk.TargetPath = $electron
  $lnk.Arguments = "`"$root`""
  $lnk.WorkingDirectory = $root
  $lnk.Description = 'TooManyTerminals - organize your Claude Code sessions'
  $ico = Join-Path $root "assets\icon.ico"
  $lnk.IconLocation = if (Test-Path $ico) { "$ico,0" } else { "$electron,0" }
  $lnk.Save()
  Write-Host "Created $lnkPath"
}
