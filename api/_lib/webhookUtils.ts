import { createHash } from 'crypto';

export interface ParsedWebhookPayload {
    amount: number;
    content: string;
    rawText: string | null;
    isDebitTransaction: boolean;
}

export interface DedupInfo {
    rawHash: string;
    normalizedRawText: string | null;
    externalTxnId: string | null;
    bankTxnHash: string | null;
}

export function hashKey(str: string, length: number = 32): string {
    return createHash('sha256').update(str).digest('hex').substring(0, length);
}

/**
 * Extracts raw notification/SMS text from webhook payload.
 * Supports standard GachNo format (`text`), SMS forwarders (`notification_text`, `message`, `body`),
 * and custom `{ title, content }` notification templates without breaking structured bank JSON (SePay/PayOS).
 */
export function extractRawText(payload: any): string | null {
    if (!payload || typeof payload !== 'object') return null;

    const directRaw = payload.notification_text || payload.text || payload.message || payload.body;
    if (typeof directRaw === 'string' && directRaw.trim().length > 5) {
        return directRaw;
    }

    // Fallback for custom app notification JSON templates like {"title": "[title]", "content": "[content]"}
    const hasStructuredAmount =
        payload.transferAmount !== undefined ||
        payload.amount !== undefined ||
        payload.tien !== undefined;
    if (!hasStructuredAmount && typeof payload.content === 'string') {
        const title = typeof payload.title === 'string' ? payload.title.trim() : '';
        const content = payload.content.trim();
        const combined = title && !content.startsWith(title) ? `${title} ${content}`.trim() : content;
        if (combined.length > 5) return combined;
    }

    return null;
}

/**
 * Normalizes VND integer amount string without accidentally multiplying ".00" / ",00" decimals by 100.
 */
export function parseVndAmountString(rawNumStr: string): number {
    if (!rawNumStr) return 0;
    let cleaned = rawNumStr.trim();

    // Strip trailing 2-digit fractional decimals (e.g., "400,000.00" or "400.000,00" or "400.00")
    // Note: Vietnamese thousand-separated amounts use 3-digit groups (e.g., "400,000").
    if (/^\d{1,3}(?:,\d{3})+\.\d{2}$/.test(cleaned) || /^\d+\.\d{2}$/.test(cleaned)) {
        cleaned = cleaned.replace(/\.\d{2}$/, '');
    } else if (/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(cleaned) || /^\d+,\d{2}$/.test(cleaned)) {
        cleaned = cleaned.replace(/,\d{2}$/, '');
    }

    const numeric = Number(cleaned.replace(/[,.]/g, ''));
    return Number.isFinite(numeric) ? Math.round(numeric) : 0;
}

/**
 * Parses amount, transfer content, and debit/credit direction from raw SMS or structured JSON payload.
 */
export function parseWebhookPayload(payload: any): ParsedWebhookPayload {
    let amount = 0;
    let content = '';
    let isDebitTransaction = false;

    const rawText = extractRawText(payload);

    if (rawText) {
        // Detect outgoing (debit) transactions such as "GD: -200,000VND"
        if (/(?:GD|Giao dich)[:\s]*-\s*[\d,.]+/i.test(rawText)) {
            isDebitTransaction = true;
        }

        // Priority 1: explicit "GD: +250,000VND" (avoids matching balance SD)
        const gdMatch = rawText.match(/(?:GD|Giao dich)[:\s]*\+\s*([\d,.]+)\s*(?:VND|VNĐ|D|Đ)?/i);
        if (gdMatch) {
            amount = parseVndAmountString(gdMatch[1]);
        } else {
            // Priority 2: any "+amount VND"
            const plusMatch = rawText.match(/\+\s*([\d,.]+)\s*(?:VND|VNĐ)\b/i);
            if (plusMatch) {
                amount = parseVndAmountString(plusMatch[1]);
            } else {
                // Priority 3: VCB/BIDV fallback (excludes SD)
                const fallbackMatch = rawText.match(/(?:GD|Giao dich|So tien|PS(?: CO)?)[:\s]*([\d,.]+)\s*(?:VND|VNĐ)/i);
                if (fallbackMatch) {
                    amount = parseVndAmountString(fallbackMatch[1]);
                }
            }
        }

        // Lookbehind prevents matching trailing "ND" inside "VND"
        const ndMatch = rawText.match(/(?<![A-Za-z])(?:ND|N[ộo]i[\s_]*[Dd]ung|NOI[\s_]*DUNG)[:\s]+(.*?)(?=[|;\n]|$)/i);
        content = ndMatch ? ndMatch[1].trim() : rawText.trim();
    } else if (payload && typeof payload === 'object') {
        amount = Number(payload.transferAmount || payload.amount || payload.tien) || 0;
        content = String(payload.content || payload.description || payload.noi_dung || '');
        if (payload.transferType === 'OUT' || payload.type === 'OUT' || payload.type === 'debit') {
            isDebitTransaction = true;
        }
    }

    return {
        amount,
        content: content.toUpperCase(),
        rawText,
        isDebitTransaction,
    };
}

