import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockState = vi.hoisted(() => ({
    splitData: {
        students: [
            { id: 'HS219', name: 'Gia Linh', parentName: 'Phu huynh', parentPhone: '0912345678', balance: -400000 },
            { id: 'HS107', name: 'Nguyen Thi Thu Trang', parentName: 'PH 107', parentPhone: '0987654321', balance: 0 },
        ],
        classes: [{ id: 'L1', name: 'Toan 6', studentIds: ['HS219', 'HS107'] }],
        invoices: [],
        transactions: [] as any[],
        settings: {
            name: 'HKD THANH DAT',
            webhookEnabled: true,
            webhookStudentIdPrefix: 'HS',
            webhookBankKeyword: 'MBBank',
            webhookAutoDescription: 'Thanh toán HP tự động',
            zaloChannel: 'sll',
            sllApiKey: 'test-key',
            sllAccountId: 'acc-1',
            webhookZaloGroupEnabled: false as boolean,
            webhookZaloGroupId: undefined as string | undefined,
            webhookZaloGroupName: undefined as string | undefined,
        },
    },
    dedupStore: new Map<string, any>(),
    webhookLogs: [] as any[],
    atomicCallCount: 0,
    shouldThrowOnAtomic: false,
    sendViaSLLCount: 0,
    sendGroupCalls: [] as Array<{ groupId: string; message: string }>,
    sendGroupShouldFail: false,
    savedMessageBatches: [] as any[][],
}));

vi.mock('../data.js', () => ({
    getFirestoreDb: () => ({}),
    getCollectionNameFromCenterId: (c: string) => (c === '_legacy' ? 'db_core_v2_secure_9a8b7c6d5e4f3g2h1' : `center_${c}`),
    getSplitData: vi.fn(async () => mockState.splitData),
    addAnnouncementAtomic: vi.fn(async () => {}),
    executeWebhookPaymentAtomic: vi.fn(async (input: any) => {
        if (mockState.shouldThrowOnAtomic) {
            throw new Error('Simulated Firestore contention');
        }
        mockState.atomicCallCount++;
        if (mockState.dedupStore.has(input.rawHash)) {
            return { status: 'duplicate', reason: 'Trùng 100% nội dung giao dịch (Firestore dedup)' };
        }
        if (input.bankTxnHash && mockState.dedupStore.has(input.bankTxnHash)) {
            return { status: 'duplicate', reason: 'Trùng mã giao dịch ngân hàng (Firestore dedup)' };
        }
        mockState.dedupStore.set(input.rawHash, { status: 'completed' });
        if (input.bankTxnHash) mockState.dedupStore.set(input.bankTxnHash, { status: 'completed' });

        const trxId = `TRX-${mockState.atomicCallCount}`;
        mockState.splitData.transactions.push({
            id: trxId,
            studentId: input.studentId,
            date: input.date,
            amount: input.amount,
            description: input.description,
            webhookHash: input.rawHash,
            externalTxnId: input.externalTxnId || undefined,
            source: 'webhook',
        });
        const st = mockState.splitData.students.find((s: any) => s.id === input.studentId);
        if (st) st.balance += input.amount;

        return {
            status: 'recorded',
            transactionId: trxId,
            studentName: st?.name || input.studentId,
            newBalance: st?.balance || 0,
        };
    }),
}));

vi.mock('../_lib/serverAuth.js', () => ({
    authenticateServer: vi.fn(async () => {}),
}));

