import React, { useState, useMemo, useEffect } from 'react';
import { useData } from '../../hooks/useDataContext';
import { useAuth } from '../../hooks/useAuth';
import { Table, SortConfig, Column } from '../common/Table';
import { Transaction, TransactionType, Class, Student, UserRole } from '../../types';
import { ExportButton } from '../common/ExportButton';
import { Pagination } from '../common/Pagination';
import { ListItemCard } from '../common/ListItemCard';
import { ConfirmationModal } from '../common/ConfirmationModal';
import { ZaloGroupPicker } from '../common/ZaloGroupPicker';
import { Button } from '../common/Button';
import { zaloSendGroupMessage } from '../../services/api';
import { formatVietnamDate } from '../../utils/date';
import { useToast } from '../../context/ToastContext';
import { ICONS } from '../../constants';

const ITEMS_PER_PAGE = 15;

interface TransactionWithDetails extends Transaction {
    studentName: string;
    classNames: string;
}

interface WebhookReportTabProps {
    startDate: string;
    endDate: string;
    classFilter: string;
}

export const WebhookReportTab: React.FC<WebhookReportTabProps> = ({ startDate, endDate, classFilter }) => {
    const { state, deleteTransaction, updateSettings } = useData();
    const { role } = useAuth();
    const { showToast } = useToast();
    const { transactions, students, classes, settings } = state;
    const [searchQuery, setSearchQuery] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const [sortConfig, setSortConfig] = useState<SortConfig<TransactionWithDetails> | null>({ key: 'date', direction: 'descending' });
    const [deleteTarget, setDeleteTarget] = useState<TransactionWithDetails | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    // Zalo group notification settings for auto-payments
    const [showGroupConfig, setShowGroupConfig] = useState(false);
    const [groupEnabled, setGroupEnabled] = useState<boolean>(!!settings?.webhookZaloGroupEnabled);
    const [groupId, setGroupId] = useState<string>(settings?.webhookZaloGroupId || '');
    const [groupName, setGroupName] = useState<string>(settings?.webhookZaloGroupName || '');
    const [isSavingGroup, setIsSavingGroup] = useState(false);
    const [isTestingGroup, setIsTestingGroup] = useState(false);

    const canDelete = role === UserRole.ADMIN || role === UserRole.MANAGER || role === UserRole.ACCOUNTANT;
    const isAdmin = role === UserRole.ADMIN;
    const canViewGroupConfig = canDelete;
    const isSllReady = (settings?.zaloChannel || 'sll') === 'sll' && !!(settings?.sllApiKey && settings?.sllAccountId);

    useEffect(() => {
        setGroupEnabled(!!settings?.webhookZaloGroupEnabled);
        setGroupId(settings?.webhookZaloGroupId || '');
        setGroupName(settings?.webhookZaloGroupName || '');
    }, [settings?.webhookZaloGroupEnabled, settings?.webhookZaloGroupId, settings?.webhookZaloGroupName]);

    const handleSaveGroupConfig = async () => {
        if (!isAdmin) return;
        const trimmedId = groupId.trim();
        if (groupEnabled && !trimmedId) {
            showToast('Vui lòng chọn hoặc nhập Zalo Group ID trước khi bật.', 'error');
            return;
        }
        setIsSavingGroup(true);
        try {
            await updateSettings({
                ...settings,
                webhookZaloGroupEnabled: groupEnabled && !!trimmedId,
                webhookZaloGroupId: trimmedId || undefined,
                webhookZaloGroupName: trimmedId ? (groupName.trim() || undefined) : undefined,
            });
            showToast(
                groupEnabled && trimmedId
                    ? `Đã lưu nhóm Zalo chốt học phí: ${groupName || trimmedId}`
                    : 'Đã cập nhật cấu hình gửi nhóm Zalo.',
                'success'
            );
            setShowGroupConfig(false);
        } catch (err: any) {
            showToast(err?.message || 'Lỗi khi lưu cấu hình nhóm Zalo', 'error');
        } finally {
            setIsSavingGroup(false);
        }
    };

    const handleTestGroupSend = async () => {
        const trimmedId = groupId.trim();
        if (!trimmedId) {
            showToast('Vui lòng chọn hoặc nhập Zalo Group ID để gửi thử.', 'error');
            return;
        }
        setIsTestingGroup(true);
        try {
            const label = groupName.trim() || 'Chốt học phí tự động';
            const res = await zaloSendGroupMessage(
                trimmedId,
                '✅ [Tin thử] Kết nối thông báo thanh toán tự động thành công!',
                label
            );
            if (res.success) {
                showToast(`Đã gửi tin thử vào nhóm ${groupName || trimmedId}`, 'success');
            } else {
                showToast(res.error || 'Gửi tin thử thất bại', 'error');
            }
        } catch (err: any) {
            showToast(err?.message || 'Lỗi kết nối khi gửi tin thử', 'error');
        } finally {
            setIsTestingGroup(false);
        }
    };

    const reportData = useMemo(() => {
        // ✅ Filter webhook transactions — hỗ trợ cả custom bankKeyword (VCB, Techcombank, etc.)
        // Match: description starts with "MBBank:" hoặc chứa "webhook" hoặc chứa "Thanh toán HP tự động"
        // hoặc paymentMethod=transfer + description kết thúc bằng "HOC PHI HS..."
        let relevantTransactions = transactions.filter(t => 
            t.date.substring(0, 10) >= startDate && 
            t.date.substring(0, 10) <= endDate &&
            t.type === TransactionType.PAYMENT &&
            (t.source === 'webhook' ||
             t.description.startsWith('MBBank:') || 
             t.description.toLowerCase().includes('webhook') ||
             t.description.includes('Thanh toán HP tự động') ||
             (t.paymentMethod === 'transfer' && /:\s*Thanh toán HP/.test(t.description)))
        );

        const studentMap: Map<string, Student> = new Map(students.map((s: Student) => [s.id, s]));
        const studentClassMap = new Map<string, string[]>();
        students.forEach((student: Student) => {
            const enrolledClasses = (classes as Class[])
                .filter((c: Class) => c.studentIds.includes(student.id))
                .map((c: Class) => c.name);
            studentClassMap.set(student.id, enrolledClasses);
        });
        
        if (classFilter !== 'all') {
            const classStudentIds = new Set(classes.find((c: Class) => c.id === classFilter)?.studentIds || []);
            relevantTransactions = relevantTransactions.filter(t => classStudentIds.has(t.studentId));
        }

        let processedData: TransactionWithDetails[] = relevantTransactions.map(t => ({
            ...t,
            studentName: studentMap.get(t.studentId)?.name || 'N/A',
            classNames: studentClassMap.get(t.studentId)?.join(', ') || 'N/A',
        }));

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            processedData = processedData.filter(t => t.studentName.toLowerCase().includes(lowerQuery));
        }

        return processedData;

    }, [transactions, students, classes, startDate, endDate, classFilter, searchQuery]);
    
    const sortedData = useMemo(() => {
        let sortableItems = [...reportData];
        if (sortConfig !== null) {
            sortableItems.sort((a, b) => {
                const aValue = a[sortConfig.key];
                const bValue = b[sortConfig.key];
                
                if (aValue == null || bValue == null) return 0;
    
                if (aValue < bValue) return sortConfig.direction === 'ascending' ? -1 : 1;
                if (aValue > bValue) return sortConfig.direction === 'ascending' ? 1 : -1;
                
                return b.id.localeCompare(a.id);
            });
        }
        return sortableItems;
    }, [reportData, sortConfig]);

    const totalPages = Math.ceil(sortedData.length / ITEMS_PER_PAGE);
    const paginatedData = sortedData.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);
    
    React.useEffect(() => {
        if (currentPage > totalPages && totalPages > 0) {
            setCurrentPage(totalPages);
        }
    }, [totalPages, currentPage]);

    const handleSort = (key: keyof TransactionWithDetails) => {
        let direction: 'ascending' | 'descending' = 'ascending';
        if (sortConfig && sortConfig.key === key && sortConfig.direction === 'ascending') {
            direction = 'descending';
        }
        setSortConfig({ key, direction });
    };

    const handleDeleteSingle = async () => {
        if (!deleteTarget) return;
        setIsDeleting(true);
        try {
            await deleteTransaction(deleteTarget.id);
            showToast(`Đã xóa giao dịch webhook của ${deleteTarget.studentName} (${Math.abs(deleteTarget.amount).toLocaleString('vi-VN')}₫). Số dư học viên đã được hoàn trả.`, 'success');
            setDeleteTarget(null);
        } catch (err: any) {
            showToast(`Lỗi xóa giao dịch: ${err.message}`, 'error');
        } finally {
            setIsDeleting(false);
        }
    };

    const handleDeleteSelected = async () => {
        if (selectedIds.length === 0) return;
        setIsDeleting(true);
        let successCount = 0;
        let errorCount = 0;
        
        for (const id of selectedIds) {
            try {
                await deleteTransaction(id);
                successCount++;
            } catch {
                errorCount++;
            }
        }
        
        if (successCount > 0) {
            showToast(`Đã xóa ${successCount} giao dịch webhook. Số dư học viên đã được hoàn trả.`, 'success');
        }
        if (errorCount > 0) {
            showToast(`${errorCount} giao dịch không xóa được.`, 'error');
        }
        setSelectedIds([]);
        setIsDeleting(false);
    };



    const exportData = useMemo(() => sortedData.map(item => ({
        date: formatVietnamDate(item.date),
        studentName: item.studentName,
        studentId: item.studentId,
        classNames: item.classNames,
        amount: item.amount,
        description: item.description
    })), [sortedData]);

    const exportColumns = {
        date: 'Ngày',
        studentName: 'Học viên',
        studentId: 'Mã Học viên',
        classNames: 'Lớp học',
        amount: 'Số tiền (VND)',
        description: 'Nội dung'
    };

    const columns: Column<TransactionWithDetails>[] = [
        { header: 'Ngày', accessor: (item) => formatVietnamDate(item.date), sortable: true, sortKey: 'date' as keyof TransactionWithDetails },
        { header: 'Học viên', accessor: 'studentName' as keyof TransactionWithDetails, sortable: true },
        { header: 'Mã HV', accessor: 'studentId' as keyof TransactionWithDetails },
        { header: 'Lớp học', accessor: 'classNames' as keyof TransactionWithDetails },
        { 
            header: 'Số tiền', 
            accessor: (item) => <span className="font-semibold text-green-600 dark:text-green-400">+{item.amount.toLocaleString('vi-VN')} ₫</span>, 
            sortable: true, 
            sortKey: 'amount' as keyof TransactionWithDetails
        },
        { header: 'Nội dung', accessor: 'description' as keyof TransactionWithDetails },
    ];

    const tableActions = canDelete ? (item: TransactionWithDetails) => (
        <button
            onClick={(e) => { e.stopPropagation(); setDeleteTarget(item); }}
            className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors"
            title="Xóa giao dịch này"
        >
            {React.cloneElement(ICONS.delete, { className: 'w-4 h-4' })}
        </button>
    ) : undefined;

    const totalWebhookAmount = reportData.reduce((sum, t) => sum + t.amount, 0);

    return (
        <div className="space-y-4">
            {canViewGroupConfig && (
                <div className="border border-purple-200 dark:border-purple-800/70 rounded-xl bg-purple-50/60 dark:bg-purple-900/15 p-3.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-semibold text-purple-900 dark:text-purple-200">
                                💬 Nhóm Zalo báo chốt học phí tự động:
                            </span>
                            {settings?.webhookZaloGroupEnabled && settings?.webhookZaloGroupId ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                    ✅ Đang bật — {settings.webhookZaloGroupName ? `${settings.webhookZaloGroupName} (${settings.webhookZaloGroupId})` : settings.webhookZaloGroupId}
                                </span>
                            ) : settings?.webhookZaloGroupId ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                    ⏸️ Đang tắt — {settings.webhookZaloGroupName || settings.webhookZaloGroupId}
                                </span>
                            ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                                    ⚪ Chưa cấu hình
                                </span>
                            )}
                        </div>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setShowGroupConfig(prev => !prev)}
                        >
                            {showGroupConfig ? '▲ Thu gọn' : (isAdmin ? '⚙️ Cấu hình / Đổi nhóm' : '👁️ Xem cấu hình')}
                        </Button>
                    </div>

                    {showGroupConfig && (
                        <div className="mt-3 pt-3 border-t border-purple-200/80 dark:border-purple-800/60 space-y-3">
                            {!isSllReady && (
                                <div className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
                                    ⚠️ Tính năng gửi nhóm Zalo chỉ hoạt động khi trung tâm đang dùng kênh <strong>Sổ Liên Lạc (SLL)</strong> đã cấu hình sẵn ở mục Cài đặt.
                                </div>
                            )}

                            <label className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={groupEnabled}
                                    onChange={(e) => setGroupEnabled(e.target.checked)}
                                    disabled={!isAdmin}
                                    className="form-checkbox h-4 w-4 text-purple-600 rounded"
                                />
                                <span>Tự động gửi tin vào nhóm Zalo khi có học viên chuyển khoản thành công</span>
                            </label>

                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                    Zalo Group ID <span className="text-xs text-gray-400">(nhóm chốt học phí)</span>
                                </label>
                                <div className="flex gap-2 mt-1">
                                    <input
                                        type="text"
                                        value={groupId}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setGroupId(val);
                                            if (val.trim() !== (settings?.webhookZaloGroupId || '')) {
                                                setGroupName('');
                                            }
                                        }}
                                        disabled={!isAdmin}
                                        className="form-input flex-1 text-sm"
                                        placeholder="Chọn nhóm hoặc dán ID"
                                    />
                                    {isAdmin && (
                                        <ZaloGroupPicker
                                            onSelect={(id, name) => {
                                                setGroupId(id);
                                                setGroupName(name);
                                                setGroupEnabled(true);
                                            }}
                                        />
                                    )}
                                </div>
                                {groupName && (
                                    <p className="text-xs text-purple-700 dark:text-purple-300 mt-1 font-medium">
                                        Nhóm đã chọn: {groupName}
                                    </p>
                                )}
                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                    Bấm &quot;Quét nhóm&quot; để tìm nhóm Zalo, hoặc dán Group ID thủ công
                                </p>
                            </div>

                            <div className="text-xs bg-white/80 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 text-gray-600 dark:text-gray-300">
                                <span className="font-semibold">Mẫu tin gửi nhóm:</span>{' '}
                                <code className="text-emerald-700 dark:text-emerald-300">
                                    ✅ Nguyễn Tuấn Dương (HS103) - Toán 9 cơ bản 2026 - 900.000đ
                                </code>
                            </div>

                            {isAdmin ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={handleSaveGroupConfig}
                                        isLoading={isSavingGroup}
                                    >
                                        💾 Lưu cấu hình
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        onClick={handleTestGroupSend}
                                        isLoading={isTestingGroup}
                                        disabled={!groupId.trim() || !isSllReady}
                                    >
                                        📨 Gửi tin thử
                                    </Button>
                                    {(groupId || groupEnabled) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setGroupEnabled(false);
                                                setGroupId('');
                                                setGroupName('');
                                            }}
                                            className="text-xs text-red-500 hover:text-red-700 dark:text-red-400 px-2 py-1"
                                        >
                                            Xóa chọn nhóm
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                    ℹ️ Chỉ tài khoản Admin mới có quyền chỉnh sửa nhóm Zalo nhận thông báo.
                                </p>
                            )}
                        </div>
                    )}
                </div>
            )}

            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="flex items-center gap-3 w-full sm:w-auto">
                    <input
                        type="text"
                        placeholder="Tìm kiếm học viên..."
                        value={searchQuery}
                        onChange={(e) => {
                            setSearchQuery(e.target.value);
                            setCurrentPage(1);
                        }}
                        className="p-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 w-full sm:w-64"
                    />
                    {canDelete && selectedIds.length > 0 && (
                        <button
                            onClick={handleDeleteSelected}
                            disabled={isDeleting}
                            className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                            {React.cloneElement(ICONS.delete, { className: 'w-4 h-4' })}
                            Xóa {selectedIds.length} mục
                        </button>
                    )}
                </div>
                
                <div className="flex flex-col sm:flex-row items-end sm:items-center gap-4 w-full sm:w-auto">
                    <div className="text-right">
                        <span className="text-sm text-gray-500 dark:text-gray-400 mr-2">Tổng thu Webhook:</span>
                        <span className="text-xl font-bold text-green-600 dark:text-green-400">
                            {totalWebhookAmount.toLocaleString('vi-VN')} ₫
                        </span>
                    </div>
                    <ExportButton data={exportData} columns={exportColumns} filenameBase={`Bao_Cao_Webhook_${startDate}_${endDate}`} />
                </div>
            </div>

            <div className="hidden md:block">
                <Table<TransactionWithDetails>
                    columns={columns}
                    data={paginatedData}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                    actions={tableActions}
                    selectedIds={canDelete ? selectedIds : undefined}
                    onSelectionChange={canDelete ? setSelectedIds : undefined}
                    fullDataIds={canDelete ? sortedData.map(t => t.id) : undefined}
                />
            </div>

            <div className="md:hidden space-y-4">
                {paginatedData.map(item => (
                    <ListItemCard
                        key={item.id}
                        title={
                            <div className="flex items-center justify-between w-full">
                                <div>
                                    <div className="font-semibold">{item.studentName}</div>
                                    <div className="text-sm text-gray-500">{formatVietnamDate(item.date)}</div>
                                </div>
                                {canDelete && (
                                    <button
                                        onClick={() => setDeleteTarget(item)}
                                        className="p-2 text-red-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors"
                                    >
                                        {React.cloneElement(ICONS.delete, { className: 'w-5 h-5' })}
                                    </button>
                                )}
                            </div>
                        }
                        details={[
                            { label: "Số tiền", value: <span className="font-semibold text-green-600 dark:text-green-400">{item.amount.toLocaleString('vi-VN')} ₫</span> },
                            { label: "Nội dung", value: item.description },
                        ]}
                    />
                ))}
            </div>

            {totalPages > 1 && (
                <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    onPageChange={setCurrentPage}
                    totalItems={sortedData.length}
                    itemsPerPage={ITEMS_PER_PAGE}
                />
            )}
            
            {reportData.length === 0 && (
                <div className="text-center p-8 bg-gray-50 dark:bg-gray-800 rounded-lg text-gray-500 dark:text-gray-400">
                    Không có giao dịch Webhook nào trong khoảng thời gian này.
                </div>
            )}

            {/* Delete Confirmation Modal */}
            <ConfirmationModal
                isOpen={!!deleteTarget}
                onClose={() => setDeleteTarget(null)}
                onConfirm={handleDeleteSingle}
                title="Xóa giao dịch Webhook"
                message={deleteTarget ? (
                    <div className="space-y-3">
                        <p>Bạn có chắc muốn xóa giao dịch này?</p>
                        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3 space-y-1 text-sm">
                            <div><strong>Học viên:</strong> {deleteTarget.studentName} ({deleteTarget.studentId})</div>
                            <div><strong>Số tiền:</strong> <span className="text-green-600 font-semibold">+{deleteTarget.amount.toLocaleString('vi-VN')} ₫</span></div>
                            <div><strong>Ngày:</strong> {formatVietnamDate(deleteTarget.date)}</div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 truncate"><strong>Nội dung:</strong> {deleteTarget.description}</div>
                        </div>
                        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-3 text-sm text-amber-800 dark:text-amber-200">
                            ⚠️ <strong>Lưu ý:</strong> Số dư của học viên <strong>{deleteTarget.studentName}</strong> sẽ bị trừ lại <strong>{deleteTarget.amount.toLocaleString('vi-VN')} ₫</strong>. 
                            Trạng thái hóa đơn liên quan cũng sẽ được cập nhật.
                        </div>
                    </div>
                ) : ''}
                confirmButtonText={isDeleting ? 'Đang xóa...' : 'Xóa giao dịch'}
                confirmButtonVariant="danger"
            />
        </div>
    );
};
