@echo off
rem Manual launcher for debugging the MCP server from a terminal:
rem   bin\win-explorer-server.cmd --data-dir=%TEMP%\win-explorer
rem Uses node.exe if it is on PATH, otherwise Antigravity's bundled Electron runtime.
setlocal
set "SERVER=%~dp0..\server\index.mjs"
where node >nul 2>nul
if not errorlevel 1 (
  node "%SERVER%" %*
  exit /b %errorlevel%
)
set "AGY=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
if exist "%AGY%" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%AGY%" "%SERVER%" %*
  exit /b %errorlevel%
)
echo [win-explorer] neither node.exe nor Antigravity.exe was found 1>&2
exit /b 1
