/**
 * Multi-account Zalo manager using zca-js.
 * 
 * Each account has its own Zalo instance, API, login state, and store.
 * Accounts are identified by accountId (string slug).
 */

import { Zalo, ThreadType, LoginQRCallbackEventType } from "zca-js";
import { addMessage, upsertThread, getAutoReplyConfig } from "./store";

// ── Account registry ──────────────────────────────────────
// Each entry: { id, label, api, zaloInstance, loginState, loginResolvers, reconnectTimer, reconnectAttempts, groupNameCache }

const accounts = new Map();

// Auto-reply: track which threads got auto-reply today (avoid spam)
// Key: "accountId:threadId:YYYY-MM-DD", Value: true
const autoReplySent = new Map();

/** Get or create account entry */
function getAccount(accountId) {
  if (!accounts.has(accountId)) {
    accounts.set(accountId, {
      id: accountId,
      label: accountId,
      api: null,
      zaloInstance: null,
      loginResolvers: { retry: null, abort: null },
      loginState: {
        phase: "idle",
        qrImage: null,
        name: null,
        error: null,
        sessionB64: null,
      },
      reconnectTimer: null,
      reconnectAttempts: 0,
      groupNameCache: new Map(), // groupId → groupName
    });
  }
  return accounts.get(accountId);
}

// ── Public getters ────────────────────────────────────────

export function getZaloStatus(accountId) {
  const acc = accounts.get(accountId);
  if (!acc) return "disconnected";
  if (acc.api) return "ready";
  return acc.loginState.phase === "idle" ? "disconnected" : acc.loginState.phase;
}

export function getLoginState(accountId) {
  const acc = accounts.get(accountId);
  if (!acc) return { ok: true, phase: "idle", zalo: "disconnected" };
  return { ok: true, ...acc.loginState, zalo: getZaloStatus(accountId) };
}

export function getApi(accountId) {
  const acc = accounts.get(accountId);
  return acc?.api || null;
}

export function listAccounts() {
  return Array.from(accounts.values()).map((acc) => ({
    id: acc.id,
    label: acc.label,
    status: getZaloStatus(acc.id),
    name: acc.loginState.name,
  }));
}

export function createAccount(accountId, label) {
  if (accounts.has(accountId)) {
    return { ok: false, error: "Account đã tồn tại" };
  }
  const acc = getAccount(accountId);
  acc.label = label || accountId;
  console.log(`[zalo:${accountId}] Account created: ${acc.label}`);
  return { ok: true, account: { id: acc.id, label: acc.label } };
}

export function deleteAccount(accountId) {
  const acc = accounts.get(accountId);
  if (!acc) return { ok: false, error: "Account không tồn tại" };
  
  // Cleanup
  if (acc.reconnectTimer) clearTimeout(acc.reconnectTimer);
  if (acc.loginResolvers.abort) {
    try { acc.loginResolvers.abort(); } catch (e) {}
  }
  if (acc.api?.listener) {
    try { acc.api.listener.stop(); } catch (e) {}
  }
  
  accounts.delete(accountId);
  console.log(`[zalo:${accountId}] Account deleted`);
  return { ok: true };
}

export function updateAccountLabel(accountId, label) {
  const acc = accounts.get(accountId);
  if (!acc) return { ok: false, error: "Account không tồn tại" };
  acc.label = label;
  return { ok: true };
}

// ── Group name resolution ─────────────────────────────────

/**
 * Resolve the display name for a group chat.
 * Checks cache first, then calls getGroupInfo API.
 * Returns cached/fetched name, or a fallback.
 */
