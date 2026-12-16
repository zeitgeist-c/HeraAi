$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $repoRoot 'dist'
$releaseDir = Join-Path $repoRoot 'release'
$manifestPath = Join-Path $distDir 'manifest.json'

if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "Build manifest not found at $manifestPath. Run npm run build first."
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$version = [string]$manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:\.\d+)?$') {
  throw "Invalid extension version in ${manifestPath}: $version"
}
# Catch source/build identity and version drift before naming the ZIP.
$pkgVersion = (Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json).version
$sourceManifest = Get-Content -LiteralPath (Join-Path $repoRoot 'manifest.json') -Raw | ConvertFrom-Json
if ($version -ne $pkgVersion -or $version -ne $sourceManifest.version -or $manifest.name -cne $sourceManifest.name -or $sourceManifest.name -cne 'HeraAi') {
  throw 'Package, source manifest and built manifest disagree on the HeraAi identity or version. Rebuild before packaging.'
}

# A build made without .env.local has empty Firebase/OAuth values baked in: it
# installs fine, but cloud sign-in only fails later with firebase_not_configured
# (the 1.12.14 incident). Refuse to package it. Shipping the corrected build
# with the original values also restores already signed-in users silently,
# because their persisted Firebase session key is derived from the apiKey.
$cloudBuildPath = Join-Path $distDir 'cloud-build.json'
if (-not (Test-Path -LiteralPath $cloudBuildPath)) { throw 'Cloud build metadata missing. Rebuild before packaging.' }
$cloudBuild = Get-Content -LiteralPath $cloudBuildPath -Raw | ConvertFrom-Json
if ($cloudBuild.version -ne $version) { throw 'Cloud build version mismatch.' }
if ($cloudBuild.firebaseConfigured -ne $true) {
  throw 'Refusing to package a cloudless build: firebaseConfigured is not true in cloud-build.json. Rebuild with .env.local present (see .env.example); a clean checkout without it embeds empty Firebase values.'
}
if ($cloudBuild.googleOAuthConfigured -ne $true) {
  throw 'Refusing to package a build without Google sign-in: googleOAuthConfigured is not true in cloud-build.json. Rebuild with VITE_GOOGLE_OAUTH_CLIENT_ID set in .env.local (see .env.example).'
}

$zipPath = Join-Path $releaseDir "HeraAi-$version.zip"

if (-not (Test-Path $distDir)) {
  throw "Build output not found at $distDir. Run npm run build first."
}

$requiredFiles = @(
  (Join-Path $distDir 'manifest.json'),
  (Join-Path $distDir 'index.html'),
  (Join-Path $distDir 'mic-permission.html'),
  (Join-Path $distDir 'offscreen.html'),
  (Join-Path $distDir 'service-worker-loader.js')
)
foreach ($requiredFile in $requiredFiles) {
  if (-not (Test-Path -LiteralPath $requiredFile)) {
    throw "Required extension output is missing: $requiredFile"
  }
}

$assetsDir = Join-Path $distDir 'assets'
$generationWorkerFiles = @()
if (Test-Path -LiteralPath $assetsDir) {
  $generationWorkerFiles = @(Get-ChildItem -LiteralPath $assetsDir -Filter 'generation-worker-*.js' -File -Recurse)
}
if ($generationWorkerFiles.Count -eq 0) {
  throw "Required generation worker bundle is missing from $assetsDir"
}

if (-not (Test-Path $releaseDir)) {
  New-Item -ItemType Directory -Path $releaseDir | Out-Null
}

Compress-Archive -Path (Join-Path $distDir '*') -DestinationPath $zipPath -Force

Write-Host "Created $zipPath"
$getFileHash = Get-Command Get-FileHash -ErrorAction SilentlyContinue
if ($getFileHash) {
  $hashValue = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
} else {
  $stream = [System.IO.File]::OpenRead($zipPath)
  try {
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
      $hashBytes = $sha256.ComputeHash($stream)
      $hashValue = [System.BitConverter]::ToString($hashBytes).Replace('-', '')
    } finally {
      $sha256.Dispose()
    }
  } finally {
    $stream.Dispose()
  }
}
Write-Host "SHA-256 $hashValue"

# sha256sum-compatible sidecar file (LF line endings, two-space separator) — audit note:
# it was produced by hand until 1.10.18; the packaging step now writes it itself.
$sidecarPath = "$zipPath.sha256"
$sidecarLine = "$hashValue  $([System.IO.Path]::GetFileName($zipPath))`n"
[System.IO.File]::WriteAllText($sidecarPath, $sidecarLine, [System.Text.Encoding]::ASCII)
Write-Host "Created $sidecarPath"
