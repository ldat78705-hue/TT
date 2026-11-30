"use client";

import { useState, useEffect, useRef, useCallback } from "react";

// ── Version ───────────────────────────────────────────────
const APP_VERSION = "2.4.0";
const BUILD_DATE = "2026-11-10";

// ── API helper ────────────────────────────────────────────

const api = (path, opts, accountId) => {
  const sep = path.includes("?") ? "&" : "";
  const accParam = accountId ? `&account=${accountId}` : "";
  return fetch(`/api/zalo?p=${path}${accParam}`, { cache: "no-store", ...opts }).then((r) => r.json());
};

// ── Media proxy URL (routes Zalo CDN through server to bypass CORS) ──
const proxyUrl = (url) => url ? `/api/zalo?p=media-proxy&url=${encodeURIComponent(url)}` : null;
// ── Time formatter ────────────────────────────────────────

function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const isToday = now.toDateString() === d.toDateString();
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    ...(isToday ? {} : { day: "2-digit", month: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ═══════════════════════════════════════════════════════════
//  Gate — Login Screen
// ═══════════════════════════════════════════════════════════

function Gate({ onIn }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      }).then((r) => r.json());
      if (res.ok) onIn();
      else setErr(res.error ?? "Sai mật khẩu");
    } catch {
      setErr("Không kết nối được server");
    }
    setLoading(false);
  }

  return (
    <div className="gate">
      <form className="gate-card" onSubmit={handleSubmit}>
        <h1>📒 Sổ liên lạc</h1>
        <p className="subtitle">Nhập mật khẩu của trung tâm để mở.</p>
        <input
          type="password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          placeholder="Mật khẩu"
          autoFocus
          autoComplete="current-password"
        />
        {err && (
          <div className="alert" style={{ margin: "0 0 14px" }}>
            {err}
          </div>
        )}
        <button className="btn primary" disabled={loading || !pw} style={{ width: "100%" }}>
          {loading ? (
            <span className="loading-dots">
              <span></span><span></span><span></span>
            </span>
          ) : (
            "Mở sổ"
          )}
        </button>
      </form>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
//  Main App
// ═══════════════════════════════════════════════════════════

export default function Home() {
  const [authed, setAuthed] = useState(null); // null=checking, true/false
  const [accounts, setAccounts] = useState([]);
  const [activeAccount, setActiveAccount] = useState(null);
  const [threads, setThreads] = useState([]);
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [zaloStatus, setZaloStatus] = useState("…");
  const [draft, setDraft] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [listView, setListView] = useState(true);
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [scanning, setScanning] = useState(false);

  // ── Quick Reply (tin nhắn mẫu) ──
  const [showQuickReply, setShowQuickReply] = useState(false);
  const [quickReplies, setQuickReplies] = useState([]);
  const [editingQR, setEditingQR] = useState(null); // {index, text} or null

  // ── Contacts (danh bạ PH) ──
  const [showContactForm, setShowContactForm] = useState(false);
  const [contactForm, setContactForm] = useState({ studentName: "", className: "", notes: "" });
  const [threadFilter, setThreadFilter] = useState(""); // filter sidebar by name/class

  // ── Broadcast (gửi hàng loạt) ──
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [broadcastMsg, setBroadcastMsg] = useState("");
  const [broadcastSelected, setBroadcastSelected] = useState(new Set());
  const [broadcastClassFilter, setBroadcastClassFilter] = useState("");
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastResults, setBroadcastResults] = useState(null);

  // ── Pin / Class Filter ──
  const [classFilter, setClassFilter] = useState(""); // dropdown filter by class

  // ── Notification ──
  const [soundEnabled, setSoundEnabled] = useState(true);

  // ── Search messages ──
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // ── Auto-reply ──
  const [showAutoReply, setShowAutoReply] = useState(false);
  const [autoReplyConfig, setAutoReplyConfig] = useState({ enabled: false, startHour: 7, endHour: 17, message: "" });

  const sinceRef = useRef(null);
  const logRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  // ── Load accounts ──
  useEffect(() => {
    if (!authed) return;
    api("accounts").then((r) => {
      if (r.ok && r.accounts?.length) {
        setAccounts(r.accounts);
        if (!activeAccount) setActiveAccount(r.accounts[0].id);
      }
    }).catch(() => {});
  }, [authed]);

  // ── Switch account resets state ──
  function switchAccount(accId) {
    setActiveAccount(accId);
    setActiveThread(null);
    setThreads([]);
    setMessages([]);
    sinceRef.current = null;
    setListView(true);
    setError("");
  }

  // ── Check auth on mount ──
  useEffect(() => {
    fetch("/api/auth")
      .then((r) => r.json())
      .then((r) => setAuthed(r.ok))
      .catch(() => setAuthed(false));
  }, []);

  // ── Quick Reply: load from localStorage ──
  useEffect(() => {
    try {
      const saved = localStorage.getItem("sll_quick_replies");
      if (saved) setQuickReplies(JSON.parse(saved));
      else setQuickReplies(["Đã nhận ạ, cảm ơn PH.", "Em hôm nay nghỉ học phải không ạ?", "Nhắc PH nộp học phí tháng này ạ.", "Lịch học tuần sau có thay đổi, PH xem thông báo nhé.", "Em học tốt, PH yên tâm ạ."]);
    } catch { }
  }, []);

  function saveQuickReplies(list) {
    setQuickReplies(list);
    try { localStorage.setItem("sll_quick_replies", JSON.stringify(list)); } catch { }
  }

  // ── Notification: load preference + beep ──
  useEffect(() => {
    try {
      const s = localStorage.getItem("sll_sound_enabled");
      if (s !== null) setSoundEnabled(JSON.parse(s));
    } catch { }
    // Request notification permission
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      Notification.requestPermission();
    }
  }, []);

  function playBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = 800; gain.gain.value = 0.3;
      osc.start(); osc.stop(ctx.currentTime + 0.15);
    } catch { }
  }

  function notifyNewMessage(msg) {
    if (!soundEnabled) return;
    playBeep();
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification("📩 SLL - Tin nhắn mới", { body: msg?.text?.slice(0, 80) || "Có tin nhắn mới", icon: "/favicon.ico" });
      }
    } catch { }
  }

  // ── Auto-reply: load config ──
  useEffect(() => {
    if (!activeAccount) return;
    api("auto-reply", undefined, activeAccount).then((r) => {
      if (r?.ok && r.config) setAutoReplyConfig(r.config);
    }).catch(() => {});
  }, [activeAccount]);

  // ── Poll for updates ──
  const poll = useCallback(async () => {
    if (!activeAccount) return;
    try {
      const q = sinceRef.current
        ? `updates&since=${encodeURIComponent(sinceRef.current)}`
        : "updates";
      const res = await api(q, undefined, activeAccount);
      if (res?.ok) {
        sinceRef.current = res.now;
        setZaloStatus(res.zalo);
        setThreads(res.threads ?? []);

        if (res.messages?.length) {
          setMessages((prev) => {
            const ids = new Set(prev.map((m) => m.id));
            const fresh = res.messages.filter((m) => !ids.has(m.id));
            // Notify for incoming messages (not from me)
            if (fresh.length) {
              const incoming = fresh.find((m) => m.from !== "me");
              if (incoming) notifyNewMessage(incoming);
            }
            return fresh.length ? [...prev, ...fresh] : prev;
          });
        }
      }
    } catch {
      // Network error, will retry next interval
    }
  }, [activeAccount]);

  useEffect(() => {
    if (!authed || !activeAccount) return;
    poll();
    const iv = setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, [authed, activeAccount, poll]);

  // ── Auto-scroll messages ──
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [messages, activeThread]);

  // ── Open a thread ──
  async function openThread(threadId) {
    setActiveThread(threadId);
    setListView(false);
    setError("");
    // Load thread messages from store
    try {
      const res = await api(`messages/${threadId}`, undefined, activeAccount);
      if (res.ok) setMessages(res.messages || []);
    } catch {}
    // Mark as read
    api(`read/${threadId}`, { method: "POST" }, activeAccount).catch(() => {});
    setThreads((prev) =>
      prev.map((t) => (t.threadId === threadId ? { ...t, unread: 0 } : t))
    );
    // Focus the textarea
    setTimeout(() => textareaRef.current?.focus(), 100);
  }

  // ── Send message ──
  async function handleSend() {
    const msg = draft.trim();
    if (!msg || !activeThread || sending) return;
    setSending(true);
    setError("");
    try {
      const thread = threads.find((t) => t.threadId === activeThread);
      const res = await api("send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeThread,
          message: msg,
          isGroup: thread?.type === "group",
        }),
      }, activeAccount);
      if (res.ok) {
        setDraft("");
        // Add the sent message to local state immediately
        setMessages((prev) => [
          ...prev,
          {
            id: res.msgId || `local-${Date.now()}`,
            threadId: activeThread,
            text: msg,
            from: "me",
            at: new Date().toISOString(),
          },
        ]);
        // Update thread last message
        setThreads((prev) =>
          prev.map((t) =>
            t.threadId === activeThread
              ? { ...t, lastText: msg.slice(0, 100), lastAt: new Date().toISOString() }
              : t
          )
        );
        // Focus textarea again
        textareaRef.current?.focus();
      } else {
        setError(res.error ?? "Không gửi được tin nhắn");
      }
    } catch (e) {
      setError("Lỗi kết nối: " + (e.message || "Không gửi được"));
    }
    setSending(false);
  }

  // ── Send image ──
  async function handleSendImage() {
    if (!imageFile || !activeThread || sending) return;
    setSending(true);
    setError("");
    try {
      const reader = new FileReader();
      const base64 = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(imageFile);
      });

      const thread = threads.find((t) => t.threadId === activeThread);
      const res = await api("send-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeThread,
          caption: draft.trim(),
          imageData: base64,
          fileName: imageFile.name,
          isGroup: thread?.type === "group",
        }),
      }, activeAccount);
      if (res.ok) {
        const preview = imagePreview; // save before clearing
        setDraft("");
        setImageFile(null);
        setImagePreview(null);
        setMessages((prev) => [
          ...prev,
          {
            id: res.msgId || `local-${Date.now()}`,
            threadId: activeThread,
            text: draft.trim() ? `📷 ${draft.trim()}` : "",
            imageUrl: preview,
            from: "me",
            at: new Date().toISOString(),
          },
        ]);
        textareaRef.current?.focus();
      } else {
        setError(res.error ?? "Không gửi được ảnh");
      }
    } catch (e) {
      setError("Lỗi gửi ảnh: " + (e.message || ""));
    }
    setSending(false);
  }

  // ── Handle image select ──
  function handleImageSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Chỉ hỗ trợ file ảnh (jpg, png, gif, webp)");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Ảnh quá lớn (tối đa 10MB)");
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => setImagePreview(reader.result);
    reader.readAsDataURL(file);
  }

  // ── Resolve phone ──
  async function handleResolve(e) {
    e.preventDefault();
    const p = phone.trim();
    if (!p || resolving) return;
    setResolving(true);
    setError("");
    try {
      const res = await api("resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: p }),
      }, activeAccount);
      if (res.ok) {
        setPhone("");
        await openThread(res.userId);
      } else {
        setError(res.error ?? "Không tìm thấy. Số phải cho phép tìm kiếm trên Zalo.");
      }
    } catch (e) {
      setError("Lỗi kết nối: " + (e.message || ""));
    }
    setResolving(false);
  }

  // ── Rename thread ──
  async function handleRename(threadId, currentAlias) {
    const alias = window.prompt(
      "Đặt tên cho hội thoại này (ví dụ: Mẹ em An - lớp 5A).\nĐể trống để dùng lại tên Zalo.",
      currentAlias || ""
    );
    if (alias === null) return;
    try {
      const res = await api(`threads/${threadId}/name`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias }),
      }, activeAccount);
      if (res.ok) setThreads(res.threads);
      else setError(res.error ?? "Không đổi được tên");
    } catch {
      setError("Lỗi kết nối");
    }
  }

  // ── Render states ──
  if (authed === null) {
    return (
      <div className="gate">
        <div style={{ textAlign: "center" }}>
          <div className="loading-dots" style={{ fontSize: 24 }}>
            <span></span><span></span><span></span>
          </div>
          <p style={{ marginTop: 16, color: "var(--ink-soft)" }}>Đang mở sổ…</p>
        </div>
      </div>
    );
  }

  if (!authed) {
    return <Gate onIn={() => setAuthed(true)} />;
  }

  // ── Active thread data ──
  const activeMessages = activeThread
    ? messages.filter((m) => m.threadId === activeThread)
    : [];
  const currentThread = threads.find((t) => t.threadId === activeThread);

  return (
    <div className={`shell${listView ? " list-view" : ""}`}>
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="brand">
          <h1>📒 Sổ liên lạc</h1>
          <p>Trao đổi với phụ huynh qua Zalo</p>
          <p style={{ fontSize: 10, opacity: 0.5, marginTop: 2 }}>v{APP_VERSION} • {BUILD_DATE}</p>

          {/* Account selector */}
          {accounts.length > 0 && (
            <div style={{ margin: "8px 0" }}>
              <select
                value={activeAccount || ""}
                onChange={(e) => switchAccount(e.target.value)}
                style={{
                  width: "100%",
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  fontSize: 13,
                  background: "var(--bg-card)",
                  color: "var(--ink)",
                }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label || a.id}{a.name ? ` (${a.name})` : ""} — {a.status === "ready" ? "✅" : "❌"}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="status">
            <span
              className={`dot ${zaloStatus === "ready" ? "on" : "off"}`}
            />
            {zaloStatus === "ready"
              ? "Đã kết nối Zalo"
              : `Zalo: ${zaloStatus}`}
          </div>
          {zaloStatus !== "ready" && zaloStatus !== "…" && (
            <a
              href="/ket-noi"
              className="btn ghost"
              style={{
                marginTop: 10,
                display: "inline-flex",
                textDecoration: "none",
                fontSize: 13,
              }}
            >
              🔗 Kết nối Zalo
            </a>
          )}
          <a
            href="/tai-khoan"
            className="btn ghost"
            style={{ marginTop: 6, display: "inline-flex", textDecoration: "none", fontSize: 12 }}
          >
            ⚙️ Quản lý tài khoản
          </a>
          {zaloStatus === "ready" && (
            <button
              className="btn ghost"
              style={{ marginTop: 6, display: "inline-flex", fontSize: 12 }}
              disabled={scanning}
              onClick={async () => {
                setScanning(true);
                setError("");
                try {
                  const res = await api("scan-groups", { method: "POST" }, activeAccount);
                  if (res.ok) {
                    setError("");
                    // Refresh threads to show groups
                    poll();
                    alert(`✅ Đã quét được ${res.groups?.length || 0} nhóm! Click vào nhóm để xem và copy Group ID.`);
                  } else {
                    setError(res.error || "Không quét được nhóm");
                  }
                } catch (e) {
                  setError("Lỗi: " + (e.message || ""));
                }
                setScanning(false);
              }}
            >
              {scanning ? "Đang quét..." : "📡 Quét nhóm Zalo"}
            </button>
          )}
        </div>

        <form className="newchat" onSubmit={handleResolve}>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Số điện thoại phụ huynh"
            inputMode="tel"
            aria-label="Số điện thoại phụ huynh"
            id="phone-input"
          />
          <button className="btn ghost" disabled={!phone.trim() || resolving} type="submit">
            {resolving ? "…" : "Mở"}
          </button>
        </form>

        {error && <div className="alert">{error}</div>}

        {/* ── Filter + Tools ── */}
        {threads.length > 0 && (
          <>
            <div style={{ padding: "6px 12px", display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                value={threadFilter}
                onChange={(e) => setThreadFilter(e.target.value)}
                placeholder="🔍 Tìm theo tên, lớp..."
                style={{ flex: 1, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 12, background: "var(--bg-card)", color: "var(--ink)", minWidth: 100 }}
              />
              {/* Class filter dropdown */}
              {(() => { const classes = [...new Set(threads.map((t) => t.className).filter(Boolean))].sort(); return classes.length > 0 ? (
                <select value={classFilter} onChange={(e) => setClassFilter(e.target.value)}
                  style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 11, background: "var(--bg-card)", color: "var(--ink)", maxWidth: 80 }}>
                  <option value="">Tất cả</option>
                  {classes.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              ) : null; })()}
            </div>
            <div style={{ padding: "0 12px 6px", display: "flex", gap: 4 }}>
              <button className="btn ghost" onClick={() => { setShowSearch(true); setListView(false); setActiveThread(null); setShowBroadcast(false); }}
                title="Tìm kiếm tin nhắn" style={{ fontSize: 13, padding: "3px 8px" }}>🔍 Tìm tin</button>
              {zaloStatus === "ready" && (
                <button className="btn ghost" onClick={() => { setShowBroadcast(true); setListView(false); setActiveThread(null); setBroadcastResults(null); }}
                  title="Gửi tin hàng loạt" style={{ fontSize: 13, padding: "3px 8px" }}>📢</button>
              )}
              <button className="btn ghost" onClick={() => { setSoundEnabled(!soundEnabled); try { localStorage.setItem("sll_sound_enabled", JSON.stringify(!soundEnabled)); } catch {} }}
                title={soundEnabled ? "Tắt âm thanh" : "Bật âm thanh"} style={{ fontSize: 13, padding: "3px 8px" }}>{soundEnabled ? "🔔" : "🔕"}</button>
              <button className="btn ghost" onClick={() => { setShowAutoReply(true); setListView(false); setActiveThread(null); setShowBroadcast(false); setShowSearch(false); }}
                title="Cài đặt trả lời tự động" style={{ fontSize: 13, padding: "3px 8px" }}>🤖</button>
            </div>
          </>
        )}

        <div className="threads">
          {threads.length === 0 && (
            <p
              style={{
                padding: "24px 18px",
                fontSize: 13,
                color: "var(--ink-soft)",
                textAlign: "center",
              }}
            >
              Chưa có hội thoại nào.
              <br />
              Nhập số điện thoại phụ huynh ở trên để bắt đầu.
            </p>
          )}
          {threads
            .filter((t) => {
              if (classFilter && t.className !== classFilter) return false;
              if (!threadFilter.trim()) return true;
              const q = threadFilter.toLowerCase();
              return (t.label || t.name || "").toLowerCase().includes(q)
                || (t.studentName || "").toLowerCase().includes(q)
                || (t.className || "").toLowerCase().includes(q)
                || (t.notes || "").toLowerCase().includes(q);
            })
            .sort((a, b) => (b.pinned || 0) - (a.pinned || 0))
            .map((t) => (
            <button
              key={t.threadId}
              className="thread"
              aria-current={t.threadId === activeThread}
              onClick={() => { setShowBroadcast(false); setShowSearch(false); setShowAutoReply(false); openThread(t.threadId); }}
              style={t.pinned ? { borderLeft: "3px solid #6D4CFF" } : undefined}
            >
              <div className="thread-header">
                <span className="name">
                  {t.pinned ? "📌 " : ""}{t.label ?? t.name}
                  {t.type === "group" ? " · nhóm" : ""}
                  {t.className && <span style={{ background: "#6D4CFF", color: "#fff", padding: "1px 5px", borderRadius: 4, fontSize: 10, fontWeight: 600, marginLeft: 6 }}>{t.className}</span>}
                </span>
                <span className="when" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span onClick={async (e) => {
                    e.stopPropagation();
                    try {
                      const res = await api(`threads/${t.threadId}/pin`, { method: "POST" }, activeAccount);
                      if (res.ok) setThreads(res.threads);
                    } catch {}
                  }} title={t.pinned ? "Bỏ ghim" : "Ghim"} style={{ cursor: "pointer", fontSize: 12 }}>{t.pinned ? "📌" : "📍"}</span>
                  {fmtTime(t.lastAt)}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="preview" style={{ flex: 1 }}>
                  {t.studentName ? `👤${t.studentName} · ` : ""}{t.lastText}
                </span>
                {t.unread > 0 && (
                  <span className="unread-badge">{t.unread}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      </aside>

      {/* ── Panel ── */}
      <main className="panel">
        {activeThread ? (
          <>
            <div className="panel-head">
              <div>
                <button
                  className="btn ghost back-to-list"
                  onClick={() => setListView(true)}
                >
                  ← Danh sách
                </button>
                <h2>
                  {currentThread?.label ?? currentThread?.name ?? activeThread}
                  <button
                    className="rename"
                    onClick={() =>
                      handleRename(
                        activeThread,
                        currentThread?.alias ?? ""
                      )
                    }
                    title="Đặt tên riêng cho hội thoại này"
                  >
                    ✏️ Đổi tên
                  </button>
                </h2>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {currentThread?.type === "group" && <span style={{ background: "#6D4CFF", color: "#fff", padding: "1px 6px", borderRadius: 4, fontSize: 10, fontWeight: 600 }}>NHÓM</span>}
                  ID: {activeThread}
                  <button
                    onClick={() => { navigator.clipboard.writeText(activeThread); }}
                    style={{ background: "none", border: "1px solid var(--border)", borderRadius: 4, cursor: "pointer", fontSize: 10, padding: "1px 6px", color: "var(--ink-soft)" }}
                    title="Copy ID để dán vào TT Online"
                  >📋 Copy</button>
                  <button
                    onClick={() => {
                      setContactForm({
                        studentName: currentThread?.studentName || "",
                        className: currentThread?.className || "",
                        notes: currentThread?.notes || "",
                      });
                      setShowContactForm(true);
                    }}
                    style={{ background: "none", border: "1px solid var(--border)", borderRadius: 4, cursor: "pointer", fontSize: 10, padding: "1px 6px", color: "var(--ink-soft)" }}
                    title="Ghi chú thông tin PH/HS"
                  >📝 Ghi chú</button>
                </span>
                {/* Contact info tags */}
                {(currentThread?.studentName || currentThread?.className) && (
                  <div style={{ marginTop: 4, display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {currentThread?.studentName && <span style={{ background: "#E8F5E9", color: "#2E7D32", padding: "1px 6px", borderRadius: 4, fontSize: 10, fontWeight: 600 }}>👤 {currentThread.studentName}</span>}
                    {currentThread?.className && <span style={{ background: "#E3F2FD", color: "#1565C0", padding: "1px 6px", borderRadius: 4, fontSize: 10, fontWeight: 600 }}>📚 {currentThread.className}</span>}
                  </div>
                )}
              </div>
            </div>

            {/* ── Contact Form Popup ── */}
            {showContactForm && (
              <div style={{ padding: "12px 16px", background: "var(--bg-alt, #f9f9f9)", borderBottom: "1px solid var(--border)", display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 120px", minWidth: 100 }}>
                  <label style={{ fontSize: 10, color: "var(--ink-soft)", fontWeight: 600 }}>Tên học sinh</label>
                  <input value={contactForm.studentName} onChange={(e) => setContactForm({ ...contactForm, studentName: e.target.value })}
                    placeholder="VD: Nguyễn Văn A" style={{ width: "100%", padding: "5px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 12 }} />
                </div>
                <div style={{ flex: "0 1 80px", minWidth: 70 }}>
                  <label style={{ fontSize: 10, color: "var(--ink-soft)", fontWeight: 600 }}>Lớp</label>
                  <input value={contactForm.className} onChange={(e) => setContactForm({ ...contactForm, className: e.target.value })}
                    placeholder="VD: 7A" style={{ width: "100%", padding: "5px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 12 }} />
                </div>
                <div style={{ flex: "2 1 150px", minWidth: 120 }}>
                  <label style={{ fontSize: 10, color: "var(--ink-soft)", fontWeight: 600 }}>Ghi chú</label>
                  <input value={contactForm.notes} onChange={(e) => setContactForm({ ...contactForm, notes: e.target.value })}
                    placeholder="VD: Mẹ em, hay nghỉ học" style={{ width: "100%", padding: "5px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 12 }} />
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button className="btn primary" style={{ fontSize: 11, padding: "5px 12px" }}
                    onClick={async () => {
                      try {
                        const res = await api(`threads/${activeThread}/contact`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify(contactForm),
                        }, activeAccount);
                        if (res.ok) { setThreads(res.threads); setShowContactForm(false); }
                        else setError(res.error || "Lỗi lưu ghi chú");
                      } catch (e) { setError("Lỗi: " + e.message); }
                    }}>💾 Lưu</button>
                  <button className="btn ghost" style={{ fontSize: 11, padding: "5px 8px" }}
                    onClick={() => setShowContactForm(false)}>✕</button>
                </div>
              </div>
            )}
            <div className="log" ref={logRef}>
              {activeMessages.length === 0 && (
                <p style={{ color: "var(--ink-soft)", fontSize: 13, textAlign: "center", marginTop: 40 }}>
                  Chưa có tin nào trong hội thoại này.
                  <br />
                  <span style={{ fontSize: 12 }}>Gõ tin nhắn bên dưới rồi nhấn Enter để gửi.</span>
                </p>
              )}
              {activeMessages.map((m) => (
                <div
                  key={m.id}
                  className={`bubble${m.from === "me" ? " me" : ""}`}
                >
                  {/* ── Photo / Sticker / GIF (original behavior) ── */}
                  {m.imageUrl && m.mediaType !== "video" && m.mediaType !== "link" && (
                    <a href={m.imageUrl} target="_blank" rel="noopener noreferrer" style={{ display: "block", marginBottom: 4 }}>
                      <img
                        src={m.imageUrl}
                        alt="Ảnh"
                        style={{
                          maxWidth: 240,
                          maxHeight: 200,
                          borderRadius: 8,
                          display: "block",
                        }}
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    </a>
                  )}

                  {/* ── Video: player or thumbnail+play ── */}
                  {m.mediaType === "video" && (
                    <div style={{ marginBottom: 4 }}>
                      {m.mediaUrl ? (
                        <video controls preload="none" poster={m.imageUrl || undefined}
                          style={{ maxWidth: 280, maxHeight: 220, borderRadius: 8, display: "block", background: "#000" }}>
                          <source src={proxyUrl(m.mediaUrl)} />
                        </video>
                      ) : m.imageUrl ? (
                        <a href={m.imageUrl} target="_blank" rel="noopener noreferrer" style={{ display: "block", position: "relative" }}>
                          <img src={m.imageUrl} alt="Video"
                            style={{ maxWidth: 240, maxHeight: 200, borderRadius: 8, display: "block" }}
                            onError={(e) => { e.target.style.display = 'none'; }} />
                          <span style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)",
                            fontSize: 40, color: "#fff", textShadow: "0 2px 8px rgba(0,0,0,.5)", pointerEvents: "none" }}>▶</span>
                        </a>
                      ) : null}
                    </div>
                  )}

                  {/* ── Voice: audio player ── */}
                  {m.mediaType === "voice" && m.mediaUrl && (
                    <div style={{ marginBottom: 4 }}>
                      <audio controls preload="none"
                        style={{ maxWidth: 260, height: 40, borderRadius: 20, display: "block" }}>
                        <source src={proxyUrl(m.mediaUrl)} />
                      </audio>
                    </div>
                  )}

                  {/* ── File: download card ── */}
                  {m.mediaType === "file" && (
                    <a href={m.mediaUrl ? proxyUrl(m.mediaUrl) : "#"} target="_blank" rel="noopener noreferrer"
                      className="media-file-card"
                      style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px",
                        background: "var(--bg-soft, rgba(0,0,0,.05))", borderRadius: 8, marginBottom: 4,
                        textDecoration: "none", color: "inherit", border: "1px solid var(--rule, rgba(0,0,0,.1))" }}>
                      <span style={{ fontSize: 22, flexShrink: 0 }}>📄</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 500, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {m.fileName || "Tệp đính kèm"}
                        </div>
                        {m.fileSize && <div style={{ fontSize: 11, opacity: 0.6 }}>
                          {m.fileSize > 1048576 ? `${(m.fileSize / 1048576).toFixed(1)} MB` : `${Math.ceil(m.fileSize / 1024)} KB`}
                        </div>}
                      </div>
                      {m.mediaUrl && <span style={{ fontSize: 16, opacity: 0.5, flexShrink: 0 }}>⬇</span>}
                    </a>
                  )}

                  {/* ── Link preview card ── */}
                  {m.mediaType === "link" && m.linkUrl && (
                    <a href={m.linkUrl} target="_blank" rel="noopener noreferrer"
                      className="media-link-card"
                      style={{ display: "block", padding: "8px 12px", marginBottom: 4,
                        background: "var(--bg-soft, rgba(0,0,0,.05))", borderRadius: 8,
                        textDecoration: "none", color: "inherit", border: "1px solid var(--rule, rgba(0,0,0,.1))" }}>
                      {m.imageUrl && <img src={m.imageUrl} alt=""
                        style={{ width: "100%", maxHeight: 130, objectFit: "cover", borderRadius: 6, marginBottom: 6, display: "block" }}
                        onError={(e) => { e.target.style.display = 'none'; }} />}
                      <div style={{ fontWeight: 500, fontSize: 13 }}>{m.text}</div>
                      <div style={{ fontSize: 11, opacity: 0.45, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        🔗 {m.linkUrl}
                      </div>
                    </a>
                  )}

                  {/* ── Text (skip for link cards which show their own text) ── */}
                  {m.text && m.mediaType !== "link" && <span>{m.text}</span>}

                  <span className="meta">
                    {m.from === "me"
                      ? "Trung tâm"
                      : currentThread?.type === "group" && m.senderName
                        ? m.senderName
                        : currentThread?.label ??
                          currentThread?.name ??
                          "Phụ huynh"}
                    {" · "}
                    {fmtTime(m.at)}
                  </span>
                </div>
              ))}
            </div>

            {error && (
              <div className="alert" style={{ margin: "0 16px 0", flexShrink: 0 }}>
                {error}
                <button
                  onClick={() => setError("")}
                  style={{ marginLeft: 8, cursor: "pointer", fontWeight: 700, background: "none", border: "none", color: "inherit" }}
                >
                  ✕
                </button>
              </div>
            )}

            {/* ── Quick Reply Panel (above composer) ── */}
            {showQuickReply && (
              <div style={{ background: "var(--surface, #fff)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)", padding: 12, maxHeight: 280, overflow: "auto" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <strong style={{ fontSize: 14 }}>⚡ Tin nhắn mẫu</strong>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn ghost" style={{ fontSize: 12, padding: "4px 10px" }}
                      onClick={() => {
                        const txt = prompt("Nhập tin nhắn mẫu mới:");
                        if (txt?.trim()) saveQuickReplies([...quickReplies, txt.trim()]);
                      }}>+ Thêm mẫu</button>
                    <button onClick={() => setShowQuickReply(false)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "var(--ink-soft)", lineHeight: 1 }}>✕</button>
                  </div>
                </div>
                {quickReplies.length === 0 && <p style={{ fontSize: 13, color: "var(--ink-soft)", textAlign: "center", padding: 16 }}>Chưa có mẫu nào. Bấm "+ Thêm mẫu" để tạo.</p>}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  {quickReplies.map((qr, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {editingQR?.index === i ? (
                        <input value={editingQR.text} onChange={(e) => setEditingQR({ index: i, text: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter") { const list = [...quickReplies]; list[i] = editingQR.text.trim() || qr; saveQuickReplies(list); setEditingQR(null); } if (e.key === "Escape") setEditingQR(null); }}
                          onBlur={() => { const list = [...quickReplies]; list[i] = editingQR.text.trim() || qr; saveQuickReplies(list); setEditingQR(null); }}
                          autoFocus style={{ flex: 1, padding: "6px 10px", borderRadius: 6, border: "2px solid var(--primary)", fontSize: 13, outline: "none" }} />
                      ) : (
                        <button onClick={() => { setDraft(qr); setShowQuickReply(false); textareaRef.current?.focus(); }}
                          style={{ flex: 1, textAlign: "left", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-alt, #f0f2f5)", cursor: "pointer", fontSize: 13, color: "var(--ink)", transition: "all .15s", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                          onMouseOver={(e) => { e.target.style.background = "#E3F2FD"; e.target.style.borderColor = "var(--primary)"; }} 
                          onMouseOut={(e) => { e.target.style.background = "var(--bg-alt, #f0f2f5)"; e.target.style.borderColor = "var(--border)"; }}
                        >{qr}</button>
                      )}
                      <button onClick={() => setEditingQR({ index: i, text: qr })} title="Sửa"
                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, padding: 2, color: "var(--ink-soft)" }}>✏️</button>
                      <button onClick={() => { if (confirm("Xóa mẫu này?")) saveQuickReplies(quickReplies.filter((_, j) => j !== i)); }} title="Xóa"
                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, padding: 2, color: "var(--danger, #e53935)" }}>🗑</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="composer">

              {imagePreview && (
                <div style={{ padding: "8px 12px", background: "var(--bg-alt)", borderRadius: 8, margin: "0 0 6px", display: "flex", alignItems: "center", gap: 8 }}>
                  <img src={imagePreview} alt="Preview" style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 6 }} />
                  <span style={{ fontSize: 12, color: "var(--ink-soft)", flex: 1 }}>{imageFile?.name}</span>
                  <button
                    onClick={() => { setImageFile(null); setImagePreview(null); }}
                    style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "var(--danger)" }}
                  >✕</button>
                </div>
              )}
              <div style={{ display: "flex", gap: 6, alignItems: "flex-end", width: "100%" }}>
                <input
                  type="file"
                  accept="image/*"
                  ref={fileInputRef}
                  onChange={handleImageSelect}
                  style={{ display: "none" }}
                />
                <button
                  className="btn ghost"
                  onClick={() => fileInputRef.current?.click()}
                  title="Đính kèm ảnh"
                  style={{ fontSize: 20, padding: "6px 10px", flexShrink: 0 }}
                >📷</button>
                <button
                  className="btn ghost"
                  onClick={() => setShowQuickReply(!showQuickReply)}
                  title="Tin nhắn mẫu"
                  style={{ fontSize: 13, padding: "6px 10px", flexShrink: 0, background: showQuickReply ? "var(--primary)" : undefined, color: showQuickReply ? "#fff" : undefined, borderRadius: 8 }}
                >⚡ Mẫu</button>
                <textarea
                  ref={textareaRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      imageFile ? handleSendImage() : handleSend();
                    }
                  }}
                  placeholder={imageFile ? "Thêm chú thích… (Enter gửi ảnh)" : "Nhập tin nhắn… (Enter gửi, Shift+Enter xuống dòng)"}
                  aria-label="Nội dung tin nhắn"
                  id="message-input"
                  rows={2}
                  style={{ flex: 1 }}
                />
                <button
                  className="btn primary"
                  onClick={imageFile ? handleSendImage : handleSend}
                  disabled={sending || (!draft.trim() && !imageFile)}
                  id="send-button"
                >
                  {sending ? (
                    <span className="loading-dots">
                      <span></span><span></span><span></span>
                    </span>
                  ) : (
                    "Gửi ✈"
                  )}
                </button>
              </div>
            </div>
          </>
        ) : showBroadcast ? (
          /* ── Broadcast Panel ── */
          <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: 20, overflow: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>📢 Gửi tin hàng loạt</h2>
              <button className="btn ghost" onClick={() => setShowBroadcast(false)}>✕ Đóng</button>
            </div>

            {/* Soạn tin */}
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)" }}>Nội dung tin nhắn:</label>
              <textarea
                value={broadcastMsg}
                onChange={(e) => setBroadcastMsg(e.target.value)}
                placeholder={"Soạn tin nhắn...\nBiến hỗ trợ: {ten} = tên chat, {ten_hs} = tên HS, {lop} = lớp"}
                rows={4}
                style={{ width: "100%", marginTop: 4, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13, resize: "vertical" }}
              />
              <div style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 4 }}>
                Biến: <code>{"{ten}"}</code> = tên chat, <code>{"{ten_hs}"}</code> = tên HS, <code>{"{lop}"}</code> = lớp
              </div>
            </div>

            {/* Lọc + chọn */}
            <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
              <input
                value={broadcastClassFilter}
                onChange={(e) => setBroadcastClassFilter(e.target.value)}
                placeholder="Lọc theo lớp, tên..."
                style={{ flex: 1, padding: "6px 10px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 12 }}
              />
              <button className="btn ghost" style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => {
                  const filtered = threads.filter((t) => {
                    if (!broadcastClassFilter.trim()) return t.type !== "group";
                    const q = broadcastClassFilter.toLowerCase();
                    return (t.label || "").toLowerCase().includes(q) || (t.className || "").toLowerCase().includes(q) || (t.studentName || "").toLowerCase().includes(q);
                  });
                  setBroadcastSelected(new Set(filtered.map((t) => t.threadId)));
                }}>✅ Chọn tất cả</button>
              <button className="btn ghost" style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setBroadcastSelected(new Set())}>❎ Bỏ chọn</button>
            </div>

            {/* Danh sách */}
            <div style={{ flex: 1, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8, marginBottom: 12 }}>
              {threads
                .filter((t) => {
                  if (!broadcastClassFilter.trim()) return true;
                  const q = broadcastClassFilter.toLowerCase();
                  return (t.label || "").toLowerCase().includes(q) || (t.className || "").toLowerCase().includes(q) || (t.studentName || "").toLowerCase().includes(q);
                })
                .map((t) => (
                <label key={t.threadId} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderBottom: "1px solid var(--border)", cursor: "pointer", fontSize: 13 }}
                  onMouseOver={(e) => e.currentTarget.style.background = "var(--bg-alt, #f5f5f5)"} onMouseOut={(e) => e.currentTarget.style.background = "transparent"}>
                  <input type="checkbox" checked={broadcastSelected.has(t.threadId)}
                    onChange={(e) => {
                      const s = new Set(broadcastSelected);
                      e.target.checked ? s.add(t.threadId) : s.delete(t.threadId);
                      setBroadcastSelected(s);
                    }} />
                  <span style={{ flex: 1 }}>
                    {t.label ?? t.name}
                    {t.type === "group" && <span style={{ color: "#6D4CFF", fontSize: 10, marginLeft: 4 }}>[nhóm]</span>}
                    {t.className && <span style={{ background: "#E3F2FD", color: "#1565C0", padding: "0 4px", borderRadius: 3, fontSize: 10, marginLeft: 4 }}>{t.className}</span>}
                    {t.studentName && <span style={{ color: "var(--ink-soft)", fontSize: 11, marginLeft: 4 }}>({t.studentName})</span>}
                  </span>
                </label>
              ))}
            </div>

            {/* Nút gửi + kết quả */}
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button className="btn primary" disabled={broadcastSending || !broadcastMsg.trim() || broadcastSelected.size === 0}
                onClick={async () => {
                  if (!confirm(`Xác nhận gửi tin đến ${broadcastSelected.size} người/nhóm?`)) return;
                  setBroadcastSending(true);
                  setBroadcastResults(null);
                  try {
                    const res = await api("broadcast", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ message: broadcastMsg, threadIds: Array.from(broadcastSelected) }),
                    }, activeAccount);
                    setBroadcastResults(res);
                  } catch (e) {
                    setBroadcastResults({ ok: false, error: e.message });
                  }
                  setBroadcastSending(false);
                }}
                style={{ padding: "8px 20px" }}
              >
                {broadcastSending ? `Đang gửi... (${broadcastSelected.size})` : `📢 Gửi đến ${broadcastSelected.size} người`}
              </button>
              <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                Mỗi tin cách nhau 2 giây
              </span>
            </div>

            {/* Kết quả */}
            {broadcastResults && (
              <div style={{ marginTop: 12, padding: 12, background: "var(--bg-alt)", borderRadius: 8, fontSize: 12 }}>
                {broadcastResults.ok ? (
                  <>
                    <strong style={{ color: "#2E7D32" }}>✅ Hoàn thành: {broadcastResults.summary?.sent}/{broadcastResults.summary?.total} tin đã gửi</strong>
                    {broadcastResults.summary?.failed > 0 && <span style={{ color: "var(--danger)", marginLeft: 8 }}>❌ Thất bại: {broadcastResults.summary.failed}</span>}
                    <div style={{ marginTop: 8, maxHeight: 150, overflow: "auto" }}>
                      {broadcastResults.results?.map((r, i) => (
                        <div key={i} style={{ padding: "2px 0", color: r.status === "sent" ? "#2E7D32" : "var(--danger)" }}>
                          {r.status === "sent" ? "✅" : "❌"} {r.name} {r.error ? `(${r.error})` : ""}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <strong style={{ color: "var(--danger)" }}>❌ Lỗi: {broadcastResults.error}</strong>
                )}
              </div>
            )}
          </div>
        ) : showSearch ? (
          /* ── Search Panel ── */
          <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: 20, overflow: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>🔍 Tìm kiếm tin nhắn</h2>
              <button className="btn ghost" onClick={() => setShowSearch(false)}>✕ Đóng</button>
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && searchQuery.trim()) {
                    setSearchLoading(true);
                    api(`search&q=${encodeURIComponent(searchQuery.trim())}`, undefined, activeAccount).then((r) => {
                      setSearchResults(r?.results || []);
                      setSearchLoading(false);
                    }).catch(() => setSearchLoading(false));
                  }
                }}
                placeholder="Nhập từ khóa rồi Enter..."
                style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }} autoFocus />
              <button className="btn primary" disabled={searchLoading || !searchQuery.trim()} onClick={() => {
                setSearchLoading(true);
                api(`search&q=${encodeURIComponent(searchQuery.trim())}`, undefined, activeAccount).then((r) => {
                  setSearchResults(r?.results || []);
                  setSearchLoading(false);
                }).catch(() => setSearchLoading(false));
              }}>{searchLoading ? "..." : "Tìm"}</button>
            </div>
            {searchResults.length > 0 && <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 8 }}>Tìm thấy {searchResults.length} kết quả</div>}
            <div style={{ flex: 1, overflow: "auto" }}>
              {searchResults.map((r, i) => (
                <div key={i} onClick={() => { setShowSearch(false); openThread(r.threadId); }}
                  style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", cursor: "pointer", fontSize: 13 }}
                  onMouseOver={(e) => e.currentTarget.style.background = "var(--bg-alt, #f5f5f5)"} onMouseOut={(e) => e.currentTarget.style.background = "transparent"}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <strong style={{ fontSize: 12 }}>{r.threadLabel} {r.threadType === "group" && <span style={{ color: "#6D4CFF", fontSize: 10 }}>[nhóm]</span>}</strong>
                    <span style={{ fontSize: 10, color: "var(--ink-muted)" }}>{fmtTime(r.at)}</span>
                  </div>
                  <div style={{ color: "var(--ink-soft)", fontSize: 12 }}>
                    {r.from === "me" ? "📤 " : "📥 "}{r.senderName ? `${r.senderName}: ` : ""}{r.text?.slice(0, 120)}
                  </div>
                </div>
              ))}
              {searchResults.length === 0 && searchQuery && !searchLoading && (
                <p style={{ textAlign: "center", color: "var(--ink-soft)", fontSize: 13, marginTop: 40 }}>Không tìm thấy kết quả.</p>
              )}
            </div>
          </div>
        ) : showAutoReply ? (
          /* ── Auto-reply Settings Panel ── */
          <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: 20, overflow: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>🤖 Trả lời tự động ngoài giờ</h2>
              <button className="btn ghost" onClick={() => setShowAutoReply(false)}>✕ Đóng</button>
            </div>
            <div style={{ maxWidth: 500 }}>
              {/* Toggle */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, padding: 16, background: "var(--bg-alt, #f5f5f5)", borderRadius: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
                  <input type="checkbox" checked={autoReplyConfig.enabled}
                    onChange={(e) => setAutoReplyConfig({ ...autoReplyConfig, enabled: e.target.checked })}
                    style={{ width: 18, height: 18 }} />
                  {autoReplyConfig.enabled ? "✅ Đang BẬT" : "⬜ Đang TẮT"}
                </label>
              </div>

              {/* Khung giờ */}
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-soft)", display: "block", marginBottom: 6 }}>⏰ Khung giờ hành chính:</label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 13 }}>Từ</span>
                  <input type="number" min="0" max="23" value={autoReplyConfig.startHour}
                    onChange={(e) => setAutoReplyConfig({ ...autoReplyConfig, startHour: parseInt(e.target.value) || 0 })}
                    style={{ width: 60, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 14, textAlign: "center" }} />
                  <span style={{ fontSize: 13 }}>h đến</span>
                  <input type="number" min="0" max="23" value={autoReplyConfig.endHour}
                    onChange={(e) => setAutoReplyConfig({ ...autoReplyConfig, endHour: parseInt(e.target.value) || 0 })}
                    style={{ width: 60, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 14, textAlign: "center" }} />
                  <span style={{ fontSize: 13 }}>h</span>
                </div>
                <div style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 4 }}>
                  Ngoài khung giờ này → tự động trả lời PH. Mỗi PH chỉ nhận 1 tin tự động/ngày.
                </div>
              </div>

              {/* Nội dung */}
              <div style={{ marginBottom: 20 }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-soft)", display: "block", marginBottom: 6 }}>💬 Nội dung tin nhắn tự động:</label>
                <textarea value={autoReplyConfig.message}
                  onChange={(e) => setAutoReplyConfig({ ...autoReplyConfig, message: e.target.value })}
                  placeholder="VD: Cảm ơn bạn đã nhắn tin. Trung tâm sẽ phản hồi trong giờ hành chính."
                  rows={3}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13, resize: "vertical" }} />
              </div>

              {/* Nút lưu */}
              <button className="btn primary" style={{ padding: "10px 24px", fontSize: 14 }}
                onClick={async () => {
                  try {
                    const res = await api("auto-reply", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(autoReplyConfig),
                    }, activeAccount);
                    if (res.ok) alert("✅ Đã lưu cài đặt trả lời tự động!");
                    else setError(res.error || "Lỗi lưu");
                  } catch (e) { setError("Lỗi: " + e.message); }
                }}>💾 Lưu cài đặt</button>

              {/* Preview */}
              <div style={{ marginTop: 20, padding: 16, background: "#FFF3E0", borderRadius: 12, fontSize: 12, color: "#E65100" }}>
                <strong>📋 Xem trước:</strong><br />
                {autoReplyConfig.enabled ? (
                  <>Khi PH nhắn tin ngoài khung giờ {autoReplyConfig.startHour}h - {autoReplyConfig.endHour}h, SLL sẽ tự động trả lời: <br /><em style={{ color: "#333" }}>"{autoReplyConfig.message || "(chưa nhập nội dung)"}"</em></>
                ) : "Auto-reply đang TẮT. Bật toggle ở trên để kích hoạt."}
              </div>
            </div>
          </div>
        ) : (
          <div className="empty">
            <div className="empty-icon">💬</div>
            <strong>Chọn một hội thoại</strong>
            <p style={{ maxWidth: 300, margin: "6px auto 0" }}>
              Hoặc nhập số điện thoại phụ huynh ở thanh bên trái để mở cuộc trao đổi mới.
            </p>
            {zaloStatus !== "ready" && zaloStatus !== "…" && (
              <a
                href="/ket-noi"
                className="btn primary"
                style={{
                  marginTop: 20,
                  textDecoration: "none",
                }}
              >
                🔗 Kết nối Zalo trước
              </a>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
