import { describe, it, expect, vi, beforeEach } from 'vitest';

const fakeDbState = vi.hoisted(() => ({
    docs: new Map<string, any>(),
    versions: new Map<string, number>(),
    injectConflictOnce: false,
    transactionRuns: 0,
}));

function makeDocRef(segments: string[]) {
    return { path: segments.join('/'), id: segments[segments.length - 1] };
}

function makeSnap(path: string, data: any) {
    return {
        exists: () => data !== undefined,
        data: () => (data !== undefined ? structuredClone(data) : undefined),
        id: path.split('/').pop() || '',
    };
}

vi.mock('firebase/app', () => ({
    initializeApp: vi.fn(() => ({})),
    getApps: vi.fn(() => [{}]),
    getApp: vi.fn(() => ({})),
}));

vi.mock('../_lib/serverAuth.js', () => ({
    authenticateServer: vi.fn(async () => {}),
}));

vi.mock('../_lib/jwt.js', () => ({
    verifyToken: vi.fn(async () => null),
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({})),
    doc: vi.fn((_db: any, ...segments: string[]) => makeDocRef(segments)),
    collection: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
    onSnapshot: vi.fn(() => () => {}),
    getDoc: vi.fn(async (ref: any) => makeSnap(ref.path, fakeDbState.docs.get(ref.path))),
    getDocs: vi.fn(async (colRef: any) => {
        const prefix = colRef.path + '/';
        const docs: any[] = [];
        for (const [k, v] of fakeDbState.docs.entries()) {
            if (!k.startsWith(prefix)) continue;
            const rel = k.slice(prefix.length);
            if (!rel.includes('/')) {
                docs.push(makeSnap(k, v));
            }
        }
        return {
            empty: docs.length === 0,
            docs,
            forEach: (cb: (d: any) => void) => docs.forEach(cb),
        };
    }),
    setDoc: vi.fn(async (ref: any, val: any) => {
        fakeDbState.docs.set(ref.path, structuredClone(val));
        fakeDbState.versions.set(ref.path, (fakeDbState.versions.get(ref.path) || 0) + 1);
    }),
    writeBatch: vi.fn(() => {
        const ops: Array<{ type: 'set' | 'delete'; path: string; val?: any }> = [];
        return {
            set: (ref: any, val: any) => ops.push({ type: 'set', path: ref.path, val }),
            delete: (ref: any) => ops.push({ type: 'delete', path: ref.path }),
            commit: async () => {
                for (const op of ops) {
                    if (op.type === 'set') {
                        fakeDbState.docs.set(op.path, structuredClone(op.val));
                        fakeDbState.versions.set(op.path, (fakeDbState.versions.get(op.path) || 0) + 1);
                    } else {
                        fakeDbState.docs.delete(op.path);
                    }
                }
            },
        };
    }),
    runTransaction: vi.fn(async (_db: any, fn: (tx: any) => Promise<any>) => {
        for (let attempt = 0; attempt < 5; attempt++) {
            fakeDbState.transactionRuns++;
            const readVersions = new Map<string, number>();
            const writes: Array<{ type: 'set' | 'delete'; path: string; val?: any }> = [];

            const tx = {
                get: async (ref: any) => {
                    const ver = fakeDbState.versions.get(ref.path) || 0;
                    readVersions.set(ref.path, ver);
                    // Simulate another writer committing right after the first read on attempt 0
                    if (fakeDbState.injectConflictOnce && attempt === 0 && ref.path.endsWith('/invoices_2026_11')) {
                        fakeDbState.injectConflictOnce = false;
                        await new Promise((r) => setTimeout(r, 15));
                    }
                    return makeSnap(ref.path, fakeDbState.docs.get(ref.path));
                },
                set: (ref: any, val: any) => {
                    writes.push({ type: 'set', path: ref.path, val });
                },
                delete: (ref: any) => {
                    writes.push({ type: 'delete', path: ref.path });
                },
            };

            const res = await fn(tx);

            // Validate optimistic concurrency: no doc read during tx may have changed before commit
            let conflict = false;
            for (const [p, oldVer] of readVersions.entries()) {
                if ((fakeDbState.versions.get(p) || 0) !== oldVer) {
                    conflict = true;
                    break;
                }
            }
            if (conflict) {
                continue; // Retry transaction with fresh reads, identical to Firestore
            }

            for (const w of writes) {
                if (w.type === 'set') {
                    fakeDbState.docs.set(w.path, structuredClone(w.val));
                    fakeDbState.versions.set(w.path, (fakeDbState.versions.get(w.path) || 0) + 1);
                } else {
                    fakeDbState.docs.delete(w.path);
                    fakeDbState.versions.set(w.path, (fakeDbState.versions.get(w.path) || 0) + 1);
                }
            }
            return res;
        }
        throw new Error('Transaction aborted due to too many conflicts');
    }),
}));

