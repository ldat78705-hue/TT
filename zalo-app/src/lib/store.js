/**
 * Multi-account store for threads and messages.
 * Hybrid: RAM cache (fast polls) + SQLite (persistent storage).
 *
 * All exported function signatures are UNCHANGED from the original.
 * route.js and zalo.js do NOT need any modifications.
 */

import {
  dbAddMessage,
  dbGetMessages,
  dbGetMessagesSince,
  dbUpsertThread,
  dbGetThreads,
  dbGetThread,
  dbMarkRead,
  dbSetAlias,
  dbDeleteStore,
  dbLoadRecentMessages,
  dbUpdateThreadLastMessage,
  dbUpdateContact,
  dbTogglePin,
  dbSearchMessages,
  dbGetSetting,
  dbSetSetting,
} from "./db";

const MAX_MESSAGES_PER_THREAD = 200;

/** @type {Map<string, { threads: Map, messages: Array, lastUpdateTime: string, loaded: boolean }>} */
const accountStores = new Map();

function getStore(accountId) {
  if (!accountId) accountId = "_default";
  if (!accountStores.has(accountId)) {
    accountStores.set(accountId, {
      threads: new Map(),
      messages: [],
      lastUpdateTime: new Date().toISOString(),
      loaded: false, // tracks if we've loaded from SQLite yet
    });
  }
  return accountStores.get(accountId);
}

/**
 * Load threads and recent messages from SQLite into RAM cache.
 * Called lazily on first access per account.
 */
function ensureLoaded(accountId) {
  const store = getStore(accountId);
  if (store.loaded) return;
  store.loaded = true;

  try {
    // Load threads from SQLite
    const dbThreads = dbGetThreads(accountId);
    for (const t of dbThreads) {
      store.threads.set(t.threadId, {
        threadId: t.threadId,
        name: t.name || t.threadId,
        label: t.label || t.name || t.threadId,
        alias: t.alias || null,
        lastText: t.lastText || "",
        lastAt: t.lastAt || new Date().toISOString(),
        unread: t.unread ?? 0,
        type: t.type || "user",
        studentName: t.studentName || null,
        className: t.className || null,
        notes: t.notes || null,
        pinned: t.pinned || 0,
      });
    }

    // Load recent messages from SQLite
    const dbMessages = dbLoadRecentMessages(accountId, MAX_MESSAGES_PER_THREAD);
    store.messages = dbMessages;

    if (dbThreads.length > 0 || dbMessages.length > 0) {
      console.log(`[store:${accountId}] Loaded from SQLite: ${dbThreads.length} threads, ${dbMessages.length} messages`);
    }
  } catch (e) {
    console.error(`[store:${accountId}] SQLite load error (continuing with empty store):`, e.message);
  }
}

// ── Thread helpers ────────────────────────────────────────

export function upsertThread(accountId, threadId, data) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  const existing = store.threads.get(threadId);
  if (existing) {
    if (data.type !== undefined) existing.type = data.type;
    if (data.lastText !== undefined) existing.lastText = data.lastText;
    if (data.lastAt !== undefined) existing.lastAt = data.lastAt;
    if (data.unread !== undefined && data.unread > 0) {
      existing.unread = (existing.unread || 0) + data.unread;
    }

    // For groups: only update name/label from groupName (actual group name),
    // never from a sender's display name
    if (data.groupName) {
      existing.name = data.groupName;
      if (!existing.alias) {
        existing.label = data.groupName;
      }
    } else if (existing.type !== "group" && data.name !== undefined) {
      // For user threads: update name as before
      existing.name = data.name;
      if (!existing.alias && data.name) {
        existing.label = data.name;
      }
    }
  } else {
    // Determine the display name for a new thread
    const displayName = data.groupName || data.name || threadId;
    store.threads.set(threadId, {
      threadId,
      name: displayName,
      label: data.label || displayName,
      alias: data.alias || null,
      lastText: data.lastText || "",
      lastAt: data.lastAt || new Date().toISOString(),
      unread: data.unread ?? 0,
      type: data.type || "user",
      studentName: data.studentName || null,
      className: data.className || null,
      notes: data.notes || null,
      pinned: data.pinned || 0,
    });
  }
  store.lastUpdateTime = new Date().toISOString();

  // Persist to SQLite (fire-and-forget, non-blocking to RAM operations)
  try {
    dbUpsertThread(accountId, threadId, data);
  } catch (e) {
    console.error(`[store:${accountId}] SQLite upsertThread error:`, e.message);
  }
}

export function getThreads(accountId) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  return Array.from(store.threads.values()).sort(
    (a, b) => new Date(b.lastAt) - new Date(a.lastAt)
  );
}

export function getThread(accountId, threadId) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  return store.threads.get(threadId) || null;
}

export function setAlias(accountId, threadId, alias) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  const t = store.threads.get(threadId);
  if (t) {
    t.alias = alias || null;
    t.label = alias || t.name;
    store.lastUpdateTime = new Date().toISOString();

    // Persist to SQLite
    try {
      dbSetAlias(accountId, threadId, alias);
    } catch (e) {
      console.error(`[store:${accountId}] SQLite setAlias error:`, e.message);
    }
  }
}

