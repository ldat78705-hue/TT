import {
    executeWebhookPaymentAtomic,
    addAnnouncementAtomic,
    getSplitData,
    getFirestoreDb,
    getCollectionNameFromCenterId,
} from './data.js';
import { getVietnamTime } from '../utils/date.js';
import { authenticateServer } from './_lib/serverAuth.js';
import { doc, getDoc, setDoc, runTransaction } from 'firebase/firestore';
import {
    parseWebhookPayload,
    extractStudentIdFromContent,
    buildWebhookDedupInfo,
    findDuplicateInHistory,
    formatWebhookGroupPaymentMessage,
} from './_lib/webhookUtils.js';

// === Lớp 1: In-memory Confirmed Dedup Cache ===
// Chỉ lưu các hash ĐÃ ĐƯỢC XÁC NHẬN ghi thành công hoặc đã tồn tại trong DB.
// Việc ghi song song cùng mili-giây được kiểm soát nguyên tử tại Firestore transaction (Lớp 3).
const confirmedTransactions = new Map<string, number>(); // key -> timestamp(ms)
const MEM_DEDUP_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ trên RAM (DB/Firestore kiểm tra vĩnh viễn)
const MAX_MEM_DEDUP_SIZE = 2000;

function cleanupConfirmedCache() {
    const now = Date.now();
    for (const [k, time] of confirmedTransactions) {
        if (now - time > MEM_DEDUP_TTL_MS) {
            confirmedTransactions.delete(k);
        }
    }
    while (confirmedTransactions.size > MAX_MEM_DEDUP_SIZE) {
        const oldestKey = confirmedTransactions.keys().next().value;
        if (!oldestKey) break;
        confirmedTransactions.delete(oldestKey);
    }
}

function isConfirmedInMemory(rawHash: string, bankTxnHash: string | null): boolean {
    cleanupConfirmedCache();
    if (confirmedTransactions.has(rawHash)) return true;
    if (bankTxnHash && confirmedTransactions.has(bankTxnHash)) return true;
    return false;
}

function markConfirmedInMemory(rawHash: string, bankTxnHash: string | null) {
    cleanupConfirmedCache();
    const now = Date.now();
    confirmedTransactions.set(rawHash, now);
    if (bankTxnHash) {
        confirmedTransactions.set(bankTxnHash, now);
    }
}

// === Webhook Event Logger ===
// Ghi trực tiếp vào Firestore document riêng ('webhookLogs') qua runTransaction.
const MAX_WEBHOOK_LOGS = 200;

async function readWebhookLogs(centerId: string): Promise<any[]> {
    try {
        const db = getFirestoreDb();
        const colName = getCollectionNameFromCenterId(centerId);
        const snap = await getDoc(doc(db, colName, 'webhookLogs'));
        return snap.exists() ? (snap.data()?.data || []) : [];
    } catch (e) {
        console.warn('[WebhookLog] Failed to read:', e);
        return [];
    }
}

