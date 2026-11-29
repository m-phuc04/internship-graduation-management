import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Lock,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  RotateCw,
  ShieldCheck,
  Mail,
  UserPlus,
  LogIn,
} from 'lucide-react';
import authApi from '../api/authApi';
import IUHLogo from '../components/common/IUHLogo';
import ProfileRequiredModal from '../components/common/ProfileRequiredModal';

import Footer from '../components/layout/Footer';

const LoginPage = ({ initialMode = 'LOGIN' }) => {
  const [activeTab, setActiveTab] = useState(initialMode); // 'LOGIN' | 'REGISTER'

  // Trạng thái form đăng nhập
  const [accountCode, setAccountCode] = useState('');
  const [password, setPassword] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaData, setCaptchaData] = useState(null);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [loading, setLoading] = useState(false);

  // Trạng thái form đăng ký tài khoản sinh viên
  const [regStudentCode, setRegStudentCode] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regLoading, setRegLoading] = useState(false);

  // Trạng thái modal yêu cầu hoàn thiện Profile
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const { user, login, isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // Tải mã xác thực CAPTCHA immediately when opening LoginPage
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
    loadCaptcha();
  }, []);

  // Tự động chuyển hướng nếu người dùng đã đăng nhập từ trước
  useEffect(() => {
    if (isAuthenticated && user) {
      if (user.role === 'STUDENT' && user.isProfileCompleted === false) {
        setProfileModalOpen(true);
        return;
      }
      const role = user.role;
      let targetPath = '/login';
      switch (role) {
        case 'ADMIN':
          targetPath = '/admin/dashboard';
          break;
        case 'TBM':
          targetPath = '/tbm/dashboard';
          break;
        case 'LECTURER':
          targetPath = '/lecturer/dashboard';
          break;
        case 'STUDENT':
          targetPath = '/student/dashboard';
          break;
        default:
          targetPath = '/';
      }
      navigate(targetPath, { replace: true });
    }
  }, [isAuthenticated, user, navigate]);

  const handleConfirmProfileModal = () => {
    setProfileModalOpen(false);
    navigate('/student/profile', { replace: true, state: { requireCompletion: true } });
  };

  const handleLogin = async (e) => {
    if (e) e.preventDefault();

    if (!accountCode.trim()) {
      showToast('Vui lòng nhập Mã đăng nhập', 'error');
      loadCaptcha();
      return;
    }

    if (accountCode.trim().includes('@')) {
      showToast('Mã đăng nhập không hợp lệ', 'error');
      loadCaptcha();
      return;
    }

    if (!password) {
      showToast('Vui lòng nhập mật khẩu', 'error');
      loadCaptcha();
      return;
    }

    if (!captchaInput.trim()) {
      showToast('Vui lòng nhập mã bảo vệ (CAPTCHA)', 'error');
      loadCaptcha();
      return;
    }

    setLoading(true);
    try {
      const loggedUser = await login(
        accountCode.trim(),
        password,
        captchaData?.captchaId,
        captchaInput.trim()
      );

      if (loggedUser.role === 'STUDENT' && loggedUser.isProfileCompleted === false) {
        setLoading(false);
        setProfileModalOpen(true);
        return;
      }

      showToast(`Đăng nhập thành công! Xin chào ${loggedUser.fullName}`, 'success');
    } catch (err) {
      showToast(err.message || 'Mã đăng nhập, mật khẩu hoặc mã CAPTCHA không chính xác', 'error');
      loadCaptcha();
      setLoading(false);
    }
  };

  // Xác thực và gửi yêu cầu đăng ký tài khoản sinh viên
  const handleRegister = async (e) => {
    if (e) e.preventDefault();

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
        setActiveTab('LOGIN');
        loadCaptcha();
      }
    } catch (err) {
      showToast(err.message || 'Đăng ký không thành công. Vui lòng kiểm tra lại.', 'error');
    } finally {
      setRegLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-[#0d2a75] to-slate-900 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* Họa tiết trang trí nền */}
      <div className="absolute -top-40 -right-40 w-96 h-96 bg-blue-500/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-[#123891]/20 rounded-full blur-3xl pointer-events-none" />

      <div className="sm:mx-auto sm:w-full sm:max-w-md z-10">
        {/* Biểu tượng thương hiệu & Tiêu đề */}
        <Link to="/" className="flex flex-col items-center group cursor-pointer">
          <div className="p-3 bg-white rounded-2xl flex items-center justify-center shadow-xl shadow-slate-950/40 group-hover:scale-105 transition border border-white/20">
            <IUHLogo className="h-12 w-auto object-contain" />
          </div>
          <h2 className="mt-4 text-center text-2xl font-bold tracking-tight text-white group-hover:text-amber-300 transition">
            Hệ Thống Quản Lý TTDN & KLTN
          </h2>
          <p className="mt-1 text-center text-xs text-[#ECA124] font-semibold uppercase tracking-wider">
            Khoa Công Nghệ Thông Tin
          </p>
        </Link>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md z-10">
        <div className="bg-white/95 backdrop-blur-xl py-6 px-6 sm:px-9 shadow-2xl rounded-3xl border border-white/20">
          {/* Tab chuyển đổi Đăng nhập / Đăng ký */}
          <div className="flex rounded-xl bg-slate-100 p-1 mb-5">
            <button
              type="button"
              onClick={() => setActiveTab('LOGIN')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'LOGIN'
                  ? 'bg-white text-[#123891] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Đăng nhập</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('REGISTER')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'REGISTER'
                  ? 'bg-white text-[#123891] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Đăng ký sinh viên</span>
            </button>
          </div>

          {activeTab === 'LOGIN' ? (
            /* ================= FORM ĐĂNG NHẬP ================= */
            <form onSubmit={handleLogin} className="space-y-4">
              {/* Tiêu đề Đăng nhập */}
              <div className="text-center mb-1">
                <h3 className="text-base font-bold text-slate-800">Đăng Nhập Hệ Thống</h3>
                <p className="text-xs text-slate-500 mt-0.5">Sử dụng tài khoản được cấp bởi Nhà trường</p>
              </div>

              {/* Mã đăng nhập */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Mã đăng nhập
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={accountCode}
                    onChange={(e) => setAccountCode(e.target.value)}
                    placeholder="Nhập MSSV hoặc mã tài khoản"
                    required
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891] transition"
                  />
                </div>
              </div>

              {/* Mật khẩu */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Mật khẩu
                  </label>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    required
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891] transition"
                  />
                </div>
              </div>

              {/* CAPTCHA Xác thực bảo mật */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Mã bảo vệ (CAPTCHA)
                </label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 relative">
                    <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
                    <input
                      type="text"
                      value={captchaInput}
                      onChange={(e) => setCaptchaInput(e.target.value.toUpperCase())}
                      placeholder="MÃ XÁC THỰC"
                      maxLength={6}
                      required
                      autoComplete="off"
                      className="w-full h-11 pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold uppercase tracking-widest text-slate-900 placeholder:text-slate-400 placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891] transition"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={loadCaptcha}
                    disabled={captchaLoading}
                    title="Đổi mã khác"
                    className="w-11 h-11 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-600 transition cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <RotateCw className={`w-4 h-4 text-[#123891] ${captchaLoading ? 'animate-spin' : ''}`} />
                  </button>

                  <div
                    onClick={loadCaptcha}
                    title="Nhấp để đổi mã CAPTCHA khác"
                    className="w-[145px] h-11 shrink-0 bg-white rounded-xl border border-slate-200 overflow-hidden flex items-center justify-center cursor-pointer hover:opacity-90 shadow-2xs transition"
                  >
                    {captchaLoading ? (
                      <span className="text-[11px] text-slate-400 animate-pulse">Tạo mã...</span>
                    ) : captchaData?.image ? (
                      <img
                        src={captchaData.image}
                        alt="CAPTCHA"
                        className="w-full h-full object-fill select-none"
                        draggable="false"
                      />
                    ) : (
                      <span className="text-[11px] text-slate-400">Không có mã</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Nút gửi biểu mẫu đăng nhập */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-lg shadow-blue-900/10 transition duration-200 disabled:opacity-50 cursor-pointer"
                >
                  {loading ? (
                    <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Đăng nhập hệ thống</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>

              {/* Chuyển sang form đăng ký */}
              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('REGISTER')}
                  className="text-xs text-[#123891] hover:text-[#ECA124] font-semibold transition cursor-pointer"
                >
                  Chưa có tài khoản sinh viên? <span className="underline font-bold">Đăng ký ngay</span>
                </button>
              </div>
            </form>
          ) : (
            /* ================= FORM ĐĂNG KÝ TÀI KHOẢN SINH VIÊN ================= */
            <form onSubmit={handleRegister} className="space-y-4">
              {/* Tiêu đề Đăng ký */}
              <div className="text-center mb-1">
                <h3 className="text-base font-bold text-slate-800">Đăng Ký Tài Khoản Sinh Viên</h3>
                <p className="text-xs text-slate-500 mt-0.5">Dành riêng cho sinh viên Khoa Công nghệ Thông tin IUH</p>
              </div>

              {/* Mã số sinh viên (MSSV) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Mã số sinh viên (MSSV) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={regStudentCode}
                    onChange={(e) => setRegStudentCode(e.target.value)}
                    placeholder="Ví dụ: 22635201 (đúng 8 chữ số)"
                    maxLength={8}
                    required
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891] transition"
                  />
                </div>
              </div>

              {/* Email sinh viên IUH */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Email sinh viên IUH <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="MSSV.ten@student.iuh.edu.vn"
                    required
                    className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891] transition"
                  />
                </div>
              </div>

              {/* Thông báo hướng dẫn nhận mật khẩu */}
              <div className="p-3 bg-blue-50/70 border border-blue-100 rounded-xl text-xs text-blue-900 space-y-1">
                <p className="font-semibold text-blue-950">📋 Lưu ý sau khi đăng ký:</p>
                <p className="text-blue-800">
                  Hệ thống sẽ tự động tạo mật khẩu ban đầu và gửi về email sinh viên của bạn. Vui lòng kiểm tra hộp thư để nhận thông tin đăng nhập.
                </p>
              </div>

              {/* Nút gửi biểu mẫu đăng ký */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={regLoading}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold text-white bg-[#123891] hover:bg-[#1B4DA1] hover:text-[#ECA124] active:scale-[0.99] shadow-lg shadow-blue-900/10 transition duration-200 disabled:opacity-50 cursor-pointer"
                >
                  {regLoading ? (
                    <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>Đăng ký tài khoản Sinh viên</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>

              {/* Quay lại đăng nhập */}
              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('LOGIN')}
                  className="text-xs text-[#123891] hover:text-[#ECA124] font-semibold transition cursor-pointer"
                >
                  Đã có tài khoản? <span className="underline font-bold">Đăng nhập ngay</span>
                </button>
              </div>
            </form>
          )}

          {/* Liên kết quay về trang chủ */}
          <div className="mt-5 text-center border-t border-slate-100 pt-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#ECA124] transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Quay lại Trang Chủ Công Khai</span>
            </Link>
          </div>
        </div>
      </div>

      <Footer dark className="mt-auto border-t-0 bg-transparent z-10" />

      {/* Modal bắt buộc hoàn thiện thông tin Profile cho Sinh viên */}
      <ProfileRequiredModal
        isOpen={profileModalOpen}
        onConfirm={handleConfirmProfileModal}
      />
    </div>
  );
};

export default LoginPage;
