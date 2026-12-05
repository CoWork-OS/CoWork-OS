$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:RC_EVIDENCE = Join-Path $env:RUNNER_TEMP rc-evidence
New-Item -ItemType Directory -Force $env:RC_EVIDENCE | Out-Null
Start-Transcript -Path (Join-Path $env:RC_EVIDENCE installer.log)
try {
  # Same default location as scripts/install-windows.ps1.
  $installDir = Join-Path $env:LOCALAPPDATA 'Programs\cowork-os'
  $env:RC_EXECUTABLE = Join-Path $installDir 'CoWork OS.exe'
  $rc = @(Get-ChildItem release\*.exe)
  if ($rc.Count -ne 1 -or $rc[0].Name -notlike "*$env:RC_VERSION*") {
    throw 'Expected precisely one candidate NSIS installer with the RC version.'
  }
  $old = Join-Path $env:RUNNER_TEMP "baseline\CoWork-OS-Setup-$env:RC_BASELINE.exe"

  function Invoke-QuietInstaller($installer, $label) {
    Write-Host "Running $label using $installer"
    $process = Start-Process -PassThru -FilePath $installer -ArgumentList '/S'
    if (-not $process.WaitForExit(240000)) { throw "$label timed out" }
    if ($process.ExitCode -ne 0) { throw "$label exited $($process.ExitCode)" }
    Stop-Process -Name 'CoWork OS' -Force -ErrorAction SilentlyContinue
  }
  function Assert-Installed() {
    if (-not (Test-Path -LiteralPath $env:RC_EXECUTABLE)) {
      throw 'CoWork OS.exe missing from the per-user Programs install directory.'
    }
  }

  if (Test-Path -LiteralPath $installDir) { throw 'The Windows runner is not a clean install surface.' }
  $env:RC_PROFILE = Join-Path $env:RUNNER_TEMP rc-clean-profile
  Invoke-QuietInstaller $rc[0].FullName "clean $env:RC_VERSION install"
  Assert-Installed
  node ..\harness\.github\rc-qa\windows-profile.mjs clean

  $uninstaller = Join-Path $installDir 'Uninstall CoWork OS.exe'
  if (-not (Test-Path -LiteralPath $uninstaller)) { throw 'The NSIS uninstaller is missing.' }
  Invoke-QuietInstaller $uninstaller 'clean-leg uninstall'
  for ($i = 0; $i -lt 30 -and (Test-Path -LiteralPath $env:RC_EXECUTABLE); $i++) {
    Start-Sleep -Seconds 1
  }
  if (Test-Path -LiteralPath $env:RC_EXECUTABLE) { throw 'Clean leg executable remains after uninstall.' }

  $env:RC_PROFILE = Join-Path $env:RUNNER_TEMP baseline-and-upgrade-profile
  Invoke-QuietInstaller $old 'released v0.5.63 install'
  Assert-Installed
  node ..\harness\.github\rc-qa\windows-profile.mjs seed
  Invoke-QuietInstaller $rc[0].FullName "in-place Windows upgrade to $env:RC_VERSION"
  Assert-Installed
  node ..\harness\.github\rc-qa\windows-profile.mjs verify

  $env:COWORK_QA_DESKTOP_EXECUTABLE = $env:RC_EXECUTABLE
  $env:COWORK_RC_QA_PROFILE = $env:RC_PROFILE
  $env:TMP = $env:TEMP = Join-Path $env:RC_EVIDENCE personal-apps
  New-Item -ItemType Directory -Force $env:TEMP | Out-Null
  $smoke = Get-Content -Raw scripts\qa\personal-apps-smoke.mjs
  $line = 'const profile = path.join(output, "profile");'
  if (-not $smoke.Contains($line)) { throw 'Failed to locate the exact migration smoke profile setup.' }
  $smoke.Replace($line, 'const profile = process.env.COWORK_RC_QA_PROFILE ?? path.join(output, "profile");') |
    Set-Content -Encoding utf8 scripts\qa\.rc-schema-smoke.mjs
  node scripts\qa\.rc-schema-smoke.mjs --schema-migration
  node ..\harness\.github\rc-qa\windows-profile.mjs verify-after-migration
} finally {
  Stop-Transcript
}