async function resolveGroupName(accountId, groupId) {
  const acc = accounts.get(accountId);
  if (!acc) return null;

  // 1. Check cache
  if (acc.groupNameCache.has(groupId)) {
    return acc.groupNameCache.get(groupId);
  }

  // 2. Try to fetch from API
  if (acc.api) {
    try {
      const info = await acc.api.getGroupInfo(groupId);
      if (info?.gridInfoMap) {
        const groupInfo = info.gridInfoMap[groupId];
        if (groupInfo?.name) {
          acc.groupNameCache.set(groupId, groupInfo.name);
          console.log(`[zalo:${accountId}] Resolved group name: ${groupId} → ${groupInfo.name}`);
          return groupInfo.name;
        }
      }
    } catch (e) {
      console.warn(`[zalo:${accountId}] getGroupInfo failed for ${groupId}: ${e.message}`);
    }
  }

  return null;
}

// ── Login via QR ──────────────────────────────────────────

export async function startLoginWithQR(accountId, onSuccess) {
  const acc = getAccount(accountId);

  // Abort previous login attempt
  if (acc.loginResolvers.abort) {
    try { acc.loginResolvers.abort(); } catch (e) {}
  }

  // Stop existing connection if any
  if (acc.reconnectTimer) {
    clearTimeout(acc.reconnectTimer);
    acc.reconnectTimer = null;
  }
  if (acc.api?.listener) {
    try { acc.api.listener.stop(); } catch (e) {}
  }

  // Reset state completely
  acc.loginState = { phase: "waiting_scan", qrImage: null, name: null, error: null, sessionB64: null };
  acc.api = null;
  acc.zaloInstance = null;
  acc.loginResolvers = { retry: null, abort: null };
  acc.reconnectAttempts = 0;

  try {
    acc.zaloInstance = new Zalo({
      selfListen: false,
      checkUpdate: false,
      logging: true,
    });

    const loginPromise = acc.zaloInstance.loginQR(
      {},
      (event) => {
        switch (event.type) {
          case LoginQRCallbackEventType.QRCodeGenerated:
            console.log(`[zalo:${accountId}] QR code generated`);
            acc.loginState.phase = "waiting_scan";
            acc.loginState.qrImage = event.data.image;
            if (event.actions) {
              acc.loginResolvers.retry = event.actions.retry;
              acc.loginResolvers.abort = event.actions.abort;
            }
            break;

          case LoginQRCallbackEventType.QRCodeScanned:
            console.log(`[zalo:${accountId}] QR code scanned`);
            acc.loginState.phase = "scanned";
            if (event.actions) {
              acc.loginResolvers.retry = event.actions.retry;
              acc.loginResolvers.abort = event.actions.abort;
            }
            break;

          case LoginQRCallbackEventType.QRCodeExpired:
            console.log(`[zalo:${accountId}] QR code expired`);
            acc.loginState.phase = "expired";
            acc.loginState.qrImage = null;
            if (event.actions?.retry) {
              console.log(`[zalo:${accountId}] Auto-retrying QR...`);
              acc.loginState.phase = "waiting_scan";
              event.actions.retry();
            }
            break;

          case LoginQRCallbackEventType.QRCodeDeclined:
            console.log(`[zalo:${accountId}] QR code declined`);
            acc.loginState.phase = "declined";
            acc.loginState.qrImage = null;
            break;

          case LoginQRCallbackEventType.GotLoginInfo:
            console.log(`[zalo:${accountId}] Got login info`);
            if (event.data?.cookie) {
              try {
                acc.loginState.sessionB64 = Buffer.from(
                  JSON.stringify({ cookie: event.data.cookie, imei: event.data.imei, userAgent: event.data.userAgent })
                ).toString("base64");
              } catch (e) {
                console.error(`[zalo:${accountId}] Failed to encode session:`, e.message);
              }
            }
            break;
        }
      }
    );

    loginPromise.then(async (result) => {
      acc.api = result;
      acc.loginState.phase = "done";
      acc.reconnectAttempts = 0;

      try {
        const ctx = acc.api.getContext();
        acc.loginState.name = ctx?.name || ctx?.displayName || null;
      } catch (e) {}

      if (!acc.loginState.sessionB64) {
        try {
          const cookie = acc.api.getCookie();
          if (cookie) {
            acc.loginState.sessionB64 = Buffer.from(JSON.stringify(cookie)).toString("base64");
          }
        } catch (e) {}
      }

      setupListener(accountId);
      console.log(`[zalo:${accountId}] Login successful: ${acc.loginState.name || "unknown"}`);

      // Auto-sync groups so we can send group messages immediately + cache names
      try {
        await fetchAllGroups(accountId);
        console.log(`[zalo:${accountId}] Auto-synced groups after login (names cached)`);
      } catch (e) {
        // Fallback: just sync group IDs without names
        try {
          const raw = await acc.api.getAllGroups();
          const count = raw?.gridVerMap ? Object.keys(raw.gridVerMap).length : 0;
          console.log(`[zalo:${accountId}] Fallback: synced ${count} group IDs after login`);
        } catch (e2) {
          console.warn(`[zalo:${accountId}] Auto-sync groups failed (non-critical):`, e2.message);
        }
      }
      
      // Call onSuccess callback to persist session
      if (typeof onSuccess === "function") {
        try { onSuccess(); } catch (e) {
          console.error(`[zalo:${accountId}] onSuccess callback error:`, e.message);
        }
      }
    }).catch((err) => {
      console.error(`[zalo:${accountId}] Login error:`, err.message);
      acc.loginState.phase = "error";
      acc.loginState.error = err?.message || "Không kết nối được Zalo";
    });

  } catch (err) {
    console.error(`[zalo:${accountId}] QR creation error:`, err.message);
    acc.loginState.phase = "error";
    acc.loginState.error = err?.message || "Không tạo được mã QR";
  }
}