import { executeOperationInternal, executeWebhookPaymentAtomic, invalidateCenterCache, getSplitData, addAnnouncementAtomic } from '../data.js';

function seedCenter(centerId: string) {
    const col = `center_${centerId}`;
    fakeDbState.docs.clear();
    fakeDbState.versions.clear();
    fakeDbState.injectConflictOnce = false;
    fakeDbState.transactionRuns = 0;

    fakeDbState.docs.set(`${col}/_sync`, { syncId: 'sync-1', lastUpdatedAt: Date.now() });
    fakeDbState.docs.set(`${col}/students`, {
        data: [
            { id: 'HS079', name: 'Nguyen Thi Yen Nhi', balance: -450000, status: 'ACTIVE' },
            { id: 'HS017', name: 'Le Anh Quan', balance: -400000, status: 'ACTIVE' },
        ],
    });
    fakeDbState.docs.set(`${col}/classes`, { data: [] });
    fakeDbState.docs.set(`${col}/teachers`, { data: [] });
    fakeDbState.docs.set(`${col}/staff`, { data: [] });
    fakeDbState.docs.set(`${col}/settings`, { data: { name: 'TT TEST' } });
    fakeDbState.docs.set(`${col}/invoices_2026_11`, {
        data: [
            {
                id: 'INV-079',
                studentId: 'HS079',
                studentName: 'Nguyen Thi Yen Nhi',
                month: '2026-11',
                amount: 450000,
                details: 'HP T11',
                status: 'UNPAID',
                generatedDate: '2026-11-30T20:52:32',
                paidDate: null,
            },
            {
                id: 'INV-017',
                studentId: 'HS017',
                studentName: 'Le Anh Quan',
                month: '2026-11',
                amount: 400000,
                details: 'HP T11',
                status: 'UNPAID',
                generatedDate: '2026-11-30T17:52:00',
                paidDate: null,
            },
        ],
    });
    fakeDbState.docs.set(`${col}/transactions_2026_12`, { data: [] });
    invalidateCenterCache(centerId);
}

