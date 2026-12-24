<#
  Fills vendor\ with the official third-party binaries, verified by SHA-256:
    vendor\cpuminer\  cpuminer-opt 26.1 Windows build (all variants + DLLs)
    vendor\daemon\    globalboostd.exe from the official GlobalBoost Core 25.x installer
  Uses local files when given (-CpuminerZip / -SetupExe), otherwise downloads.
  Needs 7-Zip (7z.exe on PATH or in Program Files) to unpack the NSIS installer.
#>
param(
  [string]$CpuminerZip = "",
  [string]$SetupExe = "",
  [string]$CpuminerUrl = "https://github.com/JayDDee/cpuminer-opt/releases/download/v26.1/cpuminer-opt-26.1-windows.zip",
  [string]$SetupUrl = "https://github.com/GlobalBoost/GlobalBoost-Y/releases/download/v25.x/globalboost-25.0.0-win64-setup.exe"
)
$ErrorActionPreference = "Stop"
$CPUMINER_SHA = "caf59deb12831e40475c5245a76bf42f9ba2ff620065be5386b80ec55c998e9c"  # official cpuminer-opt-26.1-windows.zip
$SETUP_SHA    = "142d6fc24ec4409d3b58ff47c884215747d7aaeb52a557cb22a08e4b1eab42cd"  # official globalboost-25.0.0-win64-setup.exe
# Fallback when the official download is unavailable: our own 0.6.0 installer, which
# carries the same globalboostd.exe (taken from the verified official installer above).
$MIRROR_URL   = "https://github.com/GlobalBoo-st/GlobalBoost-Wallet/releases/download/v0.6.0/GlobalBoost_0.6.0_x64-setup.exe"
$MIRROR_SHA   = "c915d8ed97af61659e6c8c72f68f12a2d33cd3236a1ab3fe81efeab01c8f652a"
$root = Split-Path -Parent $PSScriptRoot
$tmp = Join-Path $env:TEMP ("gb-vendor-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force $tmp | Out-Null

function Get-Verified($local, $url, $sha, $name) {
  $path = $local
  if (-not $path) {
    $path = Join-Path $tmp $name
    Write-Host "Downloading $url"
    Invoke-WebRequest -Uri $url -OutFile $path -UseBasicParsing
  }
  $h = (Get-FileHash -Algorithm SHA256 $path).Hash.ToLower()
  if ($h -ne $sha) { throw "$name SHA-256 mismatch: got $h, expected $sha. Refusing to bundle an unverified binary." }
  Write-Host "$name verified ($h)"
  return $path
}

$z7 = (Get-Command 7z -ErrorAction SilentlyContinue).Source
if (-not $z7) { foreach ($p in "$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe") { if (Test-Path $p) { $z7 = $p } } }
if (-not $z7) { throw "7-Zip not found. Install it from https://www.7-zip.org/ (needed to unpack the Core installer)." }

# cpuminer
$zip = Get-Verified $CpuminerZip $CpuminerUrl $CPUMINER_SHA "cpuminer-opt-26.1-windows.zip"
$cpu = Join-Path $root "vendor\cpuminer"
Get-ChildItem $cpu -Exclude README.txt -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp "cpu") -Force
Get-ChildItem (Join-Path $tmp "cpu") -Recurse -File | Where-Object { $_.Name -match '^(cpuminer-.*\.exe|.*\.dll|README\.(txt|md)|RELEASE_NOTES|verthash-help\.txt)$' } | Copy-Item -Destination $cpu -Force
foreach ($d in "libcurl-4.dll","libgcc_s_seh-1.dll","libstdc++-6.dll","libwinpthread-1.dll","zlib1.dll","cpuminer-sse2.exe") {
  if (-not (Test-Path (Join-Path $cpu $d))) { throw "cpuminer zip is missing $d" }
}

# globalboostd from the NSIS installer
$dae = Join-Path $root "vendor\daemon"
Get-ChildItem $dae -Exclude README.txt -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
try {
  $setup = Get-Verified $SetupExe $SetupUrl $SETUP_SHA "globalboost-25.0.0-win64-setup.exe"
  & $z7 e $setup "-o$dae" -r "globalboostd.exe" -y | Out-Null
  & $z7 e $setup "-o$(Join-Path $root 'vendor\licenses')" -r "COPYING.txt" -y | Out-Null
} catch {
  if ($SetupExe) { throw }
  Write-Warning "Official GlobalBoost Core download unavailable ($($_.Exception.Message)); using globalboostd.exe from GlobalBoost Wallet 0.6.0."
  $mirror = Get-Verified "" $MIRROR_URL $MIRROR_SHA "GlobalBoost_0.6.0_x64-setup.exe"
  & $z7 e $mirror "-o$dae" -r "globalboostd.exe" -y | Out-Null
  & $z7 e $mirror "-o$(Join-Path $root 'vendor\licenses')" -r "COPYING.txt" -y | Out-Null
}
if (-not (Test-Path (Join-Path $dae "globalboostd.exe"))) { throw "globalboostd.exe not found inside the installer" }
Write-Host ("globalboostd.exe SHA-256 " + (Get-FileHash -Algorithm SHA256 (Join-Path $dae "globalboostd.exe")).Hash.ToLower())

# bsty-ord (BSTY Ordinals) for the Inscribe page, from its GitHub release (SHA-256 pinned)
$ORD_TAG = "v0.3.1"
$ORD_DIR = "bsty-ordinals-$ORD_TAG-windows-x86_64"
$ORD_URL = "https://github.com/globaltoshi/BSTY-Ordinals/releases/download/$ORD_TAG/$ORD_DIR.zip"
$ORD_SHA = "5b853e5c42f2e660ff652dee77b7279d403d00c1dac17de42fc194a45858e761"
$ordZip = Get-Verified "" $ORD_URL $ORD_SHA "$ORD_DIR.zip"
Expand-Archive -Path $ordZip -DestinationPath (Join-Path $tmp "ord") -Force
Copy-Item (Join-Path $tmp "ord\$ORD_DIR\bsty-ord.exe") (Join-Path $dae "bsty-ord.exe") -Force
Copy-Item (Join-Path $tmp "ord\$ORD_DIR\LICENSE") (Join-Path $root "vendor\licenses\BSTY-ORDINALS-LICENSE.txt") -Force
& (Join-Path $dae "bsty-ord.exe") --version
Write-Host "bsty-ord.exe $ORD_TAG staged"

Remove-Item -Recurse -Force $tmp
Write-Host "vendor\ ready:"
Get-ChildItem (Join-Path $root "vendor") -Recurse -File | ForEach-Object { "  {0,-60} {1,10:N0}" -f $_.FullName.Substring($root.Length + 1), $_.Length }
