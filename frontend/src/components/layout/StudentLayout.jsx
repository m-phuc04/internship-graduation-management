import React, { useState, useEffect } from 'react';
import { Outlet, NavLink, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import authApi from '../../api/authApi';
import StudentSidebar from './StudentSidebar';
import NotificationDropdown from '../common/NotificationDropdown';
import AcademicTermSelector from '../common/AcademicTermSelector';
import EmailNotificationModal from '../common/EmailNotificationModal';
import Footer from './Footer';
import IUHLogo from '../common/IUHLogo';
import {
  GraduationCap,
  LogOut,
  ChevronDown,
  User,
  Menu,
  Mail,
  AlertTriangle,
  KeyRound,
  Clock,
} from 'lucide-react';

const StudentLayout = () => {
  const { user, logout, updateUser } = useAuth();
  const location = useLocation();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [dismissLoading, setDismissLoading] = useState(false);

  const handleDismissPasswordReminder = async () => {
    setDismissLoading(true);
    try {
      await authApi.dismissPasswordReminder();
    } catch {
      // Bỏ qua lỗi mạng
    } finally {
      if (updateUser) {
        updateUser({ mustChangePassword: false });
      }
      setDismissLoading(false);
    }
  };

  useEffect(() => {
    const handleRefresh = () => {
      setRefreshKey((prev) => prev + 1);
    };
    window.addEventListener('app:refresh-page-data', handleRefresh);
    return () => {
      window.removeEventListener('app:refresh-page-data', handleRefresh);
    };
  }, []);

  const handleLogout = () => {
    setDropdownOpen(false);
    logout();
  };

  // Ánh xạ đường dẫn sang tiêu đề breadcrumb
  const getPageTitle = () => {
    if (location.pathname.includes('/student/dashboard')) return 'Tổng quan Sinh viên';
    if (location.pathname.includes('/student/internship/register')) return 'Đăng ký Thực tập Doanh nghiệp';
    if (location.pathname.includes('/student/internship')) return 'Hồ sơ Thực tập Doanh nghiệp';
    if (location.pathname.includes('/student/reports')) return 'Báo cáo & Tiến độ Thực tập';
    if (location.pathname.includes('/student/thesis/register')) return 'Đăng ký Khóa luận Tốt nghiệp';
    if (location.pathname.includes('/student/thesis/progress')) return 'Tiến độ & Báo cáo KLTN';
    if (location.pathname.includes('/student/thesis')) return 'Hồ sơ Khóa luận Tốt nghiệp';
    if (location.pathname.includes('/student/profile')) return 'Hồ sơ cá nhân';
    return 'Cổng Sinh viên';
  };

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    return localStorage.getItem('sidebar_collapsed') === 'true';
  });

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('sidebar_collapsed', String(next));
      return next;
    });
  };

  // Đóng thanh điều hướng di động khi nhấn phím Escape hoặc màn hình >= 1300px
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileDrawerOpen(false);
      }
    };

    const handleResize = () => {
      if (window.innerWidth >= 1300) {
        setMobileDrawerOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex overflow-x-clip">
      {/* Thanh điều hướng cố định bên trái Desktop (>= 1300px) */}
      <div
        className={`student-desktop-sidebar flex-col shrink-0 sticky top-0 h-screen z-20 transition-all duration-300 ease-in-out overflow-hidden ${
          isSidebarCollapsed ? 'w-0 opacity-0 border-r-0 pointer-events-none' : 'w-64 opacity-100 border-r border-[#0e2c73]'
        } bg-[#123891]`}
      >
        <StudentSidebar
          onToggleCollapse={toggleSidebar}
        />
      </div>

      {/* Ngăn kéo điều hướng Mobile & Tablet (< 1300px) */}
      {mobileDrawerOpen && (
        <div className="student-drawer-container fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="Đóng menu"
          />
          <div className="relative w-72 sm:w-80 max-w-[85vw] bg-[#123891] z-10 h-full shadow-2xl flex flex-col animate-in slide-in-from-left duration-200">
            <StudentSidebar
              onCloseMobile={() => setMobileDrawerOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Khu vực nội dung chính */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-clip">
        {/* Thanh tiêu đề trên cùng */}
        <header className="student-sticky-header bg-white/95 border-b border-slate-200/80 sticky top-0 z-40 shadow-xs backdrop-blur-md">
          <div className="px-3 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between h-14 sm:h-16 gap-2 sm:gap-4 min-w-0">
              {/* Bên trái: Nút mở menu và tiêu đề trang */}
              <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                {/* Nút mở menu Mobile */}
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  className="student-hamburger-btn items-center justify-center p-2 -ml-1 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition shrink-0 cursor-pointer"
                  title="Mở menu điều hướng"
                  aria-label="Mở menu điều hướng"
                >
                  <Menu className="w-5 h-5 shrink-0" />
                </button>

                {/* Nút mở menu Desktop */}
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="student-desktop-toggle items-center justify-center p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition shrink-0 cursor-pointer"
                  title={isSidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
                  aria-label="Đóng/mở thanh điều hướng"
                >
                  <Menu className="w-5 h-5 shrink-0" />
                </button>

                {/* Tiêu đề thương hiệu cho Mobile / Tablet */}
                <Link to="/student/dashboard" className="flex items-center gap-2 student-hamburger-btn cursor-pointer group min-w-0 shrink">
                  <div className="p-1 bg-white rounded-lg border border-slate-100 flex items-center justify-center shadow-xs shrink-0">
                    <IUHLogo className="h-5 w-auto object-contain" alt="IUH Logo" />
                  </div>
                  <div className="min-w-0 truncate">
                    <div className="text-xs font-bold text-slate-900 leading-tight truncate">
                      Cổng Sinh Viên
                    </div>
                  </div>
                </Link>

                {/* Tiêu đề breadcrumb trang (Desktop) */}
                <div className="student-desktop-toggle min-w-0 flex-col">
                  <h1 className="text-base font-bold text-slate-900 leading-tight truncate">
                    {getPageTitle()}
                  </h1>
                  <div className="text-[11px] text-slate-400 font-medium mt-0.5 truncate">
                    Hệ thống Quản lý Thực tập Doanh nghiệp & Khóa luận Tốt nghiệp
                  </div>
                </div>
              </div>

              {/* Bên phải: Thông báo nhanh & hồ sơ người dùng */}
              <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                <div className="hidden sm:block min-w-0">
                  <AcademicTermSelector />
                </div>
                <div className="shrink-0">
                  <NotificationDropdown />
                </div>

                {/* Menu người dùng */}
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setDropdownOpen(!dropdownOpen)}
                    className="flex items-center gap-1.5 sm:gap-2.5 p-1 sm:p-1.5 md:pl-3 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer"
                  >
                    <div className="text-right hidden md:block">
                      <div className="text-xs font-bold text-slate-900 leading-tight">
                        {user?.fullName || 'Sinh viên'}
                      </div>
                      <div className="text-[10px] text-[#1B4DA1] font-semibold uppercase tracking-wider">
                        Sinh viên
                      </div>
                    </div>
                    <div className="w-8 h-8 rounded-lg bg-blue-100 text-[#123891] flex items-center justify-center font-bold text-xs shrink-0">
                      {user?.fullName ? user.fullName.charAt(0).toUpperCase() : 'S'}
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 mr-0.5 shrink-0" />
                  </button>

                  {dropdownOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setDropdownOpen(false)}
                      />
                      <div className="absolute right-0 mt-2 w-56 sm:w-60 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-slate-100 py-2 z-50 animate-fade-in text-xs">
                        <div className="px-4 py-3 border-b border-slate-100">
                          <div className="font-bold text-slate-900 text-xs">
                            {user?.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                            {user?.email || `MSSV: ${user?.studentCode || 'N/A'}`}
                          </div>
                          <div className="inline-flex items-center gap-1 text-[10px] font-bold text-[#1B4DA1] bg-blue-50 px-2 py-0.5 rounded-md mt-1.5">
                            <GraduationCap className="w-3 h-3" /> Sinh viên chính quy
                          </div>
                        </div>

                        <div className="p-1.5 space-y-0.5">
                          <NavLink
                            to="/student/profile"
                            onClick={() => setDropdownOpen(false)}
                            className="w-full flex items-center gap-2.5 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50 hover:text-[#ECA124] rounded-xl transition"
                          >
                            <User className="w-4 h-4 text-slate-400" />
                            <span>Hồ sơ cá nhân</span>
                          </NavLink>

                          <button
                            type="button"
                            onClick={() => {
                              setDropdownOpen(false);
                              setEmailModalOpen(true);
                            }}
                            className="w-full flex items-center gap-2.5 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50 hover:text-[#123891] rounded-xl transition text-left cursor-pointer"
                          >
                            <Mail className="w-4 h-4 text-slate-400" />
                            <span>Đăng ký nhận email thông báo</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleLogout}
                            className="w-full flex items-center gap-2.5 px-3.5 py-2 font-medium text-rose-600 hover:bg-rose-50 rounded-xl transition text-left"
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
          </div>

          {/* Hàng riêng cho bộ chọn học kỳ trên Mobile (< 640px) */}
          <div className="sm:hidden px-3 py-1.5 border-t border-slate-100 bg-slate-50/70">
            <AcademicTermSelector />
          </div>
        </header>

        {/* Thanh cảnh báo thông báo theo thứ tự ưu tiên (Ưu tiên 1: Bắt buộc hoàn thiện hồ sơ, Ưu tiên 2: Khuyến nghị đổi mật khẩu) */}
        {user?.isProfileCompleted === false ? (
          <div className="bg-amber-600 text-white px-4 py-2.5 text-xs font-medium flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-xs shrink-0">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-white animate-pulse" />
              <span>
                <strong>Yêu cầu hoàn thiện hồ sơ cá nhân:</strong> Bạn cần hoàn thiện đầy đủ thông tin cá nhân và thông tin học tập trong Hồ sơ cá nhân trước khi sử dụng các chức năng nghiệp vụ của hệ thống.
              </span>
            </div>
            <Link
              to="/student/profile"
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-white text-amber-900 rounded-lg text-xs font-bold hover:bg-amber-50 transition shrink-0 shadow-2xs"
            >
              <User className="w-3.5 h-3.5 text-amber-600" />
              <span>Cập nhật hồ sơ ngay</span>
            </Link>
          </div>
        ) : user?.mustChangePassword ? (
          <div className="bg-blue-600 text-white px-4 py-2.5 text-xs font-medium flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-xs shrink-0">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 shrink-0 text-white" />
              <span>
                <strong>Khuyến nghị đổi mật khẩu:</strong> Tài khoản của bạn đang sử dụng mật khẩu được cấp mới hoặc mật khẩu mặc định. Bạn nên đổi mật khẩu để tăng cường bảo mật tài khoản.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/student/profile"
                state={{ openChangePassword: true }}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-white text-blue-900 rounded-lg text-xs font-bold hover:bg-blue-50 transition shrink-0 shadow-2xs"
              >
                <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                <span>Đổi mật khẩu ngay</span>
              </Link>
              <button
                type="button"
                onClick={handleDismissPasswordReminder}
                disabled={dismissLoading}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-700/80 hover:bg-blue-800 text-white rounded-lg text-xs font-medium transition shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Clock className="w-3 h-3 text-blue-200" />
                <span>Để sau</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* Khu vực hiển thị nội dung tuyến đường chính */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 w-full max-w-full min-w-0">
          <Outlet key={`${location.pathname}${location.search}_${refreshKey}`} />
        </main>
        <Footer />
      </div>

      {/* Modal cài đặt thông báo email (TTDN, KLTN & Tin tức) */}
      {emailModalOpen && (
        <EmailNotificationModal
          isOpen={emailModalOpen}
          onClose={() => setEmailModalOpen(false)}
        />
      )}
    </div>
  );
};

export default StudentLayout;
