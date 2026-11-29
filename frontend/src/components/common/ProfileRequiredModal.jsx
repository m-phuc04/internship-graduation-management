import React from 'react';
import { AlertCircle, ArrowRight, ShieldAlert } from 'lucide-react';

/**
 * Modal bắt buộc hoàn thiện hồ sơ cá nhân sau khi sinh viên đăng nhập
 * - Tiêu đề: Yêu cầu hoàn thiện hồ sơ cá nhân
 * - Nội dung: Thông tin hồ sơ cá nhân của bạn hiện chưa được cập nhật đầy đủ...
 * - Nút: OK
 * - Không cho phép đóng bằng nút X, nhấn phím Escape hoặc nhấn ra ngoài backdrop.
 */
const ProfileRequiredModal = ({ isOpen, onConfirm }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto">
      {/* Lớp phủ nền làm mờ (Backdrop không cho phép click để đóng) */}
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity" />

      {/* Lớp căn giữa màn hình */}
      <div className="flex min-h-full items-center justify-center p-4 text-center">
        {/* Khung modal thiết kế chuẩn nhận diện IUH */}
        <div
          className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden transform transition-all animate-fade-in my-auto z-10 text-left p-6 sm:p-7"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-headline"
        >
          {/* Biểu tượng cảnh báo nổi bật */}
          <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 mx-auto mb-4 shadow-2xs">
            <ShieldAlert className="w-7 h-7 text-amber-600 animate-pulse" />
          </div>

          {/* Tiêu đề & Nội dung theo đúng quy định */}
          <div className="text-center space-y-3">
            <h3
              id="modal-headline"
              className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight"
            >
              Yêu cầu hoàn thiện hồ sơ cá nhân
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Thông tin hồ sơ cá nhân của bạn hiện chưa được cập nhật đầy đủ. Vui lòng bổ sung các thông tin còn thiếu để có thể sử dụng đầy đủ các chức năng của hệ thống.
            </p>
          </div>

          {/* Nút hành động OK chuyển tiếp */}
          <div className="mt-6 pt-2">
            <button
              type="button"
              onClick={onConfirm}
              className="w-full flex items-center justify-center gap-2 py-3 px-5 rounded-xl text-sm font-bold uppercase tracking-wider text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-lg shadow-blue-900/20 transition duration-150 cursor-pointer"
            >
              <span>OK</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProfileRequiredModal;
