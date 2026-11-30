import { NextResponse } from "next/server";
import {
  getZaloStatus,
  getLoginState,
  startLoginWithQR,
  sendMessage,
  sendMessageWithImage,
  findUserByPhone,
  getApi,
  listAccounts,
  createAccount,
  deleteAccount,
  updateAccountLabel,
  loginWithSession,
  disconnectAccount,
  fetchAllGroups,
} from "@/lib/zalo";
import {
  getThreads,
  getMessages,
  getMessagesSince,
  markRead,
  setAlias,
  getNow,
  getThread,
  deleteStore,
  updateContact,
  togglePin,
  searchMessages,
  getAutoReplyConfig,
  setAutoReplyConfig,
} from "@/lib/store";
import fs from "fs";
import path from "path";

const API_KEY = process.env.API_KEY || "";

// ── Persistence: save/load accounts to JSON file ─────────
// SLL.bat always sets cwd to D:\test-tich-hop\zalo-app before starting
const ACCOUNTS_FILE = path.join(process.env.SLL_ROOT || process.env.ORIGINAL_CWD || process.cwd(), "accounts.json");

function loadSavedAccounts() {
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      let raw = fs.readFileSync(ACCOUNTS_FILE, "utf-8");
      // Strip BOM if present (PowerShell may add it)
      if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
      const data = JSON.parse(raw);
      return data.accounts || [];
    }
  } catch (e) {
    console.error("[accounts] Failed to load:", e.message);
  }
  return [];
}

function saveAccounts() {
  try {
    const accs = listAccounts().map((a) => {
      // Also save session if available
      const state = getLoginState(a.id);
      return {
        id: a.id,
        label: a.label,
        session: state.sessionB64 || null,
      };
    });
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify({ accounts: accs }, null, 2), "utf-8");
    console.log("[accounts] Saved", accs.length, "accounts");
  } catch (e) {
    console.error("[accounts] Failed to save:", e.message);
  }
}

// ── Auto-restore accounts on startup ──────────────────────
let _initialized = false;
async function initAccounts() {
  if (_initialized) return;
  _initialized = true;

  const saved = loadSavedAccounts();
  if (saved.length === 0) {
    console.log("[accounts] No saved accounts found");
    return;
  }

  console.log(`[accounts] Restoring ${saved.length} accounts...`);
  for (const acc of saved) {
    const result = createAccount(acc.id, acc.label);
    if (result.ok && acc.session) {
      try {
        await loginWithSession(acc.id, acc.session);
      } catch (e) {
        console.error(`[accounts] Failed to restore session for ${acc.id}:`, e.message);
      }
    }
  }
}

// Trigger init on first request
initAccounts().catch((e) => console.error("[accounts] Init error:", e.message));

// Periodic save (every 5 minutes) to keep sessions fresh
setInterval(() => {
  const accs = listAccounts();
  if (accs.length > 0) saveAccounts();
}, 5 * 60 * 1000);

