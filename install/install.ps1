<#
.SYNOPSIS
  Packages, signs and installs Chiaki for Samsung TV on a Samsung TV in Developer Mode (Windows).
.DESCRIPTION
  Usage:  powershell -ExecutionPolicy Bypass -File install\install.ps1 -TvIp 192.168.1.50 -Profile MyProfile
  Requirements: Tizen Studio with the TV extensions, and a signing profile with a Samsung certificate
  that includes your TV's DUID (see INSTALL.md).
  WARNING: this script has not been tested on Windows yet. If a step fails, open an issue with the message.
#>
param(
  [Parameter(Mandatory = $true)][string]$TvIp,
  [Parameter(Mandatory = $true)][string]$Profile,
  [string]$StudioPath = $(if ($env:TIZEN_STUDIO) { $env:TIZEN_STUDIO } else { Join-Path $env:USERPROFILE 'tizen-studio' })
)
$ErrorActionPreference = 'Stop'

$sdb   = Join-Path $StudioPath 'tools\sdb.exe'
$tizen = Join-Path $StudioPath 'tools\ide\bin\tizen.bat'
$here  = Split-Path -Parent $MyInvocation.MyCommand.Path
$app   = Join-Path (Split-Path -Parent $here) 'chiaki\mod'

if (-not ((Test-Path $sdb) -and (Test-Path $tizen))) {
  throw "Tizen Studio not found in $StudioPath (pass another folder with -StudioPath)."
}
if (-not (Test-Path (Join-Path $app 'config.xml'))) { throw "Cannot find $app\config.xml" }

Write-Host "== Connecting to the TV ($TvIp)"
& $sdb connect "${TvIp}:26101" | Out-Host
$target = $null
foreach ($line in (& $sdb devices)) {
  if ($line -match '^\s*(\S+)\s+device\b' -and $Matches[1].StartsWith($TvIp)) { $target = $Matches[1]; break }
}
if (-not $target) {
  throw "The TV is not listed as 'device' in 'sdb devices'. Is Developer Mode on, with this computer's IP added (and the TV restarted)?"
}

Write-Host "== Packaging and signing"
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("chiaki-" + [guid]::NewGuid().ToString('N'))
$workApp = Join-Path $work 'app'
$workOut = Join-Path $work 'out'
New-Item -ItemType Directory -Force -Path $workApp, $workOut | Out-Null
try {
  Copy-Item -Path (Join-Path $app '*') -Destination $workApp -Recurse -Force
  Get-ChildItem -Path $workApp -Recurse -Force -File |
    Where-Object { $_.Name -in @('.DS_Store', 'author-signature.xml') -or $_.Name -like 'signature*.xml' -or $_.Extension -eq '.wgt' } |
    Remove-Item -Force

  & $tizen package -t wgt -s $Profile -o $workOut -- $workApp
  $wgt = Get-ChildItem -Path $workOut -Filter *.wgt | Select-Object -First 1
  if (-not $wgt) { throw "Packaging failed: no .wgt was produced. Check the profile name ('$Profile')." }

  Write-Host "== Installing"
  & $tizen install -n $wgt.Name -s $target -- $workOut

  Write-Host "== Launching"
  $cfg = Get-Content (Join-Path $app 'config.xml') -Raw
  if ($cfg -match '<tizen:application id="([^"]+)"') {
    & $tizen run -p $Matches[1] -s $target
  }
  Write-Host "== Done."
}
finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
