import React, { useState, useEffect } from 'react';
import Modal from '../common/Modal';
import { formatTopicTitle } from '../../utils/textUtils';
import {
  Clock,
  Check,
  X,
  AlertCircle,
  ArrowRight,
  User,
  Calendar,
  FileText,
  Tag,
  AlertTriangle,
  Sparkles,
  Info,
} from 'lucide-react';

/**
 * TopicEditRequestModal
 * Modal hiển thị chi tiết yêu cầu chỉnh sửa đề tài do Giảng viên gửi đến TBM
 * Hỗ trợ so sánh Trước & Sau (Before & After), duyệt sửa và từ chối kèm lý do.
 */
const TopicEditRequestModal = ({
  isOpen,
  onClose,
  topic,
  onApprove,
  onReject,
  actionLoading = false,
}) => {
  const [mode, setMode] = useState('VIEW'); // 'VIEW' | 'REJECT' | 'CONFIRM_APPROVE'
  const [rejectReason, setRejectReason] = useState('');

  // Reset state when modal opens or target topic changes
  useEffect(() => {
    if (isOpen) {
      setMode('VIEW');
      setRejectReason('');
    }
  }, [isOpen, topic?._id]);

  if (!topic) return null;

  const editRequest = topic.editRequest || {};
  const isPending = editRequest.status === 'PENDING';

  // Format request date
  const formatDateTime = (dateVal) => {
    if (!dateVal) return '—';
    try {
      const d = new Date(dateVal);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '—';
    }
  };

  // Format Lecturer Name with Academic Title
  const lecturerDisplay = () => {
    const supervisor = topic.supervisorId;
    if (!supervisor) return '—';
    const title = supervisor.academicTitle ? `${supervisor.academicTitle} ` : '';
    const name = supervisor.userId?.fullName || 'Giảng viên';
    return `${title}${name}`.trim();
  };

  const currentTitle = topic.title || '';
  const newTitle = editRequest.newTitle || '';
  const currentDesc = topic.description || '';
  const newDesc = editRequest.newDescription !== undefined ? editRequest.newDescription : '';
  const hasDescChange = newDesc && newDesc.trim() !== currentDesc.trim();

  // Handle Approve Submission
  const handleConfirmApprove = async () => {
    if (!isPending || actionLoading) return;
    await onApprove(topic);
  };

  // Handle Reject Submission
  const handleConfirmReject = async (e) => {
    if (e) e.preventDefault();
    if (!rejectReason.trim() || !isPending || actionLoading) return;
    await onReject(topic, rejectReason.trim());
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!actionLoading) onClose();
      }}
      title="Yêu cầu chỉnh sửa đề tài"
      subtitle="Xem xét và xử lý đề xuất thay đổi thông tin đề tài từ Giảng viên hướng dẫn"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5 py-1">
        {/* Banner cảnh báo nếu yêu cầu không còn ở trạng thái PENDING */}
        {!isPending && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2.5 text-xs text-amber-900">
            <Info className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Yêu cầu chỉnh sửa này{' '}
              <strong>
                {editRequest.status === 'APPROVED' ? 'đã được phê duyệt' : 'đã bị từ chối'}
              </strong>
              . Bạn không thể thực hiện thêm thao tác.
            </span>
          </div>
        )}

        {/* 1. Thẻ thông tin Giảng viên & Thời gian gửi */}
        <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200/80">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Giảng viên gửi yêu cầu
                </div>
                <div className="font-bold text-slate-900 text-sm mt-0.5 truncate">
                  {lecturerDisplay()}
                </div>
                {topic.supervisorId?.lecturerCode && (
                  <div className="text-[11px] text-slate-500 font-mono">
                    Mã GV: {topic.supervisorId.lecturerCode}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Thời gian gửi yêu cầu
                </div>
                <div className="font-bold text-slate-800 text-sm mt-0.5 font-mono">
                  {formatDateTime(editRequest.requestedAt || topic.updatedAt)}
                </div>
                <div className="mt-1">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    <Clock className="w-3 h-3 text-amber-600" />
                    Chờ TBM xử lý
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Lĩnh vực nghiên cứu nếu có */}
          {Array.isArray(topic.fields) && topic.fields.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-200/60 flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
                <Tag className="w-3 h-3" /> Lĩnh vực:
              </span>
              {topic.fields.map((f, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                >
                  {f}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 2. KHU VỰC SO SÁNH TRƯỚC VÀ SAU (BEFORE & AFTER) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[#123891]" />
              Nội dung thay đổi
            </h4>
            <span className="text-[11px] text-slate-500 italic">
              So sánh nội dung hiện tại và đề xuất mới
            </span>
          </div>

          {/* So sánh Tên đề tài */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Tên đề tài KLTN:</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Cột 1: Tên hiện tại */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                      Tên đề tài hiện tại
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200/80 text-slate-600">
                      Đang lưu hệ thống
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm font-medium text-slate-800 leading-snug">
                    {formatTopicTitle(currentTitle)}
                  </p>
                </div>
              </div>

              {/* Cột 2: Tên đề xuất mới */}
              <div className="p-3.5 rounded-2xl bg-amber-50/80 border-2 border-amber-300 flex flex-col justify-between relative shadow-2xs">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-amber-600" />
                      Tên đề tài đề xuất
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-200 text-amber-900">
                      Đề xuất mới
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-amber-950 leading-snug">
                    {formatTopicTitle(newTitle)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* So sánh Mô tả nếu có chỉnh sửa mô tả */}
          {hasDescChange && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-bold text-slate-700">Mô tả / Yêu cầu:</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed max-h-36 overflow-y-auto">
                  <div className="text-[10.5px] font-bold text-slate-400 mb-1 uppercase">
                    Mô tả hiện tại:
                  </div>
                  {currentDesc || <span className="italic text-slate-400">Không có mô tả</span>}
                </div>
                <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 text-xs text-amber-950 leading-relaxed max-h-36 overflow-y-auto">
                  <div className="text-[10.5px] font-bold text-amber-800 mb-1 uppercase">
                    Mô tả đề xuất mới:
                  </div>
                  {newDesc}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3. FORM NHẬP LÝ DO TỪ CHỐI (KHI CHỌN MODE 'REJECT') */}
        {mode === 'REJECT' && (
          <form
            onSubmit={handleConfirmReject}
            className="p-4 bg-rose-50/70 rounded-2xl border border-rose-200 space-y-3 animate-fade-in"
          >
            <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              <span>Nhập lý do từ chối yêu cầu chỉnh sửa đề tài:</span>
            </div>
            <div>
              <textarea
                rows={3}
                required
                autoFocus
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Nhập lý do chi tiết để Giảng viên hướng dẫn nắm rõ..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-rose-300 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500 transition resize-none placeholder:text-slate-400"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setMode('VIEW')}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                disabled={actionLoading || !rejectReason.trim()}
                className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {actionLoading ? (
                  <span>Đang xử lý...</span>
                ) : (
                  <>
                    <X className="w-3.5 h-3.5" />
                    <span>Xác nhận từ chối</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* 4. XÁC NHẬN DUYỆT SỬA (KHI CHỌN MODE 'CONFIRM_APPROVE') */}
        {mode === 'CONFIRM_APPROVE' && (
          <div className="p-4 bg-emerald-50/80 rounded-2xl border border-emerald-200 space-y-3 animate-fade-in">
            <div className="flex items-start gap-2.5">
              <div className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700 shrink-0 mt-0.5">
                <Check className="w-4 h-4" />
              </div>
              <div className="text-xs text-emerald-950 space-y-1">
                <div className="font-bold text-sm text-emerald-900">
                  Xác nhận duyệt yêu cầu chỉnh sửa đề tài?
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Tên đề tài sẽ được cập nhật chính thức thành:{' '}
                  <strong className="text-slate-900">"{formatTopicTitle(newTitle)}"</strong>.
                  Hệ thống sẽ tự động đồng bộ sang các nhóm sinh viên đã nhận đề tài (nếu có) và
                  gửi thông báo kết quả đến Giảng viên hướng dẫn.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1 border-t border-emerald-200/60">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setMode('VIEW')}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmApprove}
                className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm shadow-emerald-600/30 transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {actionLoading ? (
                  <span>Đang cập nhật...</span>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Xác nhận duyệt sửa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* 5. FOOTER: CÁC NÚT THAO TÁC Ở CHẾ ĐỘ VIEW BÌNH THƯỜNG */}
        {mode === 'VIEW' && (
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-4 border-t border-slate-100">
            <button
              type="button"
              disabled={actionLoading}
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
            >
              Đóng
            </button>

            {isPending && (
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setMode('REJECT')}
                  className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Từ chối</span>
                </button>

                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setMode('CONFIRM_APPROVE')}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-600/20 transition cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Duyệt sửa</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default TopicEditRequestModal;
