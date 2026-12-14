param([string]$ExtensionId, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$homeDir = Join-Path $env:LOCALAPPDATA 'TabbyVPN'
$hostFile = Join-Path $homeDir 'bridge.json'
$exe = Join-Path $homeDir 'tabby.exe'
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\app.tabbyvpn.bridge'
if (Test-Path $key) {
    if ((Get-Item $key).GetValue('') -ne $hostFile) { throw 'A different TabbyVPN installation is registered.' }
}
if ($Uninstall) {
    if (Test-Path $key) { Remove-Item -LiteralPath $key }
    foreach ($file in @($hostFile,$exe)) {
        if (Test-Path $file) { Remove-Item -LiteralPath $file }
    }
    Write-Output 'Removed the helper. Your Routes folder is preserved.'
    return
}
if (!$ExtensionId) { $ExtensionId = Read-Host 'Enter the TabbyVPN ID from chrome://extensions' }
if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Invalid extension ID.' }
$source = Join-Path $PSScriptRoot 'tabby.exe'
if (!(Test-Path $source)) { $source = Join-Path $PSScriptRoot 'dist\tabby.exe' }
if (!(Test-Path $source)) { throw 'Extract the helper ZIP or build the helper first.' }
New-Item -ItemType Directory -Force -Path "$homeDir\Routes" | Out-Null
Copy-Item -LiteralPath $source -Destination $exe -Force
$manifest = @{
    name='app.tabbyvpn.bridge'
    description='TabbyVPN Windows bridge'
    path=$exe
    type='stdio'
    allowed_origins=@("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[System.IO.File]::WriteAllText($hostFile,$manifest,[System.Text.UTF8Encoding]::new($false))
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $hostFile
Write-Output "Place your Mullvad .conf files in $homeDir\Routes"
