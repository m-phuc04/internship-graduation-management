import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { LogOut, User, ChevronDown, ExternalLink, BookOpen, Menu, Mail } from 'lucide-react';
import NotificationDropdown from '../common/NotificationDropdown';
import AcademicTermSelector from '../common/AcademicTermSelector';
import EmailNotificationModal from '../common/EmailNotificationModal';

const Header = ({ onOpenMobile, isCollapsed = false, onToggleCollapse }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);

  // Ánh xạ đường dẫn sang tiêu đề trang
  const getPageTitle = () => {
    if (location.pathname.includes('/academic-terms')) return 'Học kỳ & Năm học';
    if (location.pathname.includes('/admin/permissions')) return 'Phân quyền Giảng viên & Bộ môn';
    if (location.pathname.includes('/tbm/dashboard') || location.pathname.includes('/admin/dashboard')) return 'Bảng Tổng quan';
    if (location.pathname.includes('/admin/users')) return 'Quản lý Người dùng';
    if (location.pathname.includes('/admin/email-settings')) return 'Cấu hình Email';
    if (location.pathname.includes('/admin/logs')) return 'Nhật ký hệ thống';
    if (location.pathname.includes('/admin/news') || location.pathname.includes('/tbm/news')) return 'Quản lý Bản tin';
    if (location.pathname.includes('/profile')) return 'Hồ sơ cá nhân';
    if (location.pathname.includes('/tbm/students') || location.pathname.includes('/admin/students')) return 'Quản lý Sinh viên';
    if (location.pathname.includes('/tbm/lecturers') || location.pathname.includes('/admin/lecturers')) return 'Quản lý Giảng viên';
    if (location.pathname.includes('/tbm/companies')) return 'Quản lý Doanh nghiệp';
    if (location.pathname.includes('/tbm/internships') || location.pathname.includes('/admin/internships')) return 'Quản lý Thực tập';
    if (location.pathname.includes('/tbm/evaluations') || location.pathname.includes('/admin/evaluations')) return 'Đánh giá Thực tập';
    if (location.pathname.includes('/tbm/thesis-evaluations') || location.pathname.includes('/admin/thesis-evaluations')) return 'Quản lý Khóa luận';
    if (location.pathname.includes('/tbm/theses') || location.pathname.includes('/admin/theses')) return 'Phân công Khóa luận';
    return 'Bảng điều khiển';
  };

  const handleLogout = () => {
    setDropdownOpen(false);
    logout();
  };

  const isAdmin = user?.role === 'ADMIN';

  return (
    <header className="admin-sticky-header bg-white/95 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-40 shadow-xs w-full">
      <div className="h-14 sm:h-16 px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 w-full min-w-0">
        {/* Bên trái: Nút menu và tiêu đề */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Nút mở menu Mobile & Tablet (< 1300px) */}
          <button
            type="button"
            onClick={onOpenMobile}
            aria-label="Mở menu"
            className="admin-hamburger-btn items-center justify-center p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
            title="Mở menu điều hướng"
          >
            <Menu className="w-5 h-5 shrink-0" />
          </button>

          {/* Nút thu gọn menu Desktop (>= 1300px) */}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Đóng/mở menu"
              className="admin-desktop-toggle items-center justify-center p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
              title={isCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            >
              <Menu className="w-5 h-5 shrink-0" />
            </button>
          )}

          <div className="min-w-0 flex-1">
            <h1 className="text-sm sm:text-base lg:text-lg font-bold text-slate-900 leading-tight truncate">
              {getPageTitle()}
            </h1>
            <div className="text-[10px] sm:text-xs text-slate-400 font-medium mt-0.5 hidden md:block truncate">
              Hệ thống Quản lý Thực tập & Khóa luận Tốt nghiệp
            </div>
          </div>
        </div>

        {/* Các bộ điều khiển bên phải */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          {/* Bộ chọn học kỳ toàn cục (Tablet & Desktop) */}
          <div className="hidden sm:block min-w-0">
            <AcademicTermSelector />
          </div>

          {/* Quick Return to Lecturer Portal (Chỉ hiển thị cho TBM) */}
          {!isAdmin && (
            <button
              type="button"
              onClick={() => navigate('/lecturer/dashboard')}
              className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200/90 transition shadow-2xs cursor-pointer group shrink-0"
              title="Quay về Cổng Giảng Viên (Xem đề tài, hướng dẫn, chấm điểm)"
            >
              <span>Cổng Giảng Viên</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 transition" />
            </button>
          )}

          {/* Chuông thông báo */}
          <div className="shrink-0">
            <NotificationDropdown />
          </div>

          {/* Menu người dùng */}
          <div className="relative shrink-0">
            <button
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="flex items-center gap-1.5 sm:gap-2.5 p-1 pl-1.5 sm:pl-2 md:pl-3 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer"
            >
              <div className="text-right hidden md:block">
                <div className="text-xs font-bold text-slate-900 leading-tight">
                  {user?.fullName || (isAdmin ? 'Quản Trị Viên Hệ Thống' : 'Trưởng Bộ Môn')}
                </div>
                <div className="text-[9px] font-black uppercase tracking-wider text-[#123891]">
                  {user?.role === 'ADMIN' ? 'QUẢN TRỊ VIÊN' : user?.role === 'TBM' ? 'TRƯỞNG BỘ MÔN' : 'GIẢNG VIÊN'}
                </div>
              </div>
              <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs bg-[#123891] text-white shadow-xs shrink-0">
                {user?.fullName ? user.fullName.charAt(0).toUpperCase() : 'A'}
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 mr-0.5 shrink-0" />
            </button>

            {dropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setDropdownOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-xl border border-slate-100 py-1.5 z-50 animate-fade-in">
                  <div className="px-4 py-2.5 border-b border-slate-100">
                    <div className="text-xs font-semibold text-slate-900">
                      {user?.fullName}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {user?.email}
                    </div>
                  </div>

                  <div className="p-1 space-y-0.5">
                    {!isAdmin && (
                      <button
                        onClick={() => {
                          setDropdownOpen(false);
                          navigate('/lecturer/dashboard');
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-[#123891] bg-blue-50/70 hover:bg-blue-100 rounded-lg transition"
                      >
                        <BookOpen className="w-4 h-4 text-[#1B4DA1]" />
                        <span>Cổng Giảng Viên</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setDropdownOpen(false);
                        navigate(isAdmin ? '/admin/profile' : '/tbm/profile');
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#ECA124] rounded-lg transition"
                    >
                      <User className="w-4 h-4 text-slate-400" />
                      <span>Hồ sơ cá nhân</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDropdownOpen(false);
                        setEmailModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#123891] rounded-lg transition text-left cursor-pointer"
                    >
                      <Mail className="w-4 h-4 text-slate-400" />
                      <span>Đăng ký nhận email thông báo</span>
                    </button>

                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Đăng xuất</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Hàng riêng cho bộ chọn học kỳ trên Mobile (< 640px) */}
      <div className="sm:hidden px-3 py-1.5 border-t border-slate-100 bg-slate-50/70">
        <AcademicTermSelector />
      </div>

      {/* Modal cài đặt thông báo email (TTDN) */}
      {emailModalOpen && (
        <EmailNotificationModal
          isOpen={emailModalOpen}
          onClose={() => setEmailModalOpen(false)}
        />
      )}
    </header>
  );
};

export default Header;
