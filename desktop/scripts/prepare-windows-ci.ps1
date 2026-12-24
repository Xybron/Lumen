# Build tools for the disposable windows-2022 runner, never for an operator PC.
$ErrorActionPreference = 'Stop'
if (!$env:GITHUB_ACTIONS -or $env:RUNNER_OS -ne 'Windows') {
  throw 'This preparation script is only for a disposable GitHub Actions Windows runner.'
}
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -version '[17.0,18.0)' -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Visual Studio 2022 C++ tools are required.' }
$installer = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vs_installer.exe"
$process = Start-Process $installer -ArgumentList @('modify', '--installPath', "`"$vs`"", '--quiet', '--norestart', '--add', 'Microsoft.VisualStudio.Component.VC.ATL', '--add', 'Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre', '--add', 'Microsoft.VisualStudio.Component.Windows.DriverKit') -Wait -PassThru
if ($process.ExitCode -notin @(0, 3010)) { throw "Visual Studio driver tools failed: $($process.ExitCode)" }

# Microsoft's VS2022-compatible 26100 kit, rather than the VS2026-only latest kit.
# https://learn.microsoft.com/windows-hardware/drivers/other-wdk-downloads
$kits = @(
  @{ Name='sdk'; Url='https://download.microsoft.com/download/466df871-c7b6-43b5-a1c3-dab7816e38fc/KIT_BUNDLE_WINDOWSSDK_MEDIACREATION/winsdksetup.exe'; Args=@('/quiet', '/norestart', '/features', 'OptionId.DesktopCPPx64') },
  @{ Name='wdk'; Url='https://download.microsoft.com/download/41fb59c2-1723-45f9-a270-96b73ad58233/KIT_BUNDLE_WDK_MEDIACREATION/wdksetup.exe'; Args=@('/quiet', '/norestart') }
)
foreach ($kit in $kits) {
  $file = Join-Path $env:RUNNER_TEMP "lumen-$($kit.Name)-setup.exe"
  Invoke-WebRequest -Uri $kit.Url -OutFile $file
  $signature = Get-AuthenticodeSignature $file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw "Invalid Microsoft signature: $($kit.Name)" }
  $process = Start-Process $file -ArgumentList $kit.Args -Wait -PassThru
  if ($process.ExitCode -notin @(0, 3010)) { throw "$($kit.Name) installation failed: $($process.ExitCode)" }
}
choco install nsis --version=3.13.0 --yes --no-progress --limit-output
if ($LASTEXITCODE -ne 0) { throw 'NSIS installation failed' }
$msbuildDirectory = "$vs\MSBuild\Current\Bin\amd64"
$tools = @($msbuildDirectory, "${env:ProgramFiles(x86)}\NSIS")
foreach ($directory in $tools) { $directory | Out-File -FilePath $env:GITHUB_PATH -Encoding utf8 -Append }
if (!(Test-Path "$msbuildDirectory\MSBuild.exe")) { throw '64-bit MSBuild was not found' }
# The WDK's INF verification task must load its x64 DLL in an x64 host.
"LUMEN_MSBUILD=$msbuildDirectory\MSBuild.exe" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
if (!(Test-Path "${env:ProgramFiles(x86)}\NSIS\makensis.exe")) { throw 'NSIS was not found' }
if (!(Test-Path "${env:ProgramFiles(x86)}\Windows Kits\10\build\10.0.26100.0\WindowsDriver.Common.targets")) { throw 'The VS2022-compatible Windows Driver Kit was not found' }
