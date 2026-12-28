param(
    [switch]$InstallAgent,
    [string]$ProjectRoot
)

$ErrorActionPreference = 'Stop'
$pluginRoot = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))

foreach ($relativeFile in @('package.json', 'src/server.mjs', '.codex-plugin/plugin.json', 'agents/makerworld.toml')) {
    if (-not (Test-Path -LiteralPath (Join-Path $pluginRoot $relativeFile) -PathType Leaf)) {
        throw "Required plugin file is missing: $relativeFile"
    }
}
foreach ($commandName in @('node', 'npm.cmd', 'codex')) {
    if (-not (Get-Command $commandName -ErrorAction SilentlyContinue)) {
        throw "Required command is unavailable: $commandName"
    }
}

$agentSource = Join-Path $pluginRoot 'agents/makerworld.toml'
$agentTarget = $null
if ($InstallAgent) {
    if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
        $ProjectRoot = Join-Path $pluginRoot '../..'
    }
    $resolvedProject = (Resolve-Path -LiteralPath $ProjectRoot).Path
    if (-not (Test-Path -LiteralPath $resolvedProject -PathType Container)) {
        throw 'ProjectRoot must be an existing project directory.'
    }
    $agentTarget = Join-Path $resolvedProject '.codex/agents/makerworld.toml'
    if ((Test-Path -LiteralPath $agentTarget) -and
        ((Get-FileHash -LiteralPath $agentTarget).Hash -ne (Get-FileHash -LiteralPath $agentSource).Hash)) {
        throw "Preserving the existing agent preset: $agentTarget. Review and merge it manually."
    }
}

$marketplace = Join-Path $pluginRoot '.agents/plugins/marketplace.json'
if (-not (Test-Path -LiteralPath $marketplace)) {
    $catalog = @{
        name = 'makerworld-local'
        interface = @{ displayName = 'MakerWorld Studio' }
        plugins = @(@{
            name = 'makerworld'
            source = @{ source = 'local'; path = './' }
            policy = @{ installation = 'AVAILABLE'; authentication = 'ON_INSTALL' }
            category = 'Productivity'
        })
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $marketplace) -Force | Out-Null
    ConvertTo-Json $catalog -Depth 6 | Set-Content -LiteralPath $marketplace -Encoding utf8
}

Push-Location -LiteralPath $pluginRoot
try {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw 'Plugin checks failed; installation was not attempted.' }
    & codex plugin marketplace add $pluginRoot --json
    if ($LASTEXITCODE -ne 0) { throw 'Local marketplace registration failed.' }
    & codex plugin add 'makerworld@makerworld-local' --json
    if ($LASTEXITCODE -ne 0) { throw 'Local plugin installation failed.' }
    if ($InstallAgent -and -not (Test-Path -LiteralPath $agentTarget)) {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $agentTarget) | Out-Null
        Copy-Item -LiteralPath $agentSource -Destination $agentTarget
    }
} finally {
    Pop-Location
}

Write-Output 'MakerWorld plugin installed. Start a fresh Codex chat or restart the app to load its tools.'
Write-Output 'Pair the official Playwright MCP Chrome extension separately, then run connectionStatus.'
Write-Output 'No browser session was opened and no MakerWorld draft, enrollment or publication was performed by this installer.'
if ($InstallAgent) { Write-Output "Project agent preset: $agentTarget" }
