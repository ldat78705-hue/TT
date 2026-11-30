@echo off
title Cai dat SLL tu dong khoi dong cung Windows
color 0A
echo.
echo  ======================================================
echo    CAI DAT SLL TU DONG KHOI DONG CUNG WINDOWS
echo  ======================================================
echo.

cd /d "%~dp0"

echo  [*] Dang tao shortcut trong thu muc Startup...
cscript //nologo tao-shortcut-startup.vbs >nul

if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SLL-Silent.lnk" (
    echo.
    echo  [OK] DA KICH HOAT THANH CONG!
    echo  [OK] SLL se tu dong chay ngam moi khi ban bat may tinh.
    echo.
    echo  - Tap tin khoi dong: SLL-Silent.vbs
    echo  - Muc tieu chay:     SLL.bat - Port 3001
    goto :done
)

echo.
echo  [!] Khong the tao shortcut khoi dong.

:done
echo.
echo  Nhan phim bat ky de thoat...
pause >nul
