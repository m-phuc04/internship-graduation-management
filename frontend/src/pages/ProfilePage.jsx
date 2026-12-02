import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import profileApi from '../api/profileApi';
import authApi from '../api/authApi';
import researchFieldApi from '../api/researchFieldApi';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import LoadingSkeleton from '../components/common/LoadingSkeleton';
import Modal from '../components/common/Modal';
import PasswordRecommendationModal from '../components/common/PasswordRecommendationModal';
import {
  Mail,
  Phone,
  Lock,
  Edit3,
  Save,
  X,
  Key,
  Shield,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Tag,
  Sparkles,
  Clock,
  Plus,
  Check,
  User,
} from 'lucide-react';

const ProfilePage = () => {
  const { user: authUser, updateUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  // Dữ liệu hồ sơ từ backend
  const [profileData, setProfileData] = useState(null);

  // Chỉnh sửaable Form states
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [className, setClassName] = useState('');
  const [gpa, setGpa] = useState('');
  const [accumulatedCredits, setAccumulatedCredits] = useState('');
  const [maxSupervisedStudents, setMaxSupervisedStudents] = useState(5);
  const [formErrors, setFormErrors] = useState({});

  // Nhận diện vai trò sinh viên và trạng thái hồ sơ
  const isStudent = (profileData?.user?.role || authUser?.role) === 'STUDENT';
  const isProfileIncomplete =
    isStudent &&
    (profileData?.student?.isProfileCompleted === false ||
      profileData?.user?.isProfileCompleted === false ||
      authUser?.isProfileCompleted === false);

  // Tự động xác định danh sách các trường thông tin còn thiếu hoặc chưa hợp lệ
  const missingFields = useMemo(() => {
    if (!isStudent) return [];
    const missing = [];

    // 1. Họ và tên
    const cleanName = (fullName || '').trim();
    const studentCode = profileData?.student?.studentCode || profileData?.user?.code || authUser?.code || '';
    const defaultName = studentCode ? `Sinh viên ${studentCode}` : '';
    if (!cleanName || (defaultName && cleanName === defaultName)) {
      missing.push('fullName');
    }

    // 2. Email
    const cleanEmail = (email || '').trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      missing.push('email');
    }

    // 3. Số điện thoại (từ 8 đến 20 số)
    const cleanPhone = (phone || '').trim();
    const phoneRegex = /^[0-9+\-\s()]{8,20}$/;
    if (!cleanPhone || !phoneRegex.test(cleanPhone)) {
      missing.push('phone');
    }

    // 4. Lớp danh nghĩa
    const cleanClass = (className || '').trim();
    if (!cleanClass || cleanClass === 'Chưa cập nhật') {
      missing.push('className');
    }

    // 5. Điểm trung bình GPA (0.0 - 4.0)
    // Nếu là null, undefined, chuỗi rỗng hoặc chưa nhập (khoảng trắng) -> cần bổ sung
    const gpaRaw = gpa !== null && gpa !== undefined ? String(gpa).trim() : '';
    if (gpaRaw === '' || isNaN(Number(gpaRaw)) || Number(gpaRaw) < 0 || Number(gpaRaw) > 4) {
      missing.push('gpa');
    }

    // 6. Số tín chỉ tích lũy (bắt buộc số nguyên >= 110)
    // Nếu là null, undefined, chuỗi rỗng hoặc chưa nhập -> cần bổ sung
    const creditsRaw =
      accumulatedCredits !== null && accumulatedCredits !== undefined
        ? String(accumulatedCredits).trim()
        : '';
    if (
      creditsRaw === '' ||
      isNaN(Number(creditsRaw)) ||
      !Number.isInteger(Number(creditsRaw)) ||
      Number(creditsRaw) < 110
    ) {
      missing.push('accumulatedCredits');
    }

    return missing;
  }, [isStudent, fullName, email, phone, className, gpa, accumulatedCredits, profileData, authUser]);

  // Trạng thái modal đổi mật khẩu
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [passwordRecModalOpen, setPasswordRecModalOpen] = useState(false);
  const [dismissLoading, setDismissLoading] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState('');

  // Trạng thái yêu cầu đổi hướng nghiên cứu (Giảng viên / TBM)
  const [fieldRequestInfo, setFieldRequestInfo] = useState(null);
  const [isFieldModalOpen, setIsFieldModalOpen] = useState(false);
  const [allSystemFields, setAllSystemFields] = useState([]);
  const [selectedFields, setSelectedFields] = useState([]);
  const [proposedTags, setProposedTags] = useState([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [loadingFields, setLoadingFields] = useState(false);
  const [submittingFieldRequest, setSubmittingFieldRequest] = useState(false);

  // Tải toàn bộ thông tin hồ sơ
  const fetchProfile = useCallback(async () => {
    setLoading(true);
    try {
      const isLecOrTbm = authUser?.role === 'LECTURER' || authUser?.role === 'TBM';
      const [res, fieldRes] = await Promise.all([
        profileApi.getProfile(),
        isLecOrTbm ? researchFieldApi.getMyRequest().catch(() => null) : Promise.resolve(null),
      ]);

      if (res.success && res.data) {
        setProfileData(res.data);
        const u = res.data.user;
        if (u) {
          setFullName(u.fullName || '');
          setEmail(u.email || '');
          setPhone(u.phone || '');
        }

        if (res.data.student) {
          setClassName(res.data.student.className || '');
          setGpa(res.data.student.gpa !== undefined && res.data.student.gpa !== null ? res.data.student.gpa : '');
          setAccumulatedCredits(
            res.data.student.accumulatedCredits !== undefined && res.data.student.accumulatedCredits !== null
              ? res.data.student.accumulatedCredits
              : ''
          );
        }

        // Tự động mở chế độ chỉnh sửa nếu sinh viên chưa hoàn thiện hồ sơ
        if (
          res.data.user?.role === 'STUDENT' &&
          (res.data.student?.isProfileCompleted === false || res.data.user?.isProfileCompleted === false)
        ) {
          setIsEditing(true);
        }

        if (res.data.lecturer) {
          setMaxSupervisedStudents(
            res.data.lecturer.maxSupervisedStudents ?? res.data.lecturer.maxStudents ?? 5
          );
        }
      }

      if (fieldRes && fieldRes.success) {
        setFieldRequestInfo(fieldRes.data);
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải thông tin cá nhân', 'error');
    } finally {
      setLoading(false);
    }
  }, [authUser?.role, showToast]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  // Kiểm tra location.state để tự động mở modal đổi mật khẩu nếu được điều hướng từ lời nhắc
  useEffect(() => {
    if (location.state?.openChangePassword) {
      setChangePasswordOpen(true);
    }
  }, [location.state]);

  // Các hàm xử lý modal thay đổi hướng nghiên cứu
  const handleOpenFieldModal = async () => {
    setIsFieldModalOpen(true);
    setLoadingFields(true);
    try {
      const res = await researchFieldApi.getAllFields();
      if (res.success) {
        setAllSystemFields(res.data || []);
      }

      if (fieldRequestInfo?.hasPending && fieldRequestInfo.request?.requestedFields) {
        setSelectedFields([...fieldRequestInfo.request.requestedFields]);
        setProposedTags([...(fieldRequestInfo.request.proposedNewTags || [])]);
      } else {
        const initialFields =
          fieldRequestInfo?.currentFields?.length
            ? fieldRequestInfo.currentFields
            : (profileData?.lecturer?.fields?.length
              ? profileData.lecturer.fields
              : (profileData?.lecturer?.specialization
                ? profileData.lecturer.specialization.split(',').map((s) => s.trim()).filter(Boolean)
                : []));
        setSelectedFields([...initialFields]);
        setProposedTags([]);
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải danh sách lĩnh vực', 'error');
    } finally {
      setLoadingFields(false);
    }
  };

  const toggleField = (fieldName) => {
    setSelectedFields((prev) =>
      prev.includes(fieldName)
        ? prev.filter((name) => name !== fieldName)
        : [...prev, fieldName]
    );
  };

  const handleAddProposedTag = () => {
    const cleanTag = newTagInput.trim();
    if (!cleanTag) return;

    if (selectedFields.includes(cleanTag)) {
      showToast('Lĩnh vực này đã được chọn', 'info');
      setNewTagInput('');
      return;
    }

    setProposedTags((prev) => (prev.includes(cleanTag) ? prev : [...prev, cleanTag]));
    setSelectedFields((prev) => [...prev, cleanTag]);
    setNewTagInput('');
  };

  const handleRemoveProposedTag = (tagToRemove) => {
    setProposedTags((prev) => prev.filter((t) => t !== tagToRemove));
    setSelectedFields((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const handleSubmitFieldRequest = async () => {
    if (selectedFields.length === 0) {
      showToast('Vui lòng chọn hoặc đề xuất ít nhất một lĩnh vực', 'warning');
      return;
    }

    setSubmittingFieldRequest(true);
    try {
      const res = await researchFieldApi.createRequest({
        requestedFields: selectedFields,
        proposedNewTags: proposedTags,
      });

      if (res.success) {
        showToast('Đã gửi yêu cầu thay đổi lĩnh vực tới Trưởng bộ môn', 'success');
        setFieldRequestInfo((prev) => ({
          ...prev,
          hasPending: true,
          request: res.data,
        }));
        setIsFieldModalOpen(false);
      }
    } catch (err) {
      showToast(err.message || 'Không thể gửi yêu cầu thay đổi lĩnh vực', 'error');
    } finally {
      setSubmittingFieldRequest(false);
    }
  };

  // Hủy bỏ chỉnh sửa
  const handleCancelEdit = () => {
    if (profileData?.user) {
      setFullName(profileData.user.fullName || '');
      setEmail(profileData.user.email || '');
      setPhone(profileData.user.phone || '');
    }
    if (profileData?.student) {
      setClassName(profileData.student.className || '');
      setGpa(profileData.student.gpa !== undefined && profileData.student.gpa !== null ? profileData.student.gpa : '');
      setAccumulatedCredits(
        profileData.student.accumulatedCredits !== undefined && profileData.student.accumulatedCredits !== null
          ? profileData.student.accumulatedCredits
          : ''
      );
    }
    if (profileData?.lecturer) {
      setMaxSupervisedStudents(
        profileData.lecturer.maxSupervisedStudents ?? profileData.lecturer.maxStudents ?? 5
      );
    }
    setFormErrors({});
    setIsEditing(false);
  };

  // Lưu cập nhật thông tin hồ sơ
  const handleSaveProfile = async (e) => {
    if (e && e.preventDefault) e.preventDefault();

    const errs = {};

    // 0. Kiểm tra Họ và tên (Bắt buộc đối với Sinh viên)
    const nameTrimmed = fullName ? fullName.trim() : '';
    const studentCode = profileData?.student?.studentCode || profileData?.user?.code || authUser?.code || '';
    const defaultName = studentCode ? `Sinh viên ${studentCode}` : '';
    if (isStudent) {
      if (!nameTrimmed || (defaultName && nameTrimmed === defaultName)) {
        errs.fullName = 'Vui lòng nhập đầy đủ họ và tên sinh viên';
      }
    }

    // 1. Kiểm tra tính hợp lệ của Email
    const emailTrimmed = email ? email.trim() : '';
    if (authUser?.role === 'STUDENT' && !emailTrimmed) {
      errs.email = 'Vui lòng nhập địa chỉ email';
    } else if (emailTrimmed) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailTrimmed)) {
        errs.email = 'Định dạng email không hợp lệ (ví dụ: example@gmail.com)';
      }
    }

    // 2. Kiểm tra tính hợp lệ của Số điện thoại
    const phoneTrimmed = phone ? phone.trim() : '';
    if (authUser?.role === 'STUDENT' && !phoneTrimmed) {
      errs.phone = 'Vui lòng nhập số điện thoại liên hệ';
    } else if (phoneTrimmed) {
      const phoneRegex = /^[0-9+\-\s()]{8,20}$/;
      if (!phoneRegex.test(phoneTrimmed)) {
        errs.phone = 'Định dạng số điện thoại không hợp lệ (từ 8-20 chữ số)';
      }
    }

    // 3. Kiểm tra các trường dành riêng cho Sinh viên
    if (profileData?.user?.role === 'STUDENT' || authUser?.role === 'STUDENT') {
      const classTrimmed = className ? className.trim() : '';
      if (!classTrimmed || classTrimmed === 'Chưa cập nhật') {
        errs.className = 'Vui lòng nhập lớp danh nghĩa';
      }

      // GPA validation
      const gpaRaw = gpa !== null && gpa !== undefined ? String(gpa).trim() : '';
      if (gpaRaw === '' || isNaN(Number(gpaRaw))) {
        errs.gpa = 'Vui lòng bổ sung điểm trung bình (GPA).';
      } else {
        const gpaNum = Number(gpaRaw);
        if (gpaNum < 0 || gpaNum > 4) {
          errs.gpa = 'Điểm trung bình (GPA) phải từ 0.0 đến 4.0';
        }
      }

      // Tín chỉ tích lũy validation
      const creditsRaw =
        accumulatedCredits !== null && accumulatedCredits !== undefined
          ? String(accumulatedCredits).trim()
          : '';
      if (creditsRaw === '' || isNaN(Number(creditsRaw))) {
        errs.accumulatedCredits = 'Vui lòng bổ sung số tín chỉ tích lũy.';
      } else {
        const credNum = Number(creditsRaw);
        if (!Number.isInteger(credNum) || credNum < 110) {
          errs.accumulatedCredits = 'Số tín chỉ tích lũy bắt buộc phải từ 110 tín chỉ trở lên (>= 110)';
        }
      }
    }

    if (Object.keys(errs).length > 0) {
      setFormErrors(errs);
      showToast('Vui lòng kiểm tra lại thông tin nhập liệu.', 'error');
      return;
    }

    setFormErrors({});
    setSaving(true);
    try {
      const payload = {
        fullName: nameTrimmed || undefined,
        email: emailTrimmed || null,
        phone: phoneTrimmed || null,
      };

      if (profileData?.user?.role === 'STUDENT' || authUser?.role === 'STUDENT') {
        payload.className = className.trim();
        const gpaClean = gpa !== null && gpa !== undefined ? String(gpa).trim() : '';
        payload.gpa = gpaClean !== '' ? Number(gpaClean) : null;
        const creditsClean =
          accumulatedCredits !== null && accumulatedCredits !== undefined
            ? String(accumulatedCredits).trim()
            : '';
        payload.accumulatedCredits = creditsClean !== '' ? Number(creditsClean) : null;
      }

      if (profileData?.user?.role === 'LECTURER' || profileData?.user?.role === 'TBM') {
        payload.maxSupervisedStudents = Number(maxSupervisedStudents);
      }

      const wasIncomplete =
        profileData?.student?.isProfileCompleted === false ||
        profileData?.user?.isProfileCompleted === false ||
        authUser?.isProfileCompleted === false;

      const res = await profileApi.updateProfile(payload);
      if (res.success && res.data) {
        const nowCompleted =
          res.data.student?.isProfileCompleted === true &&
          res.data.user?.isProfileCompleted === true;

        setProfileData(res.data);
        if (res.data.user) {
          updateUser(res.data.user);
          setFullName(res.data.user.fullName || '');
          setEmail(res.data.user.email || '');
          setPhone(res.data.user.phone || '');
        }
        if (res.data.student) {
          setClassName(res.data.student.className || '');
          setGpa(res.data.student.gpa !== undefined && res.data.student.gpa !== null ? res.data.student.gpa : '');
          setAccumulatedCredits(
            res.data.student.accumulatedCredits !== undefined && res.data.student.accumulatedCredits !== null
              ? res.data.student.accumulatedCredits
              : ''
          );
        }
        setFormErrors({});
        setIsEditing(false);

        if (wasIncomplete && nowCompleted) {
          showToast('Hoàn thiện hồ sơ cá nhân thành công! Bạn có thể sử dụng đầy đủ các chức năng.', 'success', 6000);
          if (authUser?.mustChangePassword || res.data.user?.mustChangePassword) {
            setPasswordRecModalOpen(true);
          } else {
            navigate('/student/dashboard', { replace: true });
          }
        } else {
          showToast(res.message || 'Đã cập nhật hồ sơ thành công.', 'success');
        }
      }
    } catch (err) {
      const errMsg = err.message || 'Cập nhật thông tin thất bại.';
      showToast(errMsg, 'error');
      if (errMsg.toLowerCase().includes('email')) {
        setFormErrors((prev) => ({ ...prev, email: errMsg }));
      }
    } finally {
      setSaving(false);
    }
  };

  // Xử lý lựa chọn từ modal khuyến nghị đổi mật khẩu
  const handleConfirmChangePasswordRec = () => {
    setPasswordRecModalOpen(false);
    setChangePasswordOpen(true);
  };

  const handleDismissPasswordRec = async () => {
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
      setPasswordRecModalOpen(false);
      navigate('/student/dashboard', { replace: true });
    }
  };

  // Xác nhận đổi mật khẩu
  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwError('');

    if (!currentPassword) {
      setPwError('Vui lòng nhập mật khẩu hiện tại');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setPwError('Mật khẩu mới phải có ít nhất 6 ký tự');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('Xác nhận mật khẩu mới không trùng khớp');
      return;
    }

    setPwLoading(true);
    try {
      const res = await profileApi.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });

      if (res.success) {
        showToast('Đổi mật khẩu thành công!', 'success');
        setChangePasswordOpen(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        if (updateUser) {
          updateUser({ mustChangePassword: false });
        }
      }
    } catch (err) {
      setPwError(err.message || 'Đổi mật khẩu thất bại. Vui lòng kiểm tra lại mật khẩu hiện tại.');
    } finally {
      setPwLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-6">
        <LoadingSkeleton rows={8} cols={2} />
      </div>
    );
  }

  const user = profileData?.user || authUser;
  const student = profileData?.student;
  const lecturer = profileData?.lecturer;
  const isLecturerOrTbm = user?.role === 'LECTURER' || user?.role === 'TBM';

  const currentFields = fieldRequestInfo?.currentFields?.length
    ? fieldRequestInfo.currentFields
    : (lecturer?.fields?.length
      ? lecturer.fields
      : (lecturer?.specialization
        ? lecturer.specialization.split(',').map((s) => s.trim()).filter(Boolean)
        : []));

  // Tính toán mã tài khoản
  const getAccountCode = () => {
    if (user?.role === 'ADMIN') return user.code || 'ADMIN001';
    if (student?.studentCode) return student.studentCode;
    return user?.code || user?.role || 'N/A';
  };

  const getRoleBadge = (role) => {
    switch (role) {
      case 'ADMIN':
        return { label: 'Quản Trị Viên Hệ Thống', color: 'bg-rose-50 text-rose-700 border-rose-200' };
      case 'TBM':
        return { label: 'Trưởng Bộ Môn', color: 'bg-blue-50 text-[#102d7d] border-blue-200' };
      case 'LECTURER':
        return { label: 'Giảng Viên', color: 'bg-blue-50 text-[#102d7d] border-blue-200' };
      case 'STUDENT':
        return { label: 'Sinh Viên', color: 'bg-blue-50 text-blue-700 border-blue-200' };
      default:
        return { label: role, color: 'bg-slate-100 text-slate-700 border-slate-200' };
    }
  };

  const roleInfo = getRoleBadge(user?.role);

  const getCourseRegistrationStatus = (eligibility, fallbackRegistered) => {
    switch (eligibility?.status) {
      case 'PASSED':
        return { label: 'Đã đạt', className: 'text-emerald-700' };
      case 'ACTIVE_IN_TERM':
        return { label: 'Đã ĐK', className: 'text-[#123891]' };
      case 'PENDING_PREVIOUS_RESULT':
        return { label: 'Chờ KQ kỳ trước', className: 'text-amber-700' };
      case 'FAILED':
        return { label: 'Chưa đạt (ĐK lại)', className: 'text-rose-700' };
      case 'ELIGIBLE':
      case 'TERM_NOT_OPEN':
      case 'INVALID_STUDENT':
        return { label: 'Chưa ĐK', className: 'text-slate-600' };
      default:
        return fallbackRegistered
          ? { label: 'Đã ĐK', className: 'text-[#123891]' }
          : { label: 'Chưa ĐK', className: 'text-slate-600' };
    }
  };

  const internshipRegStatus = getCourseRegistrationStatus(
    profileData?.internshipEligibility,
    student?.internshipRegistered
  );
  const thesisRegStatus = getCourseRegistrationStatus(
    profileData?.thesisEligibility,
    student?.thesisRegistered
  );

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12">
      {/* Thẻ banner trên cùng */}
      <div className="p-4 sm:p-7 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5">
          {/* Cụm thông tin cá nhân: Avatar + Tên + Vai trò + Mã TK + Trạng thái */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5 min-w-0 flex-1">
            <div className="w-14 h-14 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-tr from-[#123891] to-[#1B4DA1] text-white font-black text-xl sm:text-3xl flex items-center justify-center shadow-md shadow-blue-100 shrink-0">
              {lecturer?.academicTitle ? lecturer.academicTitle.charAt(0) : (user?.fullName?.charAt(0).toUpperCase() || 'U')}
            </div>

            <div className="flex-1 min-w-0 space-y-1.5 w-full">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-2xl font-bold text-slate-900 leading-tight">
                  {lecturer?.academicTitle ? `${lecturer.academicTitle} ` : ''}{user?.fullName}
                </h1>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${roleInfo.color}`}>
                  {roleInfo.label}
                </span>
              </div>

              <div className="text-xs text-slate-500 font-mono flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Mã tài khoản: <strong className="text-[#123891] font-bold">{getAccountCode()}</strong></span>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Hoạt động
                </span>
                {lecturer?.department && (
                  <>
                    <span className="text-slate-300">•</span>
                    <span>Khoa: <strong className="text-slate-700 font-semibold">{lecturer.department}</strong></span>
                  </>
                )}
              </div>

              {/* Research Fields (Lĩnh vực) & Change Request Button Horizontally in a Single Row */}
              {isLecturerOrTbm && (
                <div className="pt-1.5 text-xs text-slate-500 flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700 shrink-0">Lĩnh vực:</span>
                  {currentFields && currentFields.length > 0 ? (
                    currentFields.map((f, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0"
                      >
                        {f}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400 italic shrink-0">Chưa có lĩnh vực</span>
                  )}

                  <button
                    type="button"
                    onClick={handleOpenFieldModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-xl bg-blue-50 hover:bg-blue-100 text-[#123891] border border-blue-200 transition shadow-2xs cursor-pointer shrink-0 ml-0.5"
                  >
                    <Tag className="w-3.5 h-3.5 text-[#123891]" />
                    <span>Yêu cầu thay đổi lĩnh vực</span>
                  </button>
                </div>
              )}

              {/* Thông báo yêu cầu đang chờ xử lý */}
              {isLecturerOrTbm && fieldRequestInfo?.hasPending && (
                <div className="pt-1">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                    <Clock className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                    <span>Đang chờ TBM duyệt yêu cầu thay đổi lĩnh vực</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Cụm hai nút thao tác: Nằm bên phải thẻ đầu trang, cùng hàng trên desktop, tự xuống dòng trên mobile */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0 pt-3 lg:pt-0 border-t border-slate-100 lg:border-t-0 w-full lg:w-auto justify-end">
            {!isEditing ? (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#123891] hover:bg-[#102d7d] active:scale-[0.99] text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
                >
                  <Edit3 className="w-4 h-4" />
                  <span>Chỉnh sửa hồ sơ</span>
                </button>

                <button
                  type="button"
                  onClick={() => setChangePasswordOpen(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl shadow-2xs transition cursor-pointer"
                >
                  <Key className="w-4 h-4 text-slate-500" />
                  <span>Đổi mật khẩu</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setChangePasswordOpen(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl shadow-2xs transition cursor-pointer"
                >
                  <Key className="w-4 h-4 text-slate-500" />
                  <span>Đổi mật khẩu</span>
                </button>

                {!isProfileIncomplete && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    disabled={saving}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span>Hủy</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSaveProfile}
                  disabled={saving}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Thông báo bắt buộc hoàn thiện hồ sơ nếu tài khoản sinh viên chưa hoàn tất (Ưu tiên cao nhất) */}
      {isStudent && (isProfileIncomplete || missingFields.length > 0) && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm font-medium flex items-start gap-3.5 shadow-xs animate-fade-in">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong className="font-bold text-amber-950 block text-sm">
              📋 Yêu cầu hoàn thiện hồ sơ cá nhân
            </strong>
            <p className="leading-relaxed text-amber-900">
              Bạn cần hoàn thiện đầy đủ thông tin cá nhân và thông tin học tập trong Hồ sơ cá nhân trước khi sử dụng các chức năng nghiệp vụ của hệ thống. Vui lòng bổ sung các thông tin còn thiếu (được đánh dấu <span className="inline-block px-1.5 py-0.5 bg-rose-100 text-rose-700 font-bold rounded text-[11px]">Cần bổ sung</span> bên dưới) và nhấn <strong>"Lưu thay đổi"</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Biểu mẫu nội dung hồ sơ chính */}
      <form onSubmit={handleSaveProfile} className="space-y-6">
        {/* Section 1: Thông tin liên hệ cá nhân (Editable) */}
        <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-[#123891] font-bold text-sm">
              <Mail className="w-4 h-4" />
              <span>Thông tin liên hệ cá nhân</span>
            </div>
            {isEditing && (
              <span className="text-[11px] text-amber-600 font-semibold bg-amber-50 px-2 py-0.5 rounded-md">
                Đang ở chế độ chỉnh sửa
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {/* Trường Họ và tên */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between min-h-[22px]">
                <span className="whitespace-nowrap">
                  Họ và tên {isStudent && isEditing && <span className="text-rose-500 ml-0.5">*</span>}
                </span>
                {isStudent && isEditing ? (
                  missingFields.includes('fullName') ? (
                    <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                    </span>
                  )
                ) : !isStudent ? (
                  <span className="text-[10px] text-slate-400 font-normal shrink-0">Hệ thống</span>
                ) : null}
              </label>
              {isEditing && isStudent ? (
                <div>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (formErrors.fullName) setFormErrors((prev) => ({ ...prev, fullName: null }));
                      }}
                      className={`w-full pl-10 pr-3.5 py-2.5 bg-white border rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 transition ${
                        formErrors.fullName
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : missingFields.includes('fullName')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                  </div>
                  {formErrors.fullName ? (
                    <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{formErrors.fullName}</span>
                    </p>
                  ) : missingFields.includes('fullName') ? (
                    <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Vui lòng cập nhật họ và tên đầy đủ của sinh viên</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-semibold text-slate-900">
                  <User className="w-4 h-4 text-slate-400" />
                  <span className="truncate">{user?.fullName || <em className="text-slate-400 font-normal">Chưa cập nhật họ tên</em>}</span>
                </div>
              )}
            </div>

            {/* Trường Email */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between min-h-[22px]">
                <span className="whitespace-nowrap">
                  Địa chỉ Email {isStudent && isEditing && <span className="text-rose-500 ml-0.5">*</span>}
                </span>
                {isStudent && isEditing ? (
                  missingFields.includes('email') ? (
                    <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                    </span>
                  )
                ) : !isStudent ? (
                  <span className="text-[10px] text-slate-400 font-normal shrink-0">Không bắt buộc</span>
                ) : null}
              </label>
              {isEditing ? (
                <div>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (formErrors.email) setFormErrors((prev) => ({ ...prev, email: null }));
                      }}
                      className={`w-full pl-10 pr-3.5 py-2.5 bg-white border rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 transition ${
                        formErrors.email
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : isStudent && missingFields.includes('email')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                  </div>
                  {formErrors.email ? (
                    <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{formErrors.email}</span>
                    </p>
                  ) : isStudent && missingFields.includes('email') ? (
                    <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Vui lòng cập nhật địa chỉ email liên hệ hợp lệ</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-semibold text-slate-900">
                  <Mail className="w-4 h-4 text-slate-400" />
                  <span className="truncate">{user?.email || <em className="text-slate-400 font-normal">Chưa cập nhật email</em>}</span>
                </div>
              )}
            </div>

            {/* Trường Số điện thoại */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between min-h-[22px]">
                <span className="whitespace-nowrap">
                  Số điện thoại {isStudent && isEditing && <span className="text-rose-500 ml-0.5">*</span>}
                </span>
                {isStudent && isEditing ? (
                  missingFields.includes('phone') ? (
                    <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                      <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                    </span>
                  )
                ) : !isStudent ? (
                  <span className="text-[10px] text-slate-400 font-normal shrink-0">Không bắt buộc</span>
                ) : null}
              </label>
              {isEditing ? (
                <div>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        if (formErrors.phone) setFormErrors((prev) => ({ ...prev, phone: null }));
                      }}
                      className={`w-full pl-10 pr-3.5 py-2.5 bg-white border rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 transition ${
                        formErrors.phone
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : isStudent && missingFields.includes('phone')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                  </div>
                  {formErrors.phone ? (
                    <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{formErrors.phone}</span>
                    </p>
                  ) : isStudent && missingFields.includes('phone') ? (
                    <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Vui lòng bổ sung số điện thoại.</span>
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-semibold text-slate-900">
                  <Phone className="w-4 h-4 text-slate-400" />
                  <span>{user?.phone || <em className="text-slate-400 font-normal">Chưa cập nhật số điện thoại</em>}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Section 2: Thông tin hệ thống / Học vụ */}
        <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 text-slate-800 font-bold text-sm">
              <Shield className="w-4 h-4 text-slate-500" />
              <span>Thông tin định danh & Quản trị hệ thống</span>
            </div>
            {user?.role === 'STUDENT' ? (
              isEditing ? (
                <span className="text-[11px] text-amber-600 font-semibold bg-amber-50 px-2 py-0.5 rounded-md flex items-center gap-1">
                  Đang ở chế độ chỉnh sửa
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 font-semibold bg-slate-100 px-2 py-0.5 rounded-md flex items-center gap-1">
                  Hồ sơ học vụ
                </span>
              )
            ) : (
              <span className="text-[11px] text-slate-500 font-semibold bg-slate-100 px-2 py-0.5 rounded-md flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" /> Khóa chỉnh sửa (Read-only)
              </span>
            )}
          </div>

          {/* Các trường dành riêng cho Quản trị viên (Admin) */}
          {user?.role === 'ADMIN' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <span className="text-[11px] font-semibold text-slate-400 block mb-1">Mã quản trị viên</span>
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-rose-700 font-mono flex items-center justify-between">
                  <span>{user?.code || 'ADMIN001'}</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              <div>
                <span className="text-[11px] font-semibold text-slate-400 block mb-1">Cấp bậc quyền hạn</span>
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between">
                  <span>Toàn quyền Quản trị (Super Admin)</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              <div>
                <span className="text-[11px] font-semibold text-slate-400 block mb-1">Phạm vi quản lý</span>
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between">
                  <span>Hệ thống, Phân quyền, Người dùng, Master Data</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>
            </div>
          )}

          {/* Các trường dành riêng cho Sinh viên */}
          {user?.role === 'STUDENT' && student && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_minmax(0,1.15fr)] gap-4 items-start">
              {/* 1. MSSV (Read-only) */}
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Mã số sinh viên (MSSV)</span>
                  <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Hệ thống</span>
                </div>
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-[#102d7d] font-mono flex items-center justify-between min-h-[38px]">
                  <span>{student.studentCode}</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              {/* 2. Lớp danh nghĩa (Editable) */}
              <div className="min-w-0">
                {isEditing ? (
                  <div>
                    <label className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Lớp danh nghĩa <span className="text-rose-500 ml-0.5">*</span>
                      </span>
                      {missingFields.includes('className') ? (
                        <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={className}
                      onChange={(e) => {
                        setClassName(e.target.value);
                        if (formErrors.className) setFormErrors((prev) => ({ ...prev, className: null }));
                      }}
                      className={`w-full px-3.5 py-2.5 bg-white border rounded-xl text-xs font-bold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 min-h-[38px] transition ${
                        formErrors.className
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : missingFields.includes('className')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                    {formErrors.className ? (
                      <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{formErrors.className}</span>
                      </p>
                    ) : missingFields.includes('className') ? (
                      <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Vui lòng cập nhật lớp danh nghĩa chính xác</span>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Lớp danh nghĩa</span>
                      <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Hồ sơ</span>
                    </div>
                    <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between min-h-[38px]">
                      <span>{student.className}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Điểm trung bình (GPA) (Editable) */}
              <div className="min-w-0">
                {isEditing ? (
                  <div>
                    <label className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Điểm trung bình GPA hệ 4 <span className="text-rose-500 ml-0.5">*</span>
                      </span>
                      {missingFields.includes('gpa') ? (
                        <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="4"
                      value={gpa}
                      onChange={(e) => {
                        setGpa(e.target.value);
                        if (formErrors.gpa) setFormErrors((prev) => ({ ...prev, gpa: null }));
                      }}
                      className={`w-full px-3.5 py-2.5 bg-white border rounded-xl text-xs font-bold text-emerald-700 placeholder-slate-400 focus:outline-none focus:ring-2 min-h-[38px] transition ${
                        formErrors.gpa
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : missingFields.includes('gpa')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                    {formErrors.gpa ? (
                      <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{formErrors.gpa}</span>
                      </p>
                    ) : missingFields.includes('gpa') ? (
                      <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Vui lòng bổ sung điểm trung bình (GPA).</span>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Điểm trung bình GPA hệ 4</span>
                      <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Hồ sơ</span>
                    </div>
                    <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-emerald-700 flex items-center justify-between min-h-[38px]">
                      <span>{student.gpa !== undefined && student.gpa !== null && student.gpa !== '' ? Number(student.gpa).toFixed(2) : 'Chưa cập nhật'} / 4.0</span>
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Tín chỉ tích lũy (Editable) */}
              <div className="min-w-0">
                {isEditing ? (
                  <div>
                    <label className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Tín chỉ tích lũy <span className="text-rose-500 ml-0.5">*</span>
                      </span>
                      {missingFields.includes('accumulatedCredits') ? (
                        <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <AlertCircle className="w-3 h-3 text-rose-600 shrink-0" /> Cần bổ sung
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <Check className="w-3 h-3 text-emerald-600 shrink-0" /> Đã hợp lệ
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="110"
                      value={accumulatedCredits}
                      onChange={(e) => {
                        setAccumulatedCredits(e.target.value);
                        if (formErrors.accumulatedCredits) setFormErrors((prev) => ({ ...prev, accumulatedCredits: null }));
                      }}
                      className={`w-full px-3.5 py-2.5 bg-white border rounded-xl text-xs font-bold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 min-h-[38px] transition ${
                        formErrors.accumulatedCredits
                          ? 'border-rose-400 bg-rose-50/30 focus:ring-rose-200 focus:border-rose-500'
                          : missingFields.includes('accumulatedCredits')
                          ? 'border-amber-400 bg-amber-50/20 focus:ring-amber-200 focus:border-amber-500'
                          : 'border-slate-200 focus:ring-[#123891]/20 focus:border-[#123891]'
                      }`}
                    />
                    {formErrors.accumulatedCredits ? (
                      <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{formErrors.accumulatedCredits}</span>
                      </p>
                    ) : missingFields.includes('accumulatedCredits') ? (
                      <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Vui lòng bổ sung số tín chỉ tích lũy (yêu cầu từ 110 tín chỉ trở lên).</span>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                      <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Tín chỉ tích lũy</span>
                      <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Hồ sơ</span>
                    </div>
                    <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between min-h-[38px]">
                      <span>{student.accumulatedCredits !== undefined && student.accumulatedCredits !== null && student.accumulatedCredits !== '' ? student.accumulatedCredits : 'Chưa cập nhật'} tín chỉ</span>
                    </div>
                  </div>
                )}
              </div>

              {/* 5. Điều kiện tiên quyết (Read-only) */}
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Điều kiện tiên quyết</span>
                  <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Tự động xét</span>
                </div>
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold flex items-center justify-between min-h-[38px]">
                  <span className={student.prerequisiteCompleted ? 'text-emerald-700' : 'text-amber-700'}>
                    {student.prerequisiteCompleted ? '✓ Đã đạt điều kiện' : 'Chưa đạt điều kiện'}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              {/* 6. Trạng thái đăng ký môn (Read-only) */}
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 min-h-[22px] mb-1.5">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Trạng thái đăng ký môn</span>
                  <span className="text-[10px] text-slate-400 font-normal shrink-0 whitespace-nowrap">Học phần</span>
                </div>
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-medium text-slate-700 flex items-center justify-between gap-2 min-h-[38px]">
                  <span className="min-w-0">
                    TTDN:{' '}
                    <strong
                      className={internshipRegStatus.className}
                      title={profileData?.internshipEligibility?.reason || undefined}
                    >
                      {internshipRegStatus.label}
                    </strong>{' '}
                    • KLTN:{' '}
                    <strong
                      className={thesisRegStatus.className}
                      title={profileData?.thesisEligibility?.reason || undefined}
                    >
                      {thesisRegStatus.label}
                    </strong>
                  </span>
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </div>
              </div>
            </div>
          )}

          {/* Các trường dành riêng cho Giảng viên / TBM */}
          {(user?.role === 'LECTURER' || user?.role === 'TBM') && lecturer && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              

              <div>
                <span className="text-[11px] font-semibold text-slate-400 block mb-1">Học hàm / Học vị</span>
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-bold text-slate-800 flex items-center justify-between">
                  <span>{lecturer.academicTitle || 'ThS.'}</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              <div>
                <span className="text-[11px] font-semibold text-slate-400 block mb-1">Khoa / Bộ môn</span>
                <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl text-xs font-semibold text-slate-800 flex items-center justify-between truncate">
                  <span className="truncate">{lecturer.department || 'Công nghệ Thông tin'}</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
                </div>
              </div>
            </div>
          )}
        </div>
      </form>

      {/* Modal khuyến nghị đổi mật khẩu sau khi hoàn thiện hồ sơ */}
      <PasswordRecommendationModal
        isOpen={passwordRecModalOpen}
        onConfirmChange={handleConfirmChangePasswordRec}
        onDismiss={handleDismissPasswordRec}
        loading={dismissLoading}
      />

      {/* Modal đổi mật khẩu */}
      <Modal
        isOpen={changePasswordOpen}
        onClose={() => {
          setChangePasswordOpen(false);
          setPwError('');
        }}
        title="Đổi Mật Khẩu Tài Khoản"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          {pwError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{pwError}</span>
            </div>
          )}

          {/* Mật khẩu hiện tại */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Mật khẩu hiện tại <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type={showCurrentPw ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Nhập mật khẩu đang dùng"
                className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPw(!showCurrentPw)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Mật khẩu mới */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Mật khẩu mới <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type={showNewPw ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
              />
              <button
                type="button"
                onClick={() => setShowNewPw(!showNewPw)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Xác nhận mật khẩu mới */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Xác nhận mật khẩu mới <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type={showConfirmPw ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu mới"
                className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPw(!showConfirmPw)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setChangePasswordOpen(false)}
              disabled={pwLoading}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={pwLoading}
              className="px-5 py-2 text-xs font-bold text-white bg-[#123891] hover:bg-[#102d7d] rounded-xl shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5"
            >
              {pwLoading ? 'Đang đổi...' : 'Xác nhận đổi mật khẩu'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Yêu cầu thay đổi lĩnh vực */}
      {isFieldModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-xl w-full p-4 sm:p-7 shadow-2xl space-y-4 sm:space-y-5 border border-slate-200 animate-in fade-in zoom-in-95 duration-150 max-h-[92vh] sm:max-h-[90vh] flex flex-col">
            {/* Tiêu đề */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5 sm:pb-4 shrink-0">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
                  <Tag className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">Yêu cầu thay đổi lĩnh vực nghiên cứu</h2>
                  <p className="text-[11px] sm:text-xs text-slate-500 truncate">Chọn các lĩnh vực hiện có hoặc đề xuất tag lĩnh vực mới</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFieldModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Thân modal / nội dung */}
            <div className="space-y-4 overflow-y-auto pr-1 flex-1 overscroll-contain">
              {/* Các hướng nghiên cứu hiện có trong hệ thống */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Danh sách lĩnh vực hiện có ({allSystemFields.length})
                </label>
                {loadingFields ? (
                  <div className="text-xs text-slate-400 py-3 text-center">Đang tải danh sách lĩnh vực...</div>
                ) : (
                  <div className="flex flex-wrap gap-2 max-h-52 overflow-y-auto p-3 bg-slate-50 rounded-2xl border border-slate-200">
                    {allSystemFields.map((field) => {
                      const isSelected = selectedFields.includes(field.name);
                      return (
                        <button
                          key={field._id || field.name}
                          type="button"
                          onClick={() => toggleField(field.name)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer border ${
                            isSelected
                              ? 'bg-[#123891] text-white border-[#123891] shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/50'
                          }`}
                        >
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded border border-slate-300 shrink-0 inline-block" />
                          )}
                          <span>{field.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Đề xuất hướng nghiên cứu mới */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Đề xuất lĩnh vực mới
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddProposedTag();
                      }
                    }}
                    placeholder="Nhập tên tag mới muốn đề xuất..."
                    className="flex-1 px-3.5 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#123891]"
                  />
                  <button
                    type="button"
                    onClick={handleAddProposedTag}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-medium transition cursor-pointer shadow-xs shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm</span>
                  </button>
                </div>

                {/* Danh sách các hướng nghiên cứu mới đề xuất */}
                {proposedTags.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    {proposedTags.map((tag, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-medium bg-purple-50 text-purple-700 border border-purple-200 shadow-2xs"
                      >
                        <Sparkles className="w-3 h-3 text-purple-500" />
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveProposedTag(tag)}
                          className="hover:text-purple-900 hover:bg-purple-100 p-0.5 rounded transition cursor-pointer"
                          title="Xóa đề xuất"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Tóm tắt các mục đã chọn */}
              <div className="text-xs text-slate-500">
                Đã chọn: <strong className="text-slate-800">{selectedFields.length}</strong> lĩnh vực
              </div>
            </div>

            {/* Chân trang */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-2.5 border-t border-slate-100 pt-3.5 sm:pt-4 shrink-0">
              <button
                type="button"
                onClick={() => setIsFieldModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSubmitFieldRequest}
                disabled={submittingFieldRequest || selectedFields.length === 0}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#123891] hover:bg-[#102d7d] rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submittingFieldRequest ? (
                  <span>Đang gửi...</span>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>Gửi yêu cầu</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProfilePage;
