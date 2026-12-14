param([string]$ExtensionId, [switch]$Offline, [string]$SigningThumbprint)
$ErrorActionPreference = 'Stop'
function Set-TabbySignature([string]$File) {
    if (!$SigningThumbprint) { return }
    if ($SigningThumbprint -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Expected a certificate thumbprint' }
    $cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$SigningThumbprint"
    $signed = Set-AuthenticodeSignature -FilePath $File -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
    if ($signed.Status -ne 'Valid' -or !$signed.TimeStamperCertificate) { throw 'Signature or timestamp failed' }
}
Set-Location $PSScriptRoot
$version = (Get-Content extension/manifest.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a three-part version' }
if (!$ExtensionId) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $hash = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes((Resolve-Path extension).Path))
    $ExtensionId = -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
}
if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Invalid Chrome extension ID' }
New-Item -ItemType Directory -Path dist -Force | Out-Null
Push-Location helper
try {
    if ($Offline) {
        go test -count=1 -run '^Test(Config|Link|ServePort|LocalWireGuardRelay|Country|InternalSocksOnly)$' .
    } else {
        go test ./...
    }
    if ($LASTEXITCODE) { throw 'Tests failed' }
    go build -trimpath -buildvcs=false -ldflags "-X main.companionVersion=$version" -o ../dist/tabby.exe .
    if ($LASTEXITCODE) { throw 'Build failed' }
    Set-TabbySignature ../dist/tabby.exe
    $modules = go list -deps -f '{{if .Module}}{{.Module.Dir}}{{end}}' . | Sort-Object -Unique
    if ($LASTEXITCODE) { throw "Could not list dependencies" }
    $notices = foreach ($dir in @((go env GOROOT)) + $modules) {
        if (!$dir -or $dir -eq $PWD.Path) { continue }
        Split-Path $dir -Leaf
        Get-ChildItem -LiteralPath $dir -File | Where-Object Name -Match '^(LICENSE|NOTICE)' | Get-Content
    }
    Set-Content ../dist/ThirdParty.txt ((Get-Content ../LICENSE) + $notices) -Encoding utf8
    Copy-Item -LiteralPath ../dist/ThirdParty.txt -Destination setup/notices.txt -Force
    Copy-Item -LiteralPath ../dist/tabby.exe -Destination setup/tabby.exe -Force
    go build -trimpath -buildvcs=false -tags bundled -ldflags "-H=windowsgui -X main.extensionID=$ExtensionId" -o ../dist/TabbyVPN-Setup.exe ./setup
    if ($LASTEXITCODE) { throw 'Installer build failed' }
    Set-TabbySignature ../dist/TabbyVPN-Setup.exe
    Write-Output "Installer built for $ExtensionId"
} finally { Pop-Location }
$files = 'manifest.json','popup.js','popup.html','worker.js','sessions.js','style.css','16.png','32.png','48.png','128.png','locations.js','manage.html','manage.js','handoff.html','handoff.js','pages.css'
$files += 'account.html','account.js'
$stage = New-Item -ItemType Directory -Force dist/store
foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path extension $file) -Destination $stage.FullName -Force }
Copy-Item -LiteralPath LICENSE -Destination $stage.FullName -Force
$files += 'LICENSE'
$manifest = Get-Content extension/manifest.json -Raw | ConvertFrom-Json
$manifest | Add-Member -NotePropertyName version_name -NotePropertyValue "$version (Store)"
[IO.File]::WriteAllText((Join-Path $stage.FullName 'manifest.json'),($manifest | ConvertTo-Json -Depth 10))
Compress-Archive -LiteralPath ($files | ForEach-Object { Join-Path $stage.FullName $_ }) -DestinationPath dist/TabbyVPN-store.zip -Force
Compress-Archive -LiteralPath dist/TabbyVPN-Setup.exe,dist/ThirdParty.txt,README.md,PRIVACY.md -DestinationPath dist/TabbyVPN-Windows.zip -Force

$digests = foreach ($file in 'TabbyVPN-Setup.exe','TabbyVPN-Windows.zip','TabbyVPN-store.zip') {
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath "dist/$file").Hash.ToLowerInvariant()
    "$hash  $file"
}
Set-Content dist/SHA256SUMS.txt $digests -Encoding ascii
if ($SigningThumbprint) { Write-Output 'Signed and timestamped companion and installer' }
