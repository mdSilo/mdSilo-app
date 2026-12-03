# Install or update mdSilo on Windows from the GitHub release.
#
#   irm https://raw.githubusercontent.com/mdSilo/mdSilo-app/main/scripts/install.ps1 | iex
#
# With options:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/mdSilo/mdSilo-app/main/scripts/install.ps1))) -Version 0.8.0
#   .\install.ps1 [-Version 0.8.0] [-Format exe|msi] [-Force] [-Uninstall]
#
# exe (default): the setup installs for the current user, no admin needed.
# msi: installs for all users, asks for admin rights.
# Running it again updates the app when a newer release is out.

param(
  [string]$Version = "",
  [ValidateSet("exe", "msi")]
  [string]$Format = "exe",
  [switch]$Force,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"  # the progress bar makes downloads very slow in PowerShell 5
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo = "mdSilo/mdSilo-app"
$App = "mdsilo"
$Api = "https://api.github.com/repos/$Repo/releases"

function Fail($msg) { throw "error: $msg" }

# installs of the setup (per user) and the msi (per machine) both register here
function Get-Installed {
  $keys = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
  )
  Get-ItemProperty $keys -ErrorAction SilentlyContinue |
    Where-Object { $_.PSObject.Properties["DisplayName"] -and $_.DisplayName -eq $App } |
    Select-Object -First 1
}

function Test-Running {
  if (Get-Process -Name $App -ErrorAction SilentlyContinue) {
    Fail "mdSilo is running; close it and run this again"
  }
}

function Invoke-Quiet($exe, [string[]]$argList, [switch]$Admin, [int[]]$OkCodes = @(0)) {
  $p = @{ FilePath = $exe; ArgumentList = $argList; Wait = $true; PassThru = $true }
  if ($Admin) { $p.Verb = "RunAs" }
  $proc = Start-Process @p
  if ($OkCodes -notcontains $proc.ExitCode) { Fail "$exe exited with code $($proc.ExitCode)" }
}

function Main {
  # --- uninstall -------------------------------------------------------------

  if ($Uninstall) {
    $entry = Get-Installed
    if (-not $entry) { Write-Host "mdSilo is not installed."; return }
    Test-Running
    if ($entry.UninstallString -match "msiexec") {
      if ($entry.PSChildName -notmatch '^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$') {
        Fail "unexpected MSI product code: $($entry.PSChildName)"
      }
      Invoke-Quiet "msiexec.exe" @("/x", $entry.PSChildName, "/qn") -Admin -OkCodes @(0, 3010)
    } else {
      $u = $entry.UninstallString.Trim()
      if ($u -match '^"([^"]+)"(?:\s+(.*))?$') {
        $uExe = $Matches[1]
      } else {
        $uExe = ($u -split '\s+', 2)[0]
      }
      if (-not (Test-Path -LiteralPath $uExe)) { Fail "uninstaller not found: $uExe" }
      Invoke-Quiet $uExe @("/S")
    }
    Write-Host "mdSilo is uninstalled. Your notes and workspace folders are kept."
    return
  }

  # --- pick release and asset ------------------------------------------------

  $headers = @{ "User-Agent" = "mdsilo-install" }
  try {
    if ($Version) {
      $ver = $Version.TrimStart("v")
      if ($ver -notmatch '^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?$') {
        Fail "invalid version: $Version"
      }
      $release = Invoke-RestMethod -Headers $headers "$Api/tags/$App-v$ver"
    } else {
      $release = Invoke-RestMethod -Headers $headers "$Api/latest"
    }
  } catch {
    if ($Version) { Fail "release $Version is not found" }
    Fail "cannot get the latest release from GitHub (offline or rate limited?)"
  }

  $latest = $release.tag_name -replace "^$App-v", ""

  # arm64 gets its own setup; the msi, and releases without an arm64 build, use x64 (Windows on ARM emulates it)
  # PROCESSOR_ARCHITEW6432 is set when this PowerShell itself runs emulated
  $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $patterns = @()
  if ($Format -eq "msi") {
    $patterns += "_x64_en-US\.msi$"
  } else {
    if ($cpu -eq "ARM64") { $patterns += "_arm64-setup\.exe$" }
    $patterns += "_x64-setup\.exe$"
  }
  $asset = $null
  foreach ($pat in $patterns) {
    $asset = $release.assets | Where-Object { $_.name -match $pat } | Select-Object -First 1
    if ($asset) { break }
  }
  if (-not $asset) { Fail "release $latest has no $Format installer" }
  $expectedPrefix = "https://github.com/$Repo/releases/download/"
  if (-not $asset.browser_download_url.StartsWith($expectedPrefix)) {
    Fail "unexpected download URL: $($asset.browser_download_url)"
  }

  $entry = Get-Installed
  $current = if ($entry) { $entry.DisplayVersion } else { "" }
  if ($current -and $current -eq $latest -and -not $Force) {
    Write-Host "mdSilo $current is installed and up to date."
    return
  }
  if ($current) { Write-Host "Updating mdSilo $current -> $latest ($Format)" }
  else { Write-Host "Installing mdSilo $latest ($Format)" }

  Test-Running

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("mdsilo-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $fileName = [IO.Path]::GetFileName($asset.name)
    if (-not $fileName) { Fail "invalid asset name" }
    $file = Join-Path $tmp $fileName
    Write-Host "Downloading $fileName ..."
    Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $asset.browser_download_url -OutFile $file

    # --- install -------------------------------------------------------------
    if ($Format -eq "msi") {
      Invoke-Quiet "msiexec.exe" @("/i", $file, "/qn", "/norestart") -Admin -OkCodes @(0, 3010)
    } else {
      Invoke-Quiet $file @("/S")
    }
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }

  Write-Host "mdSilo $latest is installed. Run this script again to update."
}

Main
