<#
.SYNOPSIS
  Install the win-explorer plugin into Antigravity (~\.gemini\config\plugins\win-explorer).

.DESCRIPTION
  Antigravity discovers any folder under ~\.gemini\config\plugins that contains plugin.json,
  so installing is just copying the plugin there. No restart and no registration step.

  Runtime selection (-Runtime auto, the default):
    * node.exe is used when its folder is on the *registry* PATH (user or machine). That is the PATH
      Antigravity inherits as a GUI app, so a bare "node" keeps working across Node upgrades.
    * Otherwise (no Node, or Node only visible in this shell via nvm/fnm/volta session shims) the plugin
      runs on Antigravity's own bundled runtime: Antigravity.exe with ELECTRON_RUN_AS_NODE=1, which is
      exactly what Antigravity's agy-node.cmd shim does. No Node.js install is needed at all.

.PARAMETER Runtime
  auto (default) | node | antigravity

.PARAMETER Link
  Create a junction to this source folder instead of copying (live development).

.PARAMETER Uninstall
  Remove the installed plugin folder (your preferences in plugin_data are kept).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Runtime antigravity
#>
param(
  [ValidateSet('auto', 'node', 'antigravity')][string]$Runtime = 'auto',
  [switch]$Link,
  [switch]$Uninstall,
  [string]$Name = 'win-explorer'
)
$ErrorActionPreference = 'Stop'

$src  = $PSScriptRoot
$root = Join-Path $env:USERPROFILE '.gemini\config\plugins'
$dest = Join-Path $root $Name

# Antigravity watches the plugins folder and keeps a handle open on each plugin directory, so deleting a
# real plugin directory fails ("being used by another process"). Empty it in place instead.
function Clear-Installed([switch]$RemoveDir) {
  if (-not (Test-Path -LiteralPath $dest)) { return }
  $item = Get-Item -LiteralPath $dest -Force
  if ($item.LinkType) { $item.Delete(); return }          # junction: remove the link only, never the target
  Get-ChildItem -LiteralPath $dest -Force | Remove-Item -Recurse -Force
  if ($RemoveDir) {
    try { Remove-Item -LiteralPath $dest -Force -ErrorAction Stop }
    catch { Write-Warning "Emptied $dest, but Antigravity holds the folder open; the empty folder will not load as a plugin." }
  }
}