export function markRead(accountId, threadId) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  const t = store.threads.get(threadId);
  if (t && t.unread > 0) {
    t.unread = 0;
    store.lastUpdateTime = new Date().toISOString();

    // Persist to SQLite
    try {
      dbMarkRead(accountId, threadId);
    } catch (e) {
      console.error(`[store:${accountId}] SQLite markRead error:`, e.message);
    }
  }
}

// ── Message helpers ───────────────────────────────────────

export function addMessage(accountId, msg) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  if (store.messages.some((m) => m.id === msg.id)) return;
  store.messages.push(msg);
  store.lastUpdateTime = new Date().toISOString();

  const t = store.threads.get(msg.threadId);
  if (t) {
    t.lastText = (msg.text || "").slice(0, 100);
    t.lastAt = msg.at;
    if (msg.from !== "me") {
      t.unread = (t.unread || 0) + 1;
    }
  }

  // Persist to SQLite
  try {
    dbAddMessage(accountId, msg);
    dbUpdateThreadLastMessage(accountId, msg.threadId, msg.text, msg.at, msg.from !== "me");
  } catch (e) {
    console.error(`[store:${accountId}] SQLite addMessage error:`, e.message);
  }

  // Trim RAM cache only (SQLite keeps all messages)
  const MAX_RAM_MESSAGES = 5000;
  if (store.messages.length > MAX_RAM_MESSAGES) {
    store.messages = store.messages.slice(-Math.floor(MAX_RAM_MESSAGES * 0.8));
  }
}

export function getMessages(accountId, threadId) {
  ensureLoaded(accountId);
  const store = getStore(accountId);
  const threadMsgs = store.messages.filter((m) => m.threadId === threadId);

  // If RAM cache has messages, use them (fast path for recent polling)
  if (threadMsgs.length > 0) {
    if (threadMsgs.length > MAX_MESSAGES_PER_THREAD) {
      return threadMsgs.slice(-MAX_MESSAGES_PER_THREAD);
    }
    return threadMsgs;
  }

  // Fallback: load from SQLite (for older messages or after restart)
  try {
    return dbGetMessages(accountId, threadId, MAX_MESSAGES_PER_THREAD);
  } catch (e) {
    console.error(`[store:${accountId}] SQLite getMessages fallback error:`, e.message);
    return [];
  }
}

export function getMessagesSince(accountId, since) {
  if (!since) return [];
  ensureLoaded(accountId);
  const store = getStore(accountId);
  const sinceDate = new Date(since);
  return store.messages.filter((m) => new Date(m.at) > sinceDate);
}

export function getNow(accountId) {
  const store = getStore(accountId);
  return store.lastUpdateTime;
}

export function deleteStore(accountId) {
  accountStores.delete(accountId);

  // Also delete from SQLite
  try {
    dbDeleteStore(accountId);
  } catch (e) {
    console.error(`[store:${accountId}] SQLite deleteStore error:`, e.message);
  }
}

export function listAccountIds() {
  return Array.from(accountStores.keys());
}

/**
 * Update contact info for a thread (studentName, className, notes).
 * Writes to both RAM and SQLite.
 */
export function updateContact(accountId, threadId, { studentName, className, notes }) {
  const store = getStore(accountId);
  ensureLoaded(accountId, store);

  const thread = store.threads.get(threadId);
  if (thread) {
    thread.studentName = studentName || null;
    thread.className = className || null;
    thread.notes = notes || null;
    store.lastUpdateTime = new Date().toISOString();
  }

  try {
    dbUpdateContact(accountId, threadId, { studentName, className, notes });
  } catch (e) {
    console.error(`[store:${accountId}] SQLite updateContact error:`, e.message);
  }
}

/**
 * Toggle pin for a thread. Returns new pinned value (0 or 1).
 */
export function togglePin(accountId, threadId) {
  const store = getStore(accountId);
  ensureLoaded(accountId, store);

  const thread = store.threads.get(threadId);
  const newVal = dbTogglePin(accountId, threadId);
  if (thread) {
    thread.pinned = newVal;
    store.lastUpdateTime = new Date().toISOString();
  }
  return newVal;
}

/**
 * Search messages across all threads.
 */
export function searchMessages(accountId, query, limit = 50) {
  return dbSearchMessages(accountId, query, limit);
}

/**
 * Get auto-reply configuration.
 */
export function getAutoReplyConfig() {
  const raw = dbGetSetting("auto_reply");
  if (!raw) return { enabled: false, startHour: 7, endHour: 17, message: "Cảm ơn bạn đã nhắn tin. Trung tâm sẽ phản hồi trong giờ hành chính." };
  try { return JSON.parse(raw); } catch { return { enabled: false, startHour: 7, endHour: 17, message: "" }; }
}

/**
 * Set auto-reply configuration.
 */
export function setAutoReplyConfig(config) {
  dbSetSetting("auto_reply", JSON.stringify(config));
}
