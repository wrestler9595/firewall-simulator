@echo off
setlocal
echo ======================================================
echo   NetSim Firewall Lab - Compilation Windows (.exe)
echo ======================================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERREUR] Node.js 20+ est requis : https://nodejs.org/
  pause
  exit /b 1
)

echo [1/3] Installation des dependances...
call npm install
if %errorlevel% neq 0 exit /b %errorlevel%

echo [2/3] Installation d'Electron et Electron Builder...
call npm install -D electron electron-builder
if %errorlevel% neq 0 exit /b %errorlevel%

echo [3/3] Generation de l'executable Windows (.exe)...
call npm run dist:win
if %errorlevel% neq 0 exit /b %errorlevel%

echo.
echo [OK] Executable genere avec succes dans le dossier release\
start "" "%~dp0release"
pause
