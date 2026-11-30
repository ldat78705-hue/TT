@echo off
title TAO BO CAI SLL - DU PHONG
color 0B
setlocal EnableDelayedExpansion
echo.
echo  ========================================================
echo    TAO BO CAI SLL v2.3 - DU PHONG CHUYEN MAY
echo    Bao gom: Code + Du lieu + Cloudflare + Node.js
echo  ========================================================
echo.

cd /d "%~dp0"

:: Chon noi luu
set "DEFAULT_OUT=D:\test-tich-hop\SLL-Installer-v2.3"
echo  Thu muc bo cai mac dinh: !DEFAULT_OUT!
set /p "OUTPUT=  Nhap thu muc luu (Enter = mac dinh): "
if "!OUTPUT!"=="" set "OUTPUT=!DEFAULT_OUT!"

echo.
echo  [*] Dang tao bo cai tai: !OUTPUT!
echo.

:: Tao cau truc
if not exist "!OUTPUT!" mkdir "!OUTPUT!"
if not exist "!OUTPUT!\cloudflared" mkdir "!OUTPUT!\cloudflared"
if not exist "!OUTPUT!\sll-app" mkdir "!OUTPUT!\sll-app"
if not exist "!OUTPUT!\sll-data" mkdir "!OUTPUT!\sll-data"

:: 1. Copy cloudflared
echo  [1/6] Copy cloudflared...
if exist "C:\Program Files (x86)\cloudflared\cloudflared.exe" (
    copy /Y "C:\Program Files (x86)\cloudflared\cloudflared.exe" "!OUTPUT!\cloudflared\" >nul
    echo  [OK] cloudflared.exe
)
set "CF_DIR=%USERPROFILE%\.cloudflared"
if exist "!CF_DIR!\config.yml" (
    copy /Y "!CF_DIR!\config.yml" "!OUTPUT!\cloudflared\" >nul
    echo  [OK] config.yml
)
for %%F in ("!CF_DIR!\*.json") do (
    copy /Y "%%F" "!OUTPUT!\cloudflared\" >nul
    echo  [OK] %%~nxF (tunnel credentials)
)

:: 2. Copy SLL app files
echo  [2/6] Copy SLL app...
:: server.js
if exist ".next-new\standalone\server.js" (
    copy /Y ".next-new\standalone\server.js" "!OUTPUT!\sll-app\server.js" >nul
)
:: .next directory
if exist ".next-new\standalone\.next" (
    xcopy /E /I /Y ".next-new\standalone\.next" "!OUTPUT!\sll-app\.next" >nul 2>&1
)
:: node_modules
if exist ".next-new\standalone\node_modules" (
    xcopy /E /I /Y ".next-new\standalone\node_modules" "!OUTPUT!\sll-app\node_modules" >nul 2>&1
)
:: Static files
if exist ".next-new\static" (
    xcopy /E /I /Y ".next-new\static" "!OUTPUT!\sll-app\.next\static" >nul 2>&1
)
:: Supporting files
copy /Y "SLL.bat" "!OUTPUT!\sll-app\" >nul 2>&1
copy /Y "SLL-Silent.vbs" "!OUTPUT!\sll-app\" >nul 2>&1
copy /Y "package.json" "!OUTPUT!\sll-app\" >nul 2>&1
if exist ".env.local" copy /Y ".env.local" "!OUTPUT!\sll-app\" >nul 2>&1
if exist "create-shortcuts.ps1" copy /Y "create-shortcuts.ps1" "!OUTPUT!\sll-app\" >nul 2>&1
echo  [OK] SLL app files

:: 3. Copy du lieu hien tai
echo  [3/6] Copy du lieu hien tai...
if exist "accounts.json" (
    copy /Y "accounts.json" "!OUTPUT!\sll-data\accounts.json" >nul
    echo  [OK] accounts.json (tai khoan Zalo)
)
if exist "sll-data.db" (
    copy /Y "sll-data.db" "!OUTPUT!\sll-data\sll-data.db" >nul
    for %%F in (sll-data.db) do echo  [OK] sll-data.db (%%~zF bytes - tin nhan)
)
if exist ".env.local" (
    copy /Y ".env.local" "!OUTPUT!\sll-data\.env.local" >nul
    echo  [OK] .env.local (mat khau + API key)
)

:: 4. Tao/cap nhat CAI-DAT-SLL.bat
echo  [4/6] Cap nhat script cai dat...
:: Script da co san, khong can tao lai
if exist "!OUTPUT!\CAI-DAT-SLL.bat" (
    echo  [OK] CAI-DAT-SLL.bat da co
) else (
    echo  [!] CAI-DAT-SLL.bat chua co - can tao thu cong
)

:: 5. Cap nhat HUONG-DAN.txt
echo  [5/6] Cap nhat huong dan...
if exist "!OUTPUT!\HUONG-DAN.txt" (
    echo  [OK] HUONG-DAN.txt da co
)

:: 6. Thong tin
echo  [6/6] Hoan tat!
echo.
echo  ========================================================
echo    BO CAI DA SAN SANG!
echo  ========================================================
echo.
echo    Thu muc: !OUTPUT!
echo.
echo    Noi dung:
echo    - CAI-DAT-SLL.bat    : Script cai dat (3 che do)
echo    - HUONG-DAN.txt      : Huong dan su dung
echo    - cloudflared/       : Cloudflare Tunnel + Credentials
echo    - sll-app/           : Ung dung SLL (Standalone)
echo    - sll-data/          : Du lieu hien tai (backup)
echo      + accounts.json    : Tai khoan Zalo
echo      + sll-data.db      : Co so du lieu tin nhan
echo      + .env.local       : Mat khau + API Key
echo.
echo    Cach su dung:
echo    1. Copy toan bo thu muc vao USB hoac Google Drive
echo    2. Tren may moi: chay CAI-DAT-SLL.bat
echo    3. Chon "2. Chuyen may" de giu du lieu
echo.
echo    LUU Y: Bo cai nay chua gom Node.js.
echo    Node.js se duoc tai tu dong khi cai dat.
echo.
pause >nul
