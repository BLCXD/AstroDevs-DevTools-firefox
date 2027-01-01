$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $root "dist/firefox"

if (Test-Path -LiteralPath $out) {
  $distPath = [System.IO.Path]::GetFullPath((Join-Path $root "dist")).TrimEnd("\")
  $outPath = [System.IO.Path]::GetFullPath($out)
  if (-not $outPath.StartsWith($distPath + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to clean build output outside dist/: $outPath"
  }
  Remove-Item -LiteralPath $outPath -Recurse -Force
}
New-Item -ItemType Directory -Path $out -Force | Out-Null

Get-ChildItem -LiteralPath $root -File | Where-Object {
  $_.Name -in @("background.js", "design.js", "screenshots.js", "devtools.html", "devtools.js", "links.js", "panel.css", "panel.html", "panel.js", "social.js", "unlock.js")
} | Copy-Item -Destination $out
Copy-Item -LiteralPath (Join-Path $root "manifest.firefox.json") -Destination (Join-Path $out "manifest.json")
$iconsOut = Join-Path $out "icons"
New-Item -ItemType Directory -Path $iconsOut -Force | Out-Null
Copy-Item -Path (Join-Path $root "icons/*") -Destination $iconsOut -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root "LICENSE") -Destination $out
$zip = Join-Path $root "dist/AstroDevs-DevTools-Firefox-1.2.0.zip"
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$archive = [System.IO.Compression.ZipFile]::Open($zip, [System.IO.Compression.ZipArchiveMode]::Create)
$outPrefix = [System.IO.Path]::GetFullPath($out).TrimEnd("\") + "\"
try {
  Get-ChildItem -LiteralPath $out -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($outPrefix.Length).Replace("\", "/")
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,
      $_.FullName,
      $relative,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $archive.Dispose()
}
Write-Host "Firefox build ready: $out"
Write-Host "AMO upload ZIP ready: $zip"
