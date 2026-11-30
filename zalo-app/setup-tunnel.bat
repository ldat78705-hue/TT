@echo off
title SLL - Setup Named Tunnel
echo ========================================
echo   Cai dat Cloudflare Named Tunnel
echo ========================================
echo.
echo Buoc 1: Dang nhap Cloudflare...
echo (Trinh duyet se mo ra, dang nhap Cloudflare)
echo.
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel login
echo.
echo Buoc 2: Tao tunnel "sll-tunnel"...
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel create sll-tunnel
echo.
echo Buoc 3: Tao DNS record sll.bttoan.com...
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel route dns sll-tunnel sll.bttoan.com
echo.
echo ========================================
echo   XONG! Bay gio chay start-sll-windows.bat
echo ========================================
pause
