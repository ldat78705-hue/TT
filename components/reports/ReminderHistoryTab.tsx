import React, { useMemo, useState } from 'react';
import { useData } from '../../hooks/useDataContext';
import { Invoice } from '../../types';
import { getReminderHistory, formatReminderDate } from '../../utils/zaloReminderHistory';

export const ReminderHistoryTab: React.FC = () => {
    const { state } = useData();
    const { invoices, students, classes } = state;
    const [classFilter, setClassFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');

    // Build reminder data per student
    const reminderData = useMemo(() => {
        const history = getReminderHistory();
        const studentMap = new Map(students.map(s => [s.id, s]));

        // Group invoices by student
        const studentInvoices = new Map<string, Invoice[]>();
        for (const inv of invoices) {
            if (inv.status === 'CANCELLED') continue;
            const list = studentInvoices.get(inv.studentId) || [];
            list.push(inv);
            studentInvoices.set(inv.studentId, list);
        }

        // Count reminders per student from localStorage
        const localReminderCount = new Map<string, number>();
        for (const entry of history) {
            if (entry.source === 'class_group') continue;
            localReminderCount.set(entry.studentId, (localReminderCount.get(entry.studentId) || 0) + 1);
        }
        // Group reminders from localStorage
        const localGroupCount = new Map<string, number>();
        for (const entry of history) {
            if (entry.source === 'class_group') {
                localGroupCount.set(entry.studentId, (localGroupCount.get(entry.studentId) || 0) + 1);
            }
        }

        const rows: {
            studentId: string;
            studentName: string;
            className: string;
            totalDebt: number;
            individualReminders: number;
            groupReminders: number;
            totalReminders: number;
            lastReminderDate: string | null;
            hasPaidAfterReminder: boolean;
            unpaidCount: number;
            paidCount: number;
        }[] = [];

        for (const [studentId, invs] of studentInvoices) {
            const student = studentMap.get(studentId);
            if (!student) continue;

            const unpaidInvs = invs.filter(i => i.status === 'UNPAID');
            const paidInvs = invs.filter(i => i.status === 'PAID');

            // Reminders from DB (invoice-level)
            const individualDates = invs.map(i => i.lastReminderDate).filter((d): d is string => !!d);
            const groupDates = invs.map(i => i.lastGroupReminderDate).filter((d): d is string => !!d);

            // From localStorage
            const localIndiv = localReminderCount.get(studentId) || 0;
            const localGrp = localGroupCount.get(studentId) || 0;

            // Use localStorage count as more accurate (tracks each send)
            const individualReminders = Math.max(localIndiv, individualDates.length > 0 ? 1 : 0);
            const groupReminders = Math.max(localGrp, groupDates.length > 0 ? 1 : 0);
            const totalReminders = individualReminders + groupReminders;

            // Last reminder date
            const allDates = [...individualDates, ...groupDates];
            const latestDbDate = allDates.length > 0 ? allDates.sort().reverse()[0] : null;

            // Check if paid after reminder
            const hasPaidAfterReminder = paidInvs.some(inv => {
                if (!inv.paidDate) return false;
                return allDates.some(d => inv.paidDate! >= d.substring(0, 10));
            });

            // Class names
            const classNames = classes
                .filter(c => c.studentIds?.includes(studentId))
                .map(c => c.name)
                .join(', ');

            if (totalReminders > 0 || unpaidInvs.length > 0) {
                rows.push({
                    studentId,
                    studentName: student.name,
                    className: classNames || 'N/A',
                    totalDebt: unpaidInvs.reduce((s, i) => s + i.amount, 0),
                    individualReminders,
                    groupReminders,
                    totalReminders,
                    lastReminderDate: latestDbDate,
                    hasPaidAfterReminder,
                    unpaidCount: unpaidInvs.length,
                    paidCount: paidInvs.length,
                });
            }
        }

        return rows.sort((a, b) => b.totalReminders - a.totalReminders || b.totalDebt - a.totalDebt);
    }, [invoices, students, classes]);

    // Filter
    const filteredData = useMemo(() => {
        let data = reminderData;
        if (classFilter !== 'all') {
            data = data.filter(r => r.className.includes(classFilter));
        }
        if (statusFilter === 'paid') {
            data = data.filter(r => r.unpaidCount === 0);
        } else if (statusFilter === 'unpaid') {
            data = data.filter(r => r.unpaidCount > 0);
        }
        return data;
    }, [reminderData, classFilter, statusFilter]);

    // Effectiveness stats
    const effectivenessStats = useMemo(() => {
        const reminded = reminderData.filter(r => r.totalReminders > 0);
        const paidAfter1 = reminded.filter(r => r.totalReminders <= 1 && r.hasPaidAfterReminder && r.unpaidCount === 0);
        const paidAfter2 = reminded.filter(r => r.totalReminders === 2 && r.hasPaidAfterReminder && r.unpaidCount === 0);
        const stillUnpaid3Plus = reminded.filter(r => r.totalReminders >= 3 && r.unpaidCount > 0);
        const totalReminded = reminded.length;

        return {
            totalReminded,
            paidAfter1: paidAfter1.length,
            paidAfter2: paidAfter2.length,
            stillUnpaid3Plus: stillUnpaid3Plus.length,
            paidAfter1Pct: totalReminded > 0 ? Math.round((paidAfter1.length / totalReminded) * 100) : 0,
            paidAfter2Pct: totalReminded > 0 ? Math.round((paidAfter2.length / totalReminded) * 100) : 0,
            stillUnpaid3PlusPct: totalReminded > 0 ? Math.round((stillUnpaid3Plus.length / totalReminded) * 100) : 0,
        };
    }, [reminderData]);

    // Unique class names for filter
    const classNames = useMemo(() => {
        const names = new Set<string>();
        for (const r of reminderData) {
            r.className.split(', ').forEach(n => { if (n && n !== 'N/A') names.add(n); });
        }
        return Array.from(names).sort();
    }, [reminderData]);

    // Summary
    const totalRemindersSent = reminderData.reduce((s, r) => s + r.totalReminders, 0);
    const totalDebtAmount = reminderData.filter(r => r.unpaidCount > 0).reduce((s, r) => s + r.totalDebt, 0);

    return (
        <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="card-base text-center p-4">
                    <p className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">{reminderData.length}</p>
                    <p className="text-xs text-gray-500 mt-1">HV đã nhắc</p>
                </div>
                <div className="card-base text-center p-4">
                    <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">{totalRemindersSent}</p>
                    <p className="text-xs text-gray-500 mt-1">Tổng lần nhắc</p>
                </div>
                <div className="card-base text-center p-4">
                    <p className="text-2xl font-bold text-amber-600 dark:text-amber-400">{reminderData.filter(r => r.unpaidCount > 0).length}</p>
                    <p className="text-xs text-gray-500 mt-1">Chưa đóng HP</p>
                </div>
                <div className="card-base text-center p-4">
                    <p className="text-2xl font-bold text-red-600 dark:text-red-400">{totalDebtAmount.toLocaleString('vi-VN')}₫</p>
                    <p className="text-xs text-gray-500 mt-1">Tổng nợ</p>
                </div>
            </div>

            {/* Effectiveness Analysis */}
            {effectivenessStats.totalReminded > 0 && (
            <div className="card-base">
                <h3 className="font-bold text-lg mb-4">📊 Phân tích hiệu quả nhắc nợ</h3>
                <div className="space-y-3">
                    <div>
                        <div className="flex justify-between text-sm mb-1">
                            <span>✅ Nhắc 1 lần → đóng HP</span>
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">{effectivenessStats.paidAfter1} HV ({effectivenessStats.paidAfter1Pct}%)</span>
                        </div>
                        <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full transition-all duration-500" style={{ width: `${effectivenessStats.paidAfter1Pct}%` }}></div>
                        </div>
                    </div>
                    <div>
                        <div className="flex justify-between text-sm mb-1">
                            <span>🔄 Nhắc 2 lần → đóng HP</span>
                            <span className="font-semibold text-amber-600 dark:text-amber-400">{effectivenessStats.paidAfter2} HV ({effectivenessStats.paidAfter2Pct}%)</span>
                        </div>
                        <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                            <div className="h-full bg-amber-500 rounded-full transition-all duration-500" style={{ width: `${effectivenessStats.paidAfter2Pct}%` }}></div>
                        </div>
                    </div>
                    <div>
                        <div className="flex justify-between text-sm mb-1">
                            <span>⚠️ Nhắc ≥3 lần → chưa đóng <span className="text-red-500 text-xs font-normal">(cần gọi trực tiếp)</span></span>
                            <span className="font-semibold text-red-600 dark:text-red-400">{effectivenessStats.stillUnpaid3Plus} HV ({effectivenessStats.stillUnpaid3PlusPct}%)</span>
                        </div>
                        <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                            <div className="h-full bg-red-500 rounded-full transition-all duration-500" style={{ width: `${effectivenessStats.stillUnpaid3PlusPct}%` }}></div>
                        </div>
                    </div>
                </div>
            </div>
            )}

            {/* Filters */}
            <div className="flex flex-wrap gap-3">
                <select value={classFilter} onChange={e => setClassFilter(e.target.value)} className="form-select text-sm py-1.5 px-3 rounded-lg">
                    <option value="all">Tất cả lớp</option>
                    {classNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className="form-select text-sm py-1.5 px-3 rounded-lg">
                    <option value="all">Tất cả trạng thái</option>
                    <option value="unpaid">Chưa đóng</option>
                    <option value="paid">Đã đóng</option>
                </select>
                <span className="text-sm text-gray-500 self-center ml-auto">({filteredData.length} kết quả)</span>
            </div>

            {/* Detail Table */}
            <div className="card-base overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b dark:border-gray-700 text-left">
                            <th className="py-2.5 px-3 font-semibold">Học viên</th>
                            <th className="py-2.5 px-3 font-semibold hidden md:table-cell">Lớp</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Số tiền nợ</th>
                            <th className="py-2.5 px-3 font-semibold text-center" title="Cá nhân / Nhóm">Lần nhắc</th>
                            <th className="py-2.5 px-3 font-semibold hidden sm:table-cell">Nhắc gần nhất</th>
                            <th className="py-2.5 px-3 font-semibold text-center">Trạng thái</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredData.length === 0 ? (
                            <tr><td colSpan={6} className="py-10 text-center text-gray-400">Chưa có dữ liệu nhắc nợ</td></tr>
                        ) : filteredData.map(row => (
                            <tr key={row.studentId} className="border-b dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors">
                                <td className="py-2.5 px-3">
                                    <p className="font-medium">{row.studentName}</p>
                                    <p className="text-xs text-gray-500 md:hidden">{row.className}</p>
                                </td>
                                <td className="py-2.5 px-3 text-gray-600 dark:text-gray-400 hidden md:table-cell">{row.className}</td>
                                <td className="py-2.5 px-3 text-right font-semibold">
                                    {row.totalDebt > 0 ? (
                                        <span className="text-red-600 dark:text-red-400">{row.totalDebt.toLocaleString('vi-VN')}₫</span>
                                    ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400">0₫</span>
                                    )}
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                    <span className={`inline-flex items-center justify-center min-w-[28px] h-7 rounded-full text-xs font-bold px-2 ${
                                        row.totalReminders >= 3 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' :
                                        row.totalReminders >= 2 ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' :
                                        'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                                    }`} title={`Cá nhân: ${row.individualReminders} | Nhóm: ${row.groupReminders}`}>
                                        {row.totalReminders}
                                    </span>
                                </td>
                                <td className="py-2.5 px-3 text-gray-500 text-xs hidden sm:table-cell">
                                    {row.lastReminderDate ? formatReminderDate(row.lastReminderDate) : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                    {row.unpaidCount > 0 ? (
                                        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 bg-red-50 dark:bg-red-900/20 dark:text-red-400 px-2 py-0.5 rounded-full">
                                            Nợ {row.unpaidCount} HĐ
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 dark:text-emerald-400 px-2 py-0.5 rounded-full">
                                            ✓ Đã đóng
                                        </span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};
