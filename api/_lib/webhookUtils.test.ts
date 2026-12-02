import { describe, it, expect } from 'vitest';
import {
    parseWebhookPayload,
    parseVndAmountString,
    extractStudentIdFromContent,
    extractBankTxnId,
    buildWebhookDedupInfo,
    findDuplicateInHistory,
    formatWebhookGroupPaymentMessage,
} from './webhookUtils.js';

describe('Webhook Utils & Permanent Deduplication', () => {
    const hs219Sms =
        'Thông báo biến động số dư TK 88xxx688 |GD: +400,000VND 01/12/26 12:19 |ND: MB 8862888688 HOC PHI HS219- Ma GD ACSP/ NB011327 707269';

    it('parses HS219 bank notification correctly', () => {
        const parsed = parseWebhookPayload({ text: hs219Sms });
        expect(parsed.isDebitTransaction).toBe(false);
        expect(parsed.amount).toBe(400000);
        expect(parsed.content).toBe('MB 8862888688 HOC PHI HS219- MA GD ACSP/ NB011327 707269');
        expect(extractStudentIdFromContent(parsed.content, 'HS')).toBe('HS219');
        expect(extractBankTxnId(parsed.rawText, { text: hs219Sms })).toBe('ACSP_NB011327_707269');
    });

    it('parses VND amounts with decimal .00 / ,00 without multiplying by 100', () => {
        expect(parseVndAmountString('400,000')).toBe(400000);
        expect(parseVndAmountString('400.000')).toBe(400000);
        expect(parseVndAmountString('400,000.00')).toBe(400000);
        expect(parseVndAmountString('400.000,00')).toBe(400000);
        expect(parseVndAmountString('5,000')).toBe(5000);
    });

    it('detects debit outgoing transactions', () => {
        const parsed = parseWebhookPayload({
            text: 'Thông báo biến động số dư TK 88xxx688 |GD: -200,000VND 01/12/26 12:19 |ND: CHUYEN TIEN HOC PHI HS219',
        });
        expect(parsed.isDebitTransaction).toBe(true);
    });

    it('generates identical rawHash regardless of wrapper timestamp changes', () => {
        const payload1 = { text: hs219Sms, timestamp: '2026-12-01T12:19:39+07:00' };
        const payload2 = { text: hs219Sms, timestamp: '2026-12-01T12:37:50+07:00' };

        const d1 = buildWebhookDedupInfo('_legacy', hs219Sms, payload1, 'HS219', 400000);
        const d2 = buildWebhookDedupInfo('_legacy', hs219Sms, payload2, 'HS219', 400000);

        expect(d1.rawHash).toBe(d2.rawHash);
        expect(d1.bankTxnHash).toBe(d2.bankTxnHash);
        expect(d1.externalTxnId).toBe('ACSP_NB011327_707269');
    });

    it('supports custom GachNo { title, content } payload template', () => {
        const parsed = parseWebhookPayload({
            title: 'Thông báo biến động số dư',
            content: 'TK 88xxx688 |GD: +400,000VND 01/12/26 12:19 |ND: MB 8862888688 HOC PHI HS219- Ma GD ACSP/ NB011327 707269',
            timestamp: '2026-12-01T12:37:50+07:00',
        });
        expect(parsed.amount).toBe(400000);
        expect(parsed.rawText).toContain('GD: +400,000VND');
    });

    it('blocks exact 100% duplicate content in transactions across any time gap', () => {
        const dedup = buildWebhookDedupInfo('_legacy', hs219Sms, { text: hs219Sms }, 'HS219', 400000);
        const oldTransaction = {
            id: 'TRX-1',
            studentId: 'HS219',
            date: '2026-10-01T12:19:39', // 2 months earlier
            amount: 400000,
            description: 'MBBank: Thanh toán HP tự động - ...',
            webhookHash: dedup.rawHash,
            externalTxnId: dedup.externalTxnId,
            source: 'webhook',
        };

        const check = findDuplicateInHistory({
            transactions: [oldTransaction],
            webhookLogs: [],
            rawHash: dedup.rawHash,
            externalTxnId: dedup.externalTxnId,
            rawText: hs219Sms,
            studentId: 'HS219',
            amount: 400000,
        });

        expect(check.isDuplicate).toBe(true);
        expect(check.source).toBe('transactions_hash');
    });

    it('blocks cross-source duplicate with same bank transaction ID even if balance SD differs in text', () => {
        const smsWithSd =
            'Thông báo biến động số dư TK 88xxx688 |GD: +400,000VND 01/12/26 12:19 |SD: 10,000,000VND|ND: MB 8862888688 HOC PHI HS219- Ma GD ACSP/ NB011327 707269';

        const d1 = buildWebhookDedupInfo('_legacy', hs219Sms, { text: hs219Sms }, 'HS219', 400000);
        const d2 = buildWebhookDedupInfo('_legacy', smsWithSd, { text: smsWithSd }, 'HS219', 400000);

        expect(d1.rawHash).not.toBe(d2.rawHash);
        expect(d1.externalTxnId).toBe(d2.externalTxnId);

        const check = findDuplicateInHistory({
            transactions: [{
                id: 'TRX-1',
                studentId: 'HS219',
                date: '2026-12-01T12:19:39',
                amount: 400000,
                webhookHash: d1.rawHash,
                externalTxnId: d1.externalTxnId,
            }],
            rawHash: d2.rawHash,
            externalTxnId: d2.externalTxnId,
            rawText: smsWithSd,
            studentId: 'HS219',
            amount: 400000,
        });

        expect(check.isDuplicate).toBe(true);
        expect(check.source).toBe('transactions_bank_txn');
    });

    it('blocks legacy pre-upgrade duplicates recorded in webhookLogs', () => {
        const dedup = buildWebhookDedupInfo('_legacy', hs219Sms, { text: hs219Sms }, 'HS219', 400000);
        const legacyLog = {
            id: 'WHL-1',
            status: 'success',
            studentId: 'HS219',
            amount: 400000,
            timestamp: '2026-12-01T05:19:39.000Z',
            details: `[SUCCESS] Ghi nhận 400.000đ cho HS HS219 — Gia Linh | Số tiền: 400.000đ | SMS: ${hs219Sms}`,
        };

        const check = findDuplicateInHistory({
            transactions: [],
            webhookLogs: [legacyLog],
            rawHash: dedup.rawHash,
            externalTxnId: dedup.externalTxnId,
            rawText: hs219Sms,
            studentId: 'HS219',
            amount: 400000,
        });

        expect(check.isDuplicate).toBe(true);
        expect(check.source).toBe('webhook_logs');
    });

    it('allows legitimate separate payments (different amount/time/txId or next month payment)', () => {
        const dedup1 = buildWebhookDedupInfo('_legacy', hs219Sms, { text: hs219Sms }, 'HS219', 400000);
        const sms5k =
            'Thông báo biến động số dư TK 88xxx688 |GD: +5,000VND 01/12/26 12:58 |ND: MB 8862888688 HOC PHI HS 219- Ma GD ACSP/ J5069048 584321';
        const dedup5k = buildWebhookDedupInfo('_legacy', sms5k, { text: sms5k }, 'HS219', 5000);

        const check5k = findDuplicateInHistory({
            transactions: [{
                id: 'TRX-1',
                studentId: 'HS219',
                date: '2026-12-01T12:19:39',
                amount: 400000,
                webhookHash: dedup1.rawHash,
                externalTxnId: dedup1.externalTxnId,
            }],
            webhookLogs: [{
                id: 'WHL-1',
                status: 'success',
                details: `[SUCCESS] Ghi nhận 400.000đ cho HS HS219 | Số tiền: 400.000đ | SMS: ${hs219Sms}`,
            }],
            rawHash: dedup5k.rawHash,
            externalTxnId: dedup5k.externalTxnId,
            rawText: sms5k,
            studentId: 'HS219',
            amount: 5000,
        });
        expect(check5k.isDuplicate).toBe(false);

        // Next month payment with short transfer note "HOC PHI HS107" (no FT/ACSP, different GD timestamp & SD)
        const hs107Dec = 'Thông báo biến động số dư TK 88xxx688 |GD: +450,000VND 01/12/26 11:47 |SD: 10,958,769VND|ND: HOC PHI HS107';
        const hs107Jan = 'Thông báo biến động số dư TK 88xxx688 |GD: +450,000VND 02/01/27 09:15 |SD: 15,200,000VND|ND: HOC PHI HS107';
        const dDec = buildWebhookDedupInfo('_legacy', hs107Dec, { text: hs107Dec }, 'HS107', 450000);
        const dJan = buildWebhookDedupInfo('_legacy', hs107Jan, { text: hs107Jan }, 'HS107', 450000);

        expect(dDec.externalTxnId).toBeNull();
        expect(dDec.rawHash).not.toBe(dJan.rawHash);

        const checkJan = findDuplicateInHistory({
            transactions: [{
                id: 'TRX-107',
                studentId: 'HS107',
                date: '2026-12-01T11:57:54',
                amount: 450000,
                webhookHash: dDec.rawHash,
            }],
            rawHash: dJan.rawHash,
            externalTxnId: dJan.externalTxnId,
            rawText: hs107Jan,
            studentId: 'HS107',
            amount: 450000,
        });
        expect(checkJan.isDuplicate).toBe(false);
    });

    it('formats concise Zalo group payment notification with student name, ID, class, and amount', () => {
        expect(formatWebhookGroupPaymentMessage({
            studentName: 'Nguyễn Tuấn Dương',
            studentId: 'HS103',
            className: 'Toán 9 cơ bản 2026',
            amount: 900000,
        })).toBe('✅ Nguyễn Tuấn Dương (HS103) - Toán 9 cơ bản 2026 - 900.000đ');

        expect(formatWebhookGroupPaymentMessage({
            studentName: 'Gia Linh',
            studentId: 'HS219',
            className: '',
            amount: 400000,
        })).toBe('✅ Gia Linh (HS219) - Chưa xếp lớp - 400.000đ');
    });
});
