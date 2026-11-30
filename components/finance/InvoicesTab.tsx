import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useData } from '../../hooks/useDataContext';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { Table, SortConfig, Column } from '../common/Table';
import { Button } from '../common/Button';
import { ICONS } from '../../constants';
import { Invoice, UserRole, Student } from '../../types';
import { Pagination } from '../common/Pagination';
import { ListItemCard } from '../common/ListItemCard';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { TuitionFeeNoticeModal } from './TuitionFeeNoticeModal';
import { BulkInvoiceExportModal } from './BulkInvoiceExportModal';
import { AdvancePaymentModal } from './AdvancePaymentModal';
import { BalanceStatementModal } from './BalanceStatementModal';
import { recalculateAllInvoices, zaloSendOverdueReminders, queueBulkSend } from '../../services/api';
import { ZaloSendModal } from './ZaloSendModal';
import { uploadDebtNoticeImage, deleteDebtNoticeImage } from '../../utils/firebaseStorage';
import { TuitionFeeNotice } from './TuitionFeeNotice';
import { addReminderEntry, getStudentReminderLabel } from '../../utils/zaloReminderHistory';
import { QueuePanel } from './QueuePanel';

declare global {
    interface Window {
        html2canvas: any;
    }
}

const ITEMS_PER_PAGE = 10;

import { formatVietnamDate, getVietnamTime } from '../../utils/date';

