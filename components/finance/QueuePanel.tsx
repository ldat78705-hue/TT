import React, { useState, useEffect, useCallback } from 'react';
import { getQueueStatus, queueRetryFailed } from '../../services/api';
import type { SendJob } from '../../types';

interface QueuePanelProps {
  jobId: string;
  onClose: () => void;
  onComplete?: (job: SendJob) => void;
  onRetry?: (newJobId: string) => void; // ✅ FIX M3: callback instead of reload
  messageType?: 'tuition' | 'overdue'; // ✅ Pass through for retry log type
}

export function QueuePanel({ jobId, onClose, onComplete, onRetry, messageType }: QueuePanelProps) {
  const [job, setJob] = useState<SendJob | null>(null);
  const [error, setError] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const result = await getQueueStatus(jobId);
      if (result.success && result.job) {
        setJob(result.job);
        if (result.job.status === 'completed' || result.job.status === 'partial' || result.job.status === 'failed') {
          onComplete?.(result.job);
        }
      }
    } catch (err: any) {
      setError(err.message || 'Lỗi kiểm tra trạng thái');
    }
  }, [jobId, onComplete]);

  // ✅ FIX M2: Only depend on jobId, not job?.status (prevents re-creating interval)
  useEffect(() => {
    fetchStatus();
    const interval = setInterval(async () => {
      const result = await getQueueStatus(jobId);
      if (result.success && result.job) {
        setJob(result.job);
        const st = result.job.status;
        if (st === 'completed' || st === 'partial' || st === 'failed') {
          clearInterval(interval);
          onComplete?.(result.job);
        }
      }
    }, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const isActive = job && (job.status === 'queued' || job.status === 'processing');
  const isDone = job && (job.status === 'completed' || job.status === 'partial' || job.status === 'failed');
  const progress = job?.progress || { sent: 0, failed: 0, skipped: 0 };
  const total = job?.totalStudents || 0;
  const doneCount = progress.sent + progress.failed + progress.skipped;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  const failedResults = (job?.results || []).filter(r => r.status === 'failed');

  const handleRetry = async () => {
    if (failedResults.length === 0) return;
    setRetrying(true);
    try {
      const retryStudents = failedResults.map(r => ({
        studentId: r.studentId,
        name: r.studentName,
        parentName: (r as any).parentName || '', // ✅ FIX R1: Include parentName for template
        parentPhone: r.phone,
        invoiceId: r.invoiceId,
        amount: r.amount || 0,
        className: (r as any).className || '', // ✅ FIX R1: Include className for template
        invoiceMonth: (r as any).invoiceMonth || '', // ✅ FIX R1: Include invoiceMonth for deadline
      }));
      const result = await queueRetryFailed(retryStudents, messageType);
      if (result.success && result.jobId) {
        // ✅ FIX M3: Use callback instead of page reload
        if (onRetry) {
          onRetry(result.jobId);
        } else {
          window.location.reload(); // fallback
        }
      } else {
        setError(result.error || 'Gửi lại thất bại');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRetrying(false);
    }
  };

  if (error && !job) {
    return (
      <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 mb-4">
        <div className="flex items-center justify-between">
          <span className="text-red-700 dark:text-red-400">❌ {error}</span>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700">✕</button>
        </div>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-4 mb-4 animate-pulse">
        <span className="text-blue-700 dark:text-blue-400">⏳ Đang tải trạng thái...</span>
      </div>
    );
  }

  return (
    <div className={`border rounded-xl p-4 mb-4 transition-all ${
      isDone && progress.failed === 0
        ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800'
        : isDone && progress.failed > 0
        ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800'
        : 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800'
    }`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h4 className="font-semibold text-slate-800 dark:text-slate-200">
          {isActive ? `📤 Đang gửi ${messageType === 'tuition' ? 'học phí' : 'nhắc nợ'}...` : isDone && progress.failed === 0 ? '✅ Hoàn thành!' : isDone ? '⚠️ Hoàn thành (có lỗi)' : '⏳ Đang xếp hàng...'}
        </h4>
        {isDone && (
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 text-lg">✕</button>
        )}
      </div>

      {/* Progress bar */}
      <div className="relative w-full h-3 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mb-3">
        <div
          className={`absolute top-0 left-0 h-full rounded-full transition-all duration-500 ${
            isDone && progress.failed === 0 ? 'bg-emerald-500' : isDone ? 'bg-amber-500' : 'bg-blue-500'
          }`}
          style={{ width: `${pct}%` }}
        />
        {isActive && (
          <div className="absolute top-0 left-0 h-full w-full bg-gradient-to-r from-transparent via-white/30 to-transparent animate-pulse" />
        )}
      </div>

      {/* Stats */}
      <div className="flex flex-wrap gap-3 text-sm mb-2">
        <span className="text-slate-600 dark:text-slate-400">
          {doneCount}/{total} HV ({pct}%)
        </span>
        {progress.sent > 0 && (
          <span className="text-emerald-600 dark:text-emerald-400">✅ Gửi OK: {progress.sent}</span>
        )}
        {progress.skipped > 0 && (
          <span className="text-blue-600 dark:text-blue-400">⏭️ Bỏ qua: {progress.skipped}</span>
        )}
        {progress.failed > 0 && (
          <span className="text-red-600 dark:text-red-400">❌ Lỗi: {progress.failed}</span>
        )}
        {(job.skippedDuplicate || 0) > 0 && (
          <span className="text-amber-600 dark:text-amber-400">🔄 Trùng: {job.skippedDuplicate}</span>
        )}
      </div>

      {/* Completion summary */}
      {isDone && (
        <div className={`text-sm font-medium mt-1 mb-2 ${progress.failed === 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
          📊 Kết quả: {progress.sent} thành công{progress.failed > 0 ? `, ${progress.failed} thất bại` : ''}{progress.skipped > 0 ? `, ${progress.skipped} bỏ qua` : ''} / {total} HV
        </div>
      )}

      {/* Failed details */}
      {isDone && failedResults.length > 0 && (
        <div className="mt-3">
          <button
            onClick={() => setShowDetails(!showDetails)}
            className="text-sm text-red-600 dark:text-red-400 hover:underline"
          >
            {showDetails ? '▼' : '▶'} {failedResults.length} HV gửi lỗi
          </button>
          {showDetails && (
            <div className="mt-2 bg-white dark:bg-slate-800 rounded-lg border border-red-200 dark:border-red-800 p-3 max-h-40 overflow-y-auto">
              {failedResults.map((r, i) => (
                <div key={i} className="flex items-start gap-2 text-sm py-1 border-b border-slate-100 dark:border-slate-700 last:border-0">
                  <span className="text-red-500">❌</span>
                  <div>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{r.studentName}</span>
                    <span className="text-slate-500 ml-1">({r.phone})</span>
                    {r.error && <p className="text-xs text-red-500 mt-0.5">{r.error}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Retry button */}
          <button
            onClick={handleRetry}
            disabled={retrying}
            className="mt-3 px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white rounded-lg text-sm font-medium transition-colors"
          >
            {retrying ? '⏳ Đang gửi lại...' : `🔄 Gửi lại ${failedResults.length} HV lỗi`}
          </button>
        </div>
      )}
    </div>
  );
}
