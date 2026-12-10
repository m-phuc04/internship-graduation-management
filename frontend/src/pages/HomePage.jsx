import React, { useState, useEffect } from 'react';
import { Link, useNavigate, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { endLogoutTransition } from '../utils/authSession';
import authApi from '../api/authApi';
import newsApi from '../api/newsApi';
import NewsDetailModal from '../components/news/NewsDetailModal';
import ProfileRequiredModal from '../components/common/ProfileRequiredModal';
import PasswordRecommendationModal from '../components/common/PasswordRecommendationModal';
import IUHLogo from '../components/common/IUHLogo';
import Footer from '../components/layout/Footer';
import {
  KeyRound,
  Lock,
  RotateCw,
  ShieldCheck,
  GraduationCap,
  ArrowRight,
  LogOut,
  LayoutDashboard,
  Tag,
  Newspaper,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  Mail,
} from 'lucide-react';

const HomePage = ({ initialMode = 'LOGIN' }) => {
  const { user, isAuthenticated, loading: authLoading, login, logout, updateUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // Trạng thái tin tức
  const [newsList, setNewsList] = useState([]);
  const [newsLoading, setNewsLoading] = useState(false);
  const [selectedNews, setSelectedNews] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);

  // Trạng thái Form
  const [activeFormMode, setActiveFormMode] = useState(initialMode); // 'LOGIN' | 'REGISTER'

  useEffect(() => {
    if (initialMode) {
      setActiveFormMode(initialMode);
    }
  }, [initialMode]);
  const [accountCode, setAccountCode] = useState('');
  const [password, setPassword] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaData, setCaptchaData] = useState(null);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);

  // Trạng thái form đăng ký tài khoản sinh viên
  const [regStudentCode, setRegStudentCode] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regLoading, setRegLoading] = useState(false);

  // Trạng thái modal yêu cầu hoàn thiện Profile
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  // Trạng thái modal khuyến nghị đổi mật khẩu
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [dismissLoading, setDismissLoading] = useState(false);

  const handleConfirmProfileModal = () => {
    setProfileModalOpen(false);
    navigate('/student/profile', { replace: true, state: { requireCompletion: true } });
  };

  const handleConfirmChangePassword = () => {
    setPasswordModalOpen(false);
    navigate('/student/profile', { replace: true, state: { openChangePassword: true } });
  };

  const handleDismissPasswordModal = async () => {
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
      setPasswordModalOpen(false);
      showToast('Đăng nhập thành công!', 'success');
      navigate('/student/dashboard', { replace: true });
    }
  };

  // Tải mã xác thực CAPTCHA
  const loadCaptcha = async () => {
    setCaptchaLoading(true);
    try {
      const res = await authApi.getCaptcha();
      if (res?.success && res.data) {
        setCaptchaData(res.data);
        setCaptchaInput('');
      }
    } catch (err) {
      console.error('Failed to load captcha:', err);
    } finally {
      setCaptchaLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) {
      setProfileModalOpen(false);
      setPasswordModalOpen(false);
      loadCaptcha();
    }
  }, [isAuthenticated]);

  // Tải tin tức (Tất cả tin công khai)
  useEffect(() => {
    const fetchNews = async () => {
      setNewsLoading(true);
      try {
        const res = await newsApi.getPublicNews({ limit: 12 });
        if (res?.success && res.data) {
          setNewsList(res.data);
        }
      } catch (err) {
        console.error('Failed to load news:', err);
      } finally {
        setNewsLoading(false);
      }
    };
    fetchNews();
  }, []);

  const getRoleLabel = (role) => {
    switch (role) {
      case 'ADMIN':
        return 'Quản trị viên';
      case 'STUDENT':
        return 'Sinh viên';
      case 'LECTURER':
        return 'Giảng viên';
      case 'TBM':
        return 'Trưởng Bộ Môn';
      default:
        return 'Người dùng';
    }
  };

  const getDashboardUrl = () => {
    if (!user) return '/login';
    switch (user?.role) {
      case 'ADMIN':
        return '/admin/permissions';
      case 'TBM':
        return '/tbm/dashboard';
      case 'STUDENT':
        return user.isProfileCompleted === false ? '/student/profile' : '/student/dashboard';
      case 'LECTURER':
        return '/lecturer/dashboard';
      default:
        return '/login';
    }
  };

  // Tự động chuyển hướng nếu người dùng đã đăng nhập từ trước (đặt hook trước mọi early return)
  useEffect(() => {
    if (isAuthenticated && user) {
      if (user.role === 'STUDENT') {
        // Ưu tiên 1: Bắt buộc hoàn thiện hồ sơ nếu chưa hoàn tất
        if (user.isProfileCompleted === false) {
          setProfileModalOpen(true);
          setPasswordModalOpen(false);
          return;
        }
        // Ưu tiên 2: Khuyến nghị đổi mật khẩu sau khi hồ sơ đã hoàn thiện
        if (user.mustChangePassword) {
          setPasswordModalOpen(true);
          setProfileModalOpen(false);
          return;
        }
      }
      navigate(getDashboardUrl(), { replace: true });
    }
  }, [isAuthenticated, user]);

  if (!authLoading && isAuthenticated && user?.role === 'ADMIN') {
    return <Navigate to="/admin/permissions" replace />;
  }

  const handleLogin = async (e) => {
    if (e) e.preventDefault();
    endLogoutTransition();

    if (!accountCode.trim() || !password) {
      showToast('Vui lòng nhập đầy đủ Mã đăng nhập và Mật khẩu', 'error');
      loadCaptcha();
      return;
    }

    if (accountCode.trim().includes('@')) {
      showToast('Mã đăng nhập không hợp lệ', 'error');
      loadCaptcha();
      return;
    }

    if (!captchaInput.trim()) {
      showToast('Vui lòng nhập mã CAPTCHA xác thực', 'error');
      loadCaptcha();
      return;
    }

    setSubmitLoading(true);
    try {
      const loggedUser = await login(
        accountCode.trim(),
        password,
        captchaData?.captchaId,
        captchaInput.trim()
      );
      if (loggedUser.role === 'ADMIN') {
        showToast(`Đăng nhập thành công! Xin chào ${loggedUser.fullName}`, 'success');
        navigate('/admin/permissions');
      } else if (loggedUser.role === 'TBM') {
        showToast(`Đăng nhập thành công! Xin chào ${loggedUser.fullName}`, 'success');
        navigate('/tbm/dashboard');
      } else if (loggedUser.role === 'LECTURER') {
        showToast(`Đăng nhập thành công! Xin chào ${loggedUser.fullName}`, 'success');
        navigate('/lecturer/dashboard');
      } else if (loggedUser.role === 'STUDENT') {
        // Thứ tự xử lý sau đăng nhập:
        // Bước 1: Ưu tiên 1 - Bắt buộc hoàn thiện hồ sơ nếu chưa hoàn thiện
        if (loggedUser.isProfileCompleted === false) {
          setProfileModalOpen(true);
          setPasswordModalOpen(false);
        } else if (loggedUser.mustChangePassword) {
          // Bước 2: Ưu tiên 2 - Khuyến nghị đổi mật khẩu nếu cần nhắc
          setPasswordModalOpen(true);
          setProfileModalOpen(false);
        } else {
          // Bước 3: Hồ sơ hoàn thiện và không cần đổi mật khẩu -> vào Dashboard
          showToast(`Đăng nhập thành công! Xin chào ${loggedUser.fullName}`, 'success');
          navigate('/student/dashboard');
        }
      }
    } catch (err) {
      showToast(err.message || 'Mã tài khoản, mật khẩu hoặc mã CAPTCHA không chính xác', 'error');
      loadCaptcha();
    } finally {
      setSubmitLoading(false);
    }
  };

  // Xác thực và gửi yêu cầu đăng ký tài khoản sinh viên
  const handleRegister = async (e) => {
    if (e) e.preventDefault();
    endLogoutTransition();

    const mssv = regStudentCode.trim();
    const email = regEmail.trim().toLowerCase();

    // 1. Kiểm tra MSSV
    if (!mssv) {
      showToast('Mã số sinh viên (MSSV) không được để trống', 'error');
      return;
    }
    if (!/^\d{8}$/.test(mssv)) {
      showToast('Mã số sinh viên (MSSV) phải gồm đúng 8 chữ số', 'error');
      return;
    }

    // 2. Kiểm tra Email sinh viên IUH
    if (!email) {
      showToast('Email sinh viên không được để trống', 'error');
      return;
    }

    const domain = '@student.iuh.edu.vn';
    if (!email.endsWith(domain)) {
      showToast('Vui lòng sử dụng email sinh viên do IUH cấp (@student.iuh.edu.vn).', 'error');
      return;
    }

    const localPart = email.slice(0, -domain.length);
    if (!localPart.includes('.')) {
      if (localPart === mssv) {
        showToast('Email sinh viên không đúng định dạng. Vui lòng sử dụng email IUH theo mẫu MSSV.ten@student.iuh.edu.vn.', 'error');
      } else {
        showToast('MSSV trong email không trùng khớp với MSSV đăng ký. Vui lòng kiểm tra lại.', 'error');
      }
      return;
    }

    const dotIndex = localPart.indexOf('.');
    const emailMssv = localPart.slice(0, dotIndex);
    const emailName = localPart.slice(dotIndex + 1);

    if (emailMssv !== mssv) {
      showToast('MSSV trong email không trùng khớp với MSSV đăng ký. Vui lòng kiểm tra lại.', 'error');
      return;
    }

    if (!emailName || !emailName.trim() || !/^[a-zA-Z0-9._-]+$/.test(emailName)) {
      showToast('Email sinh viên không đúng định dạng. Vui lòng sử dụng email IUH theo mẫu MSSV.ten@student.iuh.edu.vn.', 'error');
      return;
    }

    setRegLoading(true);
    try {
      const res = await authApi.register({
        studentCode: mssv,
        email,
      });

      if (res?.success) {
        showToast(
          res.message || 'Đăng ký tài khoản Sinh viên thành công! Tên đăng nhập và mật khẩu khởi tạo đã được gửi đến email của bạn.',
          'success',
          7000
        );
        setAccountCode(mssv);
        setPassword('');
        setActiveFormMode('LOGIN');
        loadCaptcha();
      }
    } catch (err) {
      showToast(err.message || 'Đăng ký không thành công. Vui lòng kiểm tra lại.', 'error');
    } finally {
      setRegLoading(false);
    }
  };



  const handleLogout = () => {
    logout();
    loadCaptcha();
  };

  // Hàm tiện ích định dạng ngày cho huy hiệu
  const getDateBadgeInfo = (dateString) => {
    if (!dateString) return { month: '09', day: '16' };
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return { month: '09', day: '16' };
    const monthNumber = d.getMonth() + 1;
    const monthStr = monthNumber < 10 ? `0${monthNumber}` : `${monthNumber}`;
    const dayNumber = d.getDate();
    const dayStr = dayNumber < 10 ? `0${dayNumber}` : `${dayNumber}`;
    return { month: monthStr, day: dayStr };
  };

  const getCategoryBadge = (category) => {
    switch (category) {
      case 'THONG_BAO':
        return { label: 'Thông báo', bg: 'bg-rose-50 text-rose-700 border-rose-200' };
      case 'SU_KIEN':
        return { label: 'Sự kiện', bg: 'bg-amber-50 text-amber-700 border-amber-200' };
      case 'TIN_TUC':
      default:
        return { label: 'Tin tức', bg: 'bg-blue-50 text-blue-700 border-blue-200' };
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-800 flex flex-col font-sans selection:bg-[#123891] selection:text-white">
      {/* 1. Thanh đầu trang (Nền trắng, chữ xanh, hover vàng) */}
      <header className="bg-white text-[#1B4DA1] border-b border-slate-200 sticky top-0 z-40 shadow-xs">
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4">
          {/* Logo và tên trường */}
          <Link to="/login" className="flex items-center gap-3 group">
            <div className="p-1.5 sm:p-2 bg-white rounded-xl shadow-xs border border-slate-100 flex items-center justify-center shrink-0">
              <IUHLogo className="h-8 sm:h-9 w-auto object-contain" />
            </div>
            <div className="border-l border-slate-200 pl-3">
              <div className="text-xs sm:text-sm font-black text-[#1B4DA1] tracking-tight leading-tight group-hover:text-[#ECA124] transition">
                CỔNG THÔNG TIN TTDN & KLTN
              </div>
              <div className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wide mt-0.5">
                KHOA CÔNG NGHỆ THÔNG TIN • ĐH CÔNG NGHIỆP TP.HCM
              </div>
            </div>
          </Link>

          {/* Đầu trang bên phải: Trạng thái người dùng đã đăng nhập */}
          <div className="flex items-center gap-3">
            {isAuthenticated && (
              <div className="flex items-center gap-2 sm:gap-3">
                <Link
                  to={getDashboardUrl()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#123891] hover:bg-[#1B4DA1] text-white hover:text-[#ECA124] text-xs font-black shadow-sm transition"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Vào Bảng Điều Khiển</span>
                  <span className="sm:hidden">Hệ Thống</span>
                </Link>

                <div className="flex items-center gap-2 p-1 pl-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-700">
                  <div className="text-right hidden sm:block">
                    <span className="font-bold text-[#1B4DA1] text-xs block leading-tight">{user?.fullName}</span>
                    <span className="text-[10px] text-[#ECA124] font-bold">{getRoleLabel(user?.role)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    title="Đăng xuất"
                    className="p-1.5 hover:bg-slate-200/60 rounded-lg text-rose-600 transition cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 2. Khung cổng thông tin chính */}
      <main className="flex-1 w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          
          {/* ================= LEFT COLUMN: BẢN TIN ĐÀO TẠO & SỰ KIỆN (Col 8/12) ================= */}
          <div className="lg:col-span-8 bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col">
            
            {/* Tiêu đề đầu mục (Nền xanh, chữ trắng) */}
            <div className="px-5 sm:px-6 py-4 border-b border-[#0e2c73] bg-[#123891] text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#ECA124] text-slate-950 flex items-center justify-center shrink-0 shadow-md">
                  <Newspaper className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-sm sm:text-base font-black text-white uppercase tracking-tight">
                    BẢN TIN ĐÀO TẠO & SỰ KIỆN
                  </h1>
                  <p className="text-[11px] text-blue-100">Thông báo kế hoạch thực tập, tiến độ và lịch bảo vệ KLTN</p>
                </div>
              </div>

              <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#ECA124] font-bold bg-[#ECA124]/15 px-3 py-1 rounded-full border border-[#ECA124]/30">
                <ShieldCheck className="w-3.5 h-3.5 text-[#ECA124]" />
                <span>Khoa Công nghệ Thông tin</span>
              </div>
            </div>

            {/* Danh sách bản tin */}
            <div className="p-4 sm:p-6 divide-y divide-slate-100 min-h-[420px]">
              {newsLoading ? (
                <div className="space-y-5 py-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex gap-4 animate-pulse">
                      <div className="w-14 h-16 bg-slate-200 rounded-2xl shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-slate-200 rounded-md w-3/4" />
                        <div className="h-3 bg-slate-100 rounded-md w-full" />
                        <div className="h-3 bg-slate-100 rounded-md w-1/3" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : newsList.length === 0 ? (
                <div className="text-center py-20 text-slate-400 space-y-2">
                  <Newspaper className="w-10 h-10 mx-auto text-slate-300" />
                  <p className="text-sm font-bold text-slate-600">Hiện chưa có thông báo nào</p>
                  <p className="text-xs text-slate-400">Các thông báo mới từ Khoa sẽ được cập nhật trực tiếp tại đây.</p>
                </div>
              ) : (
                newsList.map((item, idx) => {
                  const dateInfo = getDateBadgeInfo(item.publishedAt || item.createdAt);
                  const badge = getCategoryBadge(item.category);
                  const isFirst = idx === 0;

                  return (
                    <div
                      key={item._id}
                      className="py-4.5 first:pt-1 last:pb-1 flex items-start gap-3.5 sm:gap-5 group hover:bg-blue-50/20 -mx-2 px-2 rounded-2xl transition duration-150"
                    >
                      {/* Huy hiệu ngày tháng tương thích giao diện */}
                      <div
                        onClick={() => navigate(`/news/${item._id}`)}
                        className="flex flex-col items-center justify-center w-13 sm:w-15 rounded-xl sm:rounded-2xl overflow-hidden border border-blue-100 shadow-2xs shrink-0 bg-white select-none cursor-pointer"
                        title="Xem chi tiết thông báo"
                      >
                        <div className="w-full bg-[#123891] text-white text-[9px] sm:text-[10px] font-bold py-1 text-center uppercase tracking-wider">
                          THG {dateInfo.month}
                        </div>
                        <div className="w-full py-1 text-center text-lg sm:text-2xl font-black text-slate-800 group-hover:text-[#123891] transition">
                          {dateInfo.day}
                        </div>
                      </div>

                      {/* Nội dung tin tức */}
                      <div className="flex-1 space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold border ${badge.bg}`}>
                            <Tag className="w-2.5 h-2.5" />
                            <span>{badge.label}</span>
                          </span>

                          {isFirst && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-rose-500 text-white shadow-2xs animate-pulse">
                              MỚI NHẤT
                            </span>
                          )}

                          <span className="text-[11px] text-slate-400 font-medium ml-auto hidden sm:inline-block">
                            {item.authorName || item.authorId?.fullName || 'Quản trị viên Hệ thống'}
                          </span>
                        </div>

                        <h2
                          onClick={() => {
                            navigate(`/news/${item._id}`);
                          }}
                          className="text-sm sm:text-[15px] font-bold text-slate-900 group-hover:text-[#123891] transition cursor-pointer line-clamp-2 leading-snug"
                        >
                          {item.title}
                        </h2>

                        <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                          {item.summary || item.content}
                        </p>

                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              navigate(`/news/${item._id}`);
                            }}
                            className="text-xs font-bold text-rose-600 hover:text-rose-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Xem chi tiết</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Thanh dưới cùng của hộp tin tức */}
            <div className="bg-slate-50/80 px-5 sm:px-6 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#123891]" />
                <span>Kênh thông báo đào tạo chính thức</span>
              </span>
              <span className="text-[#123891] font-bold">Khoa CNTT - IUH</span>
            </div>
          </div>

          {/* ================= RIGHT COLUMN: ĐĂNG NHẬP / ĐĂNG KÝ (Col 4/12) ================= */}
          <div className="lg:col-span-4 space-y-4">
            
            {/* Thẻ đăng nhập */}
            <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-6 bg-gradient-to-b from-blue-50/30 via-white to-white relative overflow-hidden">
              
              {/* Tiêu đề thẻ */}
              <div className="text-center pb-4 border-b border-slate-100">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-[#123891] text-xs font-bold mb-1.5 border border-blue-100">
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>CỔNG THÔNG TIN ĐÀO TẠO</span>
                </div>
                <h2 className="text-base font-black text-slate-900 uppercase tracking-tight">
                  {isAuthenticated ? 'THÔNG TIN TÀI KHOẢN' : 'ĐĂNG NHẬP HỆ THỐNG'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">Dành cho Sinh viên, Giảng viên & Doanh nghiệp</p>
              </div>

              {/* TRẠNG THÁI ĐÃ ĐĂNG NHẬP */}
              {isAuthenticated ? (
                <div className="mt-5 space-y-4">
                  <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-100 flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-[#123891] text-white flex items-center justify-center font-black text-lg shrink-0 shadow-xs">
                      {user?.fullName?.charAt(0)?.toUpperCase() || 'U'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-500 font-medium">Đang đăng nhập:</div>
                      <div className="text-sm font-bold text-slate-900 truncate">{user?.fullName}</div>
                      <div className="text-xs font-semibold text-[#123891] mt-0.5">{getRoleLabel(user?.role)}</div>
                    </div>
                  </div>

                  <Link
                    to={getDashboardUrl()}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#123891] hover:bg-[#1B4DA1] text-white hover:text-[#ECA124] text-xs sm:text-sm font-bold uppercase shadow-md shadow-blue-900/20 transition cursor-pointer"
                  >
                    <LayoutDashboard className="w-4 h-4" />
                    <span>VÀO BẢNG ĐIỀU KHIỂN</span>
                  </Link>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-600 text-xs font-semibold border border-slate-200 transition cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Đăng xuất tài khoản</span>
                  </button>
                </div>
              ) : activeFormMode === 'LOGIN' ? (
                /* ================= FORM ĐĂNG NHẬP TRỰC TIẾP ================= */
                <form onSubmit={handleLogin} className="mt-5 space-y-3.5">
                  {/* Mã đăng nhập */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      MÃ ĐĂNG NHẬP
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                      <input
                        type="text"
                        value={accountCode}
                        onChange={(e) => setAccountCode(e.target.value)}
                        placeholder="Nhập MSSV hoặc mã tài khoản"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#123891] focus:ring-2 focus:ring-blue-200/50 transition"
                      />
                    </div>
                  </div>

                  {/* Mật khẩu */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      MẬT KHẨU
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#123891] focus:ring-2 focus:ring-blue-200/50 transition"
                      />
                    </div>
                  </div>

                  {/* Hàng mã xác thực CAPTCHA */}
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                      MÃ XÁC THỰC CAPTCHA
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <input
                          type="text"
                          value={captchaInput}
                          onChange={(e) => setCaptchaInput(e.target.value.toUpperCase())}
                          placeholder="MÃ XÁC THỰC"
                          maxLength={6}
                          required
                          autoComplete="off"
                          className="w-full h-10 px-3 bg-slate-50/70 border border-slate-200 rounded-xl text-xs font-bold text-center uppercase tracking-widest text-slate-900 placeholder:text-slate-400 placeholder:tracking-normal placeholder:font-normal focus:outline-none focus:border-[#123891] focus:ring-2 focus:ring-blue-200/50 transition"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={loadCaptcha}
                        disabled={captchaLoading}
                        title="Đổi mã khác"
                        className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <RotateCw className={`w-4 h-4 text-[#123891] ${captchaLoading ? 'animate-spin' : ''}`} />
                      </button>

                      <div
                        onClick={loadCaptcha}
                        title="Nhấp để đổi mã CAPTCHA khác"
                        className="w-[142px] h-10 shrink-0 bg-white rounded-xl border border-slate-200 overflow-hidden flex items-center justify-center cursor-pointer hover:opacity-90 shadow-2xs transition"
                      >
                        {captchaLoading ? (
                          <span className="text-[10px] text-slate-400 animate-pulse">Tạo mã...</span>
                        ) : captchaData?.image ? (
                          <img
                            src={captchaData.image}
                            alt="CAPTCHA"
                            className="w-full h-full object-fill select-none"
                            draggable="false"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-400">Không có mã</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Nút gửi (Nền xanh, chữ trắng, hover vàng) */}
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={submitLoading}
                      className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wide text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-md shadow-blue-900/20 transition duration-150 cursor-pointer disabled:opacity-60"
                    >
                      {submitLoading ? 'ĐANG ĐĂNG NHẬP...' : 'ĐĂNG NHẬP HỆ THỐNG'}
                    </button>
                  </div>

                  {/* Nút chuyển sang form đăng ký */}
                  <div className="pt-2 text-center border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setActiveFormMode('REGISTER')}
                      className="text-xs text-[#123891] hover:text-[#ECA124] font-semibold transition cursor-pointer"
                    >
                      Chưa có tài khoản sinh viên? <span className="underline font-bold">Đăng ký ngay</span>
                    </button>
                  </div>
                </form>
              ) : (
                /* ================= FORM ĐĂNG KÝ TRỰC TIẾP ================= */
                <form onSubmit={handleRegister} className="mt-5 space-y-3.5">
                  <div className="text-center pb-1">
                    <h4 className="text-sm font-bold text-slate-800">Đăng ký tài khoản Sinh viên</h4>
                    <p className="text-[11px] text-slate-500">Sử dụng MSSV và Email sinh viên IUH</p>
                  </div>

                  {/* Mã số sinh viên */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      MÃ SỐ SINH VIÊN <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                      <input
                        type="text"
                        value={regStudentCode}
                        onChange={(e) => setRegStudentCode(e.target.value)}
                        placeholder="Mã số sinh viên"
                        maxLength={8}
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#123891] focus:ring-2 focus:ring-blue-200/50 transition"
                      />
                    </div>
                  </div>

                  {/* Email sinh viên IUH */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      EMAIL SINH VIÊN IUH <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                      <input
                        type="email"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="MSSV.ten@student.iuh.edu.vn"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#123891] focus:ring-2 focus:ring-blue-200/50 transition"
                      />
                    </div>
                  </div>

                  {/* Thông báo mật khẩu tự tạo */}
                  <div className="p-2.5 bg-blue-50 border border-blue-100 rounded-xl text-[11px] text-blue-900 leading-relaxed">
                    Mật khẩu ban đầu sẽ được hệ thống tạo ngẫu nhiên và gửi tới hộp thư sinh viên đã đăng ký.
                  </div>

                  {/* Nút gửi đăng ký */}
                  <div className="pt-1">
                    <button
                      type="submit"
                      disabled={regLoading}
                      className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wide text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-md shadow-blue-900/20 transition duration-150 cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                    >
                      {regLoading ? (
                        <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      ) : (
                        <span>ĐĂNG KÝ TÀI KHOẢN SINH VIÊN</span>
                      )}
                    </button>
                  </div>

                  {/* Quay lại form đăng nhập */}
                  <div className="pt-2 text-center border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setActiveFormMode('LOGIN')}
                      className="text-xs text-[#123891] hover:text-[#ECA124] font-semibold transition cursor-pointer"
                    >
                      Đã có tài khoản? <span className="underline font-bold">Đăng nhập ngay</span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Tiện ích liên kết nhanh */}
            <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 p-5 shadow-2xs space-y-3 text-xs">
              <div className="font-bold text-slate-800 flex items-center gap-1.5 pb-2 border-b border-slate-100">
                <Sparkles className="w-3.5 h-3.5 text-[#123891]" />
                <span>Hướng dẫn & Tiện ích</span>
              </div>
              <ul className="space-y-2 text-slate-600">
                <li>
                  <a
                    href="https://fit.iuh.edu.vn"
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-[#123891] flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 transition"
                  >
                    <span className="font-medium">• Trang thông tin Khoa Công nghệ Thông tin</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                  </a>
                </li>
                <li>
                  <a
                    href="https://sv.iuh.edu.vn/sinh-vien-dang-nhap.html"
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-[#123891] flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 transition"
                  >
                    <span className="font-medium">• Cổng thông tin Sinh viên IUH</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                  </a>
                </li>
              </ul>
            </div>
          </div>

        </div>
      </main>

      {/* 3. Chân trang hệ thống */}
      <Footer />

      {/* Modal chi tiết tin tức */}
      <NewsDetailModal
        news={selectedNews}
        isOpen={detailModalOpen}
        onClose={() => {
          setDetailModalOpen(false);
          setSelectedNews(null);
        }}
      />

      {/* Modal bắt buộc hoàn thiện thông tin Profile cho Sinh viên (Ưu tiên 1) */}
      <ProfileRequiredModal
        isOpen={profileModalOpen}
        onConfirm={handleConfirmProfileModal}
      />

      {/* Modal khuyến nghị đổi mật khẩu cho Sinh viên (Ưu tiên 2) */}
      <PasswordRecommendationModal
        isOpen={passwordModalOpen}
        onConfirmChange={handleConfirmChangePassword}
        onDismiss={handleDismissPasswordModal}
        loading={dismissLoading}
      />
    </div>
  );
};

export default HomePage;