function json(data, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function checkApiKey(request) {
  if (!API_KEY) return true;
  const key = request.headers.get("x-api-key") || "";
  return key === API_KEY;
}

// Get accountId from query params, default to first account
function getAccountId(searchParams) {
  return searchParams.get("account") || searchParams.get("a") || null;
}

// Get first available account
function getDefaultAccountId() {
  const accs = listAccounts();
  if (accs.length === 0) return null;
  // Prefer ready account
  const ready = accs.find((a) => a.status === "ready");
  return ready?.id || accs[0].id;
}

function requireAccountId(searchParams) {
  const id = getAccountId(searchParams) || getDefaultAccountId();
  if (!id) return { error: "Chưa có tài khoản nào. Tạo tài khoản trước." };
  return { id };
}

export const dynamic = "force-dynamic";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const p = searchParams.get("p") || "";

  // ── media-proxy — proxy Zalo CDN media to avoid CORS ──
  if (p === "media-proxy") {
    const url = searchParams.get("url");
    if (!url) return json({ ok: false, error: "Missing url param" }, 400);

    // Only allow Zalo CDN domains
    try {
      const parsed = new URL(url);
      const h = parsed.hostname;
      const allowed = h.endsWith(".zadn.vn") || h.endsWith(".zdn.vn") || h.endsWith(".zalo.me") || h.endsWith(".dlmd.me");
      if (!allowed) return json({ ok: false, error: "Domain not allowed" }, 403);
    } catch { return json({ ok: false, error: "Invalid url" }, 400); }

    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://chat.zalo.me/" },
      });
      if (!resp.ok) return json({ ok: false, error: `Upstream ${resp.status}` }, 502);

      const contentType = resp.headers.get("content-type") || "application/octet-stream";
      const body = resp.body;
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*",
        },
      });
    } catch (e) {
      return json({ ok: false, error: e.message || "Proxy error" }, 500);
    }
  }

  // ── accounts — list all accounts ──
  if (p === "accounts") {
    return json({ ok: true, accounts: listAccounts() });
  }

  // ── server-info — show API key and server info for config ──
  if (p === "server-info") {
    return json({ ok: true, apiKey: API_KEY || "(chưa cấu hình trong .env.local)" });
  }

  // ── ext/status — external status check ──
  if (p === "ext/status") {
    if (!checkApiKey(request)) {
      return json({ ok: false, error: "API key không hợp lệ" }, 401);
    }
    const accId = getAccountId(searchParams) || getDefaultAccountId();
    return json({ ok: true, zalo: getZaloStatus(accId), accountId: accId });
  }

  // ── status ──
  if (p === "status") {
    const accId = getAccountId(searchParams) || getDefaultAccountId();
    return json({ ok: true, zalo: getZaloStatus(accId), accountId: accId });
  }

  // Per-account endpoints below require an account
  const acc = requireAccountId(searchParams);
  if (acc.error) return json({ ok: false, error: acc.error }, 400);
  const accountId = acc.id;

  // ── updates ──
  if (p === "updates" || p.startsWith("updates")) {
    const since = searchParams.get("since");
    const threads = getThreads(accountId);
    const messages = since ? getMessagesSince(accountId, since) : [];
    return json({
      ok: true,
      zalo: getZaloStatus(accountId),
      accountId,
      threads,
      messages,
      now: getNow(accountId),
    });
  }

  // ── messages/:threadId ──
  if (p.startsWith("messages/")) {
    const threadId = p.replace("messages/", "");
    return json({ ok: true, messages: getMessages(accountId, threadId) });
  }

  // ── login/state ──
  if (p === "login/state") {
    return json({ ...getLoginState(accountId), accountId });
  }

  // ── ext/login-state (GET) — for TT Online polling ──
  if (p === "ext/login-state") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
    const loginState = getLoginState(extAccountId);
    return json({ ok: true, ...loginState, accountId: extAccountId, zalo: getZaloStatus(extAccountId) });
  }

  // ── search — search messages by text ──
  if (p === "search") {
    const q = searchParams.get("q") || "";
    if (!q.trim()) return json({ ok: true, results: [] });
    const results = searchMessages(accountId, q.trim(), 50);
    return json({ ok: true, results });
  }

  // ── auto-reply — get auto-reply config ──
  if (p === "auto-reply") {
    return json({ ok: true, config: getAutoReplyConfig() });
  }

  return json({ ok: false, error: "Unknown endpoint" }, 404);
}

