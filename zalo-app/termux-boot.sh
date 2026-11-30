#!/bin/bash
# Script khởi động Sổ Liên Lạc
# Đặt trong ~/.termux/boot/ để tự chạy khi bật điện thoại

cd ~/zalo-app

# Ghi log
echo "$(date) - Khởi động Sổ Liên Lạc..." >> ~/zalo-app/server.log

# Chạy server
npm run start >> ~/zalo-app/server.log 2>&1 &

echo "$(date) - Server đã khởi động trên port 3001" >> ~/zalo-app/server.log
