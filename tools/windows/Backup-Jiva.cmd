@echo off
setlocal DisableDelayedExpansion
set "APP_DATA_DIR="
set "PORTABLE_EXECUTABLE_DIR="
set "NODE_BINARY="
set "VITE_DEV_SERVER_URL="
set "EXTERNAL_API_URL="
set "ELECTRON_RUN_AS_NODE="
set "API_PORT="
start "" /D "%~dp0win-unpacked" "%~dp0win-unpacked\Jiva.exe" --library-backup "--user-data-dir=%~dp0trial\profile"
endlocal
