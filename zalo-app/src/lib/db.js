/**
 * SQLite persistent storage for SLL messages and threads.
 * Uses better-sqlite3 (synchronous C++ binding) for maximum performance.
 * 
 * File: sll-data.db (cùng thư mục gốc project)
 */

import Database from "better-sqlite3";
import path from "path";

// ── Database path ─────────────────────────────────────────
// standalone server.js calls process.chdir(__dirname) so process.cwd() points
// to .next/standalone. Use SLL_ROOT env var (set by SLL.bat) or fall back to
// the original working directory captured before server.js changes it.
const PROJECT_ROOT = process.env.SLL_ROOT || process.env.ORIGINAL_CWD || process.cwd();
const DB_PATH = path.join(PROJECT_ROOT, "sll-data.db");

let _db = null;

function getDb() {
  if (_db) return _db;

  _db = new Database(DB_PATH);

  // Performance pragmas
  _db.pragma("journal_mode = WAL");      // Write-Ahead Logging — safe + fast
  _db.pragma("synchronous = NORMAL");    // Good balance of safety and speed
  _db.pragma("foreign_keys = ON");
  _db.pragma("busy_timeout = 5000");     // Wait 5s if locked

  // Create tables if not exist
  _db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id            TEXT NOT NULL,
      accountId     TEXT NOT NULL,
      threadId      TEXT NOT NULL,
      text          TEXT DEFAULT '',
      "from"        TEXT DEFAULT 'them',
      at            TEXT,
      senderName    TEXT,
      imageUrl      TEXT,
      mediaType     TEXT,
      mediaUrl      TEXT,
      fileName      TEXT,
      fileSize      INTEGER,
      linkUrl       TEXT,
      mediaDuration REAL,
      PRIMARY KEY (accountId, id)
    );

    CREATE INDEX IF NOT EXISTS idx_msg_thread
      ON messages(accountId, threadId, at);

    CREATE INDEX IF NOT EXISTS idx_msg_at
      ON messages(accountId, at);

    CREATE TABLE IF NOT EXISTS threads (
      accountId   TEXT NOT NULL,
      threadId    TEXT NOT NULL,
      name        TEXT DEFAULT '',
      label       TEXT DEFAULT '',
      alias       TEXT,
      type        TEXT DEFAULT 'user',
      lastText    TEXT DEFAULT '',
      lastAt      TEXT,
      unread      INTEGER DEFAULT 0,
      studentName TEXT,
      className   TEXT,
      notes       TEXT,
      PRIMARY KEY (accountId, threadId)
    );
  `);

  // Safe migration: add columns if they don't exist (for existing databases)
  try { _db.exec("ALTER TABLE threads ADD COLUMN studentName TEXT"); } catch { /* already exists */ }
  try { _db.exec("ALTER TABLE threads ADD COLUMN className TEXT"); } catch { /* already exists */ }
  try { _db.exec("ALTER TABLE threads ADD COLUMN notes TEXT"); } catch { /* already exists */ }
  try { _db.exec("ALTER TABLE threads ADD COLUMN pinned INTEGER DEFAULT 0"); } catch { /* already exists */ }

  // Settings table (for auto-reply config etc.)
  _db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT DEFAULT ''
    );
  `);

  console.log("[db] SQLite database ready:", DB_PATH);
  return _db;
}

// ── Message operations ────────────────────────────────────

const _stmtCache = {};

function stmt(key, sql) {
  if (!_stmtCache[key]) {
    _stmtCache[key] = getDb().prepare(sql);
  }
  return _stmtCache[key];
}

/**
 * Insert a message into SQLite. Ignores duplicates.
 */
