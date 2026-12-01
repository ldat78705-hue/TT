/**
 * Debt Image API — /api/debt-image
 * 
 * POST: Upload base64 image, store in Firestore, return public URL
 * GET:  Serve stored image as PNG (for SLL to download)
 * DELETE: Remove image after sending
 * 
 * Images are stored temporarily in Firestore and cleaned up after sending.
 * Auto-expiry: Images older than 30 minutes are automatically deleted.
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc, deleteDoc, collection, query, where, getDocs, limit } from 'firebase/firestore';
import { verifyToken } from './_lib/jwt.js';
import { authenticateServer } from './_lib/serverAuth.js';
import { UserRole } from '../types.js';
import fs from 'fs';
import path from 'path';

let firebaseConfig: any;
try {
    firebaseConfig = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8'));
} catch (e) {
    console.error("Could not load firebase config for debt-image endpoint.");
}

const fbApp = !getApps().length ? initializeApp(firebaseConfig) : getApp();
const db = getFirestore(fbApp, firebaseConfig?.firestoreDatabaseId);

const COLLECTION = '_debt_images_temp';
const MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes — auto-delete threshold
const MAX_IMAGE_BYTES = 900 * 1024; // Stay safely under Firestore 1 MiB doc limit
const ALLOWED_UPLOAD_ROLES = new Set<string>([UserRole.ADMIN, UserRole.MANAGER, UserRole.ACCOUNTANT]);
const VALID_IMAGE_ID_RE = /^[a-zA-Z0-9_-]{3,140}$/;

function detectImageMimeType(buf: Buffer, fallbackMime?: string): string {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return 'image/png';
    }
    return fallbackMime || 'image/png';
}

async function authorizeUploadRequest(req: any): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const authHeader = req.headers?.authorization || req.headers?.['authorization'];
    if (!authHeader || !String(authHeader).startsWith('Bearer ')) {
        return { ok: false, status: 401, error: 'Unauthorized: Missing token' };
    }
    const token = String(authHeader).slice(7).trim();
    const payload = await verifyToken(token);
    if (!payload) {
        return { ok: false, status: 401, error: 'Unauthorized: Invalid token' };
    }
    const role = String((payload as any).role || '');
    if (!ALLOWED_UPLOAD_ROLES.has(role)) {
        return { ok: false, status: 403, error: 'Forbidden: Insufficient permissions' };
    }
    return { ok: true };
}

export default async function handler(req: any, res: any) {
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        await authenticateServer();

        let body = req.body || {};
        if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch { body = {}; }
        }

        if (req.method === 'POST') {
            const authCheck = await authorizeUploadRequest(req);
            if (!authCheck.ok) {
                return res.status(authCheck.status).json({ success: false, error: authCheck.error });
            }

            // Upload image
            const { imageBase64, imageId } = body;
            if (!imageBase64 || !imageId) {
                return res.status(400).json({ success: false, error: 'Missing imageBase64 or imageId' });
            }
            if (!VALID_IMAGE_ID_RE.test(String(imageId))) {
                return res.status(400).json({ success: false, error: 'Invalid imageId' });
            }

            const rawInput = String(imageBase64);
            const mimeMatch = rawInput.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/i);
            const declaredMime = mimeMatch ? mimeMatch[1].toLowerCase() : undefined;
            const base64Data = rawInput.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/i, '');
            const decodedBuf = Buffer.from(base64Data, 'base64');
            if (!decodedBuf.length || decodedBuf.length > MAX_IMAGE_BYTES) {
                return res.status(413).json({ success: false, error: 'Image size exceeds safe storage limit' });
            }
            const mimeType = detectImageMimeType(decodedBuf, declaredMime);

            await setDoc(doc(db, COLLECTION, String(imageId)), {
                data: base64Data,
                mimeType,
                createdAt: Date.now(),
            });

            // Build public URL for this image (kept unauthenticated for SLL worker download)
            const host = req.headers.host || 'ttonline-five.vercel.app';
            const protocol = host.includes('localhost') ? 'http' : 'https';
            const imageUrl = `${protocol}://${host}/api/debt-image?id=${imageId}`;

            // Background cleanup: delete up to 100 orphaned images older than 30 min
            cleanupOldImages().catch(() => {});

            return res.status(200).json({ success: true, imageUrl, imageId });
        }

        if (req.method === 'GET') {
            // Serve image (public by unguessable imageId for SLL image delivery)
            const imageId = req.query?.id || (typeof req.url === 'string' ? new URL(req.url, 'http://localhost').searchParams.get('id') : null);
            if (!imageId || !VALID_IMAGE_ID_RE.test(String(imageId))) {
                return res.status(400).json({ error: 'Invalid or missing id parameter' });
            }

            const docRef = doc(db, COLLECTION, String(imageId));
            const docSnap = await getDoc(docRef);
            if (!docSnap.exists()) {
                return res.status(404).json({ error: 'Image not found or expired' });
            }

            const docData = docSnap.data();
            const buffer = Buffer.from(docData.data, 'base64');
            const mimeType = detectImageMimeType(buffer, docData.mimeType);

            res.setHeader('Content-Type', mimeType);
            res.setHeader('Content-Length', buffer.length);
            res.setHeader('Cache-Control', 'public, max-age=300'); // 5 min cache

            // Auto-delete image after serving if it's older than 10 minutes
            const age = Date.now() - (docData.createdAt || 0);
            if (age > 10 * 60 * 1000) {
                deleteDoc(docRef).catch(() => {});
            }

            return res.status(200).end(buffer);
        }

        if (req.method === 'DELETE') {
            const authCheck = await authorizeUploadRequest(req);
            if (!authCheck.ok) {
                return res.status(authCheck.status).json({ success: false, error: authCheck.error });
            }

            // Cleanup
            const { imageId } = body;
            if (imageId && VALID_IMAGE_ID_RE.test(String(imageId))) {
                await deleteDoc(doc(db, COLLECTION, String(imageId)));
            }
            return res.status(200).json({ success: true });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error: any) {
        console.error('Debt image API error:', error);
        return res.status(500).json({ error: error.message || 'Server error' });
    }
}

/**
 * Cleanup orphaned images older than MAX_AGE_MS (bounded batch to limit Firestore reads).
 */
async function cleanupOldImages() {
    try {
        const cutoff = Date.now() - MAX_AGE_MS;
        const colRef = collection(db, COLLECTION);
        const q = query(colRef, where('createdAt', '<', cutoff), limit(100));
        const snapshot = await getDocs(q);
        const deletePromises = snapshot.docs.map(d => deleteDoc(d.ref));
        await Promise.all(deletePromises);
        if (deletePromises.length > 0) {
            console.log(`[debt-image] Cleaned up ${deletePromises.length} orphaned images.`);
        }
    } catch (e) {
        // Silent — cleanup is best-effort
    }
}