vi.mock('firebase/firestore', () => ({
    doc: (_db: any, ...segments: string[]) => ({ path: segments.join('/') }),
    getDoc: vi.fn(async (ref: any) => {
        if (ref.path.endsWith('/webhookLogs')) {
            return { exists: () => true, data: () => ({ data: [...mockState.webhookLogs] }) };
        }
        return { exists: () => false, data: () => undefined };
    }),
    setDoc: vi.fn(async (ref: any, data: any) => {
        if (ref.path.includes('/webhookLogs/dedup/')) {
            const key = ref.path.split('/').pop();
            mockState.dedupStore.set(key, data);
        }
    }),
    runTransaction: vi.fn(async (_db: any, fn: any) => {
        await fn({
            get: async (ref: any) => {
                if (ref.path.endsWith('/webhookLogs')) {
                    return { exists: () => true, data: () => ({ data: [...mockState.webhookLogs] }) };
                }
                return { exists: () => false, data: () => undefined };
            },
            set: (_ref: any, val: any) => {
                if (val?.data && Array.isArray(val.data)) {
                    mockState.webhookLogs = val.data;
                }
            },
        });
    }),
}));

vi.mock('../zalo.js', () => ({
    getValidAccessToken: vi.fn(),
    processTemplate: vi.fn((tpl: string, vars: any) =>
        tpl.replace('{studentName}', vars.studentName).replace('{amount}', vars.amount).replace('{centerName}', vars.centerName)
    ),
    sendZaloMessage: vi.fn(),
    isSLLChannel: vi.fn(() => true),
    getSLLConfig: vi.fn((s: any) => ({ baseUrl: 'https://sll.test', apiKey: s.sllApiKey, accountId: s.sllAccountId })),
    sendViaSLL: vi.fn(async () => {
        mockState.sendViaSLLCount++;
        return { ok: true };
    }),
    sendGroupViaSLL: vi.fn(async (_u: string, _k: string, _a: string, groupId: string, message: string) => {
        mockState.sendGroupCalls.push({ groupId, message });
        if (mockState.sendGroupShouldFail) {
            return { ok: false, error: 'Zalo group unreachable' };
        }
        return { ok: true };
    }),
    saveMessageLog: vi.fn(async (_col: string, entries: any[]) => {
        mockState.savedMessageBatches.push(entries);
    }),
    normalizePhone: vi.fn((p: string) => p),
}));

import webhookHandler from '../webhook.js';

function createMockRes() {
    const res: any = { statusCode: 200, body: null };
    res.status = (code: number) => {
        res.statusCode = code;
        return res;
    };
    res.json = (data: any) => {
        res.body = data;
        return res;
    };
    return res;
}