function Test-OnRegistryPath([string]$dir) {
  $want = $dir.TrimEnd('\').ToLowerInvariant()
  foreach ($scope in 'User', 'Machine') {
    $raw = [Environment]::GetEnvironmentVariable('Path', $scope)
    if (-not $raw) { continue }
    foreach ($entry in $raw -split ';') {
      if (-not $entry) { continue }
      $expanded = [Environment]::ExpandEnvironmentVariables($entry).TrimEnd('\').ToLowerInvariant()
      if ($expanded -eq $want) { return $true }
    }
  }
  return $false
}

if ($Uninstall) {
  if (Test-Path -LiteralPath $dest) { Clear-Installed -RemoveDir; Write-Host "[win-explorer] removed $dest" }
  else { Write-Host "[win-explorer] not installed ($dest)" }
  return
}

# --- pick the runtime ---
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { $null }
$nodeOnRegPath = $nodeExe -and (Test-OnRegistryPath (Split-Path $nodeExe))
$agy = Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'
$hasAgy = Test-Path -LiteralPath $agy

$use = $Runtime
if ($use -eq 'auto') {
  if ($nodeOnRegPath) { $use = 'node' }
  elseif ($hasAgy) { $use = 'antigravity' }
  elseif ($nodeExe) { $use = 'node' }
  else { throw 'Neither node.exe nor Antigravity.exe was found; cannot run the MCP server.' }
}
if ($use -eq 'antigravity' -and -not $hasAgy) { throw "Antigravity.exe not found at $agy" }
if ($use -eq 'node' -and -not $nodeExe) { throw 'node.exe not found on PATH.' }

$serverArgs = @('${PLUGIN_ROOT}/server/index.mjs', '--data-dir=${PLUGIN_DATA}')
if ($use -eq 'node') {
  # Bare "node" when Antigravity can resolve it from the registry PATH; otherwise pin the absolute path.
  $command = if ($nodeOnRegPath) { 'node' } else { $nodeExe }
  $server = [ordered]@{ command = $command; args = $serverArgs; env = [ordered]@{ NODE_NO_WARNINGS = '1' } }
  $why = if ($nodeOnRegPath) { "node.exe is on the registry PATH ($nodeExe)" } else { "pinned absolute path $nodeExe (not on the registry PATH; re-run install after moving Node)" }
} else {
  $server = [ordered]@{ command = $agy; args = $serverArgs; env = [ordered]@{ ELECTRON_RUN_AS_NODE = '1'; NODE_NO_WARNINGS = '1' } }
  $why = if ($nodeExe) { "node.exe is only on this shell's PATH, which Antigravity does not inherit; using Antigravity's bundled runtime" } else { "using Antigravity's bundled runtime ($agy)" }
}
$mcpJson = ([ordered]@{ mcpServers = [ordered]@{ explorer = $server } } | ConvertTo-Json -Depth 6)

# --- build + install ---
$builder = if ($nodeExe) { $nodeExe } else { $null }
if ($builder) { & $builder (Join-Path $src 'scripts\build.mjs') | Out-Host }
elseif ($hasAgy) { $env:ELECTRON_RUN_AS_NODE = '1'; & $agy (Join-Path $src 'scripts\build.mjs') | Out-Host; Remove-Item Env:ELECTRON_RUN_AS_NODE }

New-Item -ItemType Directory -Force -Path $root | Out-Null

if ($Link) {
  Clear-Installed -RemoveDir
  if (Test-Path -LiteralPath $dest) { throw "Cannot replace $dest with a junction while Antigravity holds it open. Quit Antigravity and re-run with -Link, or install without -Link." }
  New-Item -ItemType Junction -Path $dest -Target $src | Out-Null
  Write-Host "[win-explorer] linked $dest -> $src"
  if ($use -ne 'node' -or -not $nodeOnRegPath) {
    Write-Warning "With -Link the source mcp_config.json (bare 'node') is used as-is. Wanted runtime: $why"
  }
} else {
  Clear-Installed
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($p in 'README.md', 'server', 'dist', 'rules', 'assets', 'bin', 'examples') {
    $s = Join-Path $src $p
    if (Test-Path -LiteralPath $s) { Copy-Item -LiteralPath $s -Destination $dest -Recurse -Force }
  }
  [IO.File]::WriteAllText((Join-Path $dest 'mcp_config.json'), $mcpJson, (New-Object Text.UTF8Encoding $false))
  # plugin.json last: it is the marker Antigravity discovers, so it must not appear before the rest is in place.
  Copy-Item -LiteralPath (Join-Path $src 'plugin.json') -Destination $dest -Force
  Write-Host "[win-explorer] copied to $dest"
  Write-Host "[win-explorer] runtime: $why"
}

Write-Host '[win-explorer] done. Antigravity picks the plugin up automatically (MCP server: win-explorer_explorer).'

# A server Antigravity started earlier keeps running the OLD code (and reads views from disk on every open),
# so point it out explicitly instead of leaving a stale process behind.
$stale = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and ($_.CommandLine -replace '\\', '/') -like '*/.gemini/config/plugins/*win-explorer*/server/index.mjs*' }
if ($stale) {
  foreach ($p in $stale) { Write-Warning "Antigravity is still running the previous win-explorer server (PID $($p.ProcessId), started $($p.CreationDate))." }
  Write-Warning 'Restart it to load this version: Antigravity > Settings > MCP Servers > win-explorer_explorer > restart,'
  Write-Warning 'or ask the Antigravity agent: "restart the MCP server win-explorer_explorer".'
}