describe('Atomic Firestore Concurrency (executeWebhookPaymentAtomic & executeOperationInternal)', () => {
    beforeEach(() => {
        seedCenter('test_atomic');
    });

    it('preserves BOTH HS079 and HS017 payments + PAID invoices under concurrent same-millisecond webhook conflict', async () => {
        fakeDbState.injectConflictOnce = true;

        const [r1, r2] = await Promise.all([
            executeWebhookPaymentAtomic(
                {
                    studentId: 'HS079',
                    amount: 450000,
                    date: '2026-12-01T13:30:20',
                    description: 'MBBank: Thanh toán HP tự động - HOC PHI HS079',
                    rawHash: 'hash_079',
                    externalTxnId: 'ACSP_079',
                    studentInvoiceMonths: ['2026-11'],
                },
                'test_atomic'
            ),
            executeWebhookPaymentAtomic(
                {
                    studentId: 'HS017',
                    amount: 400000,
                    date: '2026-12-01T13:30:20',
                    description: 'MBBank: Thanh toán HP tự động - HOC PHI HS017',
                    rawHash: 'hash_017',
                    externalTxnId: 'ACSP_017',
                    studentInvoiceMonths: ['2026-11'],
                },
                'test_atomic'
            ),
        ]);

        expect(r1.status).toBe('recorded');
        expect(r2.status).toBe('recorded');

        const students = fakeDbState.docs.get('center_test_atomic/students').data;
        expect(students.find((s: any) => s.id === 'HS079').balance).toBe(0);
        expect(students.find((s: any) => s.id === 'HS017').balance).toBe(0);

        const txs = fakeDbState.docs.get('center_test_atomic/transactions_2026_12').data;
        expect(txs).toHaveLength(2);
        expect(txs.map((t: any) => t.studentId).sort()).toEqual(['HS017', 'HS079']);

        const invs = fakeDbState.docs.get('center_test_atomic/invoices_2026_11').data;
        expect(invs.find((i: any) => i.id === 'INV-079').status).toBe('PAID');
        expect(invs.find((i: any) => i.id === 'INV-017').status).toBe('PAID');
    });

    it('never lets markInvoiceReminder overwrite a concurrent webhook PAID update', async () => {
        fakeDbState.injectConflictOnce = true;

        const reminderPromise = executeOperationInternal(
            {
                op: 'markInvoiceReminder',
                payload: { invoiceIds: ['INV-017'], reminderDate: '2026-12-01T13:30:20' },
            },
            'test_atomic'
        );
        const webhookPromise = executeWebhookPaymentAtomic(
            {
                studentId: 'HS079',
                amount: 450000,
                date: '2026-12-01T13:30:20',
                description: 'MBBank: Thanh toán HP tự động - HOC PHI HS079',
                rawHash: 'hash_079_cross',
                studentInvoiceMonths: ['2026-11'],
            },
            'test_atomic'
        );

        await Promise.all([reminderPromise, webhookPromise]);

        const invs = fakeDbState.docs.get('center_test_atomic/invoices_2026_11').data;
        expect(invs.find((i: any) => i.id === 'INV-079').status).toBe('PAID');
        expect(invs.find((i: any) => i.id === 'INV-017').lastReminderDate).toBe('2026-12-01T13:30:20');
    });

    it('settles prior-month 2026-11 invoice automatically even if studentInvoiceMonths is passed empty', async () => {
        const res = await executeWebhookPaymentAtomic(
            {
                studentId: 'HS079',
                amount: 450000,
                date: '2026-12-01T13:30:20',
                description: 'MBBank: Thanh toán HP tự động - HOC PHI HS079',
                rawHash: 'hash_079_recent_months',
                studentInvoiceMonths: [],
            },
            'test_atomic'
        );

        expect(res.status).toBe('recorded');
        const invs = fakeDbState.docs.get('center_test_atomic/invoices_2026_11').data;
        expect(invs.find((i: any) => i.id === 'INV-079').status).toBe('PAID');
    });

    it('supports clearAllTransactions shard deletion and profile edits cleanly', async () => {
        const resUpdate = await executeOperationInternal(
            {
                op: 'updateStudent',
                payload: {
                    originalId: 'HS079',
                    updatedStudent: { id: 'HS079', name: 'Nguyen Thi Yen Nhi Updated', balance: -450000, status: 'ACTIVE' },
                    classIds: [],
                },
            },
            'test_atomic'
        );
        expect(resUpdate.students.find((s: any) => s.id === 'HS079').name).toBe('Nguyen Thi Yen Nhi Updated');
        expect(fakeDbState.docs.get('center_test_atomic/invoices_2026_11').data.find((i: any) => i.id === 'INV-079').studentName).toBe('Nguyen Thi Yen Nhi Updated');

        const resClear = await executeOperationInternal(
            { op: 'clearAllTransactions', payload: {} },
            'test_atomic'
        );
        expect(resClear.transactions).toHaveLength(0);
        expect(resClear.invoices).toHaveLength(0);
        expect(fakeDbState.docs.has('center_test_atomic/invoices_2026_11')).toBe(false);
        expect(fakeDbState.docs.get('center_test_atomic/students').data.find((s: any) => s.id === 'HS079').balance).toBe(0);
    });

    it('aborts domain errors cleanly inside executeOperationInternal without retries or writes', async () => {
        await expect(
            executeOperationInternal(
                {
                    op: 'addStudent',
                    payload: { student: { id: 'HS079', name: 'Dup', status: 'ACTIVE' }, classIds: [] },
                },
                'test_atomic'
            )
        ).rejects.toThrow("Học viên với mã 'HS079' đã tồn tại.");

        expect(fakeDbState.transactionRuns).toBe(1);
        expect(fakeDbState.docs.get('center_test_atomic/students').data).toHaveLength(2);
    });

    it('merges legacy progressReports doc with monthly shards, shards cleanly on write, and preserves score history on student ID change', async () => {
        // Seed legacy un-sharded doc (as exists before Mức 1 deploy)
        fakeDbState.docs.set('center_test_atomic/progressReports', {
            data: [
                { id: 'PR-OLD-1', classId: 'L1', studentId: 'HS079', date: '2026-10-15', score: 8.5, comments: 'Tốt', createdBy: 'GV1' },
                { id: 'PR-OLD-2', classId: 'L1', studentId: 'HS017', date: '2026-11-10', score: 9.0, comments: 'Xuất sắc', createdBy: 'GV1' },
            ],
        });
        invalidateCenterCache('test_atomic');

        // 1. Initial read merges legacy doc cleanly
        const loadedBefore = await getSplitData('test_atomic', true);
        expect(loadedBefore.progressReports).toHaveLength(2);

        // 2. Adding bulk reports for 2026-12 shards BOTH legacy and new reports without loss
        const afterAdd = await executeOperationInternal(
            {
                op: 'addBulkProgressReports',
                payload: {
                    records: [
                        { classId: 'L1', studentId: 'HS079', date: '2026-12-01', score: 9.5, comments: 'Tiến bộ', createdBy: 'GV1', examName: 'Giữa kỳ' },
                    ],
                },
            },
            'test_atomic'
        );
        expect(afterAdd.progressReports).toHaveLength(3);
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_10').data).toHaveLength(1);
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_11').data).toHaveLength(1);
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_12').data).toHaveLength(1);
        expect(fakeDbState.docs.get('center_test_atomic/progressReports').data).toEqual([]);

        // 3. Updating student ID updates across ALL monthly shards
        await executeOperationInternal(
            {
                op: 'updateStudent',
                payload: {
                    originalId: 'HS079',
                    updatedStudent: { id: 'HS079_NEW', name: 'Nhi', balance: -450000, status: 'ACTIVE' },
                    classIds: [],
                },
            },
            'test_atomic'
        );
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_10').data[0].studentId).toBe('HS079_NEW');
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_12').data[0].studentId).toBe('HS079_NEW');

        // 4. Deleting report removes empty monthly shard doc cleanly
        await executeOperationInternal(
            { op: 'deleteProgressReport', payload: { reportId: 'PR-OLD-1' } },
            'test_atomic'
        );
        expect(fakeDbState.docs.has('center_test_atomic/progressReports_2026_10')).toBe(false);
        expect(fakeDbState.docs.get('center_test_atomic/progressReports_2026_12').data).toHaveLength(1);
    });

    it('caps auto webhook announcements at 150 inside addAnnouncementAtomic while keeping manual announcements intact', async () => {
        const existing: any[] = [];
        for (let i = 0; i < 150; i++) {
            existing.push({ id: `WH-${i}`, title: `Pay ${i}`, content: 'ok', createdAt: '2026-11-30T10:00:00', createdBy: 'Hệ thống Webhook' });
        }
        existing.push({ id: 'MANUAL-KEEP', title: 'Nghỉ lễ', content: 'Thông báo quan trọng', createdAt: '2026-10-01T08:00:00', createdBy: 'Admin' });
        fakeDbState.docs.set('center_test_atomic/announcements', { data: existing });

        await addAnnouncementAtomic(
            { title: 'New Webhook', content: '400k', targetAudience: 'MANAGEMENT', createdAt: '2026-12-01T12:00:00', createdBy: 'Hệ thống Webhook' },
            'test_atomic'
        );

        const stored = fakeDbState.docs.get('center_test_atomic/announcements').data;
        expect(stored.filter((a: any) => a.createdBy === 'Hệ thống Webhook')).toHaveLength(150);
        expect(stored.some((a: any) => a.id === 'MANUAL-KEEP')).toBe(true);
        expect(stored[0].title).toBe('New Webhook');
    });
});
