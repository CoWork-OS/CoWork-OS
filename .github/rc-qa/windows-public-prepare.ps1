$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:RC_EVIDENCE = Join-Path $env:RUNNER_TEMP rc-evidence
$env:RC_PROFILE = Join-Path $env:RUNNER_TEMP public-updater-profile
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\cowork-os'
$env:RC_EXECUTABLE = Join-Path $installDir 'CoWork OS.exe'
foreach ($name in 'RC_EVIDENCE','RC_PROFILE','RC_EXECUTABLE') {
  "$name=$([Environment]::GetEnvironmentVariable($name))" >> $env:GITHUB_ENV
}
New-Item -ItemType Directory -Force $env:RC_EVIDENCE | Out-Null
Start-Transcript -Path (Join-Path $env:RC_EVIDENCE public-preflight.log)
try {
  $public = (Invoke-RestMethod -Headers @{
    'User-Agent' = 'CoWork-OS-release-QA'
    Accept = 'application/vnd.github+json'
  } -Uri "https://api.github.com/repos/$env:GITHUB_REPOSITORY/releases/latest")
  $latestTag = "v$env:RC_VERSION"
  if ($public.tag_name -ne $latestTag -or $public.draft -or $public.prerelease) {
    throw "Unmodified latest public release does not expose $latestTag."
  }
  $asset = "CoWork-OS-Setup-$env:RC_VERSION.exe"
  $publicSetup = $public.assets | Where-Object name -eq $asset
  if (-not $publicSetup) { throw 'Expected installer is absent from public latest.' }
  $metadataUrl = "https://github.com/$env:GITHUB_REPOSITORY/releases/latest/download/latest.yml"
  Invoke-WebRequest -Uri $metadataUrl -OutFile (Join-Path $env:RC_EVIDENCE latest.yml)
  $meta = Get-Content -Raw (Join-Path $env:RC_EVIDENCE latest.yml)
  if ($meta -notmatch "(?m)^version: $([regex]::Escape($env:RC_VERSION))\s*$" -or
      $meta -notmatch "(?m)^path: $([regex]::Escape($asset))\s*$") {
    throw 'Normal public latest.yml does not point at the expected version and installer.'
  }
  [ordered]@{
    tag = $public.tag_name
    releaseUrl = $public.html_url
    metadata = $metadataUrl
    installerUrl = $publicSetup.browser_download_url
    assetSize = $publicSetup.size
    assetDigest = $publicSetup.digest
  } | ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $env:RC_EVIDENCE public.json)
  if (Test-Path -LiteralPath $installDir) { throw 'The Windows runner is not a clean install surface.' }
  $dir = Join-Path $env:RUNNER_TEMP baseline
  $oldName = "CoWork-OS-Setup-$env:RC_BASELINE.exe"
  gh release download "v$env:RC_BASELINE" --repo $env:GITHUB_REPOSITORY --pattern $oldName --pattern latest.yml --dir $dir
  $baseline = Join-Path $dir $oldName
  $hash = (Get-FileHash -Algorithm SHA512 $baseline).Hash
  $expected = [Convert]::ToBase64String([Convert]::FromHexString($hash))
  if (-not (Select-String -Quiet -SimpleMatch -Path (Join-Path $dir latest.yml) -Pattern $expected)) {
    throw 'The published v0.5.63 installer does not match its release manifest.'
  }
  $process = Start-Process -PassThru -FilePath $baseline -ArgumentList '/S'
  if (-not $process.WaitForExit(240000)) { throw 'The baseline installer timed out.' }
  if ($process.ExitCode -ne 0) { throw "The baseline installer exited $($process.ExitCode)." }
  Stop-Process -Name 'CoWork OS' -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $env:RC_EXECUTABLE)) { throw 'The installed baseline binary was not found.' }
  node ..\harness\.github\rc-qa\windows-profile.mjs seed
} finally {
  Stop-Transcript
}