export function dbAddMessage(accountId, msg) {
  try {
    stmt("insertMsg", `
      INSERT OR IGNORE INTO messages
        (id, accountId, threadId, text, "from", at, senderName,
         imageUrl, mediaType, mediaUrl, fileName, fileSize, linkUrl, mediaDuration)
      VALUES
        (@id, @accountId, @threadId, @text, @from, @at, @senderName,
         @imageUrl, @mediaType, @mediaUrl, @fileName, @fileSize, @linkUrl, @mediaDuration)
    `).run({
      id: msg.id,
      accountId,
      threadId: msg.threadId,
      text: msg.text || "",
      from: msg.from || "them",
      at: msg.at || new Date().toISOString(),
      senderName: msg.senderName || null,
      imageUrl: msg.imageUrl || null,
      mediaType: msg.mediaType || null,
      mediaUrl: msg.mediaUrl || null,
      fileName: msg.fileName || null,
      fileSize: msg.fileSize || null,
      linkUrl: msg.linkUrl || null,
      mediaDuration: msg.mediaDuration ?? null,
    });
  } catch (e) {
    console.error("[db] addMessage error:", e.message);
  }
}

/**
 * Get messages for a thread, ordered by time, limited to most recent N.
 */
export function dbGetMessages(accountId, threadId, limit = 200) {
  try {
    const rows = stmt("getMsgs", `
      SELECT * FROM messages
      WHERE accountId = ? AND threadId = ?
      ORDER BY at ASC
      LIMIT ?
    `).all(accountId, threadId, limit);

    // Convert SQLite rows to the same shape as in-memory messages
    return rows.map(rowToMessage);
  } catch (e) {
    console.error("[db] getMessages error:", e.message);
    return [];
  }
}

/**
 * Get messages since a timestamp for an account.
 */
export function dbGetMessagesSince(accountId, since) {
  try {
    const rows = stmt("getMsgsSince", `
      SELECT * FROM messages
      WHERE accountId = ? AND at > ?
      ORDER BY at ASC
    `).all(accountId, since);

    return rows.map(rowToMessage);
  } catch (e) {
    console.error("[db] getMessagesSince error:", e.message);
    return [];
  }
}

/**
 * Convert a DB row to the message object shape used by the app.
 */
function rowToMessage(row) {
  const msg = {
    id: row.id,
    threadId: row.threadId,
    text: row.text || "",
    from: row.from,
    at: row.at,
  };
  if (row.senderName) msg.senderName = row.senderName;
  if (row.imageUrl) msg.imageUrl = row.imageUrl;
  if (row.mediaType) msg.mediaType = row.mediaType;
  if (row.mediaUrl) msg.mediaUrl = row.mediaUrl;
  if (row.fileName) msg.fileName = row.fileName;
  if (row.fileSize) msg.fileSize = row.fileSize;
  if (row.linkUrl) msg.linkUrl = row.linkUrl;
  if (row.mediaDuration != null) msg.mediaDuration = row.mediaDuration;
  return msg;
}

// ── Thread operations ─────────────────────────────────────

/**
 * Upsert a thread in SQLite.
 */
