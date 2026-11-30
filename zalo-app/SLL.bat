@echo off
setlocal EnableDelayedExpansion
title SLL - So Lien Lac v2.4.1
color 0A
echo.
echo  ========================================
echo    SLL - So Lien Lac v2.4.1
echo    Build: 2026-11-28
echo    sll.lienchau.edu.vn
echo  ========================================
echo.

cd /d "%~dp0"

:: == Trim log file if > 5MB ==
for %%F in (server.log) do (
    if exist "%%F" (
        if %%~zF GTR 5242880 (
            echo  [*] Dang don dep log cu...
            copy /Y server.log server.log.bak >nul 2>&1
            del /Q server.log >nul 2>&1
        )
    )
)

:: == Determine server mode ==
set "SERVER_JS="
set "USE_NPX=0"
if exist ".next-new\standalone\server.js" (
    set "SERVER_JS=.next-new\standalone\server.js"
    set "STATIC_SRC=.next-new\static"
    set "STATIC_DST=.next-new\standalone\.next\static"
) else if exist ".next\standalone\server.js" (
    set "SERVER_JS=.next\standalone\server.js"
    set "STATIC_SRC=.next\static"
    set "STATIC_DST=.next\standalone\.next\static"
) else if exist "server.js" (
    set "SERVER_JS=server.js"
) else if exist ".next\BUILD_ID" (
    :: Non-standalone mode: build exists, use npx next start
    set "USE_NPX=1"
    set "SERVER_JS=npx-next-start"
)

if "!SERVER_JS!"=="" (
    echo  [!] Khong tim thay build. Dang build...
    call npx next build
    if exist ".next\standalone\server.js" (
        set "SERVER_JS=.next\standalone\server.js"
        set "STATIC_SRC=.next\static"
        set "STATIC_DST=.next\standalone\.next\static"
    ) else if exist ".next\BUILD_ID" (
        set "USE_NPX=1"
        set "SERVER_JS=npx-next-start"
    ) else (
        echo  [!] Build that bai. Thoat.
        pause >nul
        exit /b 1
    )
)

echo  [*] Mode: !SERVER_JS!

:: Always ensure static files are copied
if defined STATIC_DST (
    if not exist "!STATIC_DST!" (
        if exist "!STATIC_SRC!" (
            xcopy /E /I /Y "!STATIC_SRC!" "!STATIC_DST!" >nul 2>&1
        )
    )
)

:: == Wait for network (important when auto-start on boot) ==
echo  [*] Kiem tra mang...
set "NET_READY=0"
for /L %%i in (1,1,30) do (
    if !NET_READY! EQU 0 (
        ping -n 1 -w 1000 1.1.1.1 >nul 2>&1
        if not errorlevel 1 (
            set "NET_READY=1"
            echo  [*] Mang da san sang!
        ) else (
            echo  [*] Cho mang ket noi... ^(%%i/30^)
            timeout /t 3 /nobreak >nul
        )
    )
)
if !NET_READY! EQU 0 (
    echo  [!] Canh bao: Mang chua san sang, tiep tuc khoi dong...
)

:: == Start server if not already running ==
:start_server
echo.
echo  [1/2] Kiem tra SLL server (port 3001)...
curl -s http://localhost:3001/api/zalo?p=status >nul 2>&1
if not errorlevel 1 (
    echo  [*] Server dang chay!
    goto start_tunnel
)

:: Server not running, kill old port holders and start fresh
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3001" ^| findstr "LISTENING"') do (
    echo  [*] Kill process cu tren port 3001 ^(PID %%a^)...
    taskkill /F /PID %%a >nul 2>&1
)
timeout /t 2 /nobreak >nul

:: Start server
echo  [*] Khoi dong SLL server...
if !USE_NPX! EQU 1 (
    start /B cmd /c "set PORT=3001&& cd /d %CD%&& npx next start -p 3001 >> server.log 2>&1"
) else (
    start /B cmd /c "set PORT=3001&& set SLL_ROOT=%CD%&& node !SERVER_JS! >> server.log 2>&1"
)

:: Wait for server to be ready
set "SERVER_OK=0"
for /L %%i in (1,1,30) do (
    if !SERVER_OK! EQU 0 (
        timeout /t 2 /nobreak >nul
        curl -s http://localhost:3001/api/zalo?p=status >nul 2>&1
        if not errorlevel 1 (
            set "SERVER_OK=1"
            echo  [*] Server da san sang!
        )
    )
)

if !SERVER_OK! EQU 0 (
    echo  [!] Server khong khoi dong duoc. Thu lai sau 10 giay...
    timeout /t 10 /nobreak >nul
    goto start_server
)

:: == Start cloudflare tunnel ==
:start_tunnel
echo  [2/2] Khoi dong Cloudflare Tunnel...
echo.
echo  ========================================
echo   SLL dang chay: sll.lienchau.edu.vn
echo   Ket noi Zalo:  sll.lienchau.edu.vn/ket-noi
echo   Quan ly TK:    sll.lienchau.edu.vn/tai-khoan
echo.
echo   KHONG DONG CUA SO NAY!
echo  ========================================
echo.

:: Run cloudflared (foreground - blocks until it exits)
if exist "%USERPROFILE%\.cloudflared\config.yml" (
    echo  [*] Chay Cloudflare Named Tunnel...
    "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --config "%USERPROFILE%\.cloudflared\config.yml" run
) else if exist "C:\Program Files (x86)\cloudflared\cloudflared.exe" (
    echo  [*] Khong thay config.yml, khoi dong Cloudflare Quick Tunnel...
    "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:3001
) else (
    echo  [*] Khong tim thay cloudflared.exe, duy tri server cuc bo tren port 3001...
    goto watchdog_only
)

:: Cloudflared exited - wait then restart
echo.
echo  [!] Tunnel da ngat ket noi. Doi 15 giay roi thu lai...
timeout /t 15 /nobreak >nul
goto start_server

:: == Watchdog for local-only mode (no cloudflared) ==
:watchdog_only
echo  [*] Che do server cuc bo. Giam sat port 3001...
:local_check
timeout /t 30 /nobreak >nul
curl -s http://localhost:3001/api/zalo?p=status >nul 2>&1
if errorlevel 1 (
    echo  [!] Server da tat. Khoi dong lai...
    goto start_server
)
goto local_check
