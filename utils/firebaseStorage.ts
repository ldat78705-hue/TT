/**
 * Debt Image Upload utility
 * Uploads debt notice images via /api/debt-image endpoint
 * Images are stored temporarily in Firestore and served as public URLs
 */

const SESSION_STORAGE_KEY = 'educenter_user_session';

function getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
        const sessionStr = localStorage.getItem(SESSION_STORAGE_KEY);
        if (sessionStr) {
            const session = JSON.parse(sessionStr);
            if (session?.token) {
                headers['Authorization'] = `Bearer ${session.token}`;
            }
        }
    } catch {
        // Ignore storage read errors
    }
    return headers;
}

/**
 * Renders the HTML canvas onto an opaque white background and encodes compact JPEG
 * so transparent borders/QR backgrounds never render black while cutting payload size 3-5x.
 */
export function canvasToOptimizedDataUrl(canvas: HTMLCanvasElement, quality = 0.85): string {
    try {
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = canvas.width;
        tempCanvas.height = canvas.height;
        const ctx = tempCanvas.getContext('2d');
        if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
            ctx.drawImage(canvas, 0, 0);
            const jpeg = tempCanvas.toDataURL('image/jpeg', quality);
            if (jpeg.length > 700_000 && quality > 0.72) {
                return tempCanvas.toDataURL('image/jpeg', 0.72);
            }
            return jpeg;
        }
    } catch {
        // Fall back to PNG below if canvas manipulation fails
    }
    return canvas.toDataURL('image/png');
}

/**
 * Upload a canvas as optimized JPEG via API and return public URL
 */
export async function uploadDebtNoticeImage(
    canvas: HTMLCanvasElement, 
    centerId: string, 
    studentId: string
): Promise<{ imageUrl: string; imageId: string }> {
    const base64 = canvasToOptimizedDataUrl(canvas);
    const safeCenter = String(centerId || 'img').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeStudent = String(studentId || 'student').replace(/[^a-zA-Z0-9_-]/g, '_');

    const imageId = `${safeCenter}_${safeStudent}_${Date.now()}`;

    const response = await fetch('/api/debt-image', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ imageBase64: base64, imageId }),
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Upload failed' }));
        throw new Error(err.error || 'Upload ảnh thất bại');
    }

    const result = await response.json();

    if (!result.success || !result.imageUrl) {
        throw new Error('Không nhận được URL ảnh');
    }

    return { imageUrl: result.imageUrl, imageId: result.imageId };
}

/**
 * Delete a previously uploaded image
 */
export async function deleteDebtNoticeImage(imageId: string): Promise<void> {
    try {
        await fetch('/api/debt-image', {
            method: 'DELETE',
            headers: getAuthHeaders(),
            body: JSON.stringify({ imageId }),
        });
    } catch {
        // Silent cleanup
    }
}