const GenerateInvoicesModal: React.FC<{
    isOpen: boolean;
    onClose: () => void;
    onGenerate: (month: number, year: number, classIds?: string[], hideUnexcused?: boolean) => Promise<void>;
    classes: { id: string; name: string }[];
}> = ({ isOpen, onClose, onGenerate, classes }) => {
    // Generate dates dynamically based on Vietnam App Time
    const vnTimeStr = getVietnamTime();
    const today = new Date(vnTimeStr);
    const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    
    // Store localized date hooks
    const [year, setYear] = useState(lastMonth.getFullYear());
    const [month, setMonth] = useState(lastMonth.getMonth() + 1);
    const [isLoading, setIsLoading] = useState(false);
    const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
    const [hideUnexcused, setHideUnexcused] = useState(false);

    const currentYear = today.getFullYear();
    const years = Array.from({ length: 10 }, (_, i) => currentYear - i + 2);
    const months = Array.from({ length: 12 }, (_, i) => i + 1);

    // Reset state when modal opens/closes
    useEffect(() => {
        if (isOpen) {
            setSelectedClassIds([]);
            setIsLoading(false);
            setHideUnexcused(false);
        }
    }, [isOpen]);

    const handleToggleClass = (classId: string) => {
        setSelectedClassIds(prev => 
            prev.includes(classId) ? prev.filter(id => id !== classId) : [...prev, classId]
        );
    };

    const handleToggleAll = () => {
        if (selectedClassIds.length === classes.length) {
            setSelectedClassIds([]);
        } else {
            setSelectedClassIds(classes.map(c => c.id));
        }
    };

    const handleGenerate = async () => {
        setIsLoading(true);
        // If all classes or none selected, pass undefined (= all)
        const classIdsToSend = selectedClassIds.length > 0 && selectedClassIds.length < classes.length
            ? selectedClassIds
            : undefined;
        await onGenerate(month, year, classIdsToSend, hideUnexcused || undefined);
        setIsLoading(false);
        setSelectedClassIds([]);
    };

    return (
        <ConfirmationModal
            isOpen={isOpen}
            onClose={onClose}
            onConfirm={handleGenerate}
            title="Chốt & Cập nhật Học phí"
            message={
                <div className="space-y-4">
                    <p>Chọn kỳ để chốt học phí. Hệ thống sẽ tự động:</p>
                    <ul className="list-disc list-inside text-sm space-y-1 pl-2">
                        <li><strong className="font-semibold">Tạo mới</strong> hóa đơn cho những học viên chưa có trong kỳ.</li>
                        <li><strong className="font-semibold">Tính toán & cập nhật lại</strong> số tiền trên các hóa đơn <strong className="text-yellow-600">"Chưa trả"</strong> đã tồn tại nếu có thay đổi về dữ liệu điểm danh.</li>
                        <li><strong className="font-semibold">Bỏ qua</strong> các hóa đơn đã được thanh toán hoặc đã bị hủy.</li>
                    </ul>
                    <div className="flex items-center gap-4 pt-2">
                        <select value={month} onChange={e => setMonth(Number(e.target.value))} className="form-select">
                            {months.map(m => <option key={m} value={m}>Tháng {m}</option>)}
                        </select>
                        <select value={year} onChange={e => setYear(Number(e.target.value))} className="form-select">
                            {years.map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                    </div>

                    {/* Hide unexcused absence option */}
                    <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={hideUnexcused}
                            onChange={e => setHideUnexcused(e.target.checked)}
                            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                        />
                        <span className="text-sm">Ẩn thống kê buổi nghỉ không phép trên hóa đơn</span>
                    </label>

                    {/* Class filter */}
                    <div className="border rounded-lg dark:border-gray-700 overflow-hidden">
                        <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 border-b dark:border-gray-700">
                            <span className="text-sm font-medium">Chọn lớp để chốt:</span>
                            {classes.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleToggleAll}
                                    className="text-xs text-primary hover:underline font-medium"
                                >
                                    {selectedClassIds.length === classes.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                                </button>
                            )}
                        </div>
                        {selectedClassIds.length === 0 && (
                            <div className="px-3 py-2 bg-blue-50 dark:bg-blue-900/20 text-xs text-blue-700 dark:text-blue-300">
                                💡 Không chọn lớp nào = chốt cho <strong>tất cả các lớp</strong>
                            </div>
                        )}
                        <div className="max-h-40 overflow-y-auto p-2 space-y-1">
                            {classes.map(cls => (
                                <label key={cls.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-gray-50 dark:hover:bg-gray-700/50 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={selectedClassIds.includes(cls.id)}
                                        onChange={() => handleToggleClass(cls.id)}
                                        className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                                    />
                                    <span className="text-sm">{cls.name}</span>
                                </label>
                            ))}
                            {classes.length === 0 && (
                                <p className="text-xs text-gray-500 text-center py-2">Chưa có lớp học nào.</p>
                            )}
                        </div>
                        {selectedClassIds.length > 0 && selectedClassIds.length < classes.length && (
                            <div className="px-3 py-2 bg-amber-50 dark:bg-amber-900/20 text-xs text-amber-700 dark:text-amber-300 border-t dark:border-gray-700">
                                ⚡ Chỉ chốt cho học viên thuộc <strong>{selectedClassIds.length}/{classes.length}</strong> lớp đã chọn. Hóa đơn vẫn tính đầy đủ tất cả lớp của mỗi HV.
                            </div>
                        )}
                    </div>
                </div>
            }
            confirmButtonText={isLoading ? 'Đang xử lý...' : 'Xác nhận Chốt & Cập nhật'}
            confirmButtonVariant="primary"
        />
    );
};

export const InvoicesTab: React.FC = () => {
    const { state, generateInvoices, cancelInvoice, updateInvoiceStatus, markInvoiceReminder, refreshData } = useData();
    const { role } = useAuth();
    const { toast } = useToast();
    const [isGenerateModalOpen, setGenerateModalOpen] = useState(false);
    const [viewInvoice, setViewInvoice] = useState<Invoice | null>(null);
    const [cancelConfirm, setCancelConfirm] = useState<Invoice | null>(null);
    const [updateStatusConfirm, setUpdateStatusConfirm] = useState<{invoice: Invoice, status: 'PAID' | 'UNPAID'} | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [classFilter, setClassFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [filterMonth, setFilterMonth] = useState<number>(0); // 0 = All months
    const [filterYear, setFilterYear] = useState<number>(() => {
        return new Date(getVietnamTime()).getFullYear();
    });

    const [currentPage, setCurrentPage] = useState(1);
    const [sortConfig, setSortConfig] = useState<SortConfig<Invoice> | null>({ key: 'generatedDate', direction: 'descending' });
    const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
    const [isBulkExportModalOpen, setIsBulkExportModalOpen] = useState(false);
    const [isAdvancePaymentOpen, setIsAdvancePaymentOpen] = useState(false);
    const [isBalanceStatementOpen, setIsBalanceStatementOpen] = useState(false);
    const [isRecalculating, setIsRecalculating] = useState(false);
    const [zaloModalState, setZaloModalState] = useState<{ isOpen: boolean; student: Student | null; invoice: Invoice | null }>({ isOpen: false, student: null, invoice: null });
    const [isSendingZalo, setIsSendingZalo] = useState(false);
    const [activeJobId, setActiveJobId] = useState<string | null>(null);
    const debtImageRef = useRef<HTMLDivElement>(null);
    const [imageGenInvoice, setImageGenInvoice] = useState<Invoice | null>(null);
    const [imageGenProgress, setImageGenProgress] = useState('');

    const canManage = role === UserRole.ADMIN || role === UserRole.ACCOUNTANT;

    const handleSendZaloDebt = useCallback((invoice: Invoice) => {
        const student = state.students.find(s => s.id === invoice.studentId);
        if (!student) {
            toast.error('Không tìm thấy thông tin học viên.');
            return;
        }
        setZaloModalState({ isOpen: true, student, invoice });
    }, [state.students, toast]);

    const handleSort = (key: keyof Invoice) => {
        let direction: 'ascending' | 'descending' = 'ascending';
        if (sortConfig && sortConfig.key === key && sortConfig.direction === 'ascending') {
            direction = 'descending';
        }
        setSortConfig({ key, direction });
    };

    const filteredInvoices = useMemo(() => {
        let invoicesToFilter = state.invoices;

        // 1. Filter by Class
        if (classFilter !== 'all') {
            const selectedClass = state.classes.find(c => c.id === classFilter);
            if (selectedClass) {
                const studentIdsInClass = new Set(selectedClass.studentIds);
                invoicesToFilter = invoicesToFilter.filter(inv => studentIdsInClass.has(inv.studentId));
            }
        }

        // 2. Filter by Status
        if (statusFilter !== 'all') {
            invoicesToFilter = invoicesToFilter.filter(inv => inv.status === statusFilter);
        }

        // 3. Filter by Period (Month/Year)
        if (filterMonth !== 0) {
            invoicesToFilter = invoicesToFilter.filter(inv => {
                const [invYear, invMonth] = inv.month.split('-');
                return Number(invYear) === filterYear && Number(invMonth) === filterMonth;
            });
        } else {
             invoicesToFilter = invoicesToFilter.filter(inv => {
                const [invYear] = inv.month.split('-');
                return Number(invYear) === filterYear;
            });
        }

        // 4. Filter by Search Query
        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            invoicesToFilter = invoicesToFilter.filter(inv => 
                inv.id.toLowerCase().includes(lowerQuery) ||
                inv.studentName.toLowerCase().includes(lowerQuery)
            );
        }

        return invoicesToFilter;
    }, [state.invoices, state.classes, searchQuery, classFilter, statusFilter, filterMonth, filterYear]);

    const sortedInvoices = useMemo(() => {
        let sortableItems = [...filteredInvoices];
        if (sortConfig !== null) {
            sortableItems.sort((a, b) => {
                const aValue = a[sortConfig.key];
                const bValue = b[sortConfig.key];
                
                if (aValue === null && bValue === null) return 0;
                if (aValue === null) return 1;
                if (bValue === null) return -1;
                
                if (aValue < bValue) return sortConfig.direction === 'ascending' ? -1 : 1;
                if (aValue > bValue) return sortConfig.direction === 'ascending' ? 1 : -1;
                return 0;
            });
        }
        return sortableItems;
    }, [filteredInvoices, sortConfig]);

    const totalPages = Math.ceil(sortedInvoices.length / ITEMS_PER_PAGE);
    const paginatedInvoices = sortedInvoices.slice(
        (currentPage - 1) * ITEMS_PER_PAGE,
        currentPage * ITEMS_PER_PAGE
    );
    
    const allSortedInvoiceIds = useMemo(() => sortedInvoices.map(inv => inv.id), [sortedInvoices]);

    useEffect(() => {
        if (currentPage > totalPages && totalPages > 0) {
            setCurrentPage(totalPages);
        } else if (currentPage === 0 && totalPages > 0) {
            setCurrentPage(1);
        }
    }, [currentPage, totalPages]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, classFilter, sortConfig, statusFilter, filterMonth, filterYear]);

    const getStatusBadge = (item: Invoice) => {
        switch (item.status) {
            case 'PAID':
                const formattedDate = item.paidDate ? formatVietnamDate(item.paidDate) : '';
                return <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">Đã trả ({formattedDate})</span>;
            case 'UNPAID':
                 return <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-yellow-100 text-yellow-800">Chưa trả</span>;
            case 'CANCELLED':
                 return <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-gray-100 text-gray-800">Đã hủy</span>;
        }
    };

    const columns: Column<Invoice>[] = [
        { header: 'Mã HĐ', accessor: 'id', sortable: true },
        { header: 'Học viên', accessor: (item) => {
            const label = item.status === 'UNPAID' ? getStudentReminderLabel(item.studentId, state.invoices) : null;
            return (
                <div className="flex items-center gap-2">
                    <span>{item.studentName}</span>
                    {label && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 font-medium whitespace-nowrap" title={`Lần nhắc gần nhất: ${label}`}>🔔 {label}</span>}
                </div>
            );
        }, sortable: true, sortKey: 'studentName' },
        { header: 'Tháng', accessor: 'month', sortable: true },
        { header: 'Số tiền', accessor: (item) => `${item.amount.toLocaleString('vi-VN')} ₫`, sortable: true, sortKey: 'amount' },
        { header: 'Ngày tạo', accessor: 'generatedDate', sortable: true },
        { header: 'Trạng thái', accessor: getStatusBadge, sortable: true, sortKey: 'status' },
    ];

    const handleGenerate = async (month: number, year: number, classIds?: string[], hideUnexcused?: boolean) => {
        try {
            await generateInvoices({ month, year, classIds, hideUnexcused });
            const classNote = classIds ? ` (${classIds.length} lớp đã chọn)` : '';
            toast.success(`Đã chốt/cập nhật hóa đơn cho tháng ${month}/${year}${classNote}.`);
        } catch (error) {
            toast.error('Lỗi khi xử lý hóa đơn.');
        }
    };
    
    const handleCancelInvoice = async () => {
        if (cancelConfirm) {
            try {
                await cancelInvoice(cancelConfirm.id);
                toast.success('Hóa đơn đã được hủy.');
            } catch (error: any) {
                toast.error(error.message || 'Lỗi khi hủy hóa đơn.');
            }
        }
    };

    const handleUpdateStatus = async () => {
        if (!updateStatusConfirm) return;
        const { invoice, status } = updateStatusConfirm;
        try {
            await updateInvoiceStatus({ invoiceId: invoice.id, status });
            toast.success(`Đã cập nhật trạng thái hóa đơn thành ${status === 'PAID' ? 'Đã thu' : 'Chưa thu'}.`);
        } catch (error: any) {
            toast.error(error.message || 'Lỗi khi cập nhật trạng thái hóa đơn.');
        } finally {
            setUpdateStatusConfirm(null);
        }
    };

    const selectedInvoicesForExport = useMemo(() => {
        return sortedInvoices.filter(inv => selectedInvoiceIds.includes(inv.id));
    }, [sortedInvoices, selectedInvoiceIds]);

    const handleSelectOne = (id: string) => {
        setSelectedInvoiceIds(prev =>
            prev.includes(id) ? prev.filter(itemId => itemId !== id) : [...prev, id]
        );
    };

    const handleToggleAllMobile = () => {
        if (selectedInvoiceIds.length === sortedInvoices.length && sortedInvoices.length > 0) {
            setSelectedInvoiceIds([]);
        } else {
            setSelectedInvoiceIds(sortedInvoices.map(inv => inv.id));
        }
    };

    const currentYearVal = new Date(getVietnamTime()).getFullYear();
    const years = Array.from({ length: 5 }, (_, i) => currentYearVal - i);
    const months = Array.from({ length: 12 }, (_, i) => i + 1);

    return (
        <div className="card-base">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-4">
                <h2 className="text-xl font-semibold">Quản lý Hóa đơn</h2>
                {canManage && (
                    <div className="flex flex-wrap gap-2">
                         <Button onClick={() => setIsBulkExportModalOpen(true)} disabled={selectedInvoiceIds.length === 0} variant="secondary">
                            {ICONS.download} Xuất ảnh hàng loạt ({selectedInvoiceIds.length})
                        </Button>
                        {(state.settings?.zaloOaEnabled || (state.settings?.zaloChannel === 'sll' && state.settings?.sllBaseUrl && state.settings?.sllApiKey && state.settings?.sllAccountId)) && (
                            <Button 
                                onClick={async () => {
                                    // Get selected UNPAID invoices
                                    const selectedUnpaidInvoices = sortedInvoices
                                        .filter(inv => selectedInvoiceIds.includes(inv.id) && inv.status === 'UNPAID');
                                    
                                    if (selectedUnpaidInvoices.length === 0) {
                                        toast.info('Vui lòng chọn ít nhất 1 hóa đơn chưa trả để gửi nhắc nhở.');
                                        return;
                                    }
                                    
                                    setIsSendingZalo(true);
                                    const isSllChannel = state.settings?.zaloChannel === 'sll' && state.settings?.sllBaseUrl && state.settings?.sllApiKey && state.settings?.sllAccountId;
                                    
                                    const studentsToSend: any[] = [];
                                    const matchedInvoices: typeof selectedUnpaidInvoices = []; // Track invoice song song
                                    let usedQueue = false; // ✅ FIX: local flag for image cleanup (avoids stale closure)
                                    try {
                                        
                                        for (let i = 0; i < selectedUnpaidInvoices.length; i++) {
                                            const inv = selectedUnpaidInvoices[i];
                                            const student = state.students.find(s => s.id === inv.studentId);
                                            if (!student) continue;
                                            
                                            const studentData: any = {
                                                studentId: student.id,
                                                name: student.name,
                                                parentName: student.parentName || '',
                                                parentPhone: student.parentPhone || student.phone || '',
                                                zaloUserId: student.zaloUserId || '',
                                                amount: Math.abs(student.balance),
                                                invoiceMonth: inv.month, // "2026-07" format
                                                className: state.classes.filter(c => c.studentIds?.includes(student.id)).map(c => c.name).join(', '),
                                            };
                                            
                                            // Generate + upload debt image for SLL channel
                                            if (isSllChannel && window.html2canvas) {
                                                try {
                                                    setImageGenProgress(`Tạo ảnh HĐ ${i + 1}/${selectedUnpaidInvoices.length}: ${student.name}...`);

                                                    setImageGenInvoice(inv);
                                                    await new Promise(r => setTimeout(r, 500));
                                                    
                                                    const el = debtImageRef.current;
                                                    if (el) {
                                                        const canvas = await window.html2canvas(el, { scale: 2, useCORS: true });
                                                        setImageGenProgress(`Upload ảnh ${i + 1}/${selectedUnpaidInvoices.length}: ${student.name}...`);
                                                        const uploadResult = await uploadDebtNoticeImage(canvas, 'inv', student.id);
                                                        studentData.imageUrl = uploadResult.imageUrl;
                                                        studentData.imageId = uploadResult.imageId;
                                                    }
                                                } catch (imgErr) {
                                                    console.warn(`Failed to generate image for ${student.name}:`, imgErr);
                                                }
                                            }
                                            
                                            studentsToSend.push(studentData);
                                            matchedInvoices.push(inv); // ✅ Giữ sync 1:1 với studentsToSend
                                        }
                                        
                                        setImageGenInvoice(null);
                                        
                                        // === DUPLICATE CHECK (Layer 1): warn if already sent today ===
                                        // ✅ FIX M1: Use Vietnam timezone to match server
                                        const todayCheck = new Date(new Date().getTime() + 7 * 60 * 60 * 1000).toISOString().substring(0, 10);
                                        const alreadySentToday = matchedInvoices.filter(inv => 
                                            inv.lastReminderDate && inv.lastReminderDate.substring(0, 10) === todayCheck
                                        );
                                        if (alreadySentToday.length > 0 && alreadySentToday.length === matchedInvoices.length) {
                                            toast.info(`Tất cả ${alreadySentToday.length} HV đã được nhắc hôm nay. Không gửi lại.`);
                                            return;
                                        }
                                        if (alreadySentToday.length > 0) {
                                            const freshInvoices = matchedInvoices.filter(inv => 
                                                !inv.lastReminderDate || inv.lastReminderDate.substring(0, 10) !== todayCheck
                                            );
                                            const freshStudentIds = new Set(freshInvoices.map(inv => inv.studentId));
                                            const filteredStudents = studentsToSend.filter(st => freshStudentIds.has(st.studentId));
                                            toast.info(`Bỏ qua ${alreadySentToday.length} HV đã nhắc hôm nay. Gửi ${filteredStudents.length} HV còn lại.`);
                                            studentsToSend.length = 0;
                                            studentsToSend.push(...filteredStudents);
                                            matchedInvoices.length = 0;
                                            matchedInvoices.push(...freshInvoices);
                                            if (studentsToSend.length === 0) return;
                                        }

                                        // === QUEUE vs DIRECT: >10 HV use queue, <=10 use direct batch ===
                                        if (studentsToSend.length > 10) {
                                            // QUEUE FLOW: Fire and forget
                                            setImageGenProgress('Đang xếp hàng gửi...');
                                            const queueStudents = studentsToSend.map((st, idx) => ({
                                                studentId: st.studentId || matchedInvoices[idx]?.studentId || '',
                                                name: st.name,
                                                parentName: st.parentName,
                                                parentPhone: st.parentPhone,
                                                amount: st.amount,
                                                imageUrl: st.imageUrl,
                                                invoiceId: matchedInvoices[idx]?.id || '',
                                                invoiceMonth: st.invoiceMonth || matchedInvoices[idx]?.month || '', // ✅ FIX Q6: Pass invoiceMonth for template deadline
                                                className: st.className || '', // ✅ FIX Q6: Pass className for log
                                                message: st.message || '',
                                            }));
                                            const queueResult = await queueBulkSend(queueStudents, 'tuition');
                                            if (queueResult.success && queueResult.jobId) {
                                                setActiveJobId(queueResult.jobId);
                                                usedQueue = true; // ✅ FIX: local flag for finally block
                                                toast.success(queueResult.message || `Đã xếp hàng ${queueResult.queued} HV`);
                                            } else if (queueResult.success && !queueResult.jobId) {
                                                // All duplicates
                                                toast.info(queueResult.message);
                                            } else {
                                                toast.error(queueResult.error || 'Lỗi tạo hàng đợi');
                                            }
                                            setIsSendingZalo(false);
                                            setImageGenProgress('');
                                            return;
                                        }
                                        
                                        // DIRECT FLOW (<=10 HV): existing batch logic
                                        // Chia batch (tối đa 5 HV/batch) để tránh Vercel 60s timeout
                                        // Server: 5 HV × (3s text + 2s img_delay + 3s img + 3s delay) ≈ 55s < 60s
                                        const BATCH_SIZE = 5;
                                        let totalSent = 0, totalFailed = 0, totalSkipped = 0;
                                        
                                        for (let batchStart = 0; batchStart < studentsToSend.length; batchStart += BATCH_SIZE) {
                                            const batch = studentsToSend.slice(batchStart, batchStart + BATCH_SIZE);
                                            const batchInvoices = matchedInvoices.slice(batchStart, batchStart + BATCH_SIZE);
                                            const batchNum = Math.floor(batchStart / BATCH_SIZE) + 1;
                                            const totalBatches = Math.ceil(studentsToSend.length / BATCH_SIZE);
                                            setImageGenProgress(`Đang gửi ${batchNum}/${totalBatches} (${batchStart + 1}-${Math.min(batchStart + BATCH_SIZE, studentsToSend.length)}/${studentsToSend.length} HV)...`);
                                            
                                            try {
                                                const result = await zaloSendOverdueReminders(batch, 'tuition');
                                                if (result.success) {
                                                    const batchSent = result.summary.sent || 0;
                                                    totalSent += batchSent;
                                                    totalFailed += result.summary.failed || 0;
                                                    totalSkipped += result.summary.skipped || 0;
                                                    // ✅ GHI NHẬN NGAY sau mỗi batch thành công (tránh mất data nếu batch sau lỗi)
                                                    if (batchSent > 0) {
                                                        const batchInvIds = batchInvoices.map(inv => inv.id);
                                                        markInvoiceReminder({ invoiceIds: batchInvIds, reminderDate: new Date().toISOString() }).catch(console.warn);
                                                        for (const inv of batchInvoices) {
                                                            const student = state.students.find(s => s.id === inv.studentId);
                                                            if (student) {
                                                                addReminderEntry({
                                                                    studentId: student.id,
                                                                    studentName: student.name,
                                                                    parentName: student.parentName,
                                                                    phone: student.parentPhone || student.phone || '',
                                                                    method: 'text',
                                                                    invoiceId: inv.id,
                                                                    source: 'invoices_bulk',
                                                                    amount: inv.amount,
                                                                });
                                                            }
                                                        }
                                                    }
                                                } else {
                                                    totalFailed += batch.length;
                                                    console.warn(`Batch ${batchNum} error:`, result.error);
                                                }
                                            } catch (batchErr: any) {
                                                totalFailed += batch.length;
                                                console.error(`Batch ${batchNum} exception:`, batchErr.message);
                                            }
                                            
                                            // Đợi 2s giữa các batch
                                            if (batchStart + BATCH_SIZE < studentsToSend.length) {
                                                await new Promise(r => setTimeout(r, 2000));
                                            }
                                        }
                                        
                                        // Thông báo tổng kết
                                        if (totalSent > 0) {
                                            toast.success(`Gửi nhắc HĐ: ${totalSent} thành công${totalFailed > 0 ? `, ${totalFailed} thất bại` : ''}${totalSkipped > 0 ? `, ${totalSkipped} bỏ qua` : ''}`);
                                        } else {
                                            toast.error(`Gửi thất bại: ${totalFailed} HV lỗi${totalSkipped > 0 ? `, ${totalSkipped} bỏ qua` : ''}`);
                                        }
                                        
                                    } catch (err: any) {
                                        toast.error(err.message || 'Lỗi kết nối');
                                    } finally {
                                        // Cleanup uploaded images (always runs, even on error)
                                        // Skip cleanup if queue was used — SLL worker still needs the image URLs
                                        if (!usedQueue) {
                                            for (const st of studentsToSend) {
                                                if (st.imageId) deleteDebtNoticeImage(st.imageId);
                                            }
                                        }
                                        setIsSendingZalo(false);
                                        setImageGenProgress('');
                                        setImageGenInvoice(null);
                                    }
                                }}
                                disabled={selectedInvoiceIds.length === 0 || isSendingZalo}
                                variant="secondary"
                                isLoading={isSendingZalo}
                            >
                                📱 {imageGenProgress || `Nhắc Zalo (${selectedInvoiceIds.length})`}
                            </Button>
                        )}
                        <Button onClick={() => setIsBalanceStatementOpen(true)} variant="secondary">
                            📋 Phiếu số dư
                        </Button>
                        <Button onClick={() => setIsAdvancePaymentOpen(true)} variant="secondary">
                            💰 Thu trước
                        </Button>
                        <Button 
                            onClick={async () => {
                                setIsRecalculating(true);
                                try {
                                    await recalculateAllInvoices();
                                    await refreshData();
                                    toast.success('Đã cập nhật lại trạng thái tất cả hóa đơn.');
                                } catch (e: any) {
                                    toast.error(e.message || 'Lỗi khi tính lại.');
                                } finally {
                                    setIsRecalculating(false);
                                }
                            }}
                            variant="secondary"
                            isLoading={isRecalculating}
                            disabled={isRecalculating}
                        >
                            🔄 Tính lại trạng thái
                        </Button>
                        <Button onClick={() => setGenerateModalOpen(true)}>
                            {ICONS.calendar} Chốt & Cập nhật Học phí
                        </Button>
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-4">
                <div className="col-span-1 lg:col-span-2">
                    <input
                        type="text"
                        placeholder="Tìm kiếm (mã HĐ, tên HV)..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        className="form-input w-full"
                    />
                </div>
                 <select
                    value={classFilter}
                    onChange={e => setClassFilter(e.target.value)}
                    className="form-select"
                >
                    <option value="all">Lớp - Tất cả</option>
                    {state.classes.filter(c => (c.classStatus || 'ACTIVE') !== 'ARCHIVED').map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                    {state.classes.filter(c => (c.classStatus || 'ACTIVE') === 'ARCHIVED').length > 0 && (
                        <optgroup label="📦 Lớp đã lưu trữ">
                            {state.classes.filter(c => (c.classStatus || 'ACTIVE') === 'ARCHIVED').map(c => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                        </optgroup>
                    )}
                </select>
                
                <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                    className="form-select"
                >
                    <option value="all">Trạng thái - Tất cả</option>
                    <option value="UNPAID">Chưa thu</option>
                    <option value="PAID">Đã thu</option>
                    <option value="CANCELLED">Đã hủy</option>
                </select>

                <div className="flex gap-2">
                    <select
                        value={filterMonth}
                        onChange={e => setFilterMonth(Number(e.target.value))}
                        className="form-select w-1/2"
                    >
                        <option value={0}>Tất cả tháng</option>
                        {months.map(m => <option key={m} value={m}>Tháng {m}</option>)}
                    </select>
                    <select
                        value={filterYear}
                        onChange={e => setFilterYear(Number(e.target.value))}
                        className="form-select w-1/2"
                    >
                        {years.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                </div>
            </div>
            
            {/* Queue Progress Panel */}
            {activeJobId && (
                <QueuePanel
                    jobId={activeJobId}
                    onClose={() => setActiveJobId(null)}
                    onComplete={() => { refreshData(); }}
                    onRetry={(newJobId) => setActiveJobId(newJobId)}
                    messageType="tuition"
                />
            )}
            
            <div className="hidden md:block">
                <Table<Invoice>
                    columns={columns}
                    data={paginatedInvoices}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                    selectedIds={selectedInvoiceIds}
                    onSelectionChange={setSelectedInvoiceIds}
                    fullDataIds={allSortedInvoiceIds}
                    actions={(item) => (
                        <div className="flex items-center gap-2">
                            <button onClick={() => setViewInvoice(item)} className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700" title="Xem chi tiết">{ICONS.search}</button>
                            {canManage && item.status === 'UNPAID' && (
                                <button onClick={() => handleSendZaloDebt(item)} className="p-1.5 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/30 text-blue-600" title="Nhắn Zalo nhắc HP">
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M12 2C6.48 2 2 6.04 2 11c0 2.76 1.36 5.22 3.48 6.84L5 22l4.33-2.12C10.2 20.04 11.08 20.12 12 20.12c5.52 0 10-4.04 10-9.06S17.52 2 12 2zm4.5 12.5c-.2.56-1.18 1.08-1.63 1.14-.44.06-.83.2-2.8-.6-2.38-1-3.9-3.44-4.02-3.6-.12-.16-.96-1.28-.96-2.44s.6-1.72.82-1.96c.22-.24.48-.3.64-.3.16 0 .32 0 .46.02.14.02.34-.06.54.42.2.48.68 1.68.74 1.8.06.12.1.26.02.42-.08.16-.12.26-.24.4-.12.14-.24.3-.36.42-.12.12-.24.24-.1.48.14.24.62 1.02 1.32 1.66.9.82 1.66 1.08 1.9 1.2.24.12.38.1.52-.06.14-.16.6-.7.76-.94.16-.24.32-.2.54-.12.22.08 1.38.66 1.62.78.24.12.4.18.46.28.06.1.06.56-.14 1.12z"/></svg>
                                </button>
                            )}
                            {canManage && item.status === 'UNPAID' && (
                                <button onClick={() => setUpdateStatusConfirm({invoice: item, status: 'PAID'})} className="p-1.5 rounded-md hover:bg-green-100 dark:hover:bg-green-900/30 text-green-600" title="Đánh dấu đã thu">{ICONS.checkCircle}</button>
                            )}
                            {canManage && item.status === 'PAID' && (
                                <button onClick={() => setUpdateStatusConfirm({invoice: item, status: 'UNPAID'})} className="p-1.5 rounded-md hover:bg-yellow-100 dark:hover:bg-yellow-900/30 text-yellow-600" title="Đánh dấu chưa thu">{ICONS.close}</button>
                            )}
                            {canManage && item.status === 'UNPAID' && (
                                <button onClick={() => setCancelConfirm(item)} className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-red-500" title="Hủy hóa đơn">{ICONS.delete}</button>
                            )}
                        </div>
                    )}
                />
            </div>
             <div className="md:hidden space-y-4">
                {sortedInvoices.length > 0 && (
                    <div className="flex items-center p-3 border rounded-md dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50">
                        <input
                            type="checkbox"
                            checked={selectedInvoiceIds.length === sortedInvoices.length && sortedInvoices.length > 0}
                            onChange={handleToggleAllMobile}
                            id="select-all-invoices-mobile"
                            className="h-5 w-5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <label htmlFor="select-all-invoices-mobile" className="ml-3 text-sm font-medium select-none">
                            Chọn tất cả ({selectedInvoiceIds.length} / {sortedInvoices.length})
                        </label>
                    </div>
                )}
                {paginatedInvoices.map(inv => (
                    <ListItemCard
                        key={inv.id}
                        onSelect={() => handleSelectOne(inv.id)}
                        isSelected={selectedInvoiceIds.includes(inv.id)}
                        title={<span className="font-semibold">{inv.studentName} - {inv.month}</span>}
                        details={[
                            { label: "Mã HĐ", value: inv.id },
                            { label: "Số tiền", value: `${inv.amount.toLocaleString('vi-VN')} ₫` },
                            ...(inv.status === 'UNPAID' ? (() => {
                                const rl = getStudentReminderLabel(inv.studentId, state.invoices);
                                return rl ? [{ label: "🔔 Nhắc gần nhất", value: rl }] : [];
                            })() : []),
                        ]}
                        status={{
                            text: inv.status,
                            colorClasses: inv.status === 'PAID' ? 'bg-green-100 text-green-800' : (inv.status === 'UNPAID' ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-800')
                        }}
                        actions={(
                             <div className="flex items-center gap-2 flex-wrap">
                                <Button onClick={(e) => { e.stopPropagation(); setViewInvoice(inv); }} size="sm" variant="secondary">Xem</Button>
                                {canManage && inv.status === 'UNPAID' && (
                                    <Button onClick={(e) => { e.stopPropagation(); handleSendZaloDebt(inv); }} size="sm" variant="secondary" className="!text-blue-600 !border-blue-300">💬 Zalo</Button>
                                )}
                                {canManage && inv.status === 'UNPAID' && (
                                    <Button onClick={(e) => { e.stopPropagation(); setUpdateStatusConfirm({invoice: inv, status: 'PAID'}); }} size="sm" variant="secondary" className="text-green-600">Đã thu</Button>
                                )}
                                {canManage && inv.status === 'PAID' && (
                                    <Button onClick={(e) => { e.stopPropagation(); setUpdateStatusConfirm({invoice: inv, status: 'UNPAID'}); }} size="sm" variant="secondary" className="text-yellow-600">Chưa thu</Button>
                                )}
                                {canManage && inv.status === 'UNPAID' && (
                                    <Button onClick={(e) => { e.stopPropagation(); setCancelConfirm(inv); }} size="sm" variant="danger">Hủy</Button>
                                )}
                            </div>
                        )}
                    />
                ))}
            </div>

            {paginatedInvoices.length > 0 && (
                 <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    onPageChange={setCurrentPage}
                    totalItems={sortedInvoices.length}
                    itemsPerPage={ITEMS_PER_PAGE}
                />
            )}
            
            <GenerateInvoicesModal
                isOpen={isGenerateModalOpen}
                onClose={() => setGenerateModalOpen(false)}
                onGenerate={handleGenerate}
                classes={state.classes}
            />
            <TuitionFeeNoticeModal
                isOpen={!!viewInvoice}
                onClose={() => setViewInvoice(null)}
                invoice={viewInvoice}
            />
            <ConfirmationModal
                isOpen={!!cancelConfirm}
                onClose={() => setCancelConfirm(null)}
                onConfirm={handleCancelInvoice}
                title="Xác nhận Hủy Hóa đơn"
                message={<p>Bạn có chắc chắn muốn hủy hóa đơn <strong>#{cancelConfirm?.id}</strong>? Một giao dịch đảo ngược sẽ được tạo để điều chỉnh lại công nợ của học viên.</p>}
            />
            <ConfirmationModal
                isOpen={!!updateStatusConfirm}
                onClose={() => setUpdateStatusConfirm(null)}
                onConfirm={handleUpdateStatus}
                title={updateStatusConfirm?.status === 'PAID' ? "Xác nhận Thu tiền" : "Xác nhận Hủy thu tiền"}
                message={
                    updateStatusConfirm?.status === 'PAID' 
                    ? <p>Bạn đang đánh dấu hóa đơn <strong>#{updateStatusConfirm.invoice.id}</strong> là Đã thu.<br/><br/><span className="text-yellow-600 font-medium">Lưu ý: Hệ thống quản lý theo "Ví học viên". Số tiền thu sẽ được nạp vào ví và ưu tiên cấn trừ cho các công nợ cũ nhất (nếu có).</span></p>
                    : <p>Bạn có chắc chắn muốn chuyển hóa đơn <strong>#{updateStatusConfirm?.invoice.id}</strong> về trạng thái Chưa thu?</p>
                }
            />
            <BulkInvoiceExportModal
                isOpen={isBulkExportModalOpen}
                onClose={() => setIsBulkExportModalOpen(false)}
                invoices={selectedInvoicesForExport}
            />
            <AdvancePaymentModal
                isOpen={isAdvancePaymentOpen}
                onClose={() => setIsAdvancePaymentOpen(false)}
            />
            <BalanceStatementModal
                isOpen={isBalanceStatementOpen}
                onClose={() => setIsBalanceStatementOpen(false)}
            />
            <ZaloSendModal
                isOpen={zaloModalState.isOpen}
                onClose={() => setZaloModalState({ isOpen: false, student: null, invoice: null })}
                student={zaloModalState.student}
                invoice={zaloModalState.invoice}
                source="invoices"
            />

            {/* Hidden TuitionFeeNotice for invoice image generation */}
            <div ref={debtImageRef} style={{ position: 'absolute', left: '-9999px', width: '700px' }}>
                {imageGenInvoice && (
                    <TuitionFeeNotice
                        invoice={imageGenInvoice}
                        mode="print"
                    />
                )}
            </div>

            {/* Image generation progress bar */}
            {isSendingZalo && imageGenProgress && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-indigo-600 text-white px-5 py-2.5 rounded-full shadow-lg text-sm font-medium z-50 flex items-center gap-2">
                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                    {imageGenProgress}
                </div>
            )}
        </div>
    );
};
