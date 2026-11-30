@echo off
title Huy tu dong khoi dong SLL cung Windows
color 0C
echo.
echo  ======================================================
echo    HUY TU DONG KHOI DONG SLL CUNG WINDOWS
echo  ======================================================
echo.

cd /d "%~dp0"

echo  [*] Dang xoa shortcut khoi dong...
cscript //nologo xoa-shortcut-startup.vbs

if not exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SLL-Silent.lnk" (
    echo.
    echo  [OK] DA HUY KICH HOAT THANH CONG!
    echo  [OK] SLL se khong con tu dong bat khi khoi dong may.
) else (
    echo.
    echo  [!] Khong the xoa shortcut khoi dong.
)

echo.
echo  Nhan phim bat ky de thoat...
pause >nul