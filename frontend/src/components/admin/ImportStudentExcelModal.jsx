import React, { useState, useRef, useEffect } from 'react';
import Modal from '../common/Modal';
import adminApi from '../../api/adminApi';
import { useToast } from '../../context/ToastContext';
import {
  FileSpreadsheet,
  Upload,
  Download,
  AlertCircle,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  UserCheck,
  Send,
  MailCheck,
  MailX,
  RotateCcw,
  Copy,
  Check,
} from 'lucide-react';

const ImportStudentExcelModal = ({ isOpen, onClose, onSuccess }) => {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);

  const [step, setStep] = useState('UPLOAD'); // 'UPLOAD' | 'PREVIEW' | 'PROCESSING' | 'RESULT'
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  // Dữ liệu Preview từ Backend
  const [previewData, setPreviewData] = useState(null);
  const [filterStatus, setFilterStatus] = useState('ALL'); // 'ALL' | 'VALID' | 'INVALID'

  // Tiến trình thực tế từ Backend Job
  const [jobProgress, setJobProgress] = useState(null);
  const isSubmittingRef = useRef(false);
  const pollTimerRef = useRef(null);
  const hasRefreshedListRef = useRef(false);

  // Dữ liệu kết quả sau khi Import
  const [importResult, setImportResult] = useState(null);
  const [resendingCode, setResendingCode] = useState(null);
  const [resendingAll, setResendingAll] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);
  const [resultTab, setResultTab] = useState('FAILED'); // 'FAILED' | 'ALL'

  const clearPolling = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearPolling();
    };
  }, []);

  const generateIdempotencyKey = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `imp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  };

  // Tải file Excel mẫu
  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      const response = await adminApi.getStudentExcelTemplate();
      const blob = new Blob([response.data || response], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'Template_Import_SinhVien_IUH.xlsx');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showToast('Đã tải xuống file Excel mẫu thành công', 'success');
    } catch (err) {
      showToast(err.message || 'Không thể tải file Excel mẫu', 'error');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  // Chọn file
  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext !== 'xlsx' && ext !== 'xls') {
      showToast('Chỉ chấp nhận file định dạng Excel (.xlsx, .xls)', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showToast('Kích thước file không được vượt quá 10MB', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setSelectedFile(file);
  };

  // Tải file lên để phân tích & xem trước
  const handleUploadAndPreview = async () => {
    if (!selectedFile) {
      showToast('Vui lòng chọn file Excel để tải lên', 'error');
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);

      const res = await adminApi.previewStudentExcel(formData);
      if (res.success && res.data) {
        setPreviewData(res.data);
        setStep('PREVIEW');
      } else {
        showToast(res.message || 'Lỗi khi kiểm tra dữ liệu file Excel', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Lỗi khi phân tích file Excel', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Theo dõi tiến trình thực tế của Import Job từ Backend
  const startPollingJob = (jobId) => {
    clearPolling();
    let consecutiveErrors = 0;
    const MAX_POLL_ERRORS = 15;

    const poll = async () => {
      try {
        const res = await adminApi.getImportJobStatus(jobId);
        const jobData = res?.data;
        if (!res?.success || !jobData) {
          throw new Error(res?.message || 'Không nhận được trạng thái tiến trình import');
        }

        consecutiveErrors = 0;
        setJobProgress(jobData);

        // Làm mới danh sách sinh viên ngay khi giai đoạn tạo tài khoản đã xong
        if (
          !hasRefreshedListRef.current &&
          (jobData.status === 'SENDING_EMAILS' ||
            jobData.status === 'COMPLETED' ||
            jobData.status === 'INTERRUPTED') &&
          (jobData.summary?.created || 0) > 0
        ) {
          hasRefreshedListRef.current = true;
          if (onSuccess) onSuccess();
        }

        if (
          jobData.status === 'COMPLETED' ||
          jobData.status === 'INTERRUPTED' ||
          jobData.status === 'FAILED'
        ) {
          clearPolling();
          setImportResult(jobData);
          setStep('RESULT');
          setLoading(false);
          isSubmittingRef.current = false;

          if (jobData.status === 'COMPLETED') {
            showToast(jobData.message || 'Tạo tài khoản sinh viên thành công!', 'success');
          } else if (jobData.status === 'INTERRUPTED') {
            showToast(
              jobData.message || 'Tiến trình bị gián đoạn do máy chủ khởi động lại.',
              'warning'
            );
          } else {
            showToast(jobData.message || 'Tiến trình import gặp lỗi.', 'error');
          }
          return;
        }

        pollTimerRef.current = setTimeout(poll, 600);
      } catch (err) {
        consecutiveErrors += 1;
        if (consecutiveErrors <= MAX_POLL_ERRORS) {
          pollTimerRef.current = setTimeout(poll, 1000);
          return;
        }
        clearPolling();
        setLoading(false);
        isSubmittingRef.current = false;
        showToast(
          err?.message || 'Mất kết nối khi theo dõi tiến trình import. Vui lòng kiểm tra lại danh sách sinh viên.',
          'error'
        );
      }
    };

    pollTimerRef.current = setTimeout(poll, 500);
  };

  // Xác nhận tạo tài khoản cho các dòng hợp lệ
  const handleConfirmImport = async () => {
    if (isSubmittingRef.current || loading) return;
    if (!previewData || !previewData.rows) return;

    const validRows = previewData.rows.filter((r) => r.status === 'VALID');
    if (validRows.length === 0) {
      showToast('Không có dòng dữ liệu hợp lệ nào để tạo tài khoản', 'error');
      return;
    }

    const confirmMsg = `Xác nhận tạo tài khoản cho ${validRows.length} sinh viên hợp lệ?\n(Hệ thống sẽ bỏ qua ${
      (previewData.summary?.error || 0) + (previewData.summary?.existed || 0)
    } dòng lỗi hoặc đã tồn tại)`;

    if (!window.confirm(confirmMsg)) return;

    isSubmittingRef.current = true;
    hasRefreshedListRef.current = false;
    setLoading(true);

    try {
      const idempotencyKey = generateIdempotencyKey();
      const res = await adminApi.confirmImportStudents(validRows, {
        idempotencyKey,
        asyncMode: true,
      });

      if (res?.success && res?.data) {
        const jobData = res.data;
        setJobProgress(jobData);

        if (
          jobData.jobId &&
          ['QUEUED', 'CREATING_ACCOUNTS', 'SENDING_EMAILS'].includes(jobData.status)
        ) {
          setStep('PROCESSING');
          startPollingJob(jobData.jobId);
        } else {
          // Trường hợp job đã hoàn tất ngay lập tức
          setImportResult(jobData);
          setStep('RESULT');
          setLoading(false);
          isSubmittingRef.current = false;
          showToast(res.message || 'Tạo tài khoản sinh viên thành công!', 'success');
          if (onSuccess) onSuccess();
        }
      } else {
        setLoading(false);
        isSubmittingRef.current = false;
        showToast(res?.message || 'Lỗi khi khởi tạo tiến trình import', 'error');
      }
    } catch (err) {
      setLoading(false);
      isSubmittingRef.current = false;
      showToast(err.message || 'Lỗi khi tạo tài khoản từ file Excel', 'error');
    }
  };

  // Sao chép văn bản vào clipboard
  const handleCopyText = (text, key) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    showToast('Đã sao chép vào bộ nhớ tạm', 'success');
    setTimeout(() => setCopiedKey(null), 2500);
  };

  // Sao chép toàn bộ danh sách tài khoản & mật khẩu gửi email thất bại
  const handleCopyAllFailed = () => {
    if (!importResult?.failedEmails || importResult.failedEmails.length === 0) return;
    const text = importResult.failedEmails
      .map(
        (item, idx) =>
          `${idx + 1}. MSSV: ${item.mssv} | Họ tên: ${item.fullName} | Email: ${item.email} | Mật khẩu: ${
            item.password || '—'
          }`
      )
      .join('\n');
    handleCopyText(text, 'all-failed');
    showToast(`Đã sao chép danh sách ${importResult.failedEmails.length} tài khoản gửi lỗi!`, 'success');
  };

  // Gửi lại email thông tin đăng nhập cho 1 sinh viên
  const handleResendSingleEmail = async (student) => {
    if (!student || !student.mssv) return;
    setResendingCode(student.mssv);
    try {
      const res = await adminApi.resendStudentCredentials({
        mssv: student.mssv,
        jobId: importResult?.jobId || undefined,
      });
      const itemResult = res?.data?.results?.[0];
      if (res?.success && itemResult?.success) {
        showToast(`Đã cấp lại mật khẩu và máy chủ SMTP đã tiếp nhận email cho sinh viên ${student.mssv}!`, 'success');
        setImportResult((prev) => {
          if (!prev) return prev;
          const wasUnknown = (prev.unknownEmails || []).some((u) => u.mssv === student.mssv);
          const updatedFailed = (prev.failedEmails || []).filter((f) => f.mssv !== student.mssv);
          const updatedUnknown = (prev.unknownEmails || []).filter((u) => u.mssv !== student.mssv);
          const currentSuccess = prev.summary?.emailSuccess || 0;
          const currentFailed = prev.summary?.emailFailed || 0;
          const currentUnknown = prev.summary?.emailUnknown || 0;
          return {
            ...prev,
            failedEmails: updatedFailed,
            unknownEmails: updatedUnknown,
            createdStudents: (prev.createdStudents || []).map((c) =>
              c.mssv === student.mssv
                ? { ...c, emailSent: true, emailUnknown: false, emailStatus: 'SENT', emailError: null }
                : c
            ),
            summary: {
              ...prev.summary,
              emailSuccess: currentSuccess + 1,
              emailFailed: wasUnknown ? currentFailed : Math.max(0, currentFailed - 1),
              emailUnknown: wasUnknown ? Math.max(0, currentUnknown - 1) : currentUnknown,
            },
          };
        });
      } else {
        const errDesc = itemResult?.emailError || itemResult?.error || res?.message || 'Gửi lại email thất bại';
        showToast(`Gửi email cho ${student.mssv} thất bại: ${errDesc}. Mật khẩu mới đã được cập nhật.`, 'warning');
        if (itemResult?.newPassword) {
          setImportResult((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              failedEmails: (prev.failedEmails || []).map((f) =>
                f.mssv === student.mssv
                  ? { ...f, password: itemResult.newPassword, error: errDesc }
                  : f
              ),
              createdStudents: (prev.createdStudents || []).map((c) =>
                c.mssv === student.mssv
                  ? { ...c, password: itemResult.newPassword, emailSent: false, emailError: errDesc }
                  : c
              ),
            };
          });
        }
      }
    } catch (err) {
      showToast(err.message || 'Lỗi khi gửi lại email', 'error');
    } finally {
      setResendingCode(null);
    }
  };

  // Gửi lại email cho tất cả sinh viên bị thất bại
  const handleResendAllFailedEmails = async () => {
    const failedList = importResult?.failedEmails || [];
    if (failedList.length === 0) return;

    setResendingAll(true);
    try {
      const mssvs = failedList.map((f) => f.mssv);
      const res = await adminApi.resendStudentCredentials({
        mssvs,
        jobId: importResult?.jobId || undefined,
      });
      if (res?.success) {
        const results = res.data?.results || [];
        const successList = results.filter((r) => r.success);
        const successes = successList.map((r) => r.mssv);
        showToast(res.message || `Đã xử lý gửi lại cho ${failedList.length} sinh viên`, 'success');

        setImportResult((prev) => {
          if (!prev) return prev;
          const remainingFailed = (prev.failedEmails || [])
            .filter((f) => !successes.includes(f.mssv))
            .map((f) => {
              const match = results.find((r) => r.mssv === f.mssv);
              if (match) {
                const errText = match.emailError || match.error || f.error;
                return {
                  ...f,
                  password: match.newPassword || f.password,
                  error: errText,
                };
              }
              return f;
            });
          return {
            ...prev,
            failedEmails: remainingFailed,
            createdStudents: (prev.createdStudents || []).map((c) => {
              if (successes.includes(c.mssv)) {
                return { ...c, emailSent: true, emailUnknown: false, emailStatus: 'SENT', emailError: null };
              }
              const match = results.find((r) => r.mssv === c.mssv);
              if (match && match.newPassword) {
                return {
                  ...c,
                  password: match.newPassword,
                  emailError: match.emailError || match.error || c.emailError,
                };
              }
              return c;
            }),
            summary: {
              ...prev.summary,
              emailSuccess: (prev.summary?.emailSuccess || 0) + successes.length,
              emailFailed: remainingFailed.length,
            },
          };
        });
      } else {
        showToast(res?.message || 'Có lỗi khi gửi lại email', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Lỗi khi gửi lại email', 'error');
    } finally {
      setResendingAll(false);
    }
  };

  // Đặt lại modal về trạng thái ban đầu (chặn đóng khi tiến trình import đang chạy)
  const handleResetModal = () => {
    if (step === 'PROCESSING' || loading) {
      showToast('Tiến trình import đang chạy, vui lòng chờ hoàn tất trước khi đóng cửa sổ.', 'warning');
      return;
    }
    clearPolling();
    isSubmittingRef.current = false;
    hasRefreshedListRef.current = false;
    setStep('UPLOAD');
    setSelectedFile(null);
    setPreviewData(null);
    setJobProgress(null);
    setImportResult(null);
    setFilterStatus('ALL');
    setResendingCode(null);
    setResendingAll(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClose();
  };

  // Lọc dòng hiển thị theo trạng thái
  const filteredRows = (previewData?.rows || []).filter((row) => {
    if (filterStatus === 'VALID') return row.status === 'VALID';
    if (filterStatus === 'INVALID') return row.status === 'ERROR' || row.status === 'EXISTED';
    return true;
  });

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleResetModal}
      title="Import danh sách sinh viên bằng Excel"
      subtitle="Tải danh sách sinh viên từ file Excel, kiểm tra hợp lệ và tự động khởi tạo tài khoản"
      maxWidth="max-w-4xl"
    >
      <div className="p-4 sm:p-6 space-y-5">
        {/* ================= BƯỚC 1: CHỌN FILE VÀ TẢI MẪU ================= */}
        {step === 'UPLOAD' && (
          <div className="space-y-5">
            {/* Hướng dẫn và tải file mẫu */}
            <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <FileSpreadsheet className="w-5 h-5 text-[#123891] shrink-0 mt-0.5" />
                <div className="text-xs text-slate-700 space-y-1">
                  <p className="font-bold text-[#123891]">Quy định chuẩn dữ liệu Excel:</p>
                  <ul className="list-disc list-inside text-slate-600 space-y-0.5 text-[11px]">
                    <li>Các cột bắt buộc: <strong>STT, MSSV, Họ và tên, Email, Lớp</strong></li>
                    <li>MSSV gồm đúng <strong>8 chữ số</strong></li>
                    <li>Email chấp nhận mọi nhà cung cấp hợp lệ (Gmail, Outlook, IUH...), không bắt buộc dùng email IUH và không yêu cầu MSSV trùng đầu email</li>
                  </ul>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                disabled={downloadingTemplate}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white hover:bg-blue-50 text-[#123891] border border-blue-200 rounded-xl text-xs font-bold shadow-2xs transition shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>{downloadingTemplate ? 'Đang tải...' : 'Tải file Excel mẫu'}</span>
              </button>
            </div>

            {/* Vùng tải file lên */}
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-[#123891] rounded-2xl p-8 text-center cursor-pointer transition bg-slate-50/50 hover:bg-blue-50/20 group"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx, .xls"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="w-12 h-12 mx-auto rounded-2xl bg-blue-100/70 text-[#123891] flex items-center justify-center group-hover:scale-110 transition shadow-xs">
                <Upload className="w-6 h-6" />
              </div>
              <p className="mt-3 text-sm font-bold text-slate-800">
                {selectedFile ? selectedFile.name : 'Nhấn để chọn file Excel hoặc kéo thả vào đây'}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {selectedFile
                  ? `Dung lượng: ${(selectedFile.size / 1024).toFixed(1)} KB`
                  : 'Hỗ trợ định dạng .xlsx, .xls (tối đa 10MB)'}
              </p>
            </div>

            {/* Nút hành động Bước 1 */}
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleResetModal}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleUploadAndPreview}
                disabled={!selectedFile || loading}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Đang kiểm tra dữ liệu...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Kiểm tra dữ liệu</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* ================= BƯỚC 2: XEM TRƯỚC DỮ LIỆU (PREVIEW) ================= */}
        {step === 'PREVIEW' && previewData && (
          <div className="space-y-4">
            {/* Thẻ tóm tắt kết quả kiểm tra */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-center">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                  Tổng số dòng
                </span>
                <span className="text-xl font-black text-slate-800">
                  {previewData.summary?.total || 0}
                </span>
              </div>
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-center">
                <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wider block">
                  Hợp lệ
                </span>
                <span className="text-xl font-black text-emerald-600">
                  {previewData.summary?.valid || 0}
                </span>
              </div>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-center">
                <span className="text-[11px] font-semibold text-rose-700 uppercase tracking-wider block">
                  Lỗi dữ liệu
                </span>
                <span className="text-xl font-black text-rose-600">
                  {previewData.summary?.error || 0}
                </span>
              </div>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-center">
                <span className="text-[11px] font-semibold text-amber-700 uppercase tracking-wider block">
                  Đã tồn tại
                </span>
                <span className="text-xl font-black text-amber-600">
                  {previewData.summary?.existed || 0}
                </span>
              </div>
            </div>

            {/* Thanh công cụ lọc */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1">
              <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setFilterStatus('ALL')}
                  className={`px-3 py-1 text-xs font-semibold rounded-lg transition cursor-pointer ${
                    filterStatus === 'ALL'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tất cả ({previewData.summary?.total || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('VALID')}
                  className={`px-3 py-1 text-xs font-semibold rounded-lg transition cursor-pointer ${
                    filterStatus === 'VALID'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-emerald-700 hover:text-emerald-900'
                  }`}
                >
                  Hợp lệ ({previewData.summary?.valid || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('INVALID')}
                  className={`px-3 py-1 text-xs font-semibold rounded-lg transition cursor-pointer ${
                    filterStatus === 'INVALID'
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'text-rose-700 hover:text-rose-900'
                  }`}
                >
                  Lỗi / Đã có ({(previewData.summary?.error || 0) + (previewData.summary?.existed || 0)})
                </button>
              </div>

              <span className="text-xs text-slate-500">
                Hiển thị <strong>{filteredRows.length}</strong> dòng
              </span>
            </div>

            {/* Bảng xem trước dữ liệu */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-bold text-slate-700 w-12 text-center">STT</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700 w-24">MSSV</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700">Họ và tên</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700">Email</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700 w-28">Lớp</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700 w-28 text-center">Trạng thái</th>
                    <th className="py-2.5 px-3 font-bold text-slate-700">Ghi chú / Chi tiết lỗi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        Không có dòng dữ liệu nào phù hợp với bộ lọc
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => {
                      const isValid = row.status === 'VALID';
                      const isExisted = row.status === 'EXISTED';
                      return (
                        <tr
                          key={idx}
                          className={`hover:bg-slate-50/80 transition ${
                            !isValid ? (isExisted ? 'bg-amber-50/30' : 'bg-rose-50/30') : ''
                          }`}
                        >
                          <td className="py-2 px-3 text-center text-slate-500 font-mono">
                            {row.stt || idx + 1}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">
                            {row.mssv || <span className="text-rose-500 italic">Trống</span>}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-800">
                            {row.fullName || <span className="text-rose-500 italic">Trống</span>}
                          </td>
                          <td className="py-2 px-3 text-slate-600 font-mono text-[11px]">
                            {row.email || <span className="text-rose-500 italic">Trống</span>}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            {row.className || <span className="text-rose-500 italic">Trống</span>}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {isValid && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                <CheckCircle2 className="w-3 h-3" /> Hợp lệ
                              </span>
                            )}
                            {isExisted && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                <AlertTriangle className="w-3 h-3" /> Đã tồn tại
                              </span>
                            )}
                            {row.status === 'ERROR' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                                <XCircle className="w-3 h-3" /> Lỗi dữ liệu
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {row.errors && row.errors.length > 0 ? (
                              <ul className="text-[11px] text-rose-600 space-y-0.5">
                                {row.errors.map((err, errIdx) => (
                                  <li key={errIdx} className="flex items-center gap-1">
                                    <span className="w-1 h-1 rounded-full bg-rose-500 shrink-0" />
                                    <span>{err}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-[11px] text-emerald-600 font-medium">Sẵn sàng tạo</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Lưu ý hệ thống */}
            <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-xs text-amber-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Lưu ý:</strong> Chỉ các dòng có trạng thái <strong>Hợp lệ</strong> mới được tạo tài khoản.
                Các dòng lỗi hoặc trùng lặp sẽ tự động bị bỏ qua để đảm bảo tính toàn vẹn dữ liệu.
              </span>
            </div>

            {/* Nút hành động Bước 2 */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setStep('UPLOAD')}
                disabled={loading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                ← Chọn file khác
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetModal}
                  disabled={loading}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={(previewData.summary?.valid || 0) === 0 || loading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Đang tạo tài khoản...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-4 h-4" />
                      <span>Tạo {previewData.summary?.valid || 0} tài khoản sinh viên</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= BƯỚC 2.5: TIẾN TRÌNH IMPORT THỰC TẾ ================= */}
        {step === 'PROCESSING' && jobProgress && (
          <div className="space-y-5 py-4">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shadow-xs">
                <RefreshCw className="w-7 h-7 animate-spin" />
              </div>
              <h4 className="text-base font-bold text-slate-900">
                {jobProgress.status === 'SENDING_EMAILS'
                  ? 'Đang gửi email thông tin tài khoản qua SMTP...'
                  : jobProgress.status === 'CREATING_ACCOUNTS'
                  ? 'Đang khởi tạo tài khoản & hồ sơ sinh viên...'
                  : 'Đang chuẩn bị dữ liệu import...'}
              </h4>
              <p className="text-xs text-slate-500">
                Tiến trình được cập nhật trực tiếp từ máy chủ. Vui lòng không đóng cửa sổ này.
              </p>
            </div>

            {/* Thanh tiến trình Giai đoạn 1: Tạo tài khoản */}
            {(() => {
              const s = jobProgress.summary || {};
              const totalReq = s.totalRequested || 0;
              const processedAcc = s.processedAccounts || 0;
              const accPercent = totalReq > 0 ? Math.min(100, Math.round((processedAcc / totalReq) * 100)) : 0;
              const emailTotal = s.emailTotal || 0;
              const emailProcessed = s.emailProcessed || 0;
              const emailPercent = emailTotal > 0 ? Math.min(100, Math.round((emailProcessed / emailTotal) * 100)) : 0;

              return (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800">
                        1. Xử lý & Tạo tài khoản sinh viên
                      </span>
                      <span className="font-mono font-bold text-[#123891]">
                        {processedAcc} / {totalReq} ({accPercent}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#123891] rounded-full transition-all duration-300"
                        style={{ width: `${accPercent}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                      <span>
                        Đã tạo tài khoản: <strong className="text-emerald-700">{s.created || 0}</strong>
                      </span>
                      <span>
                        Bỏ qua / Lỗi: <strong className="text-amber-700">{s.skipped || 0}</strong>
                      </span>
                    </div>
                  </div>

                  {/* Thanh tiến trình Giai đoạn 2: Gửi email (chỉ hiện khi không tắt email) */}
                  {!s.emailDisabled && (
                    <div className="p-4 rounded-2xl bg-blue-50/40 border border-blue-200/80 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">
                          2. Gửi email thông tin đăng nhập (SMTP)
                        </span>
                        <span className="font-mono font-bold text-emerald-700">
                          {emailTotal > 0 ? `${emailProcessed} / ${emailTotal} (${emailPercent}%)` : 'Đang chờ tạo tài khoản...'}
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                          style={{ width: `${emailPercent}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                        <span>
                          SMTP tiếp nhận: <strong className="text-emerald-700">{s.emailSuccess || 0}</strong>
                        </span>
                        <span>
                          Thất bại: <strong className="text-rose-600">{s.emailFailed || 0}</strong>
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* ================= BƯỚC 3: KẾT QUẢ IMPORT ================= */}
        {step === 'RESULT' && importResult && (
          <div className="space-y-5 py-2">
            {/* Tiêu đề & Icon trạng thái */}
            <div className="text-center">
              <div
                className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center shadow-xs ${
                  importResult.status === 'INTERRUPTED' ||
                  importResult.status === 'FAILED' ||
                  (importResult.summary?.emailFailed || 0) > 0 ||
                  (importResult.summary?.emailUnknown || 0) > 0
                    ? 'bg-amber-100 text-amber-600'
                    : 'bg-emerald-100 text-emerald-600'
                }`}
              >
                {importResult.status === 'INTERRUPTED' ||
                importResult.status === 'FAILED' ||
                (importResult.summary?.emailFailed || 0) > 0 ||
                (importResult.summary?.emailUnknown || 0) > 0 ? (
                  <AlertTriangle className="w-8 h-8" />
                ) : (
                  <CheckCircle2 className="w-8 h-8" />
                )}
              </div>

              <h4 className="text-lg font-bold text-slate-900 mt-3">
                {importResult.status === 'INTERRUPTED'
                  ? 'Tiến trình bị gián đoạn do máy chủ khởi động lại'
                  : importResult.summary?.emailDisabled
                  ? 'Khởi tạo tài khoản thành công (Email tự động đang tắt)'
                  : (importResult.summary?.emailFailed || 0) > 0 || (importResult.summary?.emailUnknown || 0) > 0
                  ? 'Tạo tài khoản thành công (Có email chưa gửi hoặc chưa xác định)'
                  : 'Khởi tạo tài khoản & Gửi email thành công!'}
              </h4>
              <p className="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
                {importResult.status === 'INTERRUPTED'
                  ? 'Các tài khoản đã tạo thành công được bảo toàn trong cơ sở dữ liệu. Với các email chưa gửi được, bạn có thể bấm Gửi lại; với email ở trạng thái Chưa xác định, hãy kiểm tra trước khi gửi lại để tránh gửi trùng.'
                  : importResult.summary?.emailDisabled
                  ? 'Tất cả tài khoản sinh viên đã được khởi tạo và lưu an toàn vào cơ sở dữ liệu. Tính năng gửi email thông tin đăng nhập đang tắt trong Cấu hình Email hệ thống.'
                  : (importResult.summary?.emailFailed || 0) > 0
                  ? 'Tất cả tài khoản sinh viên đã được lưu an toàn trong cơ sở dữ liệu. Máy chủ SMTP gặp lỗi khi gửi một số email. Quản trị viên có thể bấm Gửi lại email cho các tài khoản lỗi.'
                  : 'Tất cả tài khoản sinh viên đã được khởi tạo và email thông tin đăng nhập đã được chuyển đến máy chủ thư.'}
              </p>
            </div>

            {/* Bảng thống kê 6 chỉ số chi tiết theo đúng quy chuẩn */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                <span className="text-[11px] font-semibold text-slate-500 block">Tổng số dòng</span>
                <span className="text-xl font-bold text-slate-800 mt-0.5 block">
                  {previewData?.summary?.total || importResult.summary?.totalRequested || 0}
                </span>
                <span className="text-[10px] text-slate-400 block">trong file Excel</span>
              </div>

              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-center">
                <span className="text-[11px] font-semibold text-[#123891] block">Tạo tài khoản</span>
                <span className="text-xl font-bold text-[#123891] mt-0.5 block">
                  {importResult.summary?.created || 0}
                </span>
                <span className="text-[10px] text-blue-600 block">thành công</span>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
                <span className="text-[11px] font-semibold text-emerald-700 block">Email tiếp nhận</span>
                <span className="text-xl font-bold text-emerald-600 mt-0.5 block">
                  {importResult.summary?.emailSuccess || 0}
                </span>
                <span className="text-[10px] text-emerald-600 block">SMTP chấp nhận</span>
              </div>

              <div
                className={`p-3 rounded-xl text-center border ${
                  (importResult.summary?.emailFailed || 0) > 0
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <span className="text-[11px] font-semibold block">Gửi email</span>
                <span
                  className={`text-xl font-bold mt-0.5 block ${
                    (importResult.summary?.emailFailed || 0) > 0 ? 'text-rose-600' : 'text-slate-400'
                  }`}
                >
                  {importResult.summary?.emailFailed || 0}
                </span>
                <span className="text-[10px] block opacity-80">thất bại</span>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-center">
                <span className="text-[11px] font-semibold text-amber-700 block">Bỏ qua đã có</span>
                <span className="text-xl font-bold text-amber-600 mt-0.5 block">
                  {previewData?.summary?.existed || 0}
                </span>
                <span className="text-[10px] text-amber-600 block">trùng trong DB</span>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                <span className="text-[11px] font-semibold text-slate-600 block">Dữ liệu lỗi</span>
                <span className="text-xl font-bold text-slate-600 mt-0.5 block">
                  {previewData?.summary?.error || 0}
                </span>
                <span className="text-[10px] text-slate-400 block">không hợp lệ</span>
              </div>
            </div>

            {/* Cảnh báo riêng cho các email trạng thái CHƯA XÁC ĐỊNH (khi backend restart đúng lúc đang gửi SMTP) */}
            {importResult.unknownEmails && importResult.unknownEmails.length > 0 && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-2.5 text-left">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <h5 className="text-xs font-bold text-amber-900">
                      Email ở trạng thái Chưa xác định ({importResult.unknownEmails.length})
                    </h5>
                    <p className="text-[11px] text-amber-800">
                      Máy chủ khởi động lại đúng lúc đang truyền qua SMTP (SMTP có thể đã hoặc chưa tiếp nhận). Hãy kiểm tra hộp thư hoặc xác nhận với sinh viên trước khi chủ động bấm Gửi lại.
                    </p>
                  </div>
                </div>
                <div className="max-h-40 overflow-y-auto rounded-xl border border-amber-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-amber-100/60 text-amber-900 uppercase text-[10px] sticky top-0">
                      <tr>
                        <th className="py-2 px-3">MSSV</th>
                        <th className="py-2 px-3">Họ và tên</th>
                        <th className="py-2 px-3">Email</th>
                        <th className="py-2 px-3 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {importResult.unknownEmails.map((uItem, uIdx) => (
                        <tr key={uIdx}>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">{uItem.mssv}</td>
                          <td className="py-2 px-3 text-slate-700">{uItem.fullName}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600">{uItem.email}</td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleResendSingleEmail(uItem)}
                              disabled={resendingCode === uItem.mssv || resendingAll}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                            >
                              {resendingCode === uItem.mssv ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3" />
                              )}
                              <span>Gửi lại</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Thanh Tab chuyển chế độ xem */}
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
              <button
                type="button"
                onClick={() => setResultTab('FAILED')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  resultTab === 'FAILED'
                    ? 'bg-rose-100 text-rose-800'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <MailX className="w-4 h-4" />
                <span>Tài khoản gửi email thất bại</span>
                <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-rose-200 text-rose-800 font-bold">
                  {importResult.failedEmails?.length || 0}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setResultTab('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  resultTab === 'ALL'
                    ? 'bg-blue-100 text-[#123891]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <UserCheck className="w-4 h-4" />
                <span>Tất cả tài khoản vừa tạo</span>
                <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-blue-200 text-[#123891] font-bold">
                  {importResult.createdStudents?.length || 0}
                </span>
              </button>
            </div>

            {/* TAB 1: Danh sách tài khoản gửi email thất bại */}
            {resultTab === 'FAILED' && (
              <div className="space-y-3 text-left">
                {importResult.failedEmails && importResult.failedEmails.length > 0 ? (
                  <div className="p-4 bg-rose-50/70 border border-rose-200 rounded-2xl space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MailX className="w-5 h-5 text-rose-600 shrink-0" />
                        <div>
                          <h5 className="text-xs font-bold text-rose-800">
                            Danh sách tài khoản gửi email thất bại ({importResult.failedEmails.length})
                          </h5>
                          <p className="text-[11px] text-rose-600">
                            Tài khoản đã tạo thành công trong DB. Bạn có thể sao chép mật khẩu bên dưới hoặc bấm gửi lại.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleCopyAllFailed}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-xl text-xs font-bold shadow-2xs transition cursor-pointer"
                        >
                          {copiedKey === 'all-failed' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedKey === 'all-failed' ? 'Đã chép!' : 'Sao chép tất cả'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleResendAllFailedEmails}
                          disabled={resendingAll || resendingCode !== null}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
                        >
                          {resendingAll ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Đang gửi lại...</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-3.5 h-3.5" />
                              <span>Gửi lại tất cả</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Bảng chi tiết các email thất bại */}
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-rose-200 bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-rose-100/60 text-rose-900 uppercase text-[10px] tracking-wider sticky top-0">
                          <tr>
                            <th className="py-2 px-3">MSSV</th>
                            <th className="py-2 px-3">Họ và tên</th>
                            <th className="py-2 px-3">Email nhận</th>
                            <th className="py-2 px-3">Mật khẩu khởi tạo</th>
                            <th className="py-2 px-3">Lý do SMTP</th>
                            <th className="py-2 px-3 text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-rose-100">
                          {importResult.failedEmails.map((item, fIdx) => (
                            <tr key={fIdx} className="hover:bg-rose-50/40 transition">
                              <td className="py-2 px-3 font-mono font-bold text-slate-800">{item.mssv}</td>
                              <td className="py-2 px-3 font-medium text-slate-700">{item.fullName}</td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-600">{item.email}</td>
                              <td className="py-2 px-3">
                                <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                                  <span className="font-mono text-xs font-semibold text-slate-700">
                                    {item.password || 'Đã bảo mật'}
                                  </span>
                                  {item.password && (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyText(item.password, `failed-${item.mssv}`)}
                                      className="p-1 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded transition cursor-pointer"
                                      title="Sao chép mật khẩu"
                                    >
                                      {copiedKey === `failed-${item.mssv}` ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-rose-600 text-[11px]">
                                {item.error || 'Lỗi kết nối SMTP'}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleResendSingleEmail(item)}
                                  disabled={resendingCode === item.mssv || resendingAll}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded-lg text-[11px] font-bold transition cursor-pointer disabled:opacity-50"
                                >
                                  {resendingCode === item.mssv ? (
                                    <RefreshCw className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3 h-3" />
                                  )}
                                  <span>Gửi lại</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900 text-left space-y-1.5">
                    <p className="font-bold flex items-center gap-1.5 text-emerald-800">
                      <MailCheck className="w-4 h-4 text-emerald-600" />
                      Không có email nào gửi thất bại!
                    </p>
                    <p className="text-emerald-700 text-[11px]">
                      Máy chủ SMTP đã tiếp nhận toàn bộ email thông tin tài khoản của đợt Import này.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Tất cả tài khoản vừa tạo */}
            {resultTab === 'ALL' && (
              <div className="space-y-3 text-left">
                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] tracking-wider sticky top-0">
                      <tr>
                        <th className="py-2 px-3">MSSV</th>
                        <th className="py-2 px-3">Họ và tên</th>
                        <th className="py-2 px-3">Email</th>
                        <th className="py-2 px-3">Mật khẩu khởi tạo</th>
                        <th className="py-2 px-3 text-center">Trạng thái SMTP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(importResult.createdStudents || []).map((student, sIdx) => (
                        <tr key={sIdx} className="hover:bg-slate-50 transition">
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">{student.mssv}</td>
                          <td className="py-2 px-3 font-medium text-slate-700">{student.fullName}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600">{student.email}</td>
                          <td className="py-2 px-3">
                            <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                              <span className="font-mono text-xs font-semibold text-slate-700">
                                {student.password || 'Đã bảo mật'}
                              </span>
                              {student.password && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyText(student.password, `created-${student.mssv}`)}
                                  className="p-1 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded transition cursor-pointer"
                                  title="Sao chép mật khẩu"
                                >
                                  {copiedKey === `created-${student.mssv}` ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-center">
                            {student.emailSent ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                                <MailCheck className="w-3 h-3" />
                                Đã gửi
                              </span>
                            ) : student.emailUnknown ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800" title={student.emailError || 'Chưa xác định trạng thái gửi'}>
                                <AlertTriangle className="w-3 h-3" />
                                Chưa xác định
                              </span>
                            ) : student.emailDisabled ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700" title="Email tự động đang tắt theo cấu hình hệ thống">
                                <MailX className="w-3 h-3" />
                                Tắt gửi
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700">
                                <MailX className="w-3 h-3" />
                                Gửi lỗi
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Thông báo bảo mật hệ thống */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-left text-[11px] text-slate-600 space-y-1">
              <p className="font-bold text-slate-700 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                Lưu ý bảo mật mật khẩu khởi tạo:
              </p>
              <ul className="list-disc list-inside space-y-0.5 pl-1 text-slate-500 text-[10px]">
                <li>Hệ thống không lưu trữ mật khẩu dạng văn bản thuần trong tiến trình import, cơ sở dữ liệu hay nhật ký hệ thống; chỉ lưu mật khẩu đã băm bằng chuẩn bcrypt (cost 12).</li>
                <li>Mọi tài khoản mới tạo đều được đánh dấu bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên.</li>
                <li>Nếu email gửi thất bại, tài khoản vẫn được giữ nguyên (không tự động đổi mật khẩu). Chỉ khi quản trị viên chủ động bấm Gửi lại email thì hệ thống mới cấp mật khẩu mới để gửi lại.</li>
              </ul>
            </div>

            {/* Nút hoàn tất */}
            <div className="flex items-center justify-center pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleResetModal}
                className="px-8 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
              >
                Hoàn tất & Đóng
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default ImportStudentExcelModal;