// ── Login via session ─────────────────────────────────────

export async function loginWithSession(accountId, sessionB64) {
  if (!sessionB64) return false;
  const acc = getAccount(accountId);

  try {
    const sessionData = JSON.parse(Buffer.from(sessionB64, "base64").toString("utf8"));
    acc.zaloInstance = new Zalo({
      selfListen: false,
      checkUpdate: false,
      logging: true,
    });

    let loginData;
    if (sessionData.cookie && sessionData.imei) {
      loginData = sessionData;
    } else if (Array.isArray(sessionData)) {
      loginData = { cookie: sessionData };
    } else {
      loginData = sessionData;
    }

    acc.api = await acc.zaloInstance.login(loginData);
    acc.loginState.phase = "done";
    acc.reconnectAttempts = 0;

    try {
      const ctx = acc.api.getContext();
      acc.loginState.name = ctx?.name || ctx?.displayName || null;
    } catch (e) {}

    acc.loginState.sessionB64 = sessionB64;
    setupListener(accountId);
    console.log(`[zalo:${accountId}] Session login successful: ${acc.loginState.name || "unknown"}`);

    // Auto-sync groups so we can send group messages immediately + cache names
    try {
      await fetchAllGroups(accountId);
      console.log(`[zalo:${accountId}] Auto-synced groups after session login (names cached)`);
    } catch (e) {
      // Fallback: just sync group IDs without names
      try {
        const raw = await acc.api.getAllGroups();
        const count = raw?.gridVerMap ? Object.keys(raw.gridVerMap).length : 0;
        console.log(`[zalo:${accountId}] Fallback: synced ${count} group IDs after session login`);
      } catch (e2) {
        console.warn(`[zalo:${accountId}] Auto-sync groups failed (non-critical):`, e2.message);
      }
    }

    return true;
  } catch (err) {
    console.error(`[zalo:${accountId}] Session login failed:`, err.message);
    acc.loginState.phase = "error";
    acc.loginState.error = "Session hết hạn. Vui lòng quét QR lại.";
    return false;
  }
}

// ── Auto-reconnect ────────────────────────────────────────

