# Rebuild the Windows installer on the operator's Windows build PC.
# Run through build-windows.cmd from any terminal; see docs/DESKTOP.md.
#   -NoPull   build the checkout as it is
#   -Install  reinstall every project's dependencies even if their lockfiles match
#   -Smoke    run the packaged smoke check (needs LUMEN_SMOKE_ACCOUNTS_FILE)
param([switch]$NoPull, [switch]$Install, [switch]$Smoke)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or [Environment]::Is64BitOperatingSystem -ne $true) { throw 'Build the Windows installer on 64-bit Windows.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

function Step($message) { Write-Host "`n==> $message" -ForegroundColor Cyan }
function Invoke-Checked($command, [string[]]$arguments) {
  & $command @arguments
  if ($LASTEXITCODE -ne 0) { throw "$command $($arguments -join ' ') failed with exit code $LASTEXITCODE" }
}

# Visual Studio C++/WDK environment, unless this is already a developer shell.
if (!$env:VSINSTALLDIR) {
  Step 'Loading the Visual Studio 2022 build environment'
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  if (!(Test-Path $vswhere)) { throw 'Visual Studio Installer was not found. Install Visual Studio 2022 Build Tools first.' }
  $vs = & $vswhere -latest -version '[17.0,18.0)' -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  if (!$vs) { throw 'Visual Studio 2022 with C++ desktop tools was not found.' }
  & "$vs\Common7\Tools\Launch-VsDevShell.ps1" -Arch amd64 -HostArch amd64 -SkipAutomaticLocation | Out-Null
  Set-Location $root
}
# The WDK's INF verification task needs a 64-bit MSBuild host (as in CI).
if (!$env:LUMEN_MSBUILD -and $env:VSINSTALLDIR) {
  $msbuild = Join-Path $env:VSINSTALLDIR 'MSBuild\Current\Bin\amd64\MSBuild.exe'
  if (Test-Path $msbuild) { $env:LUMEN_MSBUILD = $msbuild }
}
if (!$env:LUMEN_MAKENSIS) {
  $nsis = "${env:ProgramFiles(x86)}\NSIS\makensis.exe"
  if (Test-Path $nsis) { $env:LUMEN_MAKENSIS = $nsis }
  elseif (!(Get-Command makensis.exe -ErrorAction SilentlyContinue)) { throw 'NSIS 3 was not found. Install it, or set LUMEN_MAKENSIS to makensis.exe.' }
}
if (!$env:CSC_IDENTITY_AUTO_DISCOVERY) { $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false' }

$nodeVersion = (& node --version)
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v22\.') { throw "Node.js 22 x64 is required (found: $nodeVersion)." }

$projects = @(
  @{ Name = 'root';     Lock = 'package-lock.json';          Modules = 'node_modules' },
  @{ Name = 'frontend'; Lock = 'frontend/package-lock.json'; Modules = 'frontend/node_modules' },
  @{ Name = 'backend';  Lock = 'backend/package-lock.json';  Modules = 'backend/node_modules' },
  @{ Name = 'desktop';  Lock = 'desktop/package-lock.json';  Modules = 'desktop/node_modules' }
)
# Each successful install records its lockfile's SHA-256 inside node_modules,
# which npm ci recreates. Dependencies are reinstalled whenever the lockfile no
# longer matches that record, so a git pull made outside this script, or a run
# that stopped part-way, cannot leave a new dependency uninstalled.
$installRecord = '.lumen-installed-lockfile.sha256'
function Get-LockHash($project) { (Get-FileHash -Algorithm SHA256 -Path $project.Lock).Hash }
function Get-InstallReason($project) {
  if ($Install) { return 'requested' }
  if (!(Test-Path $project.Modules)) { return 'not installed yet' }
  $record = Join-Path $project.Modules $installRecord
  if (Test-Path $record) {
    if (([string](Get-Content -Raw -Path $record)).Trim() -eq (Get-LockHash $project)) { return $null }
    return 'lockfile changed since the last install'
  }
  # Installed before this record existed: npm's own record of the install is
  # trusted only if it is newer than the lockfile, and tracking starts here.
  $npmRecord = Join-Path $project.Modules '.package-lock.json'
  if ((Test-Path $npmRecord) -and (Get-Item -Force $npmRecord).LastWriteTimeUtc -ge (Get-Item -Force $project.Lock).LastWriteTimeUtc) {
    Set-Content -Path $record -Value (Get-LockHash $project) -NoNewline
    return $null
  }
  return 'lockfile may be newer than the install'
}

if (!$NoPull) {
  Step 'Updating from GitHub (prod)'
  $before = (& git rev-parse HEAD).Trim()
  Invoke-Checked git @('pull', '--ff-only', 'origin', 'prod')
  $after = (& git rev-parse HEAD).Trim()
  if ($before -ne $after) {
    Write-Host "Updated $($before.Substring(0, 8)) -> $($after.Substring(0, 8))"
  } else { Write-Host 'Already up to date.' }
}

foreach ($project in $projects) {
  $reason = Get-InstallReason $project
  if (!$reason) { continue }
  Step "Installing $($project.Name) dependencies ($reason)"
  $prefix = if ($project.Name -eq 'root') { '.' } else { $project.Name }
  Invoke-Checked npm.cmd @('--prefix', $prefix, 'ci', '--no-audit', '--no-fund')
  if (Test-Path $project.Modules) { Set-Content -Path (Join-Path $project.Modules $installRecord) -Value (Get-LockHash $project) -NoNewline }
}

$version = (Get-Content desktop/package.json -Raw | ConvertFrom-Json).version
Step "Building Lumen $version for Windows"
Invoke-Checked npm.cmd @('run', 'desktop:package')

$installer = Join-Path $root "desktop\dist\Lumen-$version-win-x64-setup.exe"
if (!(Test-Path $installer)) { throw "The build finished but $installer was not found." }

if ($Smoke) {
  if (!$env:LUMEN_SMOKE_ACCOUNTS_FILE) { throw 'Set LUMEN_SMOKE_ACCOUNTS_FILE to two approved diagnostic accounts first (docs/DISTRIBUTION.md).' }
  Step 'Running the packaged smoke check'
  Invoke-Checked npm.cmd @('run', 'desktop:smoke')
}

$hash = (Get-FileHash $installer -Algorithm SHA256).Hash.ToLower()
$size = (Get-Item $installer).Length
Write-Host "`nInstaller ready:" -ForegroundColor Green
Write-Host "  $installer"
Write-Host "  $size bytes, SHA-256 $hash"
Write-Host "  Source commit $((& git rev-parse HEAD).Trim())"
if (!$Smoke) { Write-Host '  Run with -Smoke before distributing it.' -ForegroundColor Yellow }