describe('webhookHandler E2E Deduplication', () => {
    beforeEach(() => {
        mockState.splitData.transactions = [];
        mockState.splitData.students = [
            { id: 'HS219', name: 'Gia Linh', parentName: 'Phu huynh', parentPhone: '0912345678', balance: -400000 },
            { id: 'HS107', name: 'Nguyen Thi Thu Trang', parentName: 'PH 107', parentPhone: '0987654321', balance: 0 },
        ];
        mockState.splitData.classes = [{ id: 'L1', name: 'Toan 6', studentIds: ['HS219', 'HS107'] }];
        mockState.splitData.settings.webhookZaloGroupEnabled = false;
        mockState.splitData.settings.webhookZaloGroupId = undefined;
        mockState.splitData.settings.webhookZaloGroupName = undefined;
        mockState.dedupStore.clear();
        mockState.webhookLogs = [];
        mockState.atomicCallCount = 0;
        mockState.shouldThrowOnAtomic = false;
        mockState.sendViaSLLCount = 0;
        mockState.sendGroupCalls = [];
        mockState.sendGroupShouldFail = false;
        mockState.savedMessageBatches = [];
    });

    it('records payment once and blocks 100% duplicate even across restarts / different timestamps', async () => {
        const sms =
            'Thông báo biến động số dư TK 88xxx688 |GD: +400,000VND 01/12/26 12:19 |ND: MB 8862888688 HOC PHI HS219- Ma GD ACSP/ NB011327 707269';

        // 1st arrival: T = 12:19:39 -> must succeed and credit student once
        const res1 = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: sms, timestamp: '2026-12-01T12:19:39+07:00' } },
            res1
        );
        expect(res1.statusCode).toBe(200);
        expect(res1.body.success).toBe(true);
        expect(mockState.splitData.transactions).toHaveLength(1);
        expect(mockState.splitData.students[0].balance).toBe(0);
        expect(mockState.sendViaSLLCount).toBe(1);
        expect(mockState.webhookLogs[0].transactionId).toBe('TRX-1');

        // 2nd arrival: T = 12:37:50 (+18 min, different wrapper timestamp, same SMS content)
        const res2 = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: sms, timestamp: '2026-12-01T12:37:50+07:00' } },
            res2
        );
        expect(res2.statusCode).toBe(200);
        expect(res2.body.duplicate).toBe(true);
        expect(mockState.splitData.transactions).toHaveLength(1); // Still only 1 transaction!
        expect(mockState.splitData.students[0].balance).toBe(0); // Balance untouched!
        expect(mockState.sendViaSLLCount).toBe(1); // Zalo confirm sent only once!

        // Legitimate different transaction for same student (5,000đ at 12:58)
        const sms5k =
            'Thông báo biến động số dư TK 88xxx688 |GD: +5,000VND 01/12/26 12:58 |ND: MB 8862888688 HOC PHI HS 219- Ma GD ACSP/ J5069048 584321';
        const res3 = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: sms5k } },
            res3
        );
        expect(res3.statusCode).toBe(200);
        expect(res3.body.success).toBe(true);
        expect(res3.body.duplicate).toBeUndefined();
        expect(mockState.splitData.transactions).toHaveLength(2);
        expect(mockState.splitData.students[0].balance).toBe(5000);
        expect(mockState.sendViaSLLCount).toBe(2);
    });

    it('fails closed with 503 on atomic error and allows clean retry afterward', async () => {
        const sms =
            'Thông báo biến động số dư TK 88xxx688 |GD: +450,000VND 01/12/26 11:47 |SD: 10,958,769VND|ND: HOC PHI HS107';

        mockState.shouldThrowOnAtomic = true;
        const resErr = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c2', headers: { host: 'localhost' }, body: { text: sms } },
            resErr
        );
        expect(resErr.statusCode).toBe(503);
        expect(resErr.body.success).toBe(false);
        expect(mockState.splitData.transactions).toHaveLength(0);

        // Retry after transient DB error clears -> must NOT be falsely blocked by RAM cache
        mockState.shouldThrowOnAtomic = false;
        const resRetry = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c2', headers: { host: 'localhost' }, body: { text: sms } },
            resRetry
        );
        expect(resRetry.statusCode).toBe(200);
        expect(resRetry.body.success).toBe(true);
        expect(mockState.splitData.transactions).toHaveLength(1);
    });

    it('sends concise group notification alongside parent confirm, blocks duplicates from group, and batches message logs cleanly', async () => {
        mockState.splitData.settings.webhookZaloGroupEnabled = true;
        mockState.splitData.settings.webhookZaloGroupId = 'grp-6789';
        mockState.splitData.settings.webhookZaloGroupName = 'Tiền học phí 6789';

        const sms = 'Thông báo biến động số dư TK 88xxx688 |GD: +400,000VND 02/12/26 18:42 |ND: HOC PHI HS219 085471';

        const res1 = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: sms } },
            res1
        );
        expect(res1.statusCode).toBe(200);
        expect(res1.body.zaloConfirm).toBe('sent');
        expect(res1.body.zaloGroupConfirm).toBe('sent');
        expect(mockState.sendViaSLLCount).toBe(1);
        expect(mockState.sendGroupCalls).toHaveLength(1);
        expect(mockState.sendGroupCalls[0]).toEqual({
            groupId: 'grp-6789',
            message: '✅ Gia Linh (HS219) - Toan 6 - 400.000đ',
        });
        // Single batched saveMessageLog write with both PHHS paymentConfirm + group entries
        expect(mockState.savedMessageBatches).toHaveLength(1);
        expect(mockState.savedMessageBatches[0]).toHaveLength(2);
        expect(mockState.savedMessageBatches[0].map((e: any) => e.type)).toEqual(['paymentConfirm', 'group']);

        // Duplicate SMS must NEVER re-send to Zalo group
        const resDup = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: sms } },
            resDup
        );
        expect(resDup.body.duplicate).toBe(true);
        expect(mockState.sendGroupCalls).toHaveLength(1);
    });

    it('still notifies Zalo group when student lacks parent phone or enrolled class, and isolates group send errors', async () => {
        mockState.splitData.settings.webhookZaloGroupEnabled = true;
        mockState.splitData.settings.webhookZaloGroupId = 'grp-6789';
        mockState.splitData.settings.webhookZaloGroupName = 'Tiền học phí 6789';
        mockState.splitData.students = [
            { id: 'HS103', name: 'Nguyễn Tuấn Dương', parentName: '', parentPhone: '', balance: -900000 },
        ];
        mockState.splitData.classes = [];

        const smsNoPhone = 'Thông báo biến động số dư TK 88xxx688 |GD: +900,000VND 02/12/26 18:42 |ND: HOC PHI HS103 085471';
        const res = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: smsNoPhone } },
            res
        );
        expect(res.statusCode).toBe(200);
        expect(res.body.zaloConfirm).toBe('skipped');
        expect(res.body.zaloGroupConfirm).toBe('sent');
        expect(mockState.sendGroupCalls).toHaveLength(1);
        expect(mockState.sendGroupCalls[0].message).toBe('✅ Nguyễn Tuấn Dương (HS103) - Chưa xếp lớp - 900.000đ');

        // Failure in group delivery must NOT fail HTTP 200 payment recording
        mockState.sendGroupShouldFail = true;
        const smsFailGrp = 'Thông báo biến động số dư TK 88xxx688 |GD: +300,000VND 02/12/26 19:00 |ND: HOC PHI HS103 999999';
        const resFail = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: smsFailGrp } },
            resFail
        );
        expect(resFail.statusCode).toBe(200);
        expect(resFail.body.success).toBe(true);
        expect(resFail.body.zaloGroupConfirm).toBe('failed');
        expect(resFail.body.zaloGroupError).toBe('Zalo group unreachable');
        expect(mockState.splitData.transactions).toHaveLength(2);
    });

    it('uses freshData.settings rather than stale cached settings when sending Zalo group notice', async () => {
        const { getSplitData } = await import('../data.js');
        const mockedGetSplit = vi.mocked(getSplitData);

        const freshDataSnapshot = {
            ...mockState.splitData,
            settings: {
                ...mockState.splitData.settings,
                webhookZaloGroupEnabled: true,
                webhookZaloGroupId: 'grp-fresh-999',
                webhookZaloGroupName: 'Nhóm Mới Cập Nhật',
            },
        };
        // First read (cached): group disabled / old ID; second read (forceRefresh=true): updated group ID
        mockedGetSplit
            .mockResolvedValueOnce({
                ...mockState.splitData,
                settings: {
                    ...mockState.splitData.settings,
                    webhookZaloGroupEnabled: false,
                    webhookZaloGroupId: 'grp-stale-000',
                    webhookZaloGroupName: 'Nhóm Cũ',
                },
            } as any)
            .mockResolvedValueOnce(freshDataSnapshot as any);

        const smsFresh = 'Thông báo biến động số dư TK 88xxx688 |GD: +500,000VND 02/12/26 20:00 |ND: HOC PHI HS219 777888';
        const res = createMockRes();
        await webhookHandler(
            { method: 'POST', url: '/api/webhook?center=c1', headers: { host: 'localhost' }, body: { text: smsFresh } },
            res
        );

        expect(res.statusCode).toBe(200);
        expect(res.body.zaloGroupConfirm).toBe('sent');
        expect(mockState.sendGroupCalls).toHaveLength(1);
        expect(mockState.sendGroupCalls[0].groupId).toBe('grp-fresh-999');
    });
});
