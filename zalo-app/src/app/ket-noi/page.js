"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

const api = (path, opts) =>
  fetch(`/api/zalo?p=${path}`, { cache: "no-store", ...opts }).then((r) =>
    r.json()
  );

// Note: This page is now simplified. Multi-account QR login is at /tai-khoan.

const phaseLabels = {
  idle: "Chưa bắt đầu",
  waiting_scan: "Đang chờ bạn quét",
  scanned: "Đã quét — bấm Đồng ý trên điện thoại",
  done: "Đã kết nối",
  expired: "Mã đã hết hạn",
  declined: "Bạn đã từ chối trên điện thoại",
  error: "Không kết nối được",
};

export default function KetNoiPage() {
  const router = useRouter();
  const [authed, setAuthed] = useState(null);
  const [state, setState] = useState({ phase: "idle" });
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const intervalRef = useRef(null);
  const redirectTimerRef = useRef(null);
  const [loginPw, setLoginPw] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  // Check auth
  useEffect(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((r) => setAuthed(r.ok))
      .catch(() => setAuthed(false));
  }, []);

  async function handleLogin(e) {
    e.preventDefault();
    setLoginLoading(true);
    setLoginErr("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: loginPw }),
      }).then((r) => r.json());
      if (res.ok) setAuthed(true);
      else setLoginErr(res.error ?? "Sai mật khẩu");
    } catch {
      setLoginErr("Không kết nối được server");
    }
    setLoginLoading(false);
  }

  // Password change
  const [showPwChange, setShowPwChange] = useState(false);
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwLoading, setPwLoading] = useState(false);

  async function handleChangePassword() {
    if (!oldPw || !newPw) { setPwMsg("Vui lòng nhập đầy đủ"); return; }
    if (newPw.length < 4) { setPwMsg("Mật khẩu mới ít nhất 4 ký tự"); return; }
    if (newPw !== confirmPw) { setPwMsg("Xác nhận mật khẩu không khớp"); return; }
    setPwLoading(true); setPwMsg("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "change_password", password: oldPw, newPassword: newPw }),
      }).then(r => r.json());
      if (res.ok) {
        setPwMsg("✅ " + (res.message || "Đổi mật khẩu thành công!"));
        setOldPw(""); setNewPw(""); setConfirmPw("");
      } else {
        setPwMsg("❌ " + (res.error || "Lỗi"));
      }
    } catch (e) {
      setPwMsg("❌ Lỗi: " + e.message);
    }
    setPwLoading(false);
  }

  function checkState() {
    api("login/state")
      .then((r) => {
        if (r.ok) {
          setState(r);
          // Auto-redirect when connected
          if (r.phase === "done" && !redirectTimerRef.current) {
            setCountdown(5);
            let sec = 5;
            redirectTimerRef.current = setInterval(() => {
              sec--;
              setCountdown(sec);
              if (sec <= 0) {
                clearInterval(redirectTimerRef.current);
                router.push("/");
              }
            }, 1000);
          }
        }
      })
      .catch(() => {});
  }

  async function startQR() {
    setCreating(true);
    await api("login/start", { method: "POST" });
    setCreating(false);
    // Give server a moment to generate QR via callback
    setTimeout(checkState, 1500);
  }

  async function copySession() {
    try {
      await navigator.clipboard.writeText(state.sessionB64 || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      // Fallback: select the textarea
      const ta = document.querySelector(".session-textarea");
      if (ta) { ta.select(); ta.focus(); }
    }
  }

  function cancelRedirect() {
    if (redirectTimerRef.current) {
      clearInterval(redirectTimerRef.current);
      redirectTimerRef.current = null;
      setCountdown(null);
    }
  }

  useEffect(() => {
    if (!authed) return;
    checkState();
    intervalRef.current = setInterval(checkState, 2000);
    return () => {
      clearInterval(intervalRef.current);
      if (redirectTimerRef.current) clearInterval(redirectTimerRef.current);
    };
  }, [authed]);

  const phaseText = phaseLabels[state.phase] ?? state.phase;
  const isConnected = state.phase === "done" || state.zalo === "ready";

  // Auth gate
  if (authed === null) {
    return (
      <div className="connect-page" style={{ textAlign: "center", paddingTop: 80 }}>
        <p style={{ color: "var(--ink-soft)" }}>Đang kiểm tra…</p>
      </div>
    );
  }

  if (!authed) {
    return (
      <div style={{ maxWidth: 400, margin: "0 auto", padding: "80px 16px" }}>
        <div style={{ background: "var(--bg-card)", borderRadius: 16, padding: 32, border: "1px solid var(--border)", textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>🔒 Đăng nhập SLL</h1>
          <p style={{ fontSize: 14, color: "var(--ink-soft)", margin: "0 0 20px" }}>Nhập mật khẩu để kết nối Zalo.</p>
          <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input
              type="password"
              value={loginPw}
              onChange={(e) => setLoginPw(e.target.value)}
              placeholder="Mật khẩu"
              autoFocus
              style={{ padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 15, textAlign: "center" }}
            />
            {loginErr && <div className="alert">{loginErr}</div>}
            <button className="btn primary" disabled={loginLoading || !loginPw} type="submit" style={{ fontSize: 14 }}>
              {loginLoading ? "Đang đăng nhập…" : "Đăng nhập"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="connect-page">
      <Link href="/" className="btn ghost" style={{ textDecoration: "none" }}>
        ← Về sổ liên lạc
      </Link>

      <h1>🔗 Kết nối Zalo</h1>
      <p>Quét mã bằng app Zalo trên điện thoại. Mã sống khoảng một phút.</p>

      <div className="status" style={{ marginBottom: 20, marginTop: 16 }}>
        <span className={`dot ${isConnected ? "on" : "off"}`} />
        {phaseText}
        {state.name ? ` · ${state.name}` : ""}
      </div>

      {state.error && <div className="alert">{state.error}</div>}

      {state.qrImage && state.phase === "waiting_scan" && (
        <div className="qr-box">
          <img
            src={`data:image/png;base64,${state.qrImage}`}
            alt="Mã QR đăng nhập Zalo"
            width={260}
            height={260}
          />
          <p>
            Zalo → Thêm → icon QR ở góc trên → quét mã này
          </p>
        </div>
      )}

      {state.phase === "scanned" && (
        <div className="qr-box">
          <div style={{ padding: "40px 0", textAlign: "center" }}>
            <div style={{ fontSize: 48, marginBottom: 12 }}>📱</div>
            <p style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)" }}>
              Đã quét thành công!
            </p>
            <p style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 4 }}>
              Bấm <strong>Đồng ý</strong> trên điện thoại để xác nhận đăng nhập.
            </p>
          </div>
        </div>
      )}

      {(state.phase === "idle" ||
        state.phase === "expired" ||
        state.phase === "declined" ||
        state.phase === "error") && (
        <button
          className="btn primary"
          onClick={startQR}
          disabled={creating}
          style={{ marginTop: 18 }}
        >
          {creating ? (
            <>
              <span className="loading-dots">
                <span></span><span></span><span></span>
              </span>
              Đang tạo mã…
            </>
          ) : state.phase === "idle" ? (
            "🔑 Tạo mã QR"
          ) : (
            "🔄 Tạo mã mới"
          )}
        </button>
      )}

      {isConnected && (
        <div style={{ marginTop: 24 }}>
          <div style={{
            padding: "16px 20px",
            background: "var(--online)",
            color: "#fff",
            borderRadius: "var(--radius)",
            fontSize: 14,
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}>
            ✅ Zalo đã kết nối{state.name ? ` với tài khoản ${state.name}` : ""}. Sổ liên lạc dùng được ngay.
          </div>

          {countdown !== null && (
            <p style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 10 }}>
              Tự động chuyển về trang chính sau {countdown} giây…{" "}
              <button
                onClick={cancelRedirect}
                className="btn ghost"
                style={{ fontSize: 12, padding: "4px 10px" }}
              >
                Hủy
              </button>
            </p>
          )}

          {state.sessionB64 && (
            <>
              <div className="session-box" style={{ marginTop: 20 }}>
                <strong>⚠️ Còn một bước nữa để không phải quét lại</strong>
                <p style={{ margin: "6px 0 0" }}>
                  Server xóa dữ liệu mỗi lần restart. Copy chuỗi dưới đây và dán
                  vào biến môi trường <code>ZALO_SESSION</code> để lần khởi động sau
                  tự kết nối.
                </p>
              </div>

              <textarea
                readOnly
                value={state.sessionB64}
                onClick={(e) => e.target.select()}
                className="session-textarea"
              />

              <button
                className="btn primary"
                onClick={copySession}
                style={{ marginTop: 8 }}
              >
                {copied ? "✅ Đã copy" : "📋 Copy chuỗi session"}
              </button>

              <p
                style={{
                  fontSize: 12.5,
                  color: "var(--ink-soft)",
                  marginTop: 14,
                }}
              >
                🔒 Chuỗi này tương đương mật khẩu tài khoản Zalo. Đừng gửi qua
                chat, đừng commit lên GitHub.
              </p>
            </>
          )}

          {/* Password change section */}
          <div style={{ marginTop: 30, borderTop: "1px solid var(--border)", paddingTop: 20 }}>
            <button
              className="btn ghost"
              onClick={() => setShowPwChange(!showPwChange)}
              style={{ fontSize: 13 }}
            >
              🔑 {showPwChange ? "Ẩn" : "Đổi mật khẩu đăng nhập"}
            </button>

            {showPwChange && (
              <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8, maxWidth: 300 }}>
                <input
                  type="password"
                  placeholder="Mật khẩu cũ"
                  value={oldPw}
                  onChange={(e) => setOldPw(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14 }}
                />
                <input
                  type="password"
                  placeholder="Mật khẩu mới (ít nhất 4 ký tự)"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14 }}
                />
                <input
                  type="password"
                  placeholder="Xác nhận mật khẩu mới"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleChangePassword()}
                  style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14 }}
                />
                <button
                  className="btn primary"
                  onClick={handleChangePassword}
                  disabled={pwLoading}
                  style={{ fontSize: 13 }}
                >
                  {pwLoading ? "Đang đổi…" : "Đổi mật khẩu"}
                </button>
                {pwMsg && <p style={{ fontSize: 13, margin: 0 }}>{pwMsg}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