function scheduleReconnect(accountId) {
  const acc = accounts.get(accountId);
  if (!acc || acc.reconnectTimer) return;

  const sessionB64 = acc.loginState.sessionB64;
  if (!sessionB64) {
    console.log(`[zalo:${accountId}] No session for auto-reconnect`);
    return;
  }

  acc.reconnectAttempts++;
  const delay = Math.min(5000 * acc.reconnectAttempts, 60000);
  console.log(`[zalo:${accountId}] Reconnect in ${delay / 1000}s (attempt ${acc.reconnectAttempts})`);

  acc.reconnectTimer = setTimeout(async () => {
    acc.reconnectTimer = null;
    console.log(`[zalo:${accountId}] Auto-reconnecting...`);
    const ok = await loginWithSession(accountId, sessionB64);
    if (!ok) scheduleReconnect(accountId);
  }, delay);
}

// ── Message listener ──────────────────────────────────────

function setupListener(accountId) {
  const acc = accounts.get(accountId);
  if (!acc?.api) return;

  try {
    acc.api.listener.on("message", (message) => {
      try {
        const threadId = message.threadId;
        const isGroup = message.type === ThreadType.Group;
        const content = message.data.content;
        const msgType = message.data.msgType || "";

        let text = "";
        let imageUrl = null;
        let mediaType = null;    // "photo"|"video"|"voice"|"sticker"|"gif"|"file"|"link"
        let mediaUrl = null;     // Direct URL for video/audio/file
        let mediaDuration = null;// Duration in seconds for video/voice
        let fileName = null;     // File name for share.file
        let fileSize = null;     // File size in bytes
        let linkUrl = null;      // Original URL for chat.link

        if (typeof content === "string") {
          text = content;
        } else if (content && typeof content === "object") {
          switch (msgType) {
            case "chat.photo":
              mediaType = "photo";
              imageUrl = content.href || content.thumb || content.hdUrl || null;
              text = content.description || content.title || "";
              break;
            case "chat.sticker":
              mediaType = "sticker";
              try {
                const params = typeof content.params === "string" ? JSON.parse(content.params) : content.params;
                imageUrl = params?.url || params?.spriteUrl || content.thumb || null;
              } catch { }
              text = "🎨 [Sticker]";
              break;
            case "chat.video.msg":
              mediaType = "video";
              mediaUrl = content.href || content.normalUrl || content.hdUrl || null;
              imageUrl = content.thumb || null;
              mediaDuration = content.duration || null;
              text = content.description || "";
              if (!text) text = `🎬 Video${mediaDuration ? ` (${Math.ceil(mediaDuration)}s)` : ""}`;
              console.log(`[zalo:${accountId}] video: url=${mediaUrl || "NONE"} thumb=${imageUrl ? "yes" : "no"} dur=${mediaDuration} keys=${Object.keys(content).join(",")}`);
              break;
            case "chat.voice":
              mediaType = "voice";
              mediaUrl = content.href || content.normalUrl || null;
              mediaDuration = content.duration || null;
              text = `🎤 Tin nhắn thoại${mediaDuration ? ` (${Math.ceil(mediaDuration)}s)` : ""}`;
              console.log(`[zalo:${accountId}] voice: url=${mediaUrl ? "yes" : "no"} dur=${mediaDuration}`);
              break;
            case "chat.gif":
              mediaType = "gif";
              imageUrl = content.href || content.thumb || null;
              text = "🎞️ [GIF]";
              break;
            case "chat.link":
              mediaType = "link";
              linkUrl = content.href || null;
              imageUrl = content.thumb || null;
              text = content.title || content.description || content.href || "[Link]";
              break;
            case "share.file":
              mediaType = "file";
              mediaUrl = content.href || null;
              fileName = content.title || content.fileName || "tệp đính kèm";
              fileSize = content.fileSize || content.totalSize || null;
              text = `📎 ${fileName}`;
              console.log(`[zalo:${accountId}] file: url=${mediaUrl ? "yes" : "no"} name=${fileName} size=${fileSize}`);
              break;
            case "chat.recommended":
              text = content.title || content.description || "[Tin nhắn đề xuất]";
              break;
            case "chat.todo":
              text = "[Nhắc việc]";
              break;
            default:
              if (content.href || content.hdUrl) {
                imageUrl = content.href || content.hdUrl;
                text = content.description || content.title || "";
                if (!text) text = "📷 [Hình ảnh]";
              } else if (content.thumb) {
                imageUrl = content.thumb;
                text = content.description || content.title || "📷 [Hình ảnh]";
              } else {
                text = content.text || content.msg || content.desc || content.title || content.description || "[Đa phương tiện]";
              }
              break;
          }
        } else {
          text = "[Tin nhắn không hỗ trợ]";
        }

        const msgId = message.data.msgId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        let ts = Number(message.data.ts) || Date.now();
        if (ts < 10000000000) ts = ts * 1000;
        const msgDate = new Date(ts);
        const at = (msgDate.getFullYear() > 2020 && msgDate.getFullYear() < 2100)
          ? msgDate.toISOString()
          : new Date().toISOString();

        console.log(`[zalo:${accountId}] msgType:${msgType} from:${threadId} text:${text.substring(0, 40)}`);

        const msgData = {
          id: String(msgId),
          threadId: String(threadId),
          text,
          from: message.isSelf ? "me" : "them",
          at,
        };
        if (imageUrl) msgData.imageUrl = imageUrl;
        if (mediaType) msgData.mediaType = mediaType;
        if (mediaUrl) msgData.mediaUrl = mediaUrl;
        if (mediaDuration != null) msgData.mediaDuration = mediaDuration;
        if (fileName) msgData.fileName = fileName;
        if (fileSize) msgData.fileSize = fileSize;
        if (linkUrl) msgData.linkUrl = linkUrl;

        // For group messages, save the sender's display name
        const senderDisplayName = message.data.dName || message.data.uidFrom || "";
        if (isGroup && senderDisplayName) {
          msgData.senderName = senderDisplayName;
        }

        addMessage(accountId, msgData);

        if (isGroup) {
          // For group messages: resolve the actual group name (not the sender's name)
          // First, upsert with minimal data to ensure thread exists
          upsertThread(accountId, String(threadId), {
            type: "group",
            lastText: text.slice(0, 100),
            lastAt: at,
            unread: message.isSelf ? 0 : 1,
          });
          // Then async resolve group name and update if found
          resolveGroupName(accountId, String(threadId)).then((groupName) => {
            if (groupName) {
              upsertThread(accountId, String(threadId), {
                name: groupName,
                groupName: groupName,
                type: "group",
              });
            }
          }).catch(() => {});
        } else {
          // For user messages: use sender display name as before
          upsertThread(accountId, String(threadId), {
            name: senderDisplayName || String(threadId),
            type: "user",
            lastText: text.slice(0, 100),
            lastAt: at,
            unread: message.isSelf ? 0 : 1,
          });
        }

        // ── Auto-reply outside working hours (user messages only, not self, not group) ──
        if (!message.isSelf && !isGroup) {
          try {
            const arConfig = getAutoReplyConfig();
            if (arConfig.enabled && arConfig.message) {
              const now = new Date();
              const hour = now.getHours();
              const isOutsideHours = (arConfig.startHour <= arConfig.endHour)
                ? (hour < arConfig.startHour || hour >= arConfig.endHour)
                : (hour >= arConfig.endHour && hour < arConfig.startHour);
              if (isOutsideHours) {
                const dateKey = `${accountId}:${threadId}:${now.toISOString().slice(0, 10)}`;
                if (!autoReplySent.has(dateKey)) {
                  autoReplySent.set(dateKey, true);
                  // Clean old keys (keep only today)
                  const todayPrefix = now.toISOString().slice(0, 10);
                  for (const k of autoReplySent.keys()) {
                    if (!k.endsWith(todayPrefix)) autoReplySent.delete(k);
                  }
                  // Send auto-reply after short delay
                  setTimeout(async () => {
                    try {
                      const sendResult = await acc.api.sendMessage(arConfig.message, String(threadId), ThreadType.User);
                      if (sendResult) {
                        addMessage(accountId, {
                          id: `ar-${Date.now()}`,
                          threadId: String(threadId),
                          text: arConfig.message,
                          from: "me",
                          at: new Date().toISOString(),
                        });
                        console.log(`[zalo:${accountId}] Auto-reply sent to ${threadId}`);
                      }
                    } catch (arErr) {
                      console.error(`[zalo:${accountId}] Auto-reply error:`, arErr.message);
                    }
                  }, 2000);
                }
              }
            }
          } catch (arErr) {
            console.error(`[zalo:${accountId}] Auto-reply config error:`, arErr.message);
          }
        }

      } catch (e) {
        console.error(`[zalo:${accountId}] Error processing message:`, e.message);
      }
    });

    acc.api.listener.on("error", (err) => {
      console.error(`[zalo:${accountId}] Listener error:`, err?.message || err);
    });

    acc.api.listener.on("disconnected", (code, reason) => {
      console.warn(`[zalo:${accountId}] Disconnected:`, code, reason);
    });

    acc.api.listener.on("closed", (code, reason) => {
      console.warn(`[zalo:${accountId}] Connection closed:`, code, reason);
      acc.api = null;
      // Only auto-reconnect if session exists (i.e. not intentionally disconnected)
      if (acc.loginState.sessionB64) {
        acc.loginState.phase = "disconnected";
        scheduleReconnect(accountId);
      }
    });

    acc.api.listener.on("connected", () => {
      console.log(`[zalo:${accountId}] WebSocket connected`);
    });

    acc.api.listener.start({ retryOnClose: true });
    console.log(`[zalo:${accountId}] Listener started`);
  } catch (e) {
    console.error(`[zalo:${accountId}] Failed to start listener:`, e.message);
  }
}

