import React, { useMemo, useState } from 'react';
import { Transaction, TransactionType, Income, Expense, AttendanceRecord, AttendanceStatus, Invoice } from '../../types';
import { getVietnamTime } from '../../utils/date';

interface Props {
    transactions: Transaction[];
    income: Income[];
    expenses: Expense[];
    attendance: AttendanceRecord[];
    invoices?: Invoice[];
}

const MONTHS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12'];

export const DashboardCharts: React.FC<Props> = ({ transactions, income, expenses, attendance, invoices = [] }) => {
    const today = new Date(getVietnamTime());
    const thisYear = today.getFullYear();
    const [selectedYear, setSelectedYear] = useState(thisYear);

    // Available years from data
    const availableYears = useMemo(() => {
        const years = new Set<number>();
        years.add(thisYear);
        (transactions || []).forEach(t => { if (t.date) years.add(parseInt(t.date.substring(0, 4))); });
        (income || []).forEach(i => { if (i.date) years.add(parseInt(i.date.substring(0, 4))); });
        (expenses || []).forEach(e => { if (e.date) years.add(parseInt(e.date.substring(0, 4))); });
        (attendance || []).forEach(a => { if (a.date) years.add(parseInt(a.date.substring(0, 4))); });
        return Array.from(years).filter(y => y > 2000).sort((a, b) => b - a);
    }, [transactions, income, expenses, attendance, thisYear]);

    const yearStr = String(selectedYear);

    // Revenue data: 12 months
    const revenueData = useMemo(() => {
        const monthly = new Array(12).fill(0);
        (transactions || []).forEach(t => {
            if (!t.date.startsWith(yearStr)) return;
            const m = parseInt(t.date.substring(5, 7)) - 1;
            if (t.type === TransactionType.PAYMENT || t.type === TransactionType.ADJUSTMENT_CREDIT) {
                if (!t.description.toLowerCase().includes('hủy hóa đơn') && t.amount > 0) {
                    monthly[m] += t.amount;
                }
            }
        });
        (income || []).forEach(i => {
            if (!i.date.startsWith(yearStr)) return;
            const m = parseInt(i.date.substring(5, 7)) - 1;
            monthly[m] += i.amount;
        });
        return monthly;
    }, [transactions, income, yearStr]);

    // Expense data: 12 months
    const expenseData = useMemo(() => {
        const monthly = new Array(12).fill(0);
        (expenses || []).forEach(e => {
            if (!e.date.startsWith(yearStr)) return;
            const m = parseInt(e.date.substring(5, 7)) - 1;
            monthly[m] += e.amount;
        });
        return monthly;
    }, [expenses, yearStr]);

    // Attendance rate: 12 months
    const attendanceData = useMemo(() => {
        const presentByMonth = new Array(12).fill(0);
        const totalByMonth = new Array(12).fill(0);
        (attendance || []).forEach(a => {
            if (!a.date.startsWith(yearStr)) return;
            const m = parseInt(a.date.substring(5, 7)) - 1;
            if (a.status !== AttendanceStatus.UNMARKED) {
                totalByMonth[m]++;
                if (a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE) {
                    presentByMonth[m]++;
                }
            }
        });
        return Array.from({ length: 12 }, (_, i) =>
            totalByMonth[i] > 0 ? Math.round((presentByMonth[i] / totalByMonth[i]) * 100) : 0
        );
    }, [attendance, yearStr]);

    const maxRevenue = Math.max(...revenueData, ...expenseData, 1);
    const currentMonth = selectedYear === thisYear ? today.getMonth() : -1;
    const hasRevenueData = revenueData.some(v => v > 0) || expenseData.some(v => v > 0);
    const hasAttendanceData = attendanceData.some(v => v > 0);

    const totalRevenue = revenueData.reduce((a, b) => a + b, 0);
    const totalExpense = expenseData.reduce((a, b) => a + b, 0);

    // ── Invoice Analytics ──
    const thisMonthStr = `${thisYear}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const lastMonthDate = new Date(today);
    lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);
    const lastMonthStr = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

    const invoiceStats = useMemo(() => {
        const thisMonthInvs = invoices.filter(inv => inv.month === thisMonthStr);
        const lastMonthInvs = invoices.filter(inv => inv.month === lastMonthStr);

        const calc = (invs: Invoice[]) => {
            const total = invs.length;
            const paid = invs.filter(i => i.status === 'PAID');
            const unpaid = invs.filter(i => i.status === 'UNPAID');
            const paidAmount = paid.reduce((s, i) => s + i.amount, 0);
            const unpaidAmount = unpaid.reduce((s, i) => s + i.amount, 0);
            const totalAmount = paidAmount + unpaidAmount;
            // Quá hạn: UNPAID + tháng cũ hơn 1 tháng
            const overdueCount = invs.filter(i => i.status === 'UNPAID' && i.month < thisMonthStr).length;
            const overdueAmount = invs.filter(i => i.status === 'UNPAID' && i.month < thisMonthStr).reduce((s, i) => s + i.amount, 0);
            return { total, paidCount: paid.length, unpaidCount: unpaid.length, paidAmount, unpaidAmount, totalAmount, overdueCount, overdueAmount, rate: total > 0 ? Math.round((paid.length / total) * 100) : 0 };
        };

        return { thisMonth: calc(thisMonthInvs), lastMonth: calc(lastMonthInvs) };
    }, [invoices, thisMonthStr, lastMonthStr]);

    const hasInvoiceData = invoiceStats.thisMonth.total > 0 || invoiceStats.lastMonth.total > 0;

    // All unpaid invoices for donut
    const allUnpaid = useMemo(() => {
        const unpaid = invoices.filter(i => i.status === 'UNPAID');
        const overdue = unpaid.filter(i => i.month < thisMonthStr);
        const current = unpaid.filter(i => i.month >= thisMonthStr);
        const paid = invoices.filter(i => i.status === 'PAID');
        return {
            paidAmount: paid.reduce((s, i) => s + i.amount, 0),
            currentUnpaidAmount: current.reduce((s, i) => s + i.amount, 0),
            overdueAmount: overdue.reduce((s, i) => s + i.amount, 0),
            paidCount: paid.length,
            currentUnpaidCount: current.length,
            overdueCount: overdue.length,
        };
    }, [invoices, thisMonthStr]);

    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Revenue vs Expense Bar Chart */}
            <div className="card-base">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold">📊 Thu - Chi</h2>
                    <div className="flex items-center gap-3">
                        <select
                            value={selectedYear}
                            onChange={e => setSelectedYear(Number(e.target.value))}
                            className="form-select text-xs py-1 px-2 w-20"
                        >
                            {availableYears.map(y => (
                                <option key={y} value={y}>{y}</option>
                            ))}
                        </select>
                        <div className="flex items-center gap-3 text-xs">
                            <span className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-sm bg-emerald-500"></span> Thu
                            </span>
                            <span className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-sm bg-rose-400"></span> Chi
                            </span>
                        </div>
                    </div>
                </div>
                {hasRevenueData ? (
                    <div className="flex items-end gap-1 h-48">
                        {MONTHS.map((label, i) => {
                            const revH = maxRevenue > 0 ? (revenueData[i] / maxRevenue) * 100 : 0;
                            const expH = maxRevenue > 0 ? (expenseData[i] / maxRevenue) * 100 : 0;
                            const isCurrentMonth = i === currentMonth;
                            return (
                                <div key={label} className="flex-1 flex flex-col items-center gap-0.5 group relative" title={`${label}: Thu ${revenueData[i].toLocaleString('vi-VN')}₫ | Chi ${expenseData[i].toLocaleString('vi-VN')}₫`}>
                                    <div className="flex items-end gap-px w-full h-40">
                                        <div
                                            className={`flex-1 rounded-t-sm transition-all duration-300 ${isCurrentMonth ? 'bg-emerald-500' : 'bg-emerald-400/70'} group-hover:bg-emerald-500`}
                                            style={{ height: `${Math.max(revH, revenueData[i] > 0 ? 4 : 2)}%` }}
                                        />
                                        <div
                                            className={`flex-1 rounded-t-sm transition-all duration-300 ${isCurrentMonth ? 'bg-rose-400' : 'bg-rose-300/70'} group-hover:bg-rose-400`}
                                            style={{ height: `${Math.max(expH, expenseData[i] > 0 ? 4 : 2)}%` }}
                                        />
                                    </div>
                                    <span className={`text-[10px] ${isCurrentMonth ? 'font-bold text-primary' : 'text-gray-400'}`}>{label}</span>
                                    {/* Tooltip */}
                                    <div className="absolute bottom-full mb-2 hidden group-hover:block z-20">
                                        <div className="bg-gray-900 text-white text-[10px] rounded-lg px-2 py-1.5 whitespace-nowrap shadow-lg">
                                            <p className="text-emerald-300">Thu: {revenueData[i].toLocaleString('vi-VN')}₫</p>
                                            <p className="text-rose-300">Chi: {expenseData[i].toLocaleString('vi-VN')}₫</p>
                                            <p className="text-gray-300 border-t border-gray-700 mt-1 pt-1">
                                                Lợi nhuận: {(revenueData[i] - expenseData[i]).toLocaleString('vi-VN')}₫
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="flex items-center justify-center h-48 text-gray-400 text-sm">
                        <p>📭 Chưa có dữ liệu thu chi cho năm {selectedYear}</p>
                    </div>
                )}
                {/* Summary bar */}
                <div className="flex justify-between mt-3 pt-3 border-t dark:border-gray-700 text-xs">
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        Tổng thu: {totalRevenue.toLocaleString('vi-VN')}₫
                    </span>
                    <span className={`font-semibold ${totalRevenue - totalExpense >= 0 ? 'text-gray-500' : 'text-rose-500'}`}>
                        LN: {(totalRevenue - totalExpense).toLocaleString('vi-VN')}₫
                    </span>
                    <span className="text-rose-500 font-semibold">
                        Tổng chi: {totalExpense.toLocaleString('vi-VN')}₫
                    </span>
                </div>
            </div>

            {/* Attendance Rate Line Chart */}
            <div className="card-base">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold">📈 Tỉ lệ chuyên cần</h2>
                    <select
                        value={selectedYear}
                        onChange={e => setSelectedYear(Number(e.target.value))}
                        className="form-select text-xs py-1 px-2 w-20"
                    >
                        {availableYears.map(y => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>
                </div>
                {hasAttendanceData ? (
                    <div className="relative h-48">
                        {/* Grid lines */}
                        {[0, 25, 50, 75, 100].map(val => (
                            <div key={val} className="absolute w-full border-t border-dashed border-gray-200 dark:border-gray-700" style={{ bottom: `${val}%` }}>
                                <span className="absolute -left-1 -translate-y-1/2 text-[9px] text-gray-400">{val}%</span>
                            </div>
                        ))}
                        {/* Area + Line (stretched to fill) */}
                        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 720 200" preserveAspectRatio="none">
                            <defs>
                                <linearGradient id="attendGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#6366f1" />
                                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                                </linearGradient>
                            </defs>
                            <path
                                d={`M${attendanceData.map((val, i) => `${i * 60 + 30},${200 - val * 2}`).join(' L')} L${11 * 60 + 30},200 L30,200 Z`}
                                fill="url(#attendGrad)"
                                opacity="0.3"
                            />
                            <polyline
                                points={attendanceData.map((val, i) => `${i * 60 + 30},${200 - val * 2}`).join(' ')}
                                fill="none"
                                stroke="#6366f1"
                                strokeWidth="3"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                vectorEffect="non-scaling-stroke"
                            />
                        </svg>
                        {/* Dots (separate layer, not stretched) */}
                        <div className="absolute inset-0 flex">
                            {attendanceData.map((val, i) => (
                                <div key={i} className="flex-1 relative group">
                                    <div
                                        className="absolute left-1/2 -translate-x-1/2"
                                        style={{ bottom: `${val}%`, transform: `translateX(-50%) translateY(50%)` }}
                                    >
                                        <div
                                            className={`rounded-full border-2 border-white dark:border-gray-800 shadow-sm transition-transform group-hover:scale-125 ${i === currentMonth ? 'w-3 h-3 bg-indigo-500' : 'w-2.5 h-2.5 bg-indigo-300'}`}
                                        />
                                        {/* Dot tooltip */}
                                        <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 hidden group-hover:block z-20">
                                            <div className="bg-gray-900 text-white text-[10px] rounded-lg px-2 py-1 whitespace-nowrap shadow-lg">
                                                {MONTHS[i]}: {val}%
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="flex items-center justify-center h-48 text-gray-400 text-sm">
                        <p>📭 Chưa có dữ liệu chuyên cần cho năm {selectedYear}</p>
                    </div>
                )}
                {/* Labels */}
                <div className="flex mt-2">
                    {MONTHS.map((label, i) => (
                        <div key={label} className="flex-1 text-center">
                            <span className={`text-[10px] ${i === currentMonth ? 'font-bold text-primary' : 'text-gray-400'}`}>{label}</span>
                            {attendanceData[i] > 0 && (
                                <p className={`text-[9px] ${attendanceData[i] >= 80 ? 'text-green-600 dark:text-green-400' : attendanceData[i] >= 60 ? 'text-amber-600' : 'text-red-500'} font-semibold`}>
                                    {attendanceData[i]}%
                                </p>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* ── Tỷ lệ thu HP (Donut) ── */}
            {invoices.length > 0 && (
            <div className="card-base">
                <h2 className="text-lg font-bold mb-4">💰 Tỷ lệ thu học phí</h2>
                {(() => {
                    const total = allUnpaid.paidAmount + allUnpaid.currentUnpaidAmount + allUnpaid.overdueAmount;
                    if (total === 0) return <p className="text-center text-gray-400 text-sm py-8">📭 Chưa có hóa đơn</p>;
                    const paidPct = Math.round((allUnpaid.paidAmount / total) * 100);
                    const unpaidPct = Math.round((allUnpaid.currentUnpaidAmount / total) * 100);
                    const overduePct = Math.max(0, 100 - paidPct - unpaidPct);
                    // SVG donut
                    const radius = 70, cx = 90, cy = 90, circumference = 2 * Math.PI * radius;
                    const paidDash = (paidPct / 100) * circumference;
                    const unpaidDash = (unpaidPct / 100) * circumference;
                    const overdueDash = (overduePct / 100) * circumference;
                    return (
                        <div className="flex flex-col sm:flex-row items-center gap-6">
                            <div className="relative flex-shrink-0">
                                <svg width="180" height="180" viewBox="0 0 180 180">
                                    {/* Paid - green */}
                                    <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#10b981" strokeWidth="20"
                                        strokeDasharray={`${paidDash} ${circumference - paidDash}`}
                                        strokeDashoffset={circumference / 4} strokeLinecap="round" />
                                    {/* Unpaid - amber */}
                                    <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#f59e0b" strokeWidth="20"
                                        strokeDasharray={`${unpaidDash} ${circumference - unpaidDash}`}
                                        strokeDashoffset={circumference / 4 - paidDash} strokeLinecap="round" />
                                    {/* Overdue - red */}
                                    <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#ef4444" strokeWidth="20"
                                        strokeDasharray={`${overdueDash} ${circumference - overdueDash}`}
                                        strokeDashoffset={circumference / 4 - paidDash - unpaidDash} strokeLinecap="round" />
                                </svg>
                                <div className="absolute inset-0 flex flex-col items-center justify-center">
                                    <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{paidPct}%</span>
                                    <span className="text-[10px] text-gray-500">đã thu</span>
                                </div>
                            </div>
                            <div className="flex-1 space-y-3 text-sm w-full">
                                <div className="flex items-center justify-between p-2 rounded-lg bg-emerald-50 dark:bg-emerald-900/20">
                                    <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-emerald-500"></span> Đã thu ({allUnpaid.paidCount} HĐ)</span>
                                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{allUnpaid.paidAmount.toLocaleString('vi-VN')}₫</span>
                                </div>
                                <div className="flex items-center justify-between p-2 rounded-lg bg-amber-50 dark:bg-amber-900/20">
                                    <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-amber-500"></span> Chưa thu ({allUnpaid.currentUnpaidCount} HĐ)</span>
                                    <span className="font-bold text-amber-600 dark:text-amber-400">{allUnpaid.currentUnpaidAmount.toLocaleString('vi-VN')}₫</span>
                                </div>
                                <div className="flex items-center justify-between p-2 rounded-lg bg-red-50 dark:bg-red-900/20">
                                    <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-500"></span> Quá hạn ({allUnpaid.overdueCount} HĐ)</span>
                                    <span className="font-bold text-red-600 dark:text-red-400">{allUnpaid.overdueAmount.toLocaleString('vi-VN')}₫</span>
                                </div>
                            </div>
                        </div>
                    );
                })()}
            </div>
            )}

            {/* ── So sánh tháng này vs tháng trước ── */}
            {hasInvoiceData && (
            <div className="card-base">
                <h2 className="text-lg font-bold mb-4">📊 So sánh tháng</h2>
                <div className="grid grid-cols-2 gap-4">
                    {/* Tháng trước */}
                    <div className="text-center p-3 rounded-xl bg-gray-50 dark:bg-gray-700/30">
                        <p className="text-xs text-gray-500 mb-2">Tháng trước ({lastMonthStr.split('-')[1]}/{lastMonthStr.split('-')[0]})</p>
                        <p className="text-xl font-bold">{invoiceStats.lastMonth.paidCount}<span className="text-sm font-normal text-gray-500">/{invoiceStats.lastMonth.total} HĐ</span></p>
                        <p className="text-sm text-emerald-600 dark:text-emerald-400 font-semibold">{invoiceStats.lastMonth.paidAmount.toLocaleString('vi-VN')}₫</p>
                        <div className="mt-2 h-2 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${invoiceStats.lastMonth.rate}%` }}></div>
                        </div>
                        <p className="text-[10px] text-gray-500 mt-1">Tỷ lệ thu: {invoiceStats.lastMonth.rate}%</p>
                    </div>
                    {/* Tháng này */}
                    <div className="text-center p-3 rounded-xl bg-indigo-50 dark:bg-indigo-900/20 border-2 border-indigo-200 dark:border-indigo-800">
                        <p className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold mb-2">Tháng này ({thisMonthStr.split('-')[1]}/{thisMonthStr.split('-')[0]})</p>
                        <p className="text-xl font-bold">{invoiceStats.thisMonth.paidCount}<span className="text-sm font-normal text-gray-500">/{invoiceStats.thisMonth.total} HĐ</span></p>
                        <p className="text-sm text-emerald-600 dark:text-emerald-400 font-semibold">{invoiceStats.thisMonth.paidAmount.toLocaleString('vi-VN')}₫</p>
                        <div className="mt-2 h-2 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden">
                            <div className="h-full bg-indigo-500 rounded-full transition-all" style={{ width: `${invoiceStats.thisMonth.rate}%` }}></div>
                        </div>
                        <p className="text-[10px] text-gray-500 mt-1">Tỷ lệ thu: {invoiceStats.thisMonth.rate}%</p>
                    </div>
                </div>
                {/* Comparison arrows */}
                {invoiceStats.lastMonth.total > 0 && invoiceStats.thisMonth.total > 0 && (
                <div className="mt-4 pt-3 border-t dark:border-gray-700 grid grid-cols-3 gap-2 text-center text-xs">
                    {(() => {
                        const revDiff = invoiceStats.thisMonth.paidAmount - invoiceStats.lastMonth.paidAmount;
                        const rateDiff = invoiceStats.thisMonth.rate - invoiceStats.lastMonth.rate;
                        const countDiff = invoiceStats.thisMonth.paidCount - invoiceStats.lastMonth.paidCount;
                        const Arrow = ({ val, suffix = '' }: { val: number; suffix?: string }) => (
                            <span className={`font-bold ${val > 0 ? 'text-emerald-600' : val < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                                {val > 0 ? '↑' : val < 0 ? '↓' : '→'} {val > 0 ? '+' : val < 0 ? '-' : ''}{Math.abs(val).toLocaleString('vi-VN')}{suffix}
                            </span>
                        );
                        return (<>
                            <div>
                                <p className="text-gray-500 mb-1">Doanh thu</p>
                                <Arrow val={revDiff} suffix="₫" />
                            </div>
                            <div>
                                <p className="text-gray-500 mb-1">Số HV đóng</p>
                                <Arrow val={countDiff} />
                            </div>
                            <div>
                                <p className="text-gray-500 mb-1">Tỷ lệ thu</p>
                                <Arrow val={rateDiff} suffix="%" />
                            </div>
                        </>);
                    })()}
                </div>
                )}
            </div>
            )}
        </div>
    );
};
