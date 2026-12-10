import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import notificationApi, { triggerNotificationRefresh, triggerPageRefresh } from '../../api/notificationApi';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isLogoutTransitionActive } from '../../utils/authSession';
import {
  Bell,
  Check,
  CheckCheck,
  Clock,
  BookOpen,
  GraduationCap,
  Briefcase,
  Award,
  RotateCcw,
  Tag,
  Newspaper,
} from 'lucide-react';

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

const NotificationDropdown = () => {
  const { user, token, isAuthenticated, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast } = useToast() || {};

  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef(null);
  const lastPathnameRef = useRef(location.pathname);
  const authRef = useRef({ user, token, isAuthenticated, authLoading });

  useEffect(() => {
    authRef.current = { user, token, isAuthenticated, authLoading };
  }, [user, token, isAuthenticated, authLoading]);

  const canCallProtectedApi = useCallback(() => {
    if (isLogoutTransitionActive()) {
      return false;
    }
    const current = authRef.current;
    if (current.authLoading || !current.isAuthenticated || !current.user || !current.token) {
      return false;
    }
    const storedToken = localStorage.getItem('accessToken');
    if (!storedToken) {
      return false;
    }
    const savedLast = Number(localStorage.getItem('lastActivityAt'));
    if (savedLast && Date.now() - savedLast >= IDLE_TIMEOUT_MS) {
      return false;
    }
    return true;
  }, []);

  const fetchUnreadCount = useCallback(async () => {
    if (!canCallProtectedApi()) {
      setUnreadCount(0);
      return;
    }
    try {
      const res = await notificationApi.getUnreadCount();
      if (!authRef.current.isAuthenticated) return;
      const rawCount =
        res?.data?.unreadCount ??
        (typeof res?.data === 'number' ? res.data : undefined) ??
        res?.unreadCount ??
        res?.data?.count ??
        0;
      setUnreadCount(Number(rawCount) || 0);
    } catch {
      // Bỏ qua lỗi
    }
  }, [canCallProtectedApi]);

  const fetchNotifications = useCallback(async (silent = false) => {
    if (!canCallProtectedApi()) {
      setNotifications([]);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const res = await notificationApi.getNotifications({ limit: 15 });
      if (!authRef.current.isAuthenticated) return;
      if (res?.success) {
        let items = res.data || [];
        if (authRef.current.user?.role === 'ADMIN') {
          items = items.filter((item) => {
            const type = item.type || '';
            const link = item.link || '';
            const title = item.title || '';

            // Luôn hiển thị thông báo thay đổi hướng nghiên cứu cho Admin
            if (/lĩnh vực/i.test(title)) return true;

            const isOperational =
              ['EVALUATION', 'EVALUATION_RECREATE', 'INTERNSHIP', 'INTERNSHIP_REPORT', 'THESIS', 'THESIS_PROGRESS'].includes(type) ||
              link.startsWith('/tbm/internships') ||
              link.startsWith('/tbm/evaluations') ||
              link.startsWith('/tbm/theses') ||
              link.startsWith('/tbm/thesis-evaluations') ||
              link.startsWith('/tbm/dashboard') ||
              /thực tập|khóa luận|tạo lại link|đánh giá|báo cáo|tiến độ/i.test(title);
            return !isOperational;
          });
        }
        setNotifications(items);
        const unreadInItems = items.filter((n) => !n.isRead).length;
        const apiUnread = res.unreadCount ?? res.data?.unreadCount;
        if (apiUnread !== undefined) {
          setUnreadCount(Math.max(Number(apiUnread) || 0, unreadInItems));
        } else {
          setUnreadCount((prev) => Math.max(prev, unreadInItems));
        }
      }
    } catch {
      // Bỏ qua lỗi
    } finally {
      if (!silent) setLoading(false);
    }
  }, [canCallProtectedApi]);

  // Số lượng chưa đọc đồng bộ: Lấy từ API hoặc tính từ các mục đã tải
  const displayUnreadCount = Math.max(
    Number(unreadCount) || 0,
    (notifications || []).filter((n) => !n.isRead).length
  );

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || !user || !token || !localStorage.getItem('accessToken')) {
      setUnreadCount(0);
      setNotifications([]);
      return;
    }

    // Tải dữ liệu ban đầu
    fetchUnreadCount();
    fetchNotifications(true); // background silent fetch

    // Thăm dò định kỳ mỗi 10 giây để cập nhật huy hiệu thông báo
    const interval = setInterval(() => {
      if (canCallProtectedApi()) {
        fetchUnreadCount();
      }
    }, 10000);

    // Tải lại dữ liệu khi chuyển lại tab trình duyệt
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && canCallProtectedApi()) {
        fetchUnreadCount();
        fetchNotifications(true);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    // Tải lại dữ liệu khi nhận sự kiện notifications_updated
    const handleCustomUpdate = () => {
      if (canCallProtectedApi()) {
        fetchUnreadCount();
        fetchNotifications(true);
      }
    };
    window.addEventListener('notifications_updated', handleCustomUpdate);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.removeEventListener('notifications_updated', handleCustomUpdate);
    };
  }, [authLoading, isAuthenticated, user, token, canCallProtectedApi, fetchUnreadCount, fetchNotifications]);

  // Kiểm tra lại thông báo chưa đọc khi chuyển trang (bỏ qua lần mount ban đầu để tránh gọi trùng)
  useEffect(() => {
    if (lastPathnameRef.current === location.pathname) {
      return;
    }
    lastPathnameRef.current = location.pathname;
    if (canCallProtectedApi()) {
      fetchUnreadCount();
    }
  }, [location.pathname, canCallProtectedApi, fetchUnreadCount]);

  useEffect(() => {
    if (open && canCallProtectedApi()) {
      fetchNotifications();
    }
  }, [open, canCallProtectedApi, fetchNotifications]);

  // Bấm ra ngoài để đóng menu
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMarkAsRead = async (id, e) => {
    if (e) e.stopPropagation();
    try {
      await notificationApi.markAsRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      triggerNotificationRefresh();
    } catch {
      // Bỏ qua lỗi
    }
  };

  const navigateToTarget = useCallback((target, navState = {}) => {
    if (!target) return;

    let isCurrentTarget = false;
    try {
      const targetUrl = new URL(target, window.location.origin);
      const currentPath = location.pathname;
      const currentSearch = location.search || '';

      const normTargetPath = targetUrl.pathname.replace(/\/+$/, '') || '/';
      const normCurrentPath = currentPath.replace(/\/+$/, '') || '/';

      if (normTargetPath === normCurrentPath) {
        const targetSearch = targetUrl.search || '';
        if (!targetSearch || targetSearch === currentSearch) {
          isCurrentTarget = true;
        }
      }
    } catch {
      isCurrentTarget = (target === location.pathname + (location.search || ''));
    }

    if (isCurrentTarget) {
      navigate(target, {
        replace: true,
        state: { ...navState, refreshedAt: Date.now() },
      });
      triggerPageRefresh({ targetLink: target, notificationState: navState });
    } else {
      navigate(target, {
        state: { ...navState, refreshedAt: Date.now() },
      });
    }
  }, [location.pathname, location.search, navigate]);

  const handleItemClick = async (item) => {
    if (!item.isRead) {
      await handleMarkAsRead(item._id);
    }
    setOpen(false);

    // If Recreate Evaluation request notification -> Always navigate to Tab 2 "Yêu cầu tạo lại link"
    const isRecreateReq =
      item.type === 'EVALUATION_RECREATE' ||
      item.type === 'RECREATE_REQUEST' ||
      item.title?.toLowerCase().includes('tạo lại link') ||
      item.message?.toLowerCase().includes('tạo lại link');

    if (isRecreateReq && user?.role === 'TBM') {
      navigateToTarget('/tbm/evaluations', {
        activeTab: 'recreate_requests',
        requestId: item.referenceId,
      });
      return;
    }

    // Xác định đường dẫn điều hướng dựa trên loại thông báo và tiêu đề
    let targetLink = item.link;
    const role = user?.role;
    const titleLower = item.title?.toLowerCase() || '';
    const messageLower = item.message?.toLowerCase() || '';

    const isInternshipEvalNotification =
      item.type === 'EVALUATION' ||
      titleLower.includes('đánh giá thực tập') ||
      messageLower.includes('đánh giá thực tập');

    if (isInternshipEvalNotification) {
      if (role === 'TBM') targetLink = '/tbm/evaluations';
      else if (role === 'LECTURER') targetLink = '/lecturer/internships';
      else if (role === 'STUDENT') targetLink = '/student/internship';
    }

    if (role === 'LECTURER') {
      // 0. Sinh viên nộp tài liệu / báo cáo thực tập TTDN
      const isStudentSubmissionNotif =
        targetLink?.includes('/lecturer/internship-documents') ||
        (item.type === 'INTERNSHIP' &&
          (titleLower.includes('đã nộp') ||
            titleLower.includes('tài liệu') ||
            messageLower.includes('nộp file') ||
            messageLower.includes('nộp tài liệu')));

      if (isStudentSubmissionNotif) {
        const studentCode =
          item.metadata?.studentCode ||
          item.message?.match(/\((\d{8})\)/)?.[1] ||
          '';
        const docId = item.metadata?.docId || item.metadata?.fileId || item.referenceId || '';
        const internshipId = item.metadata?.internshipId || '';
        const studentId = item.metadata?.studentId || '';

        let linkWithParams = '/lecturer/internship-documents?tab=submissions';
        if (studentCode) linkWithParams += `&search=${encodeURIComponent(studentCode)}`;
        if (docId) linkWithParams += `&docId=${docId}`;
        if (internshipId) linkWithParams += `&internshipId=${internshipId}`;
        if (studentId) linkWithParams += `&studentId=${studentId}`;

        navigateToTarget(linkWithParams, {
          activeTab: 'SUBMISSIONS',
          search: studentCode,
          studentCode,
          studentId,
          internshipId,
          docId,
          fileName: item.metadata?.fileName || '',
          notificationId: item._id,
        });
        return;
      }

      // 1. Phân công phản biện khóa luận (GVPB 1, GVPB 2, PB kín) -> Luôn nhảy vào Phản biện khóa luận và tự động mở bảng tương ứng
      if (
        titleLower.includes('phản biện 1') ||
        messageLower.includes('phản biện 1') ||
        titleLower.includes('gvpb 1') ||
        messageLower.includes('gvpb 1') ||
        targetLink?.includes('tab=reviewer1')
      ) {
        targetLink = '/lecturer/theses?tab=review&open=reviewer1';
      } else if (
        titleLower.includes('phản biện 2') ||
        messageLower.includes('phản biện 2') ||
        titleLower.includes('gvpb 2') ||
        messageLower.includes('gvpb 2') ||
        targetLink?.includes('tab=reviewer2')
      ) {
        targetLink = '/lecturer/theses?tab=review&open=reviewer2';
      } else if (
        titleLower.includes('phản biện') ||
        messageLower.includes('phản biện') ||
        item.type === 'THESIS_REVIEW' ||
        targetLink?.includes('tab=review') ||
        targetLink?.includes('tab=reviewer')
      ) {
        targetLink = '/lecturer/theses?tab=review&open=all';
      }
      // 2. Hội đồng bảo vệ (Phòng hội đồng bảo vệ)
      else if (
        titleLower.includes('hội đồng') ||
        messageLower.includes('hội đồng') ||
        targetLink?.includes('tab=council')
      ) {
        targetLink = '/lecturer/theses?tab=council';
      }
      // 2. Tiến độ / Nhật ký khóa luận
      else if (
        item.type === 'THESIS_PROGRESS' ||
        titleLower.includes('tiến độ khóa luận') ||
        titleLower.includes('nhật ký khóa luận') ||
        messageLower.includes('tiến độ khóa luận') ||
        messageLower.includes('báo cáo tuần')
      ) {
        targetLink = '/lecturer/theses/progress';
      }
      // 3. Đánh giá / Mở đợt nhập điểm KLTN (Dành riêng cho GVHD đánh giá)
      else if (
        titleLower.includes('mở đợt nhập điểm kltn') ||
        messageLower.includes('mở đợt nhập điểm kltn') ||
        (titleLower.includes('đánh giá khóa luận') &&
          !titleLower.includes('phân công') &&
          !titleLower.includes('hội đồng'))
      ) {
        targetLink = '/lecturer/theses';
      }
      // 4. Quản lý / Đề xuất đề tài KLTN
      else if (
        titleLower.includes('đề xuất đề tài') ||
        messageLower.includes('đề xuất đề tài') ||
        targetLink?.includes('tab=topics')
      ) {
        targetLink = '/lecturer/theses?tab=topics';
      }
      // 5. Sinh viên nộp đề tài / Sinh viên hướng dẫn KLTN
      else if (
        item.type === 'THESIS' &&
        (titleLower.includes('đề tài khóa luận mới cần duyệt') ||
          messageLower.includes('vui lòng xem và duyệt đề tài') ||
          targetLink === '/lecturer/theses')
      ) {
        targetLink = '/lecturer/theses?tab=supervisor';
      }
      // 6. Tài liệu khóa luận
      else if (
        titleLower.includes('đăng 1 tài liệu') ||
        titleLower.includes('tài liệu khóa luận') ||
        targetLink?.includes('/theses/documents')
      ) {
        if (
          titleLower.includes('đã đăng 1 tài liệu') ||
          titleLower.includes('đã nộp') ||
          messageLower.includes('đã nộp') ||
          targetLink?.includes('tab=SUBMISSIONS') ||
          targetLink?.includes('tab=submissions')
        ) {
          targetLink = '/lecturer/theses/documents?tab=SUBMISSIONS';
        } else {
          targetLink = targetLink || '/lecturer/theses/documents';
        }
      }
    }

    if (role === 'TBM') {
      if (
        titleLower.includes('đề tài') ||
        messageLower.includes('đề tài') ||
        titleLower.includes('chỉnh sửa đề tài') ||
        titleLower.includes('xóa đề tài') ||
        item.type === 'THESIS'
      ) {
        if (!targetLink || targetLink === '/tbm/theses') {
          targetLink = '/tbm/theses?tab=proposed';
        }
      }
    }

    if (role === 'STUDENT' && targetLink) {
      const isInternshipReportReject =
        (item.type === 'INTERNSHIP_REPORT' || item.referenceModel === 'InternshipReport') &&
        (titleLower.includes('chỉnh sửa') || messageLower.includes('từ chối') || titleLower.includes('nhật ký thực tập cần chỉnh sửa'));

      if (isInternshipReportReject) {
        targetLink = '/student/internship/documents?tab=submissions';
      } else if (targetLink.startsWith('/lecturer/reports') || targetLink.startsWith('/tbm/reports')) {
        targetLink = '/student/reports';
      } else if (
        targetLink.startsWith('/lecturer/internships') ||
        targetLink.startsWith('/tbm/internships') ||
        targetLink.startsWith('/tbm/evaluations')
      ) {
        targetLink = '/student/internship';
      } else if (
        targetLink.startsWith('/lecturer/theses/progress') ||
        targetLink.startsWith('/tbm/theses/progress')
      ) {
        targetLink = '/student/thesis/progress';
      } else if (
        targetLink.startsWith('/student/internship/documents') ||
        targetLink.includes('/internship/documents') ||
        targetLink.includes('internship-documents') ||
        (item.type === 'INTERNSHIP' &&
          (titleLower.includes('tài liệu') || messageLower.includes('tài liệu')))
      ) {
        targetLink = targetLink.startsWith('/student/internship/documents') ? targetLink : '/student/internship/documents';
      } else if (
        targetLink.startsWith('/student/thesis/documents') ||
        targetLink.includes('/thesis/documents') ||
        targetLink.includes('theses/documents') ||
        (item.type === 'THESIS' &&
          (titleLower.includes('tài liệu') || messageLower.includes('tài liệu')))
      ) {
        targetLink = '/student/thesis/documents';
      } else if (
        targetLink.startsWith('/lecturer/theses') ||
        targetLink.startsWith('/tbm/theses') ||
        targetLink.startsWith('/tbm/thesis-evaluations')
      ) {
        targetLink = '/student/thesis';
      }
    }

    if (role === 'ADMIN') {
      const isFieldChangeReq =
        titleLower.includes('lĩnh vực') ||
        messageLower.includes('lĩnh vực') ||
        targetLink?.includes('/fields') ||
        targetLink?.includes('/lecturers');

      if (isFieldChangeReq) {
        targetLink = '/admin/lecturers';
      } else if (targetLink) {
        if (
          targetLink.startsWith('/tbm/academic-terms') ||
          targetLink.startsWith('/tbm/students') ||
          targetLink.startsWith('/tbm/lecturers')
        ) {
          targetLink = targetLink.replace('/tbm/', '/admin/');
        } else if (
          targetLink.startsWith('/tbm/') ||
          targetLink.startsWith('/lecturer/') ||
          targetLink.startsWith('/student/')
        ) {
          // Không điều hướng tài khoản ADMIN vào các trang nghiệp vụ không thuộc quyền
          return;
        }
      }
    }

    if (!targetLink) {
      if (item.type === 'THESIS') {
        if (role === 'LECTURER') targetLink = '/lecturer/theses';
        else if (role === 'STUDENT') {
          if (
            titleLower.includes('bị xóa') ||
            titleLower.includes('đã bị xóa') ||
            messageLower.includes('bị xóa') ||
            titleLower.includes('bị hủy') ||
            messageLower.includes('đăng ký lại')
          ) {
            targetLink = '/student/thesis/register';
          } else {
            targetLink = '/student/thesis';
          }
        }
        else if (role === 'TBM') targetLink = '/tbm/theses';
      } else if (item.type === 'THESIS_PROGRESS') {
        if (role === 'LECTURER') targetLink = '/lecturer/theses/progress';
        else if (role === 'STUDENT') targetLink = '/student/thesis/progress';
        else if (role === 'TBM') targetLink = '/tbm/theses';
      } else if (item.type === 'INTERNSHIP') {
        if (role === 'LECTURER') targetLink = '/lecturer/internships';
        else if (role === 'STUDENT') targetLink = '/student/internship';
        else if (role === 'TBM') targetLink = '/tbm/internships';
      } else if (item.type === 'INTERNSHIP_REPORT') {
        if (role === 'LECTURER') targetLink = '/lecturer/reports';
        else if (role === 'STUDENT') {
          const isInternshipReportReject =
            titleLower.includes('chỉnh sửa') || messageLower.includes('từ chối') || titleLower.includes('nhật ký thực tập cần chỉnh sửa');
          targetLink = isInternshipReportReject
            ? '/student/internship/documents?tab=submissions'
            : '/student/reports';
        }
        else if (role === 'TBM') targetLink = '/tbm/internships';
      } else if (item.type === 'EVALUATION') {
        if (role === 'LECTURER') targetLink = '/lecturer/internships';
        else if (role === 'TBM') targetLink = '/tbm/evaluations';
      }
    }

    if (targetLink) {
      const isSubmissions =
        targetLink.includes('tab=submissions') ||
        ((item.type === 'INTERNSHIP_REPORT' || item.referenceModel === 'InternshipReport') &&
          (titleLower.includes('chỉnh sửa') || messageLower.includes('từ chối')));

      navigateToTarget(targetLink, {
        notificationId: item._id,
        referenceId: item.referenceId,
        referenceModel: item.referenceModel,
        activeTab: isSubmissions ? 'SUBMISSIONS' : undefined,
      });
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      await notificationApi.markAllAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
      triggerNotificationRefresh();
    } catch {
      // Bỏ qua lỗi
    }
  };

  const getIconForType = (type, title = '', metadata = null) => {
    if (type === 'EVALUATION_RECREATE' || title?.toLowerCase().includes('tạo lại link')) {
      return <RotateCcw className="w-4 h-4 text-amber-600" />;
    }
    if (title?.toLowerCase().includes('lĩnh vực')) {
      return <Tag className="w-4 h-4 text-[#123891]" />;
    }
    if (
      type === 'NEWS' ||
      metadata?.module === 'NEWS' ||
      title?.toLowerCase().includes('bản tin') ||
      title?.toLowerCase().includes('tin tức')
    ) {
      return <Newspaper className="w-4 h-4 text-amber-600" />;
    }
    switch (type) {
      case 'EVALUATION':
        return <Award className="w-4 h-4 text-emerald-600" />;
      case 'INTERNSHIP':
      case 'INTERNSHIP_REPORT':
        return <Briefcase className="w-4 h-4 text-blue-600" />;
      case 'THESIS':
      case 'THESIS_PROGRESS':
        return <GraduationCap className="w-4 h-4 text-[#123891]" />;
      case 'SYSTEM':
      default:
        return <BookOpen className="w-4 h-4 text-[#123891]" />;
    }
  };

  const formatDate = (dateString) => {
    if (!dateString) return '';
    const d = new Date(dateString);
    return d.toLocaleDateString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Nút chuông thông báo */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="relative flex items-center justify-center w-10 h-10 p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition cursor-pointer"
        title="Thông báo"
        aria-label="Thông báo"
      >
        <Bell className="w-5 h-5 shrink-0" />
        {displayUnreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-rose-500 text-white text-[10px] font-black shadow-sm ring-2 ring-white z-10 pointer-events-none animate-in zoom-in-75 duration-150">
            {displayUnreadCount > 99 ? '99+' : displayUnreadCount}
          </span>
        )}
      </button>

      {/* Hộp thông tin Popover */}
      {open && (
        <div className="fixed left-3 right-3 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-2xl bg-white border border-slate-200/90 shadow-2xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100 max-h-[calc(100vh-5rem)] flex flex-col">
          {/* Tiêu đề */}
          <div className="flex items-center justify-between p-3.5 border-b border-slate-100 bg-slate-50/80 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold text-xs text-slate-900 truncate">Thông báo</span>
              {displayUnreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#083e96] text-[10px] font-bold border border-blue-200 shrink-0">
                  {displayUnreadCount} mới
                </span>
              )}
            </div>

            {displayUnreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllAsRead}
                className="text-[11px] font-semibold text-[#123891] hover:text-[#002855] flex items-center gap-1 transition shrink-0 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Đọc tất cả</span>
              </button>
            )}
          </div>

          {/* Danh sách */}
          <div className="max-h-80 sm:max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs flex-1">
            {loading ? (
              <div className="p-6 text-center text-slate-400 text-xs">Đang tải thông báo...</div>
            ) : notifications.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                <Bell className="w-8 h-8 mx-auto text-slate-300 mb-2 opacity-50" />
                <p className="text-xs font-medium">Bạn chưa có thông báo nào</p>
              </div>
            ) : (
              notifications.map((item) => (
                <div
                  key={item._id}
                  onClick={() => handleItemClick(item)}
                  className={`p-3.5 flex items-start gap-3 hover:bg-slate-50 transition cursor-pointer ${
                    !item.isRead ? 'bg-blue-50/40 font-medium' : ''
                  }`}
                >
                  <div className="p-2 rounded-xl bg-slate-100 shrink-0 mt-0.5">
                    {getIconForType(item.type, item.title, item.metadata)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <h4 className={`text-xs text-slate-900 leading-snug line-clamp-1 break-words ${!item.isRead ? 'font-bold' : 'font-semibold'}`}>
                        {item.title}
                      </h4>
                      {!item.isRead && (
                        <button
                          type="button"
                          onClick={(e) => handleMarkAsRead(item._id, e)}
                          title="Đánh dấu đã đọc"
                          className="text-slate-400 hover:text-[#123891] shrink-0 p-0.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5 leading-relaxed break-words">
                      {item.message}
                    </p>

                    <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-1 font-mono">
                      <Clock className="w-3 h-3" />
                      <span>{formatDate(item.createdAt)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationDropdown;