async function logWebhookEvent(
    centerId: string,
    status: 'success' | 'skipped' | 'error' | 'duplicate' | 'blocked',
    details: string,
    extra?: {
        studentId?: string;
        amount?: number;
        rawPreview?: string;
        rawHash?: string;
        externalTxnId?: string;
        transactionId?: string;
    }
) {
    try {
        const db = getFirestoreDb();
        const colName = getCollectionNameFromCenterId(centerId);
        const docRef = doc(db, colName, 'webhookLogs');

        const entry: Record<string, any> = {
            id: `WHL-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            status,
            details: `[${status.toUpperCase()}] ${details}${extra?.amount ? ` | Số tiền: ${extra.amount.toLocaleString('vi-VN')}đ` : ''}${extra?.rawPreview ? ` | SMS: ${extra.rawPreview}` : ''}`,
            studentId: extra?.studentId || '—',
            amount: extra?.amount || 0,
            timestamp: new Date().toISOString(),
        };
        if (extra?.rawHash) entry.rawHash = extra.rawHash;
        if (extra?.externalTxnId) entry.externalTxnId = extra.externalTxnId;
        if (extra?.transactionId) entry.transactionId = extra.transactionId;

        await runTransaction(db, async (transaction) => {
            const snap = await transaction.get(docRef);
            let logs: any[] = [];
            if (snap.exists()) {
                logs = snap.data()?.data || [];
            }
            logs.unshift(entry);
            if (logs.length > MAX_WEBHOOK_LOGS) logs = logs.slice(0, MAX_WEBHOOK_LOGS);
            transaction.set(docRef, { data: logs });
        });
    } catch (e) {
        console.error('[WebhookLog] Failed to write:', e);
    }
}

export default async function webhookHandler(req: any, res: any) {
    // GET /api/webhook?action=logs → trả về webhook logs
    if (req.method === 'GET') {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const action = url.searchParams.get('action');
        if (action === 'logs') {
            try {
                const { verifyToken } = await import('./_lib/jwt.js');
                const token = req.headers.authorization?.replace('Bearer ', '') ||
                    req.headers.cookie?.split(';').find((c: string) => c.trim().startsWith('authToken='))?.split('=')[1];
                if (!token) return res.status(401).json({ success: false, error: 'Unauthorized' });

                let auth: any;
                try { auth = await verifyToken(token); } catch { return res.status(401).json({ success: false, error: 'Invalid token' }); }
                if (!auth) return res.status(401).json({ success: false, error: 'Unauthorized' });

                const role = auth.role;
                if (role !== 'ADMIN' && role !== 'MANAGER' && role !== 'ACCOUNTANT') {
                    return res.status(403).json({ success: false, error: 'Forbidden' });
                }

                await authenticateServer();
                const centerId = auth.centerId || '_legacy';
                const logs = await readWebhookLogs(centerId);
                return res.status(200).json({ success: true, logs });
            } catch (e) {
                console.error('Error fetching webhook logs:', e);
                return res.status(500).json({ success: false, error: 'Internal Server Error' });
            }
        }
        return res.status(405).json({ message: 'Method Not Allowed' });
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ message: 'Method Not Allowed' });
    }

    try {
        const payload = req.body || {};

        // Multi-tenant: extract centerId from query param
        const url = new URL(req.url, `http://${req.headers.host}`);
        const centerId = url.searchParams.get('center') || '_legacy';

        // Read settings from database (cache first)
        let currentData = await getSplitData(centerId);
        let usedFreshRead = false;
        const settings = currentData.settings || {};

        if (settings.webhookEnabled === false) {
            return res.status(200).json({ success: false, message: 'Webhook is disabled in settings.' });
        }

        if (settings.webhookSecretKey) {
            const providedSecret = url.searchParams.get('secret') || req.headers['x-webhook-secret'];
            if (providedSecret !== settings.webhookSecretKey) {
                return res.status(403).json({ success: false, message: 'Invalid webhook secret key.' });
            }
        }

        const studentIdPrefix = (settings.webhookStudentIdPrefix || 'HS').toUpperCase();
        const bankKeyword = settings.webhookBankKeyword || 'MBBank';
        const autoDescription = settings.webhookAutoDescription || 'Thanh toán HP tự động';

        const parsed = parseWebhookPayload(payload);
        const { amount, content, rawText, isDebitTransaction } = parsed;
        const rawPreview = (rawText ? rawText : JSON.stringify(payload)).substring(0, 500);

        if (isDebitTransaction) {
            await logWebhookEvent(centerId, 'skipped', 'Giao dịch tiền RA (debit)', { amount, rawPreview });
            return res.status(200).json({ success: true, message: 'Giao dịch tiền RA (debit), bỏ qua.' });
        }

        if (!amount || amount <= 0 || !content) {
            await logWebhookEvent(centerId, 'skipped', 'Không trích xuất được số tiền hoặc nội dung', { rawPreview });
            return res.status(200).json({ success: true, message: 'No amount or valid content extracted, ignoring.' });
        }

        const maxAmount = settings.webhookMaxAmount || 50_000_000;
        if (amount > maxAmount) {
            console.warn(`[Webhook] BLOCKED: Amount ${amount.toLocaleString('vi-VN')}đ exceeds max ${maxAmount.toLocaleString('vi-VN')}đ`);
            await logWebhookEvent(centerId, 'blocked', `Số tiền vượt giới hạn ${maxAmount.toLocaleString('vi-VN')}đ`, { amount, rawPreview });
            return res.status(200).json({
                success: false,
                message: `Số tiền ${amount.toLocaleString('vi-VN')}đ vượt giới hạn ${maxAmount.toLocaleString('vi-VN')}đ. Vui lòng ghi nhận thủ công.`
            });
        }

        const studentId = extractStudentIdFromContent(content, studentIdPrefix);
        if (!studentId) {
            await logWebhookEvent(centerId, 'skipped', `Không tìm thấy mã ${studentIdPrefix} trong nội dung`, { amount, rawPreview });
            return res.status(200).json({ success: true, message: `No valid student ID matched (prefix: ${studentIdPrefix}) in content: ${content}` });
        }

        // Verify student exists — refresh cache once if not found in case student was just created
        let studentExists = currentData.students.some((s: any) => s.id === studentId);
        if (!studentExists) {
            currentData = await getSplitData(centerId, true);
            usedFreshRead = true;
            studentExists = currentData.students.some((s: any) => s.id === studentId);
        }

        if (!studentExists) {
            await logWebhookEvent(centerId, 'error', `Mã ${studentId} không tồn tại trong hệ thống`, { studentId, amount, rawPreview });
            return res.status(200).json({ success: false, message: `Học viên mang mã ${studentId} không tồn tại trong hệ thống. Đã bỏ qua.` });
        }

        // === Đối chiếu chống trùng lặp 100% nội dung (bất kể thời gian) ===
        const dedupInfo = buildWebhookDedupInfo(centerId, rawText, payload, studentId, amount);

        // Lớp 1: Chặn nhanh trong RAM nếu đã xác nhận ghi nhận trước đó trên cùng instance
        if (isConfirmedInMemory(dedupInfo.rawHash, dedupInfo.bankTxnHash)) {
            await logWebhookEvent(centerId, 'duplicate', 'Trùng 100% nội dung giao dịch (in-memory)', {
                studentId,
                amount,
                rawPreview,
                rawHash: dedupInfo.rawHash,
                externalTxnId: dedupInfo.externalTxnId || undefined,
            });
            return res.status(200).json({
                success: true,
                duplicate: true,
                message: `Giao dịch trùng lặp cho ${studentId}, ${amount.toLocaleString('vi-VN')}đ đã được xử lý trước đó. Bỏ qua.`
            });
        }

        // Lớp 2: Đọc dữ liệu DB mới nhất + nhật ký webhook để đối chiếu toàn bộ lịch sử (không giới hạn thời gian)
        const [freshData, existingWebhookLogs] = await Promise.all([
            usedFreshRead ? Promise.resolve(currentData) : getSplitData(centerId, true),
            readWebhookLogs(centerId),
        ]);

        const historyDup = findDuplicateInHistory({
            transactions: freshData.transactions || [],
            webhookLogs: existingWebhookLogs,
            rawHash: dedupInfo.rawHash,
            externalTxnId: dedupInfo.externalTxnId,
            rawText,
            studentId,
            amount,
        });

        if (historyDup.isDuplicate) {
            markConfirmedInMemory(dedupInfo.rawHash, dedupInfo.bankTxnHash);

            // Backfill dedup subcollection marker for faster lookup on subsequent retries
            try {
                const db = getFirestoreDb();
                const colName = getCollectionNameFromCenterId(centerId);
                await setDoc(doc(db, colName, 'webhookLogs', 'dedup', dedupInfo.rawHash), {
                    status: 'completed',
                    studentId,
                    amount,
                    rawHash: dedupInfo.rawHash,
                    externalTxnId: dedupInfo.externalTxnId || null,
                    rawPreview,
                    transactionId: historyDup.matchedTransactionId || null,
                    processedAt: getVietnamTime(),
                    timestamp: Date.now(),
                    backfilledFrom: historyDup.source || 'history',
                });
            } catch (_) { /* best effort */ }

            await logWebhookEvent(centerId, 'duplicate', historyDup.reason || 'Trùng 100% nội dung giao dịch (DB)', {
                studentId,
                amount,
                rawPreview,
                rawHash: dedupInfo.rawHash,
                externalTxnId: dedupInfo.externalTxnId || undefined,
            });
            return res.status(200).json({
                success: true,
                duplicate: true,
                message: `Giao dịch ${studentId} ${amount.toLocaleString('vi-VN')}đ đã được ghi nhận trước đó. Bỏ qua.`
            });
        }

        // Lớp 3: Ghi giao dịch + cập nhật số dư + tính lại hóa đơn + khóa dedup vĩnh viễn trong 1 Firestore transaction
        const descriptionPreview = `${bankKeyword}: ${autoDescription} - ${content.substring(0, 120)}`;
        const studentInvoiceMonths: string[] = Array.from(new Set(
            (freshData.invoices || [])
                .filter((inv: any) => inv.studentId === studentId && inv.status !== 'CANCELLED')
                .map((inv: any) => String(inv.month || ''))
        ));

        try {
            const txDate = getVietnamTime();
            const atomicResult = await executeWebhookPaymentAtomic(
                {
                    studentId,
                    amount,
                    date: txDate,
                    description: descriptionPreview,
                    paymentMethod: 'transfer',
                    rawHash: dedupInfo.rawHash,
                    bankTxnHash: dedupInfo.bankTxnHash,
                    externalTxnId: dedupInfo.externalTxnId,
                    rawPreview,
                    studentInvoiceMonths,
                },
                centerId
            );

            if (atomicResult.status === 'duplicate') {
                markConfirmedInMemory(dedupInfo.rawHash, dedupInfo.bankTxnHash);
                await logWebhookEvent(centerId, 'duplicate', atomicResult.reason, {
                    studentId,
                    amount,
                    rawPreview,
                    rawHash: dedupInfo.rawHash,
                    externalTxnId: dedupInfo.externalTxnId || undefined,
                });
                return res.status(200).json({
                    success: true,
                    duplicate: true,
                    message: `Giao dịch ${studentId} ${amount.toLocaleString('vi-VN')}đ đã được xử lý trước đó. Bỏ qua.`
                });
            }

            if (atomicResult.status === 'student_not_found') {
                await logWebhookEvent(centerId, 'error', `Mã ${studentId} không tồn tại trong hệ thống`, { studentId, amount, rawPreview });
                return res.status(200).json({ success: false, message: `Học viên mang mã ${studentId} không tồn tại trong hệ thống. Đã bỏ qua.` });
            }

            // Giao dịch đã được ghi thành công → đánh dấu RAM cache
            markConfirmedInMemory(dedupInfo.rawHash, dedupInfo.bankTxnHash);

            const studentObj = freshData.students.find((s: any) => s.id === studentId);
            const studentName = atomicResult.studentName || studentObj?.name || studentId;

            await logWebhookEvent(
                centerId,
                'success',
                `Ghi nhận ${amount.toLocaleString('vi-VN')}đ cho HS ${studentId} — ${studentName}`,
                {
                    studentId,
                    amount,
                    rawPreview,
                    rawHash: dedupInfo.rawHash,
                    externalTxnId: dedupInfo.externalTxnId || undefined,
                    transactionId: atomicResult.transactionId,
                }
            );

            // Tạo thông báo cho Admin/Manager/Kế toán (atomic trên announcements, không block kết quả chính)
            try {
                await addAnnouncementAtomic(
                    {
                        title: `💰 Nhận thanh toán ${amount.toLocaleString('vi-VN')}đ`,
                        content: `Học viên ${studentName} (${studentId}) đã thanh toán ${amount.toLocaleString('vi-VN')}đ qua ${bankKeyword}.\n\nNội dung CK: ${content.substring(0, 80)}`,
                        targetAudience: 'MANAGEMENT',
                        createdAt: getVietnamTime(),
                        createdBy: 'Hệ thống Webhook',
                    },
                    centerId
                );
            } catch { /* silent */ }

            // Gửi xác nhận thanh toán qua Zalo (PHHS + Nhóm Zalo chốt học phí)
            let zaloConfirmStatus = 'not_attempted';
            let zaloConfirmError = '';
            let zaloGroupConfirmStatus = 'not_attempted';
            let zaloGroupConfirmError = '';
            try {
                const { getValidAccessToken, processTemplate, sendZaloMessage, isSLLChannel, getSLLConfig, sendViaSLL, sendGroupViaSLL, saveMessageLog, normalizePhone } = await import('./zalo.js');
                // Ưu tiên settings từ freshData (vừa đọc mới từ DB) để tránh lệch RAM cache giữa 2 serverless instance
                const activeSettings = freshData.settings || settings;
                const studentClasses = (freshData.classes || []).filter((c: any) => (c.studentIds || []).includes(studentId));
                const className = studentClasses.map((c: any) => c.name).join(', ');
                const msgLogColName = getCollectionNameFromCenterId(centerId);
                const parentPhone = studentObj?.parentPhone || studentObj?.phone || '';
                const pendingMessageLogs: any[] = [];
                let attemptedSllToParent = false;

                // Phần 1: Gửi xác nhận cho PHHS (cô lập lỗi để không chặn gửi nhóm)
                try {
                    const template = activeSettings.messageTemplates?.paymentConfirm ||
                        'Anh/Chị phụ huynh con {studentName} thân mến,\n{centerName} xác nhận đã nhận học phí {amount} của con {studentName}.\nCảm ơn Anh/Chị đã đóng học phí đúng hạn!\nChúc con học tập tốt ạ.';
                    const message = processTemplate(template, {
                        parentName: studentObj?.parentName || 'Phụ huynh',
                        studentName: studentName,
                        amount: `${amount.toLocaleString('vi-VN')}đ`,
                        centerName: activeSettings.name || 'Trung tâm',
                    });

                    if (isSLLChannel(activeSettings)) {
                        if (parentPhone) {
                            const sll = getSLLConfig(activeSettings);
                            if (sll.apiKey && sll.accountId) {
                                attemptedSllToParent = true;
                                const phone = normalizePhone(parentPhone);
                                const result = await sendViaSLL(sll.baseUrl, sll.apiKey, sll.accountId, phone, message);
                                zaloConfirmStatus = result.ok ? 'sent' : 'failed';
                                zaloConfirmError = result.ok ? '' : (result.error || 'Lỗi SLL');
                                pendingMessageLogs.push({
                                    id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
                                    timestamp: Date.now(),
                                    type: 'paymentConfirm',
                                    channel: 'sll',
                                    studentName: studentName || '',
                                    parentName: studentObj?.parentName || '',
                                    phone: phone,
                                    message: message,
                                    status: result.ok ? 'sent' : 'failed',
                                    reason: result.ok ? 'Đã gửi qua SLL (Webhook tự động)' : (result.error || 'Lỗi SLL'),
                                    className,
                                });
                            } else {
                                zaloConfirmStatus = 'skipped';
                                zaloConfirmError = 'SLL chưa cấu hình apiKey/accountId';
                            }
                        } else {
                            zaloConfirmStatus = 'skipped';
                            zaloConfirmError = 'Chưa có SĐT phụ huynh';
                        }
                    } else if (activeSettings.zaloOaEnabled && studentObj?.zaloUserId) {
                        const tokenResult = await getValidAccessToken(centerId, activeSettings);
                        const oaResult = await sendZaloMessage(tokenResult.accessToken, studentObj.zaloUserId, message);
                        const oaOk = !oaResult.error;
                        zaloConfirmStatus = oaOk ? 'sent' : 'failed';
                        zaloConfirmError = oaOk ? '' : (oaResult.message || 'Lỗi OA');
                        pendingMessageLogs.push({
                            id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
                            timestamp: Date.now(),
                            type: 'paymentConfirm',
                            channel: 'oa',
                            studentName: studentName || '',
                            parentName: studentObj?.parentName || '',
                            phone: parentPhone,
                            message: message,
                            status: oaOk ? 'sent' : 'failed',
                            reason: oaOk ? 'Đã gửi qua OA (Webhook tự động)' : (oaResult.message || 'Lỗi OA'),
                            className,
                        });
                    } else {
                        zaloConfirmStatus = 'skipped';
                        zaloConfirmError = !activeSettings.zaloOaEnabled ? 'OA chưa bật' : 'Chưa có Zalo userId';
                    }
                } catch (parentZaloErr: any) {
                    zaloConfirmStatus = 'error';
                    zaloConfirmError = parentZaloErr?.message || String(parentZaloErr);
                    console.error(`[Webhook] Zalo PHHS confirm failed for ${studentId}:`, zaloConfirmError);
                    await logWebhookEvent(centerId, 'error', `Gạch nợ OK nhưng gửi Zalo PHHS thất bại cho ${studentId}: ${zaloConfirmError}`, { studentId, amount });
                }

                // Phần 2: Tự động gửi vào nhóm Zalo chốt học phí (nếu được bật & cấu hình Group ID)
                const targetGroupId = String(activeSettings.webhookZaloGroupId || '').trim();
                if (activeSettings.webhookZaloGroupEnabled && targetGroupId) {
                    if (isSLLChannel(activeSettings)) {
                        const sll = getSLLConfig(activeSettings);
                        if (sll.apiKey && sll.accountId) {
                            try {
                                if (attemptedSllToParent) {
                                    // Giãn cách 1.5s tránh dồn 2 request SLL liên tiếp gây rate-limit Zalo
                                    await new Promise(r => setTimeout(r, 1500));
                                }
                                const groupMessage = formatWebhookGroupPaymentMessage({
                                    studentName,
                                    studentId,
                                    className,
                                    amount,
                                });
                                const groupRes = await sendGroupViaSLL(sll.baseUrl, sll.apiKey, sll.accountId, targetGroupId, groupMessage);
                                zaloGroupConfirmStatus = groupRes.ok ? 'sent' : 'failed';
                                zaloGroupConfirmError = groupRes.ok ? '' : (groupRes.error || 'Lỗi gửi nhóm SLL');
                                pendingMessageLogs.push({
                                    id: `msg_${Date.now()}_grp_${Math.random().toString(36).substring(2, 8)}`,
                                    timestamp: Date.now(),
                                    type: 'group',
                                    channel: 'sll',
                                    studentName: studentName || '',
                                    parentName: String(activeSettings.webhookZaloGroupName || 'Nhóm chốt HP'),
                                    phone: '',
                                    message: groupMessage,
                                    status: groupRes.ok ? 'sent' : 'failed',
                                    reason: groupRes.ok ? 'Tự động gửi nhóm chốt HP (Webhook)' : zaloGroupConfirmError,
                                    className: className || 'Chưa xếp lớp',
                                });
                            } catch (grpErr: any) {
                                zaloGroupConfirmStatus = 'error';
                                zaloGroupConfirmError = grpErr?.message || String(grpErr);
                                console.error(`[Webhook] Zalo group send failed for ${studentId}:`, zaloGroupConfirmError);
                            }
                        } else {
                            zaloGroupConfirmStatus = 'skipped';
                            zaloGroupConfirmError = 'SLL chưa cấu hình apiKey/accountId';
                        }
                    } else {
                        zaloGroupConfirmStatus = 'skipped';
                        zaloGroupConfirmError = 'Gửi nhóm chỉ hỗ trợ kênh SLL';
                    }
                }

                if (pendingMessageLogs.length > 0) {
                    await saveMessageLog(msgLogColName, pendingMessageLogs);
                }
            } catch (zaloErr: any) {
                zaloConfirmStatus = 'error';
                zaloConfirmError = zaloErr?.message || String(zaloErr);
                console.error(`[Webhook] Zalo confirm failed for ${studentId}:`, zaloConfirmError);
                await logWebhookEvent(centerId, 'error', `Gạch nợ OK nhưng gửi Zalo thất bại cho ${studentId}: ${zaloConfirmError}`, { studentId, amount });
            }

            return res.status(200).json({
                success: true,
                message: `Ghi nhận thanh toán ${amount.toLocaleString('vi-VN')}đ cho ${studentId} thành công.`,
                zaloConfirm: zaloConfirmStatus,
                zaloError: zaloConfirmError || undefined,
                zaloGroupConfirm: zaloGroupConfirmStatus,
                zaloGroupError: zaloGroupConfirmError || undefined,
            });
        } catch (opError) {
            console.error('Data Operation error:', opError);
            await logWebhookEvent(centerId, 'error', `Thất bại ghi nhận cho HS ${studentId}: ${String(opError)}`, { studentId, amount, rawPreview });
            // Fail-closed: trả 503 để app client biết chưa ghi được vào DB và tự thử lại an toàn
            return res.status(503).json({ success: false, message: `Lỗi xử lý giao dịch cho ${studentId}`, error: String(opError) });
        }
    } catch (error) {
        console.error('Webhook payload error:', error);
        return res.status(500).json({ success: false, message: 'Internal Server Error' });
    }
}
