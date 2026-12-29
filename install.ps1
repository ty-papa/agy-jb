param(
  [switch]$KeepHelmA
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Get-Command agy -ErrorAction SilentlyContinue)) {
  Write-Error "agy CLI not found in PATH"
  exit 1
}

$HelmDir = Join-Path $HOME ".gemini\config\plugins\helm-a"
if (-not $KeepHelmA -and (Test-Path $HelmDir)) {
  Write-Host "[agy-jb] Removing legacy helm-a plugin..."
  try { agy plugin uninstall helm-a } catch {}
}

$AgyJbDir = Join-Path $HOME ".gemini\config\plugins\agy-jb"
if (Test-Path $AgyJbDir) {
  Write-Host "[agy-jb] Refreshing existing agy-jb installation..."
  try { agy plugin uninstall agy-jb } catch {}
}

Write-Host "[agy-jb] Installing from $ScriptDir..."
agy plugin install $ScriptDir

Write-Host ""
Write-Host "[agy-jb] Installed successfully."
Write-Host "  1. Select Main Agent -> workbench (or run: agy --agent workbench)"
Write-Host "  2. Optional: add mcp(agy-jb-task/*) to your Antigravity Allow rules to skip tool prompts."