export function dbUpsertThread(accountId, threadId, data) {
  try {
    // Try to get existing thread
    const existing = stmt("getThread", `
      SELECT * FROM threads WHERE accountId = ? AND threadId = ?
    `).get(accountId, threadId);

    if (existing) {
      // Build SET clauses dynamically based on what data is provided
      const updates = [];
      const params = {};

      if (data.type !== undefined) { updates.push("type = @type"); params.type = data.type; }
      if (data.lastText !== undefined) { updates.push("lastText = @lastText"); params.lastText = data.lastText; }
      if (data.lastAt !== undefined) { updates.push("lastAt = @lastAt"); params.lastAt = data.lastAt; }

      if (data.unread !== undefined && data.unread > 0) {
        updates.push("unread = unread + @unread");
        params.unread = data.unread;
      }

      // Group name protection (same logic as store.js)
      if (data.groupName) {
        updates.push("name = @name");
        params.name = data.groupName;
        if (!existing.alias) {
          updates.push("label = @label");
          params.label = data.groupName;
        }
      } else if (existing.type !== "group" && data.name !== undefined) {
        updates.push("name = @name");
        params.name = data.name;
        if (!existing.alias && data.name) {
          updates.push("label = @label");
          params.label = data.name;
        }
      }

      if (data.alias !== undefined) {
        updates.push("alias = @alias");
        params.alias = data.alias || null;
        updates.push("label = @aliasLabel");
        params.aliasLabel = data.alias || (data.groupName || data.name || existing.name);
      }

      if (updates.length > 0) {
        params.accountId = accountId;
        params.threadId = threadId;
        getDb().prepare(`
          UPDATE threads SET ${updates.join(", ")}
          WHERE accountId = @accountId AND threadId = @threadId
        `).run(params);
      }
    } else {
      // Insert new thread
      const displayName = data.groupName || data.name || threadId;
      stmt("insertThread", `
        INSERT INTO threads (accountId, threadId, name, label, alias, type, lastText, lastAt, unread)
        VALUES (@accountId, @threadId, @name, @label, @alias, @type, @lastText, @lastAt, @unread)
      `).run({
        accountId,
        threadId,
        name: displayName,
        label: data.label || displayName,
        alias: data.alias || null,
        type: data.type || "user",
        lastText: data.lastText || "",
        lastAt: data.lastAt || new Date().toISOString(),
        unread: data.unread ?? 0,
      });
    }
  } catch (e) {
    console.error("[db] upsertThread error:", e.message);
  }
}

/**
 * Get all threads for an account, sorted by lastAt descending.
 */
export function dbGetThreads(accountId) {
  try {
    return stmt("getThreads", `
      SELECT * FROM threads
      WHERE accountId = ?
      ORDER BY lastAt DESC
    `).all(accountId);
  } catch (e) {
    console.error("[db] getThreads error:", e.message);
    return [];
  }
}

/**
 * Get a single thread.
 */
export function dbGetThread(accountId, threadId) {
  try {
    return stmt("getOneThread", `
      SELECT * FROM threads WHERE accountId = ? AND threadId = ?
    `).get(accountId, threadId) || null;
  } catch (e) {
    console.error("[db] getThread error:", e.message);
    return null;
  }
}

/**
 * Mark a thread as read.
 */
export function dbMarkRead(accountId, threadId) {
  try {
    stmt("markRead", `
      UPDATE threads SET unread = 0
      WHERE accountId = ? AND threadId = ? AND unread > 0
    `).run(accountId, threadId);
  } catch (e) {
    console.error("[db] markRead error:", e.message);
  }
}

/**
 * Set alias for a thread.
 */
export function dbSetAlias(accountId, threadId, alias) {
  try {
    if (alias) {
      stmt("setAlias", `
        UPDATE threads SET alias = ?, label = ?
        WHERE accountId = ? AND threadId = ?
      `).run(alias, alias, accountId, threadId);
    } else {
      // Clear alias, restore label from name
      const thread = dbGetThread(accountId, threadId);
      const name = thread?.name || threadId;
      stmt("clearAlias", `
        UPDATE threads SET alias = NULL, label = ?
        WHERE accountId = ? AND threadId = ?
      `).run(name, accountId, threadId);
    }
  } catch (e) {
    console.error("[db] setAlias error:", e.message);
  }
}

/**
 * Delete all data for an account.
 */
export function dbDeleteStore(accountId) {
  try {
    const db = getDb();
    db.prepare("DELETE FROM messages WHERE accountId = ?").run(accountId);
    db.prepare("DELETE FROM threads WHERE accountId = ?").run(accountId);
    console.log(`[db] Deleted all data for account: ${accountId}`);
  } catch (e) {
    console.error("[db] deleteStore error:", e.message);
  }
}

/**
 * Update thread's lastText and lastAt when a message is added.
 */