/**
 * Extracts normalized student ID from transfer content using the configured prefix.
 */
export function extractStudentIdFromContent(content: string, studentIdPrefix: string = 'HS'): string | null {
    const prefix = (studentIdPrefix || 'HS').toUpperCase();
    const prefixEscaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const idRegex = new RegExp(`(?<![A-Za-z0-9])${prefixEscaped}[\\s.\\-]*0*(\\d+)(?!\\d)`, 'i');
    const match = content.match(idRegex);
    if (!match) return null;

    const studentNum = parseInt(match[1], 10);
    if (!Number.isFinite(studentNum)) return null;
    return `${prefix}${String(studentNum).padStart(3, '0')}`;
}

/**
 * Extracts a unique bank transaction reference from raw SMS or structured JSON payload.
 * Returns null if no reliable bank transaction ID exists.
 */
export function extractBankTxnId(rawText: string | null, payload: any): string | null {
    if (!rawText) {
        if (!payload || typeof payload !== 'object') return null;
        const txId = payload.transactionId || payload.id || payload.referenceCode || payload.ref || '';
        return txId ? `JSON_${String(txId).trim().toUpperCase()}` : null;
    }

    // 1. VPBank VPBFT... (must run before generic FT)
    const vpbMatch = rawText.match(/\b(VPBFT\d{6,})\b/i);
    if (vpbMatch) return vpbMatch[1].toUpperCase();

    // 2. MB Bank / TCB / ACB FT...
    const ftMatch = rawText.match(/\b(FT\d{6,})\b/i);
    if (ftMatch) return ftMatch[1].toUpperCase();

    // 3. MB Bank "ACSP/ NB011327 707269" or "ACSP/ V1083643"
    const acspMatch = rawText.match(/ACSP\/\s*([A-Za-z0-9]{4,})(?:\s+(\d{4,}))?/i);
    if (acspMatch) {
        const part1 = acspMatch[1].toUpperCase();
        const part2 = acspMatch[2] ? `_${acspMatch[2].toUpperCase()}` : '';
        return `ACSP_${part1}${part2}`;
    }

    // 4. Generic "Ma GD ..." (6+ alphanumeric chars, excluding ACSP keyword handled above)
    const mgdMatch = rawText.match(/(?:Ma\s*GD|MGD|Ma\s*giao\s*dich)[:\s]+(?!ACSP\b)([A-Za-z0-9]{6,})/i);
    if (mgdMatch) return `MGD_${mgdMatch[1].toUpperCase()}`;

    return null;
}

/**
 * Normalizes raw SMS/notification text for exact-content comparison regardless of send timestamp.
 */
export function normalizeRawTransactionText(rawText: string): string {
    return rawText.replace(/\r\n/g, '\n').trim();
}

/**
 * Builds permanent idempotency keys for a webhook request.
 * Uses full raw transaction text (independent of webhook arrival time) as primary key,
 * plus bank transaction reference as secondary cross-source key.
 */
export function buildWebhookDedupInfo(
    centerId: string,
    rawText: string | null,
    payload: any,
    studentId: string,
    amount: number
): DedupInfo {
    let keySource: string;
    let normalizedRawText: string | null = null;

    if (rawText) {
        normalizedRawText = normalizeRawTransactionText(rawText);
        keySource = `${centerId}|RAW|${normalizedRawText}`;
    } else {
        const txId = payload?.transactionId || payload?.id || payload?.referenceCode || payload?.ref || '';
        if (txId) {
            keySource = `${centerId}|TXN|${String(txId).trim()}`;
        } else {
            keySource = `${centerId}|JSON|${JSON.stringify(payload || {})}`;
        }
    }

    const rawHash = hashKey(keySource, 32);
    const externalTxnId = extractBankTxnId(rawText, payload);
    const bankTxnHash = externalTxnId
        ? hashKey(`${centerId}|BANKTXN|${externalTxnId}|${studentId}|${amount}`, 32)
        : null;

    return {
        rawHash,
        normalizedRawText,
        externalTxnId,
        bankTxnHash,
    };
}

