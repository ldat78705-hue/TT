@echo off
title So Lien Lac + Cloudflare Tunnel
echo ========================================
echo   So Lien Lac + Cloudflare Tunnel
echo ========================================
echo.

cd /d "%~dp0"

:: Kiem tra cloudflared
where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [!] Chua cai cloudflared.
    echo [!] Tai tai: https://github.com/cloudflare/cloudflared/releases/latest
    echo [!] Tai file: cloudflared-windows-amd64.msi
    echo [!] Cai xong chay lai file nay.
    pause
    exit /b 1
)

:: Build if needed
if not exist ".next" (
    echo [*] Build ung dung...
    call npm run build
    echo.
)

echo [*] Khoi dong So Lien Lac (port 3001)...
start /B cmd /c "npm run start > server.log 2>&1"

:: Cho server khoi dong
echo [*] Cho server khoi dong...
timeout /t 5 /nobreak >nul

echo [*] Khoi dong Cloudflare Tunnel...
echo [*] Tunnel URL se hien ben duoi (dang xxx.trycloudflare.com)
echo [*] Copy URL do va dan vao cau hinh TT Online.
echo.
echo ========================================
cloudflared tunnel --url http://localhost:3001
