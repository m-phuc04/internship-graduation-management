import React, { useState, useEffect } from 'react';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import { useToast } from '../../context/ToastContext';
import academicTermApi from '../../api/academicTermApi';
import {
  formatDateVN,
  formatFullDateVN,
  formatDateForInput,
  getInternshipRegistrationWindowStatus,
  getInternshipGradingWindowStatus,
  calculateInternshipGradingDates,
} from '../../utils/dateUtils';
import {
  Clock,
  Briefcase,
  Sparkles,
  CheckCircle2,
  X,
  Lock,
  CalendarCheck,
  RotateCcw,
  Award,
} from 'lucide-react';

const InternshipTimelineModal = ({ isOpen, onClose, targetTerm }) => {
  const { currentTerm, refreshTerms } = useAcademicTerm();
  const { showToast } = useToast();

  const term = targetTerm || currentTerm;

  const [formData, setFormData] = useState({
    registrationStart: '',
    registrationEnd: '',
    gradingStart: '',
    gradingEnd: '',
  });

  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (term?.internship) {
      const regStart = formatDateForInput(term.internship.registrationStart);
      const regEnd = formatDateForInput(term.internship.registrationEnd);
      let gStart = formatDateForInput(
        term.internship.gradingStart || term.internship.evaluationStartDate
      );
      let gEnd = formatDateForInput(
        term.internship.gradingEnd || term.internship.evaluationEndDate
      );

      // Nếu đã có registrationEnd mà học kỳ chưa có ngày chấm điểm -> tính mặc định ban đầu
      if (regEnd && (!gStart || !gEnd)) {
        const autoDates = calculateInternshipGradingDates(regEnd);
        if (autoDates) {
          if (!gStart) gStart = autoDates.gradingStart;
          if (!gEnd) gEnd = autoDates.gradingEnd;
        }
      }

      setFormData({
        registrationStart: regStart,
        registrationEnd: regEnd,
        gradingStart: gStart || '',
        gradingEnd: gEnd || '',
      });
    } else {
      setFormData({
        registrationStart: '',
        registrationEnd: '',
        gradingStart: '',
        gradingEnd: '',
      });
    }
  }, [term, isOpen]);

  if (!isOpen) return null;

  // Tính toán trạng thái thời hạn đăng ký (đồng bộ theo múi giờ Asia/Ho_Chi_Minh)
  const getWindowStatus = () => {
    const windowState = getInternshipRegistrationWindowStatus({
      registrationStart: formData.registrationStart,
      registrationEnd: formData.registrationEnd,
    });

    if (windowState.status === 'UNRESTRICTED') {
      return {
        type: 'UNRESTRICTED',
        label: 'Chưa giới hạn thời gian đăng ký (Đang mở tự do)',
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        icon: Sparkles,
      };
    }

    if (windowState.status === 'UPCOMING') {
      const startRef = windowState.startDateStr || windowState.start;
      return {
        type: 'UPCOMING',
        label: `Sắp mở đăng ký (từ ${formatFullDateVN(startRef)} • ${formatDateVN(startRef)})`,
        badge: 'bg-amber-50 text-amber-700 border-amber-200',
        icon: Clock,
      };
    }

    if (windowState.status === 'CLOSED') {
      const endRef = windowState.endDateStr || windowState.end;
      return {
        type: 'CLOSED',
        label: `Đã đóng cổng đăng ký (hết hạn ngày ${formatFullDateVN(endRef)} • ${formatDateVN(endRef)})`,
        badge: 'bg-rose-50 text-rose-700 border-rose-200',
        icon: Lock,
      };
    }

    const endRef = windowState.endDateStr || windowState.end;
    return {
      type: 'OPEN',
      label: endRef
        ? `Đang mở cổng đăng ký trực tuyến (Hạn chót: ${formatFullDateVN(endRef)} • ${formatDateVN(endRef)})`
        : 'Đang mở cổng đăng ký trực tuyến cho sinh viên',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: CheckCircle2,
    };
  };

  // Tính toán trạng thái thời hạn chấm điểm
  const getGradingStatus = () => {
    const status = getInternshipGradingWindowStatus({
      internship: {
        gradingStart: formData.gradingStart,
        gradingEnd: formData.gradingEnd,
      },
    });

    if (status.status === 'UNCONFIGURED') {
      return {
        label: 'Chưa cấu hình đủ ngày (Khóa chấm điểm)',
        badge: 'bg-slate-100 text-slate-700',
      };
    }
    if (status.status === 'INVALID') {
      return {
        label: 'Cấu hình không hợp lệ (Khóa chấm điểm)',
        badge: 'bg-rose-100 text-rose-800',
      };
    }
    if (status.status === 'NOT_STARTED') {
      return {
        label: `Chưa đến ngày bắt đầu (từ ${formatDateVN(status.start)})`,
        badge: 'bg-amber-100 text-amber-800',
      };
    }
    if (status.status === 'EXPIRED') {
      return {
        label: `Đã hết hạn chấm điểm (hạn chót ${formatDateVN(status.end)})`,
        badge: 'bg-rose-100 text-rose-800',
      };
    }
    return {
      label: `Đang mở chấm điểm (hạn chót ${formatDateVN(status.end)})`,
      badge: 'bg-emerald-100 text-emerald-800',
    };
  };

  const windowStatus = getWindowStatus();
  const gradingStatus = getGradingStatus();
  const StatusIcon = windowStatus.icon;

  const handleRegistrationEndChange = (newRegEnd) => {
    if (newRegEnd) {
      const autoDates = calculateInternshipGradingDates(newRegEnd);
      setFormData((prev) => ({
        ...prev,
        registrationEnd: newRegEnd,
        gradingStart: autoDates?.gradingStart || '',
        gradingEnd: autoDates?.gradingEnd || '',
      }));
    } else {
      setFormData((prev) => ({
        ...prev,
        registrationEnd: '',
        gradingStart: '',
        gradingEnd: '',
      }));
    }
  };

  // Giá trị mặc định định sẵn
  const applyPresetDays = (days) => {
    const today = new Date();
    const end = new Date();
    end.setDate(today.getDate() + days);

    const formattedEnd = formatDateForInput(end);
    const autoDates = calculateInternshipGradingDates(formattedEnd);

    setFormData({
      registrationStart: formatDateForInput(today),
      registrationEnd: formattedEnd,
      gradingStart: autoDates?.gradingStart || '',
      gradingEnd: autoDates?.gradingEnd || '',
    });
  };

  const clearMilestones = () => {
    setFormData({
      registrationStart: '',
      registrationEnd: '',
      gradingStart: '',
      gradingEnd: '',
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!term?._id) {
      showToast('Không tìm thấy học kỳ để cập nhật', 'error');
      return;
    }

    if (formData.registrationStart && formData.registrationEnd) {
      if (new Date(formData.registrationEnd) < new Date(formData.registrationStart)) {
        showToast('Hạn chót đăng ký TTDN phải sau ngày bắt đầu đăng ký', 'error');
        return;
      }
    }

    if (formData.gradingStart && formData.gradingEnd) {
      if (new Date(formData.gradingEnd) < new Date(formData.gradingStart)) {
        showToast('Hạn chót chấm điểm TTDN phải sau ngày bắt đầu chấm điểm', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      await academicTermApi.updateTerm(term._id, {
        internship: {
          registrationStart: formData.registrationStart || null,
          registrationEnd: formData.registrationEnd || null,
          gradingStart: formData.gradingStart || null,
          gradingEnd: formData.gradingEnd || null,
        },
      });

      showToast('Đã lưu cấu hình thời gian Thực tập Doanh nghiệp thành công!', 'success');
      await refreshTerms();
      onClose();
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Lỗi khi cập nhật mốc thời gian', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl sm:rounded-3xl max-w-xl w-full shadow-2xl border border-slate-100 overflow-hidden my-auto max-h-[92vh] sm:max-h-[90vh] flex flex-col animate-scale-up">
        {/* Tiêu đề */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#123891]/20 text-blue-400 flex items-center justify-center border border-[#123891]/30">
              <Briefcase className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm leading-tight">
                Cấu hình Mốc Thời Gian Thực Tập Doanh Nghiệp (TTDN)
              </h3>
              <p className="text-[11px] text-slate-400">
                {term ? `${term.name} • ${term.code} (${term.academicYear})` : 'Học kỳ hiện tại'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Thân modal / nội dung */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto flex-1 overscroll-contain">
          {/* Thông báo trạng thái */}
          <div className={`p-3.5 rounded-2xl border flex items-center gap-3 ${windowStatus.badge}`}>
            <StatusIcon className="w-5 h-5 shrink-0" />
            <div className="text-xs font-semibold">
              <span className="font-bold uppercase tracking-wider block text-[10px] opacity-75">
                Trạng thái đăng ký:
              </span>
              {windowStatus.label}
            </div>
          </div>

          {/* Cài đặt nhanh thời gian */}
          <div className="p-3 bg-blue-50/60 border border-blue-100 rounded-2xl space-y-2">
            <div className="text-[11px] font-bold text-[#123891] flex items-center justify-between">
              <span>⚡ Thiết lập nhanh thời hạn:</span>
              <button
                type="button"
                onClick={clearMilestones}
                className="inline-flex items-center gap-1 text-[10px] text-rose-600 hover:underline font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Xóa tất cả mốc
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyPresetDays(14)}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white text-[#102d7d] border border-blue-200 hover:bg-blue-100 rounded-lg transition shadow-2xs cursor-pointer"
              >
                Mở 14 ngày (2 tuần)
              </button>
              <button
                type="button"
                onClick={() => applyPresetDays(30)}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white text-[#102d7d] border border-blue-200 hover:bg-blue-100 rounded-lg transition shadow-2xs cursor-pointer"
              >
                Mở 30 ngày (1 tháng)
              </button>
              <button
                type="button"
                onClick={() => applyPresetDays(60)}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white text-[#102d7d] border border-blue-200 hover:bg-blue-100 rounded-lg transition shadow-2xs cursor-pointer"
              >
                Mở 60 ngày (2 tháng)
              </button>
            </div>
          </div>

          {/* 1. Thời hạn đăng ký */}
          <div className="space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5 border-b border-slate-100 pb-1.5">
              <CalendarCheck className="w-4 h-4 text-[#123891]" />
              1. Thời gian mở đăng ký TTDN trực tuyến
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Ngày bắt đầu mở cổng:
                </label>
                <input
                  type="date"
                  value={formData.registrationStart}
                  onChange={(e) => setFormData({ ...formData, registrationStart: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
                />
                {formData.registrationStart && (
                  <div className="text-[11px] font-semibold text-[#102d7d] mt-1 flex items-center gap-1 bg-blue-50/80 px-2 py-0.5 rounded-md">
                    <span>📅</span>
                    <span>{formatFullDateVN(formData.registrationStart)} ({formatDateVN(formData.registrationStart)})</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Hạn chót đóng cổng:
                </label>
                <input
                  type="date"
                  value={formData.registrationEnd}
                  onChange={(e) => handleRegistrationEndChange(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
                />
                {formData.registrationEnd && (
                  <div className="text-[11px] font-semibold text-[#102d7d] mt-1 flex items-center gap-1 bg-blue-50/80 px-2 py-0.5 rounded-md">
                    <span>📅</span>
                    <span>{formatFullDateVN(formData.registrationEnd)} ({formatDateVN(formData.registrationEnd)})</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 2. Thời hạn chấm điểm của giảng viên giám sát */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-600" />
                2. Thời gian Giảng viên Giám sát chấm điểm TTDN
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Ngày bắt đầu mở chấm điểm:
                </label>
                <input
                  type="date"
                  value={formData.gradingStart}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, gradingStart: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
                />
                {formData.gradingStart ? (
                  <div className="text-[11px] font-semibold text-emerald-700 mt-1 flex items-center gap-1 bg-emerald-50/80 px-2 py-0.5 rounded-md">
                    <span>📅</span>
                    <span>{formatFullDateVN(formData.gradingStart)} ({formatDateVN(formData.gradingStart)})</span>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-400 mt-1 italic">
                    Chưa xác định (Cần nhập Hạn chót đóng cổng)
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Hạn chót chấm điểm:
                </label>
                <input
                  type="date"
                  value={formData.gradingEnd}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, gradingEnd: e.target.value }))
                  }
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
                />
                {formData.gradingEnd ? (
                  <div className="text-[11px] font-semibold text-emerald-700 mt-1 flex items-center gap-1 bg-emerald-50/80 px-2 py-0.5 rounded-md">
                    <span>📅</span>
                    <span>{formatFullDateVN(formData.gradingEnd)} ({formatDateVN(formData.gradingEnd)})</span>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-400 mt-1 italic">
                    Chưa xác định (Cần nhập Hạn chót đóng cổng)
                  </p>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Lưu ý: GVGS được phép chấm điểm trong khoảng thời gian đã thiết lập.
            </p>
          </div>

          {/* Các nút thao tác chân trang */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-4 border-t border-slate-100 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer text-center"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-[#123891] hover:bg-[#102d7d] shadow-md shadow-blue-600/20 transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2 text-center"
            >
              {submitting ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Lưu Mốc Thời Gian</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default InternshipTimelineModal;