// ── Send text message ─────────────────────────────────────

export async function sendMessage(accountId, userId, message, isGroup = false) {
  const acc = accounts.get(accountId);
  if (!acc?.api) throw new Error("Zalo chưa kết nối");

  const threadType = isGroup ? ThreadType.Group : ThreadType.User;
  const threadId = String(userId);
  const msgContent = { msg: String(message) };

  const doSend = async () => {
    console.log(`[zalo:${accountId}] Sending to ${threadId}, length: ${message.length}`);
    const result = await acc.api.sendMessage(msgContent, threadId, threadType);
    const msgId = result?.message?.msgId || `me-${Date.now()}`;

    addMessage(accountId, {
      id: String(msgId),
      threadId,
      text: message,
      from: "me",
      at: new Date().toISOString(),
    });

    return { ok: true, msgId: String(msgId) };
  };

  try {
    return await doSend();
  } catch (err) {
    // If group message fails with parameter error, try syncing groups first then retry
    if (isGroup && err.message?.includes("hợp lệ")) {
      console.log(`[zalo:${accountId}] Group send failed, syncing groups and retrying...`);
      try {
        await acc.api.getAllGroups();
        return await doSend();
      } catch (retryErr) {
        console.error(`[zalo:${accountId}] Retry send error:`, retryErr.message);
        throw retryErr;
      }
    }
    console.error(`[zalo:${accountId}] Send error:`, err.message);
    if (err.message?.includes("disconnect") || err.message?.includes("socket")) {
      acc.api = null;
      acc.loginState.phase = "disconnected";
      scheduleReconnect(accountId);
    }
    throw err;
  }
}