export interface HistoryDuplicateCheckResult {
    isDuplicate: boolean;
    source?: 'transactions_hash' | 'transactions_bank_txn' | 'webhook_logs';
    reason?: string;
    matchedTransactionId?: string;
}

/**
 * Checks the full transaction history (across all dates, with NO time window limit)
 * and existing webhook logs (for legacy pre-upgrade records) before crediting a student.
 */
export function findDuplicateInHistory(params: {
    transactions: any[];
    webhookLogs?: any[];
    rawHash: string;
    externalTxnId: string | null;
    rawText: string | null;
    studentId: string;
    amount: number;
}): HistoryDuplicateCheckResult {
    const { transactions, webhookLogs = [], rawHash, externalTxnId, rawText, studentId, amount } = params;

    // 1. Exact 100% content hash match across ALL existing transactions (any date/time)
    const txByHash = (transactions || []).find((t: any) => t?.webhookHash && t.webhookHash === rawHash);
    if (txByHash) {
        return {
            isDuplicate: true,
            source: 'transactions_hash',
            reason: `Trùng 100% nội dung giao dịch đã ghi nhận (${txByHash.date || txByHash.id})`,
            matchedTransactionId: txByHash.id,
        };
    }

    // 2. Bank transaction reference match across ALL existing transactions
    if (externalTxnId) {
        const txByRef = (transactions || []).find((t: any) =>
            t?.externalTxnId &&
            t.externalTxnId === externalTxnId &&
            t.studentId === studentId &&
            t.amount === amount
        );
        if (txByRef) {
            return {
                isDuplicate: true,
                source: 'transactions_bank_txn',
                reason: `Trùng mã giao dịch ngân hàng ${externalTxnId} (${txByRef.date || txByRef.id})`,
                matchedTransactionId: txByRef.id,
            };
        }

        // Legacy fallback: long unique FT/VPBFT codes stored inside description prior to upgrade
        if (/^(?:FT|VPBFT)\d{8,}$/.test(externalTxnId)) {
            const legacyTxByFt = (transactions || []).find((t: any) =>
                t?.studentId === studentId &&
                t?.amount === amount &&
                typeof t?.description === 'string' &&
                t.description.toUpperCase().includes(externalTxnId)
            );
            if (legacyTxByFt) {
                return {
                    isDuplicate: true,
                    source: 'transactions_bank_txn',
                    reason: `Trùng mã giao dịch ${externalTxnId} trong lịch sử (${legacyTxByFt.date || legacyTxByFt.id})`,
                    matchedTransactionId: legacyTxByFt.id,
                };
            }
        }
    }

    // 3. Legacy fallback against webhookLogs (for records created before webhookHash field existed)
    const normalizedRaw = rawText ? normalizeRawTransactionText(rawText) : null;
    const matchedLog = (webhookLogs || []).find((entry: any) => {
        if (!entry || entry.status !== 'success') return false;
        if (entry.rawHash && entry.rawHash === rawHash) return true;
        if (normalizedRaw && normalizedRaw.length <= 500 && typeof entry.details === 'string') {
            const markerIndex = entry.details.indexOf(' | SMS: ');
            if (markerIndex !== -1) {
                const loggedSms = normalizeRawTransactionText(entry.details.slice(markerIndex + 8));
                if (loggedSms === normalizedRaw) return true;
            }
        }
        return false;
    });

    if (matchedLog) {
        return {
            isDuplicate: true,
            source: 'webhook_logs',
            reason: `Trùng 100% nội dung giao dịch trong nhật ký (${matchedLog.timestamp || matchedLog.id})`,
        };
    }

    return { isDuplicate: false };
}

/**
 * Formats a concise single-line notification for the manual fee-reconciliation Zalo group
 * containing student full name, student ID, enrolled class name(s), and payment amount.
 */
export function formatWebhookGroupPaymentMessage(params: {
    studentName: string;
    studentId: string;
    className?: string;
    amount: number;
}): string {
    const displayName = (params.studentName || params.studentId || '').trim();
    const displayClass = (params.className || '').trim() || 'Chưa xếp lớp';
    const formattedAmount = `${Math.round(Number(params.amount) || 0).toLocaleString('vi-VN')}đ`;
    return `✅ ${displayName} (${params.studentId}) - ${displayClass} - ${formattedAmount}`;
}
