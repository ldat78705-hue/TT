@echo off
title SAO LUU DU LIEU SLL
color 0E
setlocal EnableDelayedExpansion
echo.
echo  ========================================================
echo    SAO LUU DU LIEU SLL - So Lien Lac
echo    Ngay: %date% %time%
echo  ========================================================
echo.

cd /d "%~dp0"

:: Tao thu muc backup
set "BACKUP_DIR=%~dp0backups"
if not exist "!BACKUP_DIR!" mkdir "!BACKUP_DIR!"

:: Tao ten file backup theo ngay gio
for /f "tokens=1-3 delims=/" %%a in ("%date%") do set "D=%%c-%%b-%%a"
for /f "tokens=1-2 delims=:." %%a in ("%time: =0%") do set "T=%%a%%b"
set "BK_NAME=sll-backup-%D%_%T%"
set "BK_DIR=!BACKUP_DIR!\!BK_NAME!"
mkdir "!BK_DIR!"

echo  [1/5] Sao luu tai khoan Zalo (accounts.json)...
if exist "accounts.json" (
    copy /Y "accounts.json" "!BK_DIR!\accounts.json" >nul
    echo  [OK] accounts.json - Tai khoan + phien dang nhap
) else (
    echo  [!] Khong tim thay accounts.json
)

echo  [2/5] Sao luu co so du lieu tin nhan (sll-data.db)...
if exist "sll-data.db" (
    copy /Y "sll-data.db" "!BK_DIR!\sll-data.db" >nul
    for %%F in (sll-data.db) do echo  [OK] sll-data.db - %%~zF bytes
) else (
    echo  [!] Khong tim thay sll-data.db
)

echo  [3/5] Sao luu cau hinh (.env.local)...
if exist ".env.local" (
    copy /Y ".env.local" "!BK_DIR!\.env.local" >nul
    echo  [OK] .env.local - Mat khau + API Key
) else (
    echo  [!] Khong tim thay .env.local
)

echo  [4/5] Sao luu cau hinh Cloudflare...
set "CF_DIR=%USERPROFILE%\.cloudflared"
if exist "!CF_DIR!\config.yml" (
    if not exist "!BK_DIR!\cloudflared" mkdir "!BK_DIR!\cloudflared"
    copy /Y "!CF_DIR!\config.yml" "!BK_DIR!\cloudflared\config.yml" >nul
    echo  [OK] config.yml - Tunnel config
    for %%F in ("!CF_DIR!\*.json") do (
        copy /Y "%%F" "!BK_DIR!\cloudflared\" >nul
        echo  [OK] %%~nxF - Tunnel credentials
    )
) else (
    echo  [!] Khong tim thay cau hinh Cloudflare
)

echo  [5/5] Tao file thong tin backup...
(
echo SLL Backup
echo ==========
echo Ngay: %date% %time%
echo May: %COMPUTERNAME%
echo User: %USERNAME%
echo Thu muc goc: %~dp0
echo.
echo Noi dung:
echo - accounts.json: Tai khoan Zalo ^(ID, nhan, phien dang nhap^)
echo - sll-data.db: Co so du lieu tin nhan ^(SQLite^)
echo - .env.local: Mat khau ung dung + API Key
echo - cloudflared/: Cau hinh tunnel ^(config + credentials^)
echo.
echo Huong dan khoi phuc:
echo 1. Copy accounts.json va sll-data.db vao thu muc SLL ^(C:\SLL hoac tuy chon^)
echo 2. Copy .env.local vao thu muc SLL
echo 3. Copy noi dung cloudflared/ vao %%USERPROFILE%%\.cloudflared\
echo 4. Chay SLL.bat
echo.
echo Hoac su dung bo cai: chay CAI-DAT-SLL.bat, chon "2. Chuyen may"
echo va dat file nay canh file CAI-DAT-SLL.bat
) > "!BK_DIR!\THONG-TIN.txt"

echo.
echo  ========================================================
echo    SAO LUU HOAN TAT!
echo  ========================================================
echo.
echo    Luu tai: !BK_DIR!
echo.

:: Liet ke file backup
echo    Noi dung backup:
for %%F in ("!BK_DIR!\*") do (
    echo      %%~nxF (%%~zF bytes)
)
if exist "!BK_DIR!\cloudflared" (
    for %%F in ("!BK_DIR!\cloudflared\*") do (
        echo      cloudflared\%%~nxF (%%~zF bytes)
    )
)

echo.
echo    TIP: Copy thu muc backup vao USB hoac Google Drive
echo         de phong truong hop may bi loi.
echo.

:: Don dep backup cu (giu 5 ban moi nhat)
echo  [*] Kiem tra backup cu...
set "COUNT=0"
for /f "tokens=*" %%d in ('dir /B /O-D "!BACKUP_DIR!" 2^>nul') do (
    set /a "COUNT+=1"
    if !COUNT! GTR 5 (
        echo  [*] Xoa backup cu: %%d
        rd /S /Q "!BACKUP_DIR!\%%d" >nul 2>&1
    )
)

echo.
echo  Nhan phim bat ky de thoat...
pause >nul