export function dbUpdateThreadLastMessage(accountId, threadId, text, at, isIncoming) {
  try {
    if (isIncoming) {
      stmt("updateLastIncoming", `
        UPDATE threads
        SET lastText = ?, lastAt = ?, unread = unread + 1
        WHERE accountId = ? AND threadId = ?
      `).run((text || "").slice(0, 100), at, accountId, threadId);
    } else {
      stmt("updateLastOutgoing", `
        UPDATE threads
        SET lastText = ?, lastAt = ?
        WHERE accountId = ? AND threadId = ?
      `).run((text || "").slice(0, 100), at, accountId, threadId);
    }
  } catch (e) {
    console.error("[db] updateThreadLastMessage error:", e.message);
  }
}

/**
 * Load recent messages for a thread from SQLite (for RAM cache warmup).
 * Returns the latest N messages per thread.
 */
export function dbLoadRecentMessages(accountId, limitPerThread = 200) {
  try {
    // Get all threadIds for this account
    const threads = dbGetThreads(accountId);
    const allMessages = [];

    for (const t of threads) {
      const msgs = dbGetMessages(accountId, t.threadId, limitPerThread);
      allMessages.push(...msgs);
    }

    return allMessages;
  } catch (e) {
    console.error("[db] loadRecentMessages error:", e.message);
    return [];
  }
}

/**
 * Update contact info (studentName, className, notes) for a thread.
 */
export function dbUpdateContact(accountId, threadId, { studentName, className, notes }) {
  try {
    stmt("updateContact", `
      UPDATE threads
      SET studentName = @studentName, className = @className, notes = @notes
      WHERE accountId = @accountId AND threadId = @threadId
    `).run({
      studentName: studentName || null,
      className: className || null,
      notes: notes || null,
      accountId,
      threadId,
    });
  } catch (e) {
    console.error("[db] updateContact error:", e.message);
  }
}

/**
 * Toggle pin status for a thread.
 */
export function dbTogglePin(accountId, threadId) {
  try {
    stmt("togglePin", `
      UPDATE threads SET pinned = CASE WHEN pinned = 1 THEN 0 ELSE 1 END
      WHERE accountId = ? AND threadId = ?
    `).run(accountId, threadId);
    // Return new value
    const row = stmt("getPinned", `
      SELECT pinned FROM threads WHERE accountId = ? AND threadId = ?
    `).get(accountId, threadId);
    return row?.pinned || 0;
  } catch (e) {
    console.error("[db] togglePin error:", e.message);
    return 0;
  }
}

/**
 * Search messages by text content.
 */
export function dbSearchMessages(accountId, query, limit = 50) {
  try {
    const rows = stmt("searchMsgs", `
      SELECT m.*, t.label, t.name AS threadName, t.type AS threadType
      FROM messages m
      LEFT JOIN threads t ON m.accountId = t.accountId AND m.threadId = t.threadId
      WHERE m.accountId = ? AND m.text LIKE ?
      ORDER BY m.at DESC
      LIMIT ?
    `).all(accountId, `%${query}%`, limit);
    return rows.map((r) => ({
      id: r.id,
      threadId: r.threadId,
      text: r.text,
      from: r.from,
      at: r.at,
      senderName: r.senderName,
      threadLabel: r.label || r.threadName || r.threadId,
      threadType: r.threadType,
    }));
  } catch (e) {
    console.error("[db] searchMessages error:", e.message);
    return [];
  }
}

/**
 * Get a setting value from the settings table.
 */
export function dbGetSetting(key) {
  try {
    const row = stmt("getSetting", `
      SELECT value FROM settings WHERE key = ?
    `).get(key);
    return row?.value || null;
  } catch (e) {
    console.error("[db] getSetting error:", e.message);
    return null;
  }
}

/**
 * Set a setting value in the settings table.
 */
export function dbSetSetting(key, value) {
  try {
    stmt("setSetting", `
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, value);
  } catch (e) {
    console.error("[db] setSetting error:", e.message);
  }
}
