import { describe, it, expect, vi, beforeEach } from 'vitest';

const zaloMockState = vi.hoisted(() => ({
    docs: new Map<string, any>(),
}));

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

vi.mock('../data.js', () => ({
    getSplitData: vi.fn(),
    executeOperationInternal: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({})),
    doc: vi.fn((_db: any, col: string, id: string) => ({ path: `${col}/${id}` })),
    getDoc: vi.fn(async (ref: any) => {
        const val = zaloMockState.docs.get(ref.path);
        return { exists: () => val !== undefined, data: () => val };
    }),
    updateDoc: vi.fn(),
    setDoc: vi.fn(),
    runTransaction: vi.fn(),
    getDocFromServer: vi.fn(),
    increment: vi.fn(),
    deleteField: vi.fn(),
}));

import { loadProgressReportsForScores } from '../zalo.js';

describe('loadProgressReportsForScores (legacy + sharded scores)', () => {
    beforeEach(() => {
        zaloMockState.docs.clear();
    });

    it('merges legacy progressReports doc and monthly shards across prior months without duplicates', async () => {
        const col = 'center_demo';
        zaloMockState.docs.set(`${col}/progressReports`, {
            data: [
                { id: 'PR-LEGACY', classId: 'L1', studentId: 'HS01', date: '2026-08-20', score: 7.5 },
                { id: 'PR-CURR', classId: 'L1', studentId: 'HS01', date: '2026-12-01', score: 9.0 },
            ],
        });
        zaloMockState.docs.set(`${col}/progressReports_2026_12`, {
            data: [
                { id: 'PR-CURR', classId: 'L1', studentId: 'HS01', date: '2026-12-01', score: 9.0 },
                { id: 'PR-NEW-2', classId: 'L1', studentId: 'HS02', date: '2026-12-01', score: 8.0 },
            ],
        });
        zaloMockState.docs.set(`${col}/progressReports_2026_09`, {
            data: [
                { id: 'PR-PREV', classId: 'L1', studentId: 'HS01', date: '2026-09-10', score: 8.0 },
            ],
        });
        // Outside 11-month window should still be ignored when querying 2026-12 with 11 months back
        zaloMockState.docs.set(`${col}/progressReports_2025_01`, {
            data: [
                { id: 'PR-TOO-OLD', classId: 'L1', studentId: 'HS01', date: '2025-01-10', score: 6.0 },
            ],
        });

        const merged = await loadProgressReportsForScores(col, '2026-12', 11);
        const ids = merged.map(r => r.id).sort();
        expect(ids).toEqual(['PR-CURR', 'PR-LEGACY', 'PR-NEW-2', 'PR-PREV']);
    });

    it('loads only legacy + target month when priorMonthsCount = 0 (group summary)', async () => {
        const col = 'center_demo';
        zaloMockState.docs.set(`${col}/progressReports`, {
            data: [{ id: 'PR-1', classId: 'L1', studentId: 'HS01', date: '2026-11-15', score: 8.5 }],
        });
        zaloMockState.docs.set(`${col}/progressReports_2026_12`, {
            data: [{ id: 'PR-2', classId: 'L1', studentId: 'HS01', date: '2026-12-01', score: 9.5 }],
        });
        zaloMockState.docs.set(`${col}/progressReports_2026_11`, {
            data: [{ id: 'PR-3', classId: 'L1', studentId: 'HS02', date: '2026-11-20', score: 7.0 }],
        });

        const merged = await loadProgressReportsForScores(col, '2026-12', 0);
        expect(merged.map(r => r.id).sort()).toEqual(['PR-1', 'PR-2']);
    });
});
