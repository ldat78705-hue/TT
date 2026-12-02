import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockState = vi.hoisted(() => ({
    docs: new Map<string, any>(),
    tokenPayload: null as any,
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
    verifyToken: vi.fn(async () => mockState.tokenPayload),
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({})),
    doc: vi.fn((_db: any, col: string, id: string) => ({ path: `${col}/${id}` })),
    collection: vi.fn((_db: any, col: string) => ({ path: col })),
    query: vi.fn((colRef: any) => colRef),
    where: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    getDocs: vi.fn(async () => ({ docs: [] })),
    setDoc: vi.fn(async (ref: any, val: any) => {
        mockState.docs.set(ref.path, val);
    }),
    getDoc: vi.fn(async (ref: any) => {
        const v = mockState.docs.get(ref.path);
        return { exists: () => v !== undefined, data: () => v };
    }),
    deleteDoc: vi.fn(async (ref: any) => {
        mockState.docs.delete(ref.path);
    }),
}));

import debtImageHandler from '../debt-image.js';
import { UserRole } from '../../types.js';

function createMockRes() {
    const res: any = {
        statusCode: 200,
        headers: {} as Record<string, any>,
        body: null as any,
        setHeader(k: string, v: any) { this.headers[k] = v; },
        status(code: number) { this.statusCode = code; return this; },
        json(data: any) { this.body = data; return this; },
        end(data?: any) { this.body = data ?? null; return this; },
    };
    return res;
}

describe('/api/debt-image security, JPEG/PNG compatibility, and limits', () => {
    beforeEach(() => {
        mockState.docs.clear();
        mockState.tokenPayload = null;
    });

    it('rejects unauthenticated POST and DELETE with 401', async () => {
        const postRes = createMockRes();
        await debtImageHandler({ method: 'POST', headers: {}, body: { imageId: 'inv_HS001_123', imageBase64: 'aGVsbG8=' } }, postRes);
        expect(postRes.statusCode).toBe(401);

        const delRes = createMockRes();
        await debtImageHandler({ method: 'DELETE', headers: {}, body: { imageId: 'inv_HS001_123' } }, delRes);
        expect(delRes.statusCode).toBe(401);
    });

    it('rejects TEACHER or PARENT role on POST with 403', async () => {
        mockState.tokenPayload = { userId: 'GV01', role: UserRole.TEACHER };
        const res = createMockRes();
        await debtImageHandler({
            method: 'POST',
            headers: { authorization: 'Bearer valid-teacher-jwt', host: 'tt.thaydat.edu.vn' },
            body: { imageId: 'inv_HS001_123', imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' },
        }, res);
        expect(res.statusCode).toBe(403);
    });

    it('accepts ADMIN JPEG upload, serves JPEG Content-Type publicly via GET for SLL, and supports legacy PNG', async () => {
        mockState.tokenPayload = { userId: 'ADMIN', role: UserRole.ADMIN };
        const jpegSample = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

        const postRes = createMockRes();
        await debtImageHandler({
            method: 'POST',
            headers: { authorization: 'Bearer admin-jwt', host: 'tt.thaydat.edu.vn' },
            body: { imageId: 'inv_HS079_999', imageBase64: `data:image/jpeg;base64,${jpegSample}` },
        }, postRes);
        expect(postRes.statusCode).toBe(200);
        expect(postRes.body.imageUrl).toBe('https://tt.thaydat.edu.vn/api/debt-image?id=inv_HS079_999');

        // SLL downloads image without JWT
        mockState.tokenPayload = null;
        const getJpgRes = createMockRes();
        await debtImageHandler({ method: 'GET', headers: {}, query: { id: 'inv_HS079_999' } }, getJpgRes);
        expect(getJpgRes.statusCode).toBe(200);
        expect(getJpgRes.headers['Content-Type']).toBe('image/jpeg');

        // Legacy PNG doc without mimeType field still serves image/png
        const pngSample = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString('base64');
        mockState.docs.set('_debt_images_temp/legacy_png_1', { data: pngSample, createdAt: Date.now() });
        const getPngRes = createMockRes();
        await debtImageHandler({ method: 'GET', headers: {}, query: { id: 'legacy_png_1' } }, getPngRes);
        expect(getPngRes.statusCode).toBe(200);
        expect(getPngRes.headers['Content-Type']).toBe('image/png');
    });

    it('rejects oversized >900KB payload with 413 and invalid imageId with 400', async () => {
        mockState.tokenPayload = { userId: 'ADMIN', role: UserRole.ACCOUNTANT };

        const badIdRes = createMockRes();
        await debtImageHandler({
            method: 'POST',
            headers: { authorization: 'Bearer acc-jwt' },
            body: { imageId: '../bad/id', imageBase64: 'data:image/jpeg;base64,/9j/4AAQ' },
        }, badIdRes);
        expect(badIdRes.statusCode).toBe(400);

        const oversizedBuf = Buffer.alloc(950 * 1024, 0xff).toString('base64');
        const bigRes = createMockRes();
        await debtImageHandler({
            method: 'POST',
            headers: { authorization: 'Bearer acc-jwt' },
            body: { imageId: 'inv_HS001_big', imageBase64: `data:image/jpeg;base64,${oversizedBuf}` },
        }, bigRes);
        expect(bigRes.statusCode).toBe(413);
    });
});
