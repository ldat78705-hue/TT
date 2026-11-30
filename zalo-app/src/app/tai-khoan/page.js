"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";

const api = (path, opts) =>
  fetch(`/api/zalo?p=${path}`, { cache: "no-store", ...opts }).then((r) => r.json());

export default function TaiKhoanPage() {
  const [authed, setAuthed] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newId, setNewId] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState("");
  const [qrAccountId, setQrAccountId] = useState(null);
  const [qrState, setQrState] = useState(null);
  const [serverInfo, setServerInfo] = useState(null);
  const [copied, setCopied] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const pollRef = useRef(null);

  // Check auth on mount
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

  function copyText(text, label) {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(label);
      setTimeout(() => setCopied(""), 2000);
    }).catch(() => {});
  }

  async function loadAccounts() {
    try {
      const res = await api("accounts");
      if (res.ok) setAccounts(res.accounts || []);
    } catch {}
    setLoading(false);
  }

  async function loadServerInfo() {
    try {
      const res = await api("server-info");
      if (res.ok) setServerInfo(res);
    } catch {}
  }

  useEffect(() => {
    if (!authed) return;
    loadAccounts();
    loadServerInfo();
  }, [authed]);

  // Poll QR state
  useEffect(() => {
    if (!qrAccountId) {
      if (pollRef.current) clearInterval(pollRef.current);
      return;
    }
    async function checkQr() {
      try {
        const res = await api(`login/state&account=${qrAccountId}`);
        if (res.ok) {
          setQrState(res);
          if (res.phase === "done") {
            if (pollRef.current) clearInterval(pollRef.current);
            setMsg(`✅ ${qrAccountId}: Đã kết nối Zalo — ${res.name || ""}`);
            loadAccounts();
          }
        }
      } catch {}
    }
    checkQr();
    pollRef.current = setInterval(checkQr, 2000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [qrAccountId]);

  async function handleCreate(e) {
    e.preventDefault();
    if (!newId.trim()) return;
    setCreating(true);
    setMsg("");
    try {
      const res = await api("create-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: newId.trim().toLowerCase(), label: newLabel.trim() || newId.trim() }),
      });
      if (res.ok) {
        setMsg(`✅ Đã tạo tài khoản "${newId.trim()}"`);
        setNewId("");
        setNewLabel("");
        loadAccounts();
      } else {
        setMsg(`❌ ${res.error}`);
      }
    } catch (e) {
      setMsg(`❌ Lỗi: ${e.message}`);
    }
    setCreating(false);
  }

  async function handleDelete(accountId) {
    if (!window.confirm(`Xóa tài khoản "${accountId}"? Không thể hoàn tác!`)) return;
    try {
      const res = await api("delete-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      if (res.ok) {
        setMsg(`✅ Đã xóa tài khoản "${accountId}"`);
        if (qrAccountId === accountId) { setQrAccountId(null); setQrState(null); }
        loadAccounts();
      } else {
        setMsg(`❌ ${res.error}`);
      }
    } catch (e) {
      setMsg(`❌ Lỗi: ${e.message}`);
    }
  }

  async function handleStartQR(accountId) {
    setQrAccountId(accountId);
    setQrState(null);
    setMsg("");
    try {
      await api(`login/start&account=${accountId}`, { method: "POST" });
    } catch (e) {
      setMsg(`❌ Lỗi tạo QR: ${e.message}`);
    }
  }

  async function handleDisconnect(accountId) {
    try {
      await api(`disconnect&account=${accountId}`, { method: "POST" });
      setMsg(`✅ Đã ngắt kết nối "${accountId}"`);
      if (qrAccountId === accountId) { setQrAccountId(null); setQrState(null); }
      loadAccounts();
    } catch (e) {
      setMsg(`❌ Lỗi: ${e.message}`);
    }
  }

  const phaseLabels = {
    idle: "Chưa kết nối",
    waiting_scan: "Đang chờ quét QR",
    scanned: "Đã quét — bấm Đồng ý trên ĐT",
    done: "Đã kết nối",
    expired: "Mã đã hết hạn",
    declined: "Từ chối",
    error: "Lỗi",
    disconnected: "Mất kết nối",
  };

  // Auth gate
  if (authed === null) {
    return (
      <div style={{ maxWidth: 700, margin: "0 auto", padding: "80px 16px", textAlign: "center" }}>
        <p style={{ color: "var(--ink-soft)" }}>Đang kiểm tra đăng nhập…</p>
      </div>
    );
  }

  if (!authed) {
    return (
      <div style={{ maxWidth: 400, margin: "0 auto", padding: "80px 16px" }}>
        <div style={{ background: "var(--bg-card)", borderRadius: 16, padding: 32, border: "1px solid var(--border)", textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>🔒 Đăng nhập SLL</h1>
          <p style={{ fontSize: 14, color: "var(--ink-soft)", margin: "0 0 20px" }}>Nhập mật khẩu để quản lý tài khoản.</p>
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
    <div style={{ maxWidth: 700, margin: "0 auto", padding: "24px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
        <Link href="/" style={{ textDecoration: "none", fontSize: 14, color: "var(--accent)" }}>
          ← Về trang chính
        </Link>
        <h1 style={{ fontSize: 22, margin: 0 }}>⚙️ Quản lý tài khoản Zalo</h1>
      </div>

      {msg && (
        <div className="alert" style={{ marginBottom: 16 }}>
          {msg}
          <button onClick={() => setMsg("")} style={{ marginLeft: 8, cursor: "pointer", fontWeight: 700, background: "none", border: "none", color: "inherit" }}>✕</button>
        </div>
      )}

      {/* Create new account */}
      <div style={{ background: "var(--bg-card)", borderRadius: 12, padding: 16, marginBottom: 20, border: "1px solid var(--border)" }}>
        <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>➕ Tạo tài khoản mới</h3>
        <form onSubmit={handleCreate} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            value={newId}
            onChange={(e) => setNewId(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ""))}
            placeholder="Mã TK (VD: thanhdat)"
            style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14, flex: "1 1 120px", minWidth: 100 }}
          />
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Tên hiển thị (VD: TT Thành Đạt)"
            style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 14, flex: "2 1 180px", minWidth: 150 }}
          />
          <button className="btn primary" disabled={creating || !newId.trim()} type="submit" style={{ fontSize: 13 }}>
            {creating ? "Đang tạo…" : "Tạo"}
          </button>
        </form>
      </div>

      {/* Accounts list */}
      <h3 style={{ fontSize: 15, marginBottom: 12 }}>📋 Danh sách tài khoản ({accounts.length})</h3>

      {loading ? (
        <p style={{ color: "var(--ink-soft)" }}>Đang tải…</p>
      ) : accounts.length === 0 ? (
        <p style={{ color: "var(--ink-soft)", fontSize: 14 }}>
          Chưa có tài khoản nào. Tạo mới ở trên.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {accounts.map((acc) => (
            <div
              key={acc.id}
              style={{
                background: "var(--bg-card)",
                borderRadius: 12,
                padding: 16,
                border: `1px solid ${acc.status === "ready" ? "var(--success)" : "var(--border)"}`,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <strong style={{ fontSize: 15 }}>{acc.label || acc.id}</strong>
                  <span style={{ marginLeft: 8, fontSize: 12, color: "var(--ink-soft)", fontFamily: "var(--font-mono)" }}>
                    {acc.id}
                  </span>
                  {acc.name && (
                    <span style={{ marginLeft: 8, fontSize: 13, color: "var(--accent)" }}>
                      👤 {acc.name}
                    </span>
                  )}
                </div>
                <span style={{
                  fontSize: 12,
                  padding: "3px 10px",
                  borderRadius: 20,
                  background: acc.status === "ready" ? "var(--success)" : "var(--bg-alt)",
                  color: acc.status === "ready" ? "#fff" : "var(--ink-soft)",
                  fontWeight: 600,
                }}>
                  {acc.status === "ready" ? "✅ Đã kết nối" : "⚪ " + (acc.status || "Chưa kết nối")}
                </span>
              </div>

              {/* Config info for TT Online */}
              <div style={{ marginTop: 12, padding: 12, background: "var(--bg-alt)", borderRadius: 8, fontSize: 12 }}>
                <div style={{ fontWeight: 600, marginBottom: 6, fontSize: 13, color: "var(--accent)" }}>📋 Thông tin cấu hình cho TT Online:</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "var(--ink-soft)", minWidth: 80 }}>URL Server:</span>
                    <code style={{ background: "var(--bg-card)", padding: "2px 8px", borderRadius: 4, flex: 1 }}>{typeof window !== "undefined" ? window.location.origin : ""}</code>
                    <button onClick={() => copyText(typeof window !== "undefined" ? window.location.origin : "", "url-" + acc.id)} style={{ fontSize: 11, cursor: "pointer", padding: "2px 8px", borderRadius: 4, border: "1px solid var(--border)", background: copied === "url-" + acc.id ? "var(--success)" : "var(--bg-card)", color: copied === "url-" + acc.id ? "#fff" : "inherit" }}>
                      {copied === "url-" + acc.id ? "✓" : "📋"}
                    </button>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "var(--ink-soft)", minWidth: 80 }}>API Key:</span>
                    <code style={{ background: "var(--bg-card)", padding: "2px 8px", borderRadius: 4, flex: 1 }}>{serverInfo?.apiKey || "(chưa cấu hình)"}</code>
                    <button onClick={() => copyText(serverInfo?.apiKey || "", "key-" + acc.id)} style={{ fontSize: 11, cursor: "pointer", padding: "2px 8px", borderRadius: 4, border: "1px solid var(--border)", background: copied === "key-" + acc.id ? "var(--success)" : "var(--bg-card)", color: copied === "key-" + acc.id ? "#fff" : "inherit" }}>
                      {copied === "key-" + acc.id ? "✓" : "📋"}
                    </button>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "var(--ink-soft)", minWidth: 80 }}>Account ID:</span>
                    <code style={{ background: "var(--bg-card)", padding: "2px 8px", borderRadius: 4, flex: 1, fontWeight: 600 }}>{acc.id}</code>
                    <button onClick={() => copyText(acc.id, "acc-" + acc.id)} style={{ fontSize: 11, cursor: "pointer", padding: "2px 8px", borderRadius: 4, border: "1px solid var(--border)", background: copied === "acc-" + acc.id ? "var(--success)" : "var(--bg-card)", color: copied === "acc-" + acc.id ? "#fff" : "inherit" }}>
                      {copied === "acc-" + acc.id ? "✓" : "📋"}
                    </button>
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                {acc.status !== "ready" ? (
                  <button className="btn primary" onClick={() => handleStartQR(acc.id)} style={{ fontSize: 13 }}>
                    📱 Quét QR kết nối
                  </button>
                ) : (
                  <button className="btn ghost" onClick={() => handleDisconnect(acc.id)} style={{ fontSize: 13, color: "var(--danger)" }}>
                    🔌 Ngắt kết nối
                  </button>
                )}
                <button className="btn ghost" onClick={() => handleDelete(acc.id)} style={{ fontSize: 13, color: "var(--danger)" }}>
                  🗑️ Xóa
                </button>
              </div>

              {/* QR display */}
              {qrAccountId === acc.id && qrState && (
                <div style={{ marginTop: 14, padding: 12, background: "var(--bg-alt)", borderRadius: 10, textAlign: "center" }}>
                  <p style={{ fontSize: 14, fontWeight: 600, margin: "0 0 8px" }}>
                    {phaseLabels[qrState.phase] || qrState.phase}
                  </p>
                  {qrState.qrImage && (
                    <img
                      src={`data:image/png;base64,${qrState.qrImage}`}
                      alt="QR Code"
                      style={{ width: 200, height: 200, borderRadius: 8, margin: "0 auto", display: "block" }}
                    />
                  )}
                  {qrState.phase === "done" && (
                    <p style={{ color: "var(--success)", fontWeight: 600, marginTop: 8 }}>
                      ✅ Đã kết nối: {qrState.name}
                    </p>
                  )}
                  {qrState.phase === "error" && (
                    <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>
                      {qrState.error}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Info */}
      <div style={{ marginTop: 24, padding: 14, background: "var(--bg-alt)", borderRadius: 10, fontSize: 13, color: "var(--ink-soft)" }}>
        <strong>💡 Hướng dẫn:</strong>
        <ol style={{ margin: "6px 0 0", paddingLeft: 20 }}>
          <li>Tạo tài khoản mới (mỗi TK = 1 số Zalo cá nhân)</li>
          <li>Bấm "Quét QR" → mở Zalo trên điện thoại → quét mã</li>
          <li>Về trang chính → chọn tài khoản từ dropdown</li>
          <li>TT Online cấu hình <code>account=mã_TK</code> để gửi qua đúng số Zalo</li>
        </ol>
        <p style={{ marginTop: 8, fontSize: 12 }}>
          ⚠️ Mỗi TK Zalo tốn ~150MB RAM. Trên điện thoại, nên dùng tối đa 2-3 TK.
        </p>
      </div>
    </div>
  );
}