// ── Send image message ────────────────────────────────────

export async function sendMessageWithImage(accountId, userId, caption, imageData, fileName = "image.png", isGroup = false) {
  const acc = accounts.get(accountId);
  if (!acc?.api) throw new Error("Zalo chưa kết nối");

  const threadType = isGroup ? ThreadType.Group : ThreadType.User;
  const threadId = String(userId);

  try {
    let imageBuffer;

    if (imageData.startsWith("http://") || imageData.startsWith("https://")) {
      console.log(`[zalo:${accountId}] Downloading image from URL`);
      const response = await fetch(imageData);
      if (!response.ok) throw new Error("Không tải được ảnh: " + response.status);
      const arrayBuf = await response.arrayBuffer();
      imageBuffer = Buffer.from(arrayBuf);
    } else {
      let b64 = imageData;
      if (b64.includes(",")) b64 = b64.split(",")[1];
      imageBuffer = Buffer.from(b64, "base64");
    }

    if (!imageBuffer || imageBuffer.length < 100) {
      throw new Error("Dữ liệu ảnh không hợp lệ");
    }

    if (!fileName.includes(".")) fileName += ".png";

    const attachment = {
      data: imageBuffer,
      filename: fileName,
      metadata: { totalSize: imageBuffer.length },
    };

    const msgContent = {
      msg: caption || "",
      attachments: [attachment],
    };

    const doSendImage = async () => {
      console.log(`[zalo:${accountId}] Sending image to ${threadId}, size: ${imageBuffer.length}`);
      const result = await acc.api.sendMessage(msgContent, threadId, threadType);
      const msgId = result?.message?.msgId || result?.attachment?.[0]?.msgId || `me-${Date.now()}`;

      addMessage(accountId, {
        id: String(msgId),
        threadId,
        text: caption ? `📷 ${caption}` : "📷 [Hình ảnh]",
        from: "me",
        at: new Date().toISOString(),
      });

      return { ok: true, msgId: String(msgId) };
    };

    try {
      return await doSendImage();
    } catch (err) {
      // If group image send fails with parameter error, sync groups and retry
      if (isGroup && err.message?.includes("hợp lệ")) {
        console.log(`[zalo:${accountId}] Group image send failed, syncing groups and retrying...`);
        try {
          await acc.api.getAllGroups();
          return await doSendImage();
        } catch (retryErr) {
          console.error(`[zalo:${accountId}] Retry image send error:`, retryErr.message);
          throw retryErr;
        }
      }
      console.error(`[zalo:${accountId}] Send image error:`, err.message);
      if (err.message?.includes("disconnect") || err.message?.includes("socket")) {
        acc.api = null;
        acc.loginState.phase = "disconnected";
        scheduleReconnect(accountId);
      }
      throw err;
    }
  } catch (prepErr) {
    throw prepErr;
  }
}
// ── Find user by phone ───────────────────────────────────