export async function POST(request) {
  const { searchParams } = new URL(request.url);
  const p = searchParams.get("p") || "";

  // ══════════════════════════════════════════════════════════
  //  Account management (no account param needed)
  // ══════════════════════════════════════════════════════════

  // ── create-account ──
  if (p === "create-account") {
    try {
      const body = await request.json();
      const { accountId, label } = body;
      if (!accountId || !/^[a-zA-Z0-9_-]+$/.test(accountId)) {
        return json({ ok: false, error: "accountId phải là chữ, số, gạch ngang, gạch dưới" }, 400);
      }
      const result = createAccount(accountId, label);
      if (result.ok) saveAccounts();
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── delete-account ──
  if (p === "delete-account") {
    try {
      const body = await request.json();
      const { accountId } = body;
      if (!accountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
      disconnectAccount(accountId);
      deleteStore(accountId);
      const result = deleteAccount(accountId);
      if (result.ok) saveAccounts();
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── update-account ──
  if (p === "update-account") {
    try {
      const body = await request.json();
      const { accountId, label } = body;
      if (!accountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
      const result = updateAccountLabel(accountId, label);
      if (result.ok) saveAccounts();
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ══════════════════════════════════════════════════════════
  //  Per-account operations
  // ══════════════════════════════════════════════════════════

  const acc = requireAccountId(searchParams);
  if (acc.error && !p.startsWith("ext/")) {
    return json({ ok: false, error: acc.error }, 400);
  }
  const accountId = acc.id;

  // ── login/start ──
  if (p === "login/start") {
    try {
      if (!accountId) return json({ ok: false, error: "Thiếu account" }, 400);
      await startLoginWithQR(accountId, () => {
        // Callback when login is successful — save session to disk
        saveAccounts();
      });
      return json({ ok: true, accountId });
    } catch (e) {
      console.error("[api/zalo] login/start error:", e);
      return json({ ok: false, error: e.message || "Không thể tạo mã QR" }, 500);
    }
  }

  // ── disconnect ──
  if (p === "disconnect") {
    disconnectAccount(accountId);
    saveAccounts();
    return json({ ok: true });
  }

  // ── send ──
  if (p === "send") {
    try {
      const body = await request.json();
      const { userId, message, isGroup } = body;
      if (!userId || !message) return json({ ok: false, error: "Thiếu userId hoặc message" }, 400);
      if (getZaloStatus(accountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 400);
      const result = await sendMessage(accountId, userId, message, isGroup);
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── send-image ──
  if (p === "send-image") {
    try {
      const body = await request.json();
      const { userId, caption, imageData, fileName, isGroup } = body;
      if (!userId || !imageData) return json({ ok: false, error: "Thiếu userId hoặc imageData" }, 400);
      if (getZaloStatus(accountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 400);
      const result = await sendMessageWithImage(accountId, userId, caption || "", imageData, fileName || "image.png", isGroup);
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── resolve ──
  if (p === "resolve") {
    try {
      const body = await request.json();
      const { phone } = body;
      if (!phone) return json({ ok: false, error: "Thiếu số điện thoại" }, 400);
      if (getZaloStatus(accountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 400);
      const result = await findUserByPhone(accountId, phone);
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── read/:threadId ──
  if (p.startsWith("read/")) {
    const threadId = p.replace("read/", "");
    markRead(accountId, threadId);
    return json({ ok: true });
  }

  // ── threads/:id/name ──
  if (p.match(/^threads\/.+\/name$/)) {
    try {
      const threadId = p.split("/")[1];
      const body = await request.json();
      setAlias(accountId, threadId, body.alias);
      return json({ ok: true, threads: getThreads(accountId) });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── threads/:id/contact — update contact info (studentName, className, notes) ──
  if (p.match(/^threads\/.+\/contact$/)) {
    try {
      const threadId = p.split("/")[1];
      const body = await request.json();
      updateContact(accountId, threadId, {
        studentName: body.studentName ?? "",
        className: body.className ?? "",
        notes: body.notes ?? "",
      });
      return json({ ok: true, threads: getThreads(accountId) });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── threads/:id/pin — toggle pin ──
  if (p.match(/^threads\/.+\/pin$/)) {
    try {
      const threadId = p.split("/")[1];
      const pinned = togglePin(accountId, threadId);
      return json({ ok: true, pinned, threads: getThreads(accountId) });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── auto-reply — save auto-reply config ──
  if (p === "auto-reply") {
    try {
      const body = await request.json();
      setAutoReplyConfig(body);
      return json({ ok: true, config: body });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── broadcast — send message to multiple threads ──
  if (p === "broadcast") {
    try {
      const body = await request.json();
      const { message, threadIds } = body;
      if (!message || !threadIds?.length) return json({ ok: false, error: "Thiếu message hoặc threadIds" }, 400);
      if (getZaloStatus(accountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 400);

      const results = [];
      const allThreads = getThreads(accountId);

      for (const tid of threadIds) {
        try {
          const thread = allThreads.find((t) => t.threadId === tid);
          // Replace template variables
          let msg = message;
          msg = msg.replace(/\{ten_hs\}/g, thread?.studentName || thread?.label || thread?.name || "");
          msg = msg.replace(/\{lop\}/g, thread?.className || "");
          msg = msg.replace(/\{ten\}/g, thread?.label || thread?.name || "");
          
          const isGroup = thread?.type === "group";
          await sendMessage(accountId, tid, msg, isGroup);
          results.push({ threadId: tid, name: thread?.label || tid, status: "sent" });

          // Delay 2s between messages to avoid spam
          if (threadIds.indexOf(tid) < threadIds.length - 1) {
            await new Promise((r) => setTimeout(r, 2000));
          }
        } catch (e) {
          results.push({ threadId: tid, name: tid, status: "failed", error: e.message });
        }
      }

      const sent = results.filter((r) => r.status === "sent").length;
      return json({
        ok: true,
        results,
        summary: { sent, failed: results.length - sent, total: threadIds.length },
      });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  External API (from TT Online) — requires API key
  // ═══════════════════════════════════════════════════════════

  // ── ext/send ──
  if (p === "ext/send") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    try {
      const body = await request.json();
      const { phone, message, userId, imageUrl, imageBase64, fileName, groupId } = body;
      if (!message && !imageUrl && !imageBase64) return json({ ok: false, error: "Thiếu message hoặc image" }, 400);
      if (!phone && !userId && !groupId) return json({ ok: false, error: "Thiếu phone, userId hoặc groupId" }, 400);
      if (getZaloStatus(extAccountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 503);

      const isGroup = !!groupId;
      let targetUserId = groupId || userId;
      if (!targetUserId) {
        const resolved = await findUserByPhone(extAccountId, phone);
        targetUserId = resolved.userId;
      }

      if (imageUrl || imageBase64) {
        const imgData = imageUrl || imageBase64;
        const result = await sendMessageWithImage(extAccountId, targetUserId, message || "", imgData, fileName || "image.png", isGroup);
        return json(result);
      }

      const result = await sendMessage(extAccountId, targetUserId, message, isGroup);
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/send-image ──
  if (p === "ext/send-image") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    try {
      const body = await request.json();
      const { phone, userId, imageUrl, imageBase64, caption, fileName, groupId } = body;
      if (!imageUrl && !imageBase64) return json({ ok: false, error: "Thiếu imageUrl hoặc imageBase64" }, 400);
      if (!phone && !userId && !groupId) return json({ ok: false, error: "Thiếu phone, userId hoặc groupId" }, 400);
      if (getZaloStatus(extAccountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 503);

      const isGroup = !!groupId;
      let targetUserId = groupId || userId;
      if (!targetUserId) {
        const resolved = await findUserByPhone(extAccountId, phone);
        targetUserId = resolved.userId;
      }

      const imgData = imageUrl || imageBase64;
      const result = await sendMessageWithImage(extAccountId, targetUserId, caption || "", imgData, fileName || "hoadon.png", isGroup);
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/send-bulk ──
  if (p === "ext/send-bulk") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    try {
      const body = await request.json();
      const { recipients } = body;
      if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return json({ ok: false, error: "Thiếu danh sách recipients" }, 400);
      }
      if (getZaloStatus(extAccountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 503);

      const results = [];
      for (const r of recipients) {
        try {
          if (!r.phone || !r.message) {
            results.push({ phone: r.phone, name: r.name, status: "skipped", reason: "Thiếu SĐT hoặc nội dung" });
            continue;
          }
          const resolved = await findUserByPhone(extAccountId, r.phone);
          await sendMessage(extAccountId, resolved.userId, r.message, false);
          results.push({ phone: r.phone, name: r.name, status: "sent", reason: "OK" });
          if (recipients.indexOf(r) < recipients.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        } catch (e) {
          results.push({ phone: r.phone, name: r.name, status: "failed", reason: e.message });
        }
      }

      const sent = results.filter((r) => r.status === "sent").length;
      const failed = results.filter((r) => r.status === "failed").length;
      const skipped = results.filter((r) => r.status === "skipped").length;

      return json({
        ok: true,
        results,
        summary: { sent, failed, skipped, total: recipients.length },
        message: `Đã gửi: ${sent}/${recipients.length} | Thất bại: ${failed} | Bỏ qua: ${skipped}`,
      });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/queue-send — Async queue worker ──
  if (p === "ext/queue-send") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    try {
      const body = await request.json();
      const { jobId, recipients, callbackUrl, callbackApiKey, centerId } = body;
      if (!jobId || !recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return json({ ok: false, error: "Thiếu jobId hoặc recipients" }, 400);
      }
      if (getZaloStatus(extAccountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 503);

      // Accept job immediately, process in background
      // Save job state to file for persistence
      const jobDir = path.join(process.cwd(), "queue-jobs");
      if (!fs.existsSync(jobDir)) fs.mkdirSync(jobDir, { recursive: true });
      const jobFile = path.join(jobDir, `${jobId}.json`);
      fs.writeFileSync(jobFile, JSON.stringify({ jobId, status: "processing", recipients, callbackUrl, callbackApiKey, centerId, startedAt: new Date().toISOString() }));

      // ✅ FIX L2: Clean up old job files (keep last 20)
      try {
        const allFiles = fs.readdirSync(jobDir).filter(f => f.endsWith('.json')).sort();
        if (allFiles.length > 20) {
          for (const f of allFiles.slice(0, allFiles.length - 20)) {
            try { fs.unlinkSync(path.join(jobDir, f)); } catch (_) {}
          }
        }
      } catch (_) {}

      // ✅ FIX C3: Wrap async IIFE in try-catch for crash safety
      (async () => {
        try {
          console.log(`[queue] Starting job ${jobId}: ${recipients.length} recipients`);
          for (let i = 0; i < recipients.length; i++) {
            const r = recipients[i];
            let status = "failed";
            let error = "";
            try {
              if (!r.phone || (!r.message && !r.imageUrl)) {
                status = "skipped";
                error = "Thiếu SĐT hoặc nội dung";
              } else {
                const resolved = await findUserByPhone(extAccountId, r.phone);
                if (r.message) {
                  await sendMessage(extAccountId, resolved.userId, r.message, false);
                }
                if (r.imageUrl) {
                  await new Promise((resolve) => setTimeout(resolve, 2000));
                  await sendMessageWithImage(extAccountId, resolved.userId, "", r.imageUrl, "hoadon.png", false);
                }
                status = "sent";
              }
            } catch (e) {
              status = "failed";
              error = e.message || "Lỗi không xác định";
            }

            // Callback to TT Online for each student (with retry)
            if (callbackUrl) {
              let cbSuccess = false;
              for (let cbAttempt = 0; cbAttempt < 3 && !cbSuccess; cbAttempt++) {
                try {
                  if (cbAttempt > 0) {
                    const backoff = cbAttempt * 3000; // 3s, 6s
                    console.log(`[queue] Callback retry #${cbAttempt} for ${r.name} after ${backoff}ms...`);
                    await new Promise((resolve) => setTimeout(resolve, backoff));
                  }
                  console.log(`[queue] Sending callback for ${r.name} to ${callbackUrl} (status: ${status}, attempt: ${cbAttempt + 1})`);
                  const cbResponse = await fetch(callbackUrl, {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      "Authorization": `Bearer ${callbackApiKey}`,
                    },
                    body: JSON.stringify({
                      action: "queue_callback",
                      jobId,
                      studentId: r.studentId,
                      invoiceId: r.invoiceId || "",
                      status,
                      error: error || undefined,
                      centerId, // ✅ FIX: include centerId in callback
                    }),
                    signal: AbortSignal.timeout(15000),
                  });
                  if (cbResponse.ok || cbResponse.status === 200) {
                    cbSuccess = true;
                    let cbBody = "";
                    try { cbBody = await cbResponse.text(); } catch (_) {}
                    console.log(`[queue] Callback OK for ${r.name}: ${cbResponse.status} body=${cbBody.substring(0, 200)}`);
                  } else {
                    let cbBody = "";
                    try { cbBody = await cbResponse.text(); } catch (_) {}
                    console.warn(`[queue] Callback HTTP ${cbResponse.status} for ${r.name} (attempt ${cbAttempt + 1}): ${cbBody.substring(0, 300)}`);
                  }
                } catch (cbErr) {
                  console.error(`[queue] Callback failed for ${r.name} (attempt ${cbAttempt + 1}):`, cbErr.message);
                }
              }
              if (!cbSuccess) {
                console.error(`[queue] ⚠️ Callback PERMANENTLY FAILED for ${r.name} after 3 attempts`);
              }
            } else {
              console.warn(`[queue] No callbackUrl for job ${jobId}`);
            }

            console.log(`[queue] ${jobId} [${i + 1}/${recipients.length}] ${r.name}: ${status}${error ? ` (${error})` : ""}`);

            if (i < recipients.length - 1) {
              await new Promise((resolve) => setTimeout(resolve, 3000));
            }
          }

          // Update job file as completed
          try {
            const jobData = JSON.parse(fs.readFileSync(jobFile, "utf-8"));
            jobData.status = "completed";
            jobData.completedAt = new Date().toISOString();
            fs.writeFileSync(jobFile, JSON.stringify(jobData));
          } catch (e) {}

          console.log(`[queue] Job ${jobId} completed`);
        } catch (fatalErr) {
          // ✅ FIX C3: Catch unexpected crash in worker
          console.error(`[queue] Job ${jobId} FATAL ERROR:`, fatalErr);
          try {
            const jobData = JSON.parse(fs.readFileSync(jobFile, "utf-8"));
            jobData.status = "failed";
            jobData.error = fatalErr.message || "Worker crashed";
            jobData.completedAt = new Date().toISOString();
            fs.writeFileSync(jobFile, JSON.stringify(jobData));
          } catch (_) {}
        }
      })();

      // Return immediately
      return json({ ok: true, accepted: true, jobId, message: `Job ${jobId} accepted: ${recipients.length} recipients` });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/queue-status — Check job status ──
  if (p === "ext/queue-status") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    try {
      const body = await request.json();
      const { jobId } = body;
      const jobFile = path.join(process.cwd(), "queue-jobs", `${jobId}.json`);
      if (!fs.existsSync(jobFile)) {
        return json({ ok: false, error: "Job không tồn tại" }, 404);
      }
      const jobData = JSON.parse(fs.readFileSync(jobFile, "utf-8"));
      return json({ ok: true, ...jobData });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/scan-groups — scan all Zalo groups via API ──
  if (p === "ext/scan-groups" || p === "scan-groups") {
    if (p === "ext/scan-groups" && !checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = p.startsWith("ext/") ? (getAccountId(searchParams) || getDefaultAccountId()) : accountId;
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    if (getZaloStatus(extAccountId) !== "ready") return json({ ok: false, error: "Zalo chưa kết nối" }, 503);
    try {
      const groups = await fetchAllGroups(extAccountId);
      return json({ ok: true, groups });
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/groups — list group chats for TT Online ──
  if (p === "ext/groups") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Chưa có tài khoản" }, 400);
    const threads = getThreads(extAccountId);
    const groups = threads.filter(t => t.type === "group").map(t => ({
      id: t.threadId,
      name: t.label || t.name,
      lastMessage: t.lastMessage,
      lastTime: t.lastTime,
    }));
    return json({ ok: true, groups });
  }

  // ── ext/accounts — list accounts for TT Online ──
  if (p === "ext/accounts") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    return json({ ok: true, accounts: listAccounts() });
  }

  // ── ext/create-account — create account from TT Online ──
  if (p === "ext/create-account") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    try {
      const body = await request.json();
      const { accountId, label } = body;
      if (!accountId || !/^[a-zA-Z0-9_-]+$/.test(accountId)) {
        return json({ ok: false, error: "accountId phải là chữ, số, gạch ngang, gạch dưới" }, 400);
      }
      // Check if account already exists
      const existing = listAccounts().find(a => a.id === accountId);
      if (existing) {
        return json({ ok: true, exists: true, accountId, status: existing.status });
      }
      const result = createAccount(accountId, label || accountId);
      if (result.ok) saveAccounts();
      return json(result);
    } catch (e) {
      return json({ ok: false, error: e.message }, 500);
    }
  }

  // ── ext/login-start — start QR login from TT Online ──
  if (p === "ext/login-start") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
    try {
      await startLoginWithQR(extAccountId, () => {
        saveAccounts();
      });
      return json({ ok: true, accountId: extAccountId });
    } catch (e) {
      console.error("[api/zalo] ext/login-start error:", e);
      return json({ ok: false, error: e.message || "Không thể tạo mã QR" }, 500);
    }
  }

  // ── ext/login-state — get QR login state from TT Online ──
  if (p === "ext/login-state") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
    const loginState = getLoginState(extAccountId);
    return json({ ok: true, ...loginState, accountId: extAccountId, zalo: getZaloStatus(extAccountId) });
  }

  // ── ext/disconnect — disconnect Zalo from TT Online ──
  if (p === "ext/disconnect") {
    if (!checkApiKey(request)) return json({ ok: false, error: "API key không hợp lệ" }, 401);
    const extAccountId = getAccountId(searchParams) || getDefaultAccountId();
    if (!extAccountId) return json({ ok: false, error: "Thiếu accountId" }, 400);
    disconnectAccount(extAccountId);
    saveAccounts();
    return json({ ok: true });
  }

  return json({ ok: false, error: "Unknown endpoint" }, 404);
}
