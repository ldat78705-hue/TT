#!/bin/bash
# ═══════════════════════════════════════════════════════
#  Cài đặt Sổ Liên Lạc trên Android (Termux)
#  Chạy lệnh: bash setup-android.sh
# ═══════════════════════════════════════════════════════

set -e

echo "========================================"
echo "  📒 Sổ Liên Lạc — Cài đặt trên Android"
echo "========================================"
echo ""

# 1. Cập nhật Termux
echo "[1/6] Cập nhật Termux..."
pkg update -y && pkg upgrade -y

# 2. Cài Node.js + Git
echo "[2/6] Cài Node.js và Git..."
pkg install -y nodejs-lts git

# 3. Kiểm tra Node version
echo "[3/6] Kiểm tra..."
node -v
npm -v

# 4. Tạo thư mục app
echo "[4/6] Tạo project..."
mkdir -p ~/zalo-app
cd ~/zalo-app

# 5. Khởi tạo project
echo "[5/6] Cài đặt dependencies..."
cat > package.json << 'PKGJSON'
{
  "name": "zalo-app",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev -p 3001",
    "build": "next build",
    "start": "next start -p 3001"
  },
  "dependencies": {
    "next": "16.2.12",
    "react": "19.2.4",
    "react-dom": "19.2.4",
    "zca-js": "^2.1.2"
  }
}
PKGJSON

npm install

# 6. Thông báo
echo ""
echo "========================================"
echo "  ✅ Cài đặt xong!"
echo "  Bước tiếp: copy code vào ~/zalo-app"
echo "  Rồi chạy: cd ~/zalo-app && npm run build && npm run start"
echo "========================================"