export async function findUserByPhone(accountId, phone) {
  const acc = accounts.get(accountId);
  if (!acc?.api) throw new Error("Zalo chưa kết nối");

  let normalizedPhone = phone.replace(/[\s\-\.\(\)]/g, "");
  if (normalizedPhone.startsWith("+84")) normalizedPhone = "0" + normalizedPhone.substring(3);

  console.log(`[zalo:${accountId}] Finding user: ${normalizedPhone}`);
  const result = await acc.api.findUser(normalizedPhone);

  if (!result || !result.uid) {
    throw new Error("Không tìm thấy người dùng Zalo với số " + phone);
  }

  const userId = String(result.uid);
  const name = result.displayName || result.zaloName || phone;

  console.log(`[zalo:${accountId}] Found: ${userId} ${name}`);

  upsertThread(accountId, userId, { name, type: "user" });

  return { ok: true, userId, name, avatar: result.avatar };
}

// ── Disconnect account ───────────────────────────────────

export function disconnectAccount(accountId) {
  const acc = accounts.get(accountId);
  if (!acc) return;

  // Cancel any pending reconnect
  if (acc.reconnectTimer) {
    clearTimeout(acc.reconnectTimer);
    acc.reconnectTimer = null;
  }
  // Stop listener
  if (acc.api?.listener) {
    try { acc.api.listener.stop(); } catch (e) {}
  }
  // Abort any ongoing login
  if (acc.loginResolvers?.abort) {
    try { acc.loginResolvers.abort(); } catch (e) {}
  }
  acc.api = null;
  acc.loginState.phase = "disconnected";
  acc.loginState.qrImage = null;
  acc.loginState.sessionB64 = null;  // Clear session to prevent auto-reconnect
  acc.loginState.name = null;
  acc.loginState.error = null;
  acc.loginResolvers = { retry: null, abort: null };
  acc.reconnectAttempts = 0;
  console.log(`[zalo:${accountId}] Disconnected and session cleared`);
}

