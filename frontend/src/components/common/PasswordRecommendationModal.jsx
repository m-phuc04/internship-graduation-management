import React from 'react';
import { KeyRound, ShieldAlert, ArrowRight, Clock } from 'lucide-react';

/**
 * Modal khuyến nghị đổi mật khẩu cho Sinh viên
 * Chỉ hiển thị khi hồ sơ cá nhân đã hoàn thiện và tài khoản cần nhắc đổi mật khẩu.
 * Sinh viên có 2 lựa chọn:
 * - "Đổi mật khẩu ngay": Mở chức năng đổi mật khẩu
 * - "Để sau": Đóng thông báo và tiếp tục sử dụng hệ thống bình thường
 */
const PasswordRecommendationModal = ({ isOpen, onConfirmChange, onDismiss, loading = false }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity" />

      {/* Căn giữa màn hình */}
      <div className="flex min-h-full items-center justify-center p-4 text-center">
        <div
          className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden transform transition-all animate-fade-in my-auto z-10 text-left p-6 sm:p-7"
          role="dialog"
          aria-modal="true"
          aria-labelledby="password-recommendation-title"
        >
          {/* Biểu tượng bảo mật */}
          <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 text-[#123891] mx-auto mb-4 shadow-2xs">
            <KeyRound className="w-7 h-7 text-[#123891]" />
          </div>

          {/* Tiêu đề & Nội dung theo đúng quy định */}
          <div className="text-center space-y-3">
            <h3
              id="password-recommendation-title"
              className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight"
            >
              Khuyến nghị đổi mật khẩu
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Tài khoản của bạn đang sử dụng mật khẩu được cấp mới hoặc mật khẩu mặc định. Bạn nên đổi mật khẩu để tăng cường bảo mật tài khoản.
            </p>
          </div>

          {/* Hai lựa chọn: Đổi mật khẩu ngay & Để sau */}
          <div className="mt-6 pt-2 flex flex-col sm:flex-row-reverse gap-2.5">
            <button
              type="button"
              onClick={onConfirmChange}
              disabled={loading}
              className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs sm:text-sm font-bold uppercase tracking-wider text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-lg shadow-blue-900/20 transition duration-150 cursor-pointer disabled:opacity-50"
            >
              <span>Đổi mật khẩu ngay</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onDismiss}
              disabled={loading}
              className="flex-1 flex items-center justify-center gap-1.5 py-3 px-4 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 hover:text-slate-900 transition duration-150 cursor-pointer disabled:opacity-50"
            >
              <Clock className="w-4 h-4 text-slate-500" />
              <span>Để sau</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PasswordRecommendationModal;
