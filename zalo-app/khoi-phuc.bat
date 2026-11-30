@echo off
title KHOI PHUC DU LIEU SLL
color 0E
setlocal EnableDelayedExpansion
echo.
echo  ========================================================
echo    KHOI PHUC DU LIEU SLL - So Lien Lac
echo  ========================================================
echo.

cd /d "%~dp0"

:: Tim backup moi nhat
set "BACKUP_DIR=%~dp0backups"
if not exist "!BACKUP_DIR!" (
    echo  [LOI] Khong tim thay thu muc backups!
    echo  Chay sao-luu.bat truoc.
    pause
    exit /b 1
)

echo  Danh sach cac ban backup:
echo.
set "IDX=0"
for /f "tokens=*" %%d in ('dir /B /O-D "!BACKUP_DIR!" 2^>nul') do (
    set /a "IDX+=1"
    echo    [!IDX!] %%d
    set "BK_!IDX!=%%d"
)

if !IDX! EQU 0 (
    echo  [LOI] Khong co ban backup nao!
    pause
    exit /b 1
)

echo.
set /p "CHOICE=  Chon ban backup (1-!IDX!, mac dinh 1): "
if "!CHOICE!"=="" set "CHOICE=1"

set "SELECTED=!BK_%CHOICE%!"
if "!SELECTED!"=="" (
    echo  [LOI] Lua chon khong hop le!
    pause
    exit /b 1
)

set "BK_DIR=!BACKUP_DIR!\!SELECTED!"
echo.
echo  Da chon: !SELECTED!
echo.

:: Dung server truoc khi khoi phuc
echo  [*] Dung SLL server...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3001" ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)
timeout /t 2 /nobreak >nul

echo  [1/4] Khoi phuc tai khoan Zalo...
if exist "!BK_DIR!\accounts.json" (
    copy /Y "!BK_DIR!\accounts.json" "%~dp0accounts.json" >nul
    echo  [OK] accounts.json da khoi phuc
) else (
    echo  [!] Khong co accounts.json trong backup
)

echo  [2/4] Khoi phuc co so du lieu tin nhan...
if exist "!BK_DIR!\sll-data.db" (
    copy /Y "!BK_DIR!\sll-data.db" "%~dp0sll-data.db" >nul
    for %%F in ("!BK_DIR!\sll-data.db") do echo  [OK] sll-data.db da khoi phuc (%%~zF bytes)
) else (
    echo  [!] Khong co sll-data.db trong backup
)

echo  [3/4] Khoi phuc cau hinh...
if exist "!BK_DIR!\.env.local" (
    copy /Y "!BK_DIR!\.env.local" "%~dp0.env.local" >nul
    echo  [OK] .env.local da khoi phuc
) else (
    echo  [!] Khong co .env.local trong backup
)

echo  [4/4] Khoi phuc cau hinh Cloudflare...
set "CF_DIR=%USERPROFILE%\.cloudflared"
if exist "!BK_DIR!\cloudflared" (
    if not exist "!CF_DIR!" mkdir "!CF_DIR!"
    xcopy /Y "!BK_DIR!\cloudflared\*" "!CF_DIR!\" >nul
    echo  [OK] Cau hinh Cloudflare da khoi phuc
) else (
    echo  [!] Khong co cau hinh Cloudflare trong backup
)

echo.
echo  ========================================================
echo    KHOI PHUC HOAN TAT!
echo  ========================================================
echo.
echo  Chay SLL.bat de khoi dong lai SLL.
echo.
pause >nul
