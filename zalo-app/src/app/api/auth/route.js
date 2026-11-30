import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

// Read password from env file or fallback
function getPassword() {
  try {
    const envPath = path.resolve(process.cwd(), ".env.local");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      const match = content.match(/^APP_PASSWORD=(.+)$/m);
      if (match) return match[1].trim();
    }
  } catch {}
  return process.env.APP_PASSWORD || "changeme";
}

const COOKIE_NAME = "sll_auth";
const COOKIE_VALUE = "authenticated";

export async function GET() {
  const cookieStore = await cookies();
  const auth = cookieStore.get(COOKIE_NAME);
  const ok = auth?.value === COOKIE_VALUE;
  return NextResponse.json({ ok });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { password, action, newPassword } = body;

    const currentPassword = getPassword();

    // Change password
    if (action === "change_password") {
      const cookieStore = await cookies();
      const auth = cookieStore.get(COOKIE_NAME);
      if (auth?.value !== COOKIE_VALUE) {
        return NextResponse.json({ ok: false, error: "Chưa đăng nhập" }, { status: 401 });
      }

      if (password !== currentPassword) {
        return NextResponse.json({ ok: false, error: "Mật khẩu cũ không đúng" }, { status: 401 });
      }

      if (!newPassword || newPassword.length < 4) {
        return NextResponse.json({ ok: false, error: "Mật khẩu mới phải ít nhất 4 ký tự" }, { status: 400 });
      }

      // Update .env.local
      const envPath = path.resolve(process.cwd(), ".env.local");
      let content = "";
      try { content = fs.readFileSync(envPath, "utf-8"); } catch {}

      if (content.match(/^APP_PASSWORD=.+$/m)) {
        content = content.replace(/^APP_PASSWORD=.+$/m, `APP_PASSWORD=${newPassword}`);
      } else {
        content += `\nAPP_PASSWORD=${newPassword}\n`;
      }
      fs.writeFileSync(envPath, content, "utf-8");

      // Update process.env so it takes effect immediately
      process.env.APP_PASSWORD = newPassword;

      return NextResponse.json({ ok: true, message: "Đã đổi mật khẩu thành công!" });
    }

    // Login
    if (password === currentPassword) {
      const response = NextResponse.json({ ok: true });
      response.cookies.set(COOKIE_NAME, COOKIE_VALUE, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 30, // 30 days
      });
      return response;
    }

    return NextResponse.json({ ok: false, error: "Mật khẩu không đúng" }, { status: 401 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: "Yêu cầu không hợp lệ" }, { status: 400 });
  }
}
