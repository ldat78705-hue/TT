@echo off
title So Lien Lac - Zalo Messenger
echo ========================================
echo   So Lien Lac - Khoi dong tu dong
echo ========================================
echo.

cd /d "%~dp0"

:: Kiem tra Node.js
where node >nul 2>&1
if errorlevel 1 (
    echo [LOI] Chua cai Node.js! Tai tai: https://nodejs.org
    pause
    exit /b 1
)

:: Kiem tra dependencies
if not exist "node_modules" (
    echo [*] Cai dat dependencies lan dau...
    call npm install
    echo.
)

:: Build production (chi lan dau hoac khi thay doi code)
if not exist ".next" (
    echo [*] Build ung dung...
    call npm run build
    echo.
)

echo [*] Khoi dong So Lien Lac tren port 3001...
echo [*] Truy cap: http://localhost:3001
echo [*] Nhan Ctrl+C de dung
echo.

npm run start