// ── Fetch all groups ─────────────────────────────────────

export async function fetchAllGroups(accountId) {
  const acc = accounts.get(accountId);
  if (!acc?.api) throw new Error("Zalo chưa kết nối");

  try {
    console.log(`[zalo:${accountId}] Fetching all groups...`);
    const raw = await acc.api.getAllGroups();
    
    // getAllGroups returns { version, gridVerMap: { groupId: timestamp, ... } }
    const gridVerMap = raw?.gridVerMap;
    if (!gridVerMap || typeof gridVerMap !== "object") {
      console.log(`[zalo:${accountId}] No gridVerMap found`);
      return [];
    }
    
    const groupIds = Object.keys(gridVerMap);
    console.log(`[zalo:${accountId}] Found ${groupIds.length} group IDs: ${groupIds.join(", ")}`);
    
    if (groupIds.length === 0) return [];
    
    // Fetch group info (names) in batches of 10 (Zalo API limit)
    let groupInfos = [];
    const BATCH_SIZE = 10;
    
    for (let i = 0; i < groupIds.length; i += BATCH_SIZE) {
      const batch = groupIds.slice(i, i + BATCH_SIZE);
      try {
        const infoRaw = await acc.api.getGroupInfo(batch);
        if (i === 0) {
          console.log(`[zalo:${accountId}] getGroupInfo raw keys: ${infoRaw ? Object.keys(infoRaw) : 'null'}`);
          console.log(`[zalo:${accountId}] getGroupInfo batch 1 (first 500): ${JSON.stringify(infoRaw).substring(0, 500)}`);
        }
        
        let batchInfos = [];
        if (Array.isArray(infoRaw)) {
          batchInfos = infoRaw;
        } else if (infoRaw && typeof infoRaw === "object") {
          if (Array.isArray(infoRaw.data)) batchInfos = infoRaw.data;
          else if (Array.isArray(infoRaw.groups)) batchInfos = infoRaw.groups;
          else if (infoRaw.gridInfoMap && typeof infoRaw.gridInfoMap === "object") {
            batchInfos = Object.entries(infoRaw.gridInfoMap).map(([id, info]) => ({
              groupId: id,
              ...(typeof info === "object" ? info : {}),
            }));
          } else {
            for (const [key, val] of Object.entries(infoRaw)) {
              if (typeof val === "object" && val !== null) {
                batchInfos.push({ groupId: key, ...val });
              }
            }
          }
        }
        groupInfos.push(...batchInfos);
      } catch (infoErr) {
        console.error(`[zalo:${accountId}] getGroupInfo batch ${Math.floor(i/BATCH_SIZE)+1} error:`, infoErr.message);
        // Fallback for this batch only
        groupInfos.push(...batch.map(id => ({ groupId: id })));
      }
      // Small delay between batches to avoid rate limit
      if (i + BATCH_SIZE < groupIds.length) {
        await new Promise(r => setTimeout(r, 200));
      }
    }
    
    // If getGroupInfo returned nothing, fallback to just IDs
    if (groupInfos.length === 0) {
      groupInfos = groupIds.map(id => ({ groupId: id }));
    }
    
    const result = groupInfos.map((g) => {
      const groupId = String(g.groupId || g.id || g.grid || "");
      const name = g.name || g.displayName || g.groupName || `Nhóm ${groupId.slice(-6)}`;
      
      if (groupId) {
        // Cache the group name for future message lookups
        acc.groupNameCache.set(groupId, name);

        upsertThread(accountId, groupId, {
          name,
          groupName: name,
          type: "group",
        });
      }
      
      return { id: groupId, name };
    }).filter(g => g.id);

    console.log(`[zalo:${accountId}] Processed ${result.length} groups`);
    return result;
  } catch (err) {
    console.error(`[zalo:${accountId}] fetchAllGroups error:`, err.message);
    throw err;
  }
}

// ── No auto-login on startup; accounts managed explicitly ─
// autoLogin is handled per-account when saved sessions are loaded
