import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useSearchParams, useLocation } from 'react-router-dom';
import internshipDocumentApi from '../../api/internshipDocumentApi';
import internshipApi from '../../api/internshipApi';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import { useToast } from '../../context/ToastContext';
import SearchInput from '../../components/common/SearchInput';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import EmptyState from '../../components/common/EmptyState';
import ReadOnlyLockedBanner from '../../components/common/ReadOnlyLockedBanner';
import { downloadSecuredFile } from '../../utils/fileUrlHelper';
import {
  FileText,
  Plus,
  Trash2,
  Download,
  Upload,
  Calendar,
  AlertCircle,
  RefreshCw,
  FileSpreadsheet,
  FileArchive,
  File,
  FolderOpen,
  FileCheck,
  UserCheck,
  Briefcase,
  Building2,
  X,
  Tag,
  ArrowRight,
  ShieldAlert,
  Clock,
  CheckCircle2,
} from 'lucide-react';

const ALLOWED_INTERNSHIP_DOCUMENT_STATUSES = [
  'APPROVED',
  'PENDING_SUPERVISOR_ACCEPTANCE',
  'INTERNING',
  'COMPLETED',
];

const EMPTY_GUIDES_DATA = {
  hasInternship: false,
  internship: null,
  supervisor: null,
  documents: [],
  canSubmit: false,
  isReadOnlyLocked: false,
  submitBlockReason: '',
};

const hasValidAssignedLecturer = (internship) => {
  if (!internship) return false;
  const lec = internship.lecturerId;
  if (!lec) return false;
  if (typeof lec === 'object') return Boolean(lec._id);
  return Boolean(String(lec).trim());
};

const getInternshipDocumentAccessState = (internship, eligibility = null, canRegisterNew = true) => {
  if (!internship) {
    const isPassed = eligibility?.status === 'PASSED';
    const isPendingPrev = eligibility?.status === 'PENDING_PREVIOUS_RESULT';
    if (isPassed) {
      return {
        allowed: false,
        variant: 'passed',
        title: 'Bạn đã hoàn thành và đạt Thực tập Doanh nghiệp',
        description:
          eligibility?.reason ||
          'Bạn đã hoàn thành học phần Thực tập Doanh nghiệp ở học kỳ trước nên không cần đăng ký lại trong kỳ này.',
        showRegisterButton: false,
        registerButtonText: '',
        rejectionReason: null,
      };
    }
    if (isPendingPrev) {
      return {
        allowed: false,
        variant: 'pending',
        title: 'Hồ sơ Thực tập học kỳ trước chưa có kết quả cuối cùng',
        description:
          eligibility?.reason ||
          'Vui lòng chờ kết quả cuối cùng từ học kỳ trước trước khi thực hiện đăng ký mới.',
        showRegisterButton: false,
        registerButtonText: '',
        rejectionReason: null,
      };
    }
    return {
      allowed: false,
      variant: 'unregistered',
      title: 'Bạn chưa đăng ký hồ sơ Thực tập Doanh nghiệp',
      description:
        'Hãy nộp đơn đăng ký thực tập để được Trưởng Bộ Môn xét duyệt và phân công Giảng viên Giám sát trong kỳ này.',
      showRegisterButton: Boolean(canRegisterNew),
      registerButtonText: 'Đăng ký Thực tập ngay',
      rejectionReason: null,
    };
  }

  if (internship.status === 'REJECTED' || internship.rejectedAt) {
    return {
      allowed: false,
      variant: 'rejected',
      title: 'Hồ sơ Thực tập của bạn đã bị từ chối',
      description:
        'Hồ sơ đăng ký thực tập của bạn đã bị từ chối nên không thể truy cập tài liệu hoặc nộp file. Bạn có thể tiến hành đăng ký lại hồ sơ thực tập mới.',
      showRegisterButton: Boolean(canRegisterNew),
      registerButtonText: 'Đăng ký lại Thực tập',
      rejectionReason: internship.rejectionReason || null,
    };
  }

  if (internship.status === 'CANCELLED') {
    return {
      allowed: false,
      variant: 'rejected',
      title: 'Hồ sơ Thực tập của bạn đã bị hủy',
      description:
        'Hồ sơ thực tập của bạn đã bị hủy nên không thể truy cập tài liệu hoặc nộp file trong học kỳ này.',
      showRegisterButton: Boolean(canRegisterNew),
      registerButtonText: 'Đăng ký Thực tập ngay',
      rejectionReason: null,
    };
  }

  if (internship.status === 'PENDING') {
    return {
      allowed: false,
      variant: 'pending',
      title: 'Hồ sơ thực tập của bạn đang chờ Trưởng Bộ Môn xét duyệt.',
      description:
        'Sau khi Trưởng Bộ Môn xét duyệt hồ sơ và phân công Giảng viên Giám sát, bạn sẽ có thể xem tài liệu hướng dẫn và nộp file thực tập tại đây.',
      showRegisterButton: false,
      registerButtonText: '',
      rejectionReason: null,
    };
  }

  if (!ALLOWED_INTERNSHIP_DOCUMENT_STATUSES.includes(internship.status)) {
    return {
      allowed: false,
      variant: 'pending',
      title: 'Hồ sơ thực tập chưa ở trạng thái hợp lệ',
      description:
        'Hồ sơ thực tập của bạn hiện chưa đủ điều kiện để truy cập tài liệu hướng dẫn và nộp file.',
      showRegisterButton: false,
      registerButtonText: '',
      rejectionReason: null,
    };
  }

  if (!hasValidAssignedLecturer(internship)) {
    return {
      allowed: false,
      variant: 'no_supervisor',
      title: 'Hồ sơ thực tập đã được duyệt nhưng chưa được phân công Giảng viên Giám sát.',
      description:
        'Vui lòng chờ Trưởng Bộ Môn phân công Giảng viên Giám sát. Ngay sau khi được phân công, bạn sẽ sử dụng được chức năng tài liệu và nộp file tại đây.',
      showRegisterButton: false,
      registerButtonText: '',
      rejectionReason: null,
    };
  }

  return {
    allowed: true,
    variant: 'allowed',
    title: '',
    description: '',
    showRegisterButton: false,
    registerButtonText: '',
    rejectionReason: null,
  };
};

const formatFileSize = (bytes) => {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

const getFileIcon = (fileName = '') => {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') {
    return <FileText className="w-5 h-5 text-rose-600" />;
  }
  if (['xls', 'xlsx', 'csv'].includes(ext)) {
    return <FileSpreadsheet className="w-5 h-5 text-emerald-600" />;
  }
  if (['doc', 'docx'].includes(ext)) {
    return <FileText className="w-5 h-5 text-blue-600" />;
  }
  if (['zip', 'rar', '7z'].includes(ext)) {
    return <FileArchive className="w-5 h-5 text-amber-600" />;
  }
  return <File className="w-5 h-5 text-slate-500" />;
};

const formatDate = (d) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatLecturerDisplay = (title, name) => {
  if (!name) return 'Chưa phân công';
  if (!title) return name;
  const cleanTitle = title.endsWith('.') ? title : `${title}.`;
  return `${cleanTitle} ${name}`;
};

const CATEGORY_OPTIONS = [
  'Báo cáo thực tập',
  'Báo cáo tuần',
  'Đề cương thực tập',
  'Phiếu khảo sát',
  'Báo cáo tiến độ',
  'Báo cáo tổng kết',
  'Tài liệu minh chứng',
  'Khác',
];

const renderSubmissionStatus = (status) => {
  switch (status) {
    case 'APPROVED':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
          <span>Đã duyệt</span>
        </span>
      );
    case 'REVIEWING':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-600"></span>
          <span>Đang xem xét</span>
        </span>
      );
    case 'REJECTED':
    case 'NEEDS_REVISION':
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-600"></span>
          <span>Yêu cầu chỉnh sửa</span>
        </span>
      );
    case 'SUBMITTED':
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-600"></span>
          <span>Đã nộp</span>
        </span>
      );
  }
};

const StudentInternshipDocumentsPage = () => {
  const { currentTerm, loading: termLoading, isReadOnly } = useAcademicTerm();
  const fetchReqRef = useRef(0);
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const location = useLocation();

  const [activeTab, setActiveTab] = useState('GUIDES'); // 'GUIDES' | 'SUBMISSIONS'

  // Đồng bộ tab từ tham số URL hoặc trạng thái điều hướng
  useEffect(() => {
    const tabParam = searchParams.get('tab') || location.state?.activeTab;
    if (tabParam && tabParam.toLowerCase() === 'submissions') {
      setActiveTab('SUBMISSIONS');
    } else if (tabParam && tabParam.toLowerCase() === 'guides') {
      setActiveTab('GUIDES');
    }
  }, [searchParams, location.state]);

  // Trạng thái dữ liệu & quyền truy cập
  const [accessState, setAccessState] = useState(() => getInternshipDocumentAccessState(null));
  const [guidesData, setGuidesData] = useState(EMPTY_GUIDES_DATA);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const canAccessDocuments = Boolean(accessState.allowed);

  // Bộ lọc dữ liệu
  const [search, setSearch] = useState('');

  // Trạng thái modal nộp tệp
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(CATEGORY_OPTIONS[0]);
  const [description, setDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [formError, setFormError] = useState('');

  // Trạng thái modal gỡ tệp nộp
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const applyForbiddenLock = useCallback((err) => {
    setGuidesData(EMPTY_GUIDES_DATA);
    setSubmissions([]);
    setSubmitModalOpen(false);
    setDeleteModalOpen(false);
    const errorCode = err?.data?.errorCode || err?.response?.data?.errorCode;
    const msg = err?.data?.message || err?.response?.data?.message || err?.message;

    if (errorCode === 'INTERNSHIP_NOT_REGISTERED') {
      setAccessState(getInternshipDocumentAccessState(null));
      return;
    }
    if (errorCode === 'INTERNSHIP_NO_SUPERVISOR') {
      setAccessState({
        allowed: false,
        variant: 'no_supervisor',
        title: msg || 'Hồ sơ thực tập đã được duyệt nhưng chưa được phân công Giảng viên Giám sát.',
        description:
          'Vui lòng chờ Trưởng Bộ Môn phân công Giảng viên Giám sát. Ngay sau khi được phân công, bạn sẽ sử dụng được chức năng tài liệu và nộp file tại đây.',
        showRegisterButton: false,
        registerButtonText: '',
        rejectionReason: null,
      });
      return;
    }
    setAccessState({
      allowed: false,
      variant: 'pending',
      title: msg || 'Bạn chưa đủ điều kiện truy cập tài liệu thực tập.',
      description:
        'Vui lòng kiểm tra lại trạng thái hồ sơ Thực tập Doanh nghiệp của bạn trong học kỳ hiện tại.',
      showRegisterButton: false,
      registerButtonText: '',
      rejectionReason: null,
    });
  }, []);

  // Lấy danh sách tài liệu hướng dẫn từ GVGS
  const fetchGuides = useCallback(async (reqId) => {
    if (!currentTerm?._id) return;
    try {
      const res = await internshipDocumentApi.getStudentGuides({
        academicTermId: currentTerm._id,
        search,
      });
      if (reqId !== fetchReqRef.current) return;
      if (res?.success) {
        setGuidesData(res.data || EMPTY_GUIDES_DATA);
      }
    } catch (err) {
      if (reqId !== fetchReqRef.current) return;
      if (err?.status === 403 || err?.response?.status === 403) {
        applyForbiddenLock(err);
        return;
      }
      showToast(err.message || 'Không thể tải tài liệu hướng dẫn thực tập', 'error');
    }
  }, [currentTerm?._id, search, showToast, applyForbiddenLock]);

  // Lấy danh sách tài liệu sinh viên đã nộp
  const fetchSubmissions = useCallback(async (reqId) => {
    if (!currentTerm?._id) return;
    try {
      const res = await internshipDocumentApi.getStudentSubmissions({
        academicTermId: currentTerm._id,
      });
      if (reqId !== fetchReqRef.current) return;
      if (res?.success) {
        setSubmissions(res.data || []);
      }
    } catch (err) {
      if (reqId !== fetchReqRef.current) return;
      if (err?.status === 403 || err?.response?.status === 403) {
        applyForbiddenLock(err);
        return;
      }
      showToast(err.message || 'Không thể tải danh sách file đã nộp', 'error');
    }
  }, [currentTerm?._id, showToast, applyForbiddenLock]);

  useEffect(() => {
    setAccessState(getInternshipDocumentAccessState(null));
    setGuidesData(EMPTY_GUIDES_DATA);
    setSubmissions([]);
  }, [currentTerm?._id]);

  const loadData = useCallback(async () => {
    if (termLoading) return;
    if (!currentTerm?._id) {
      setAccessState(getInternshipDocumentAccessState(null));
      setGuidesData(EMPTY_GUIDES_DATA);
      setSubmissions([]);
      setLoading(false);
      return;
    }
    const reqId = ++fetchReqRef.current;
    setLoading(true);
    try {
      // Luôn lấy trạng thái hồ sơ TTDN mới nhất từ backend (không dùng cache/localStorage)
      const myRes = await internshipApi.getMyInternship({
        academicTermId: currentTerm._id,
      });
      if (reqId !== fetchReqRef.current) return;

      const payload = myRes?.success ? myRes.data : null;
      const internship =
        payload?.internship !== undefined
          ? payload.internship
          : payload?._id
          ? payload
          : null;
      const eligibility = payload?.eligibility || null;
      const canRegisterNew = Boolean(
        eligibility ? eligibility.canRegister : (payload?.canRegisterNew ?? !internship)
      );

      const nextAccess = getInternshipDocumentAccessState(
        internship,
        eligibility,
        canRegisterNew,
      );
      setAccessState(nextAccess);

      if (!nextAccess.allowed) {
        setGuidesData(EMPTY_GUIDES_DATA);
        setSubmissions([]);
        setSubmitModalOpen(false);
        setDeleteModalOpen(false);
        return;
      }

      await Promise.all([fetchGuides(reqId), fetchSubmissions(reqId)]);
    } catch (err) {
      if (reqId !== fetchReqRef.current) return;
      showToast(err.message || 'Không thể kiểm tra trạng thái hồ sơ thực tập', 'error');
    } finally {
      if (reqId === fetchReqRef.current) setLoading(false);
    }
  }, [termLoading, currentTerm?._id, fetchGuides, fetchSubmissions, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenSubmitModal = () => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem). Không thể nộp thêm tài liệu.', 'warning');
      return;
    }
    if (!guidesData.canSubmit) {
      showToast(
        guidesData.submitBlockReason ||
          'Bạn chưa đủ điều kiện nộp file tài liệu thực tập. Vui lòng đăng ký thực tập trước.',
        'warning',
      );
      return;
    }
    setSelectedFile(null);
    setTitle('');
    setCategory(CATEGORY_OPTIONS[0]);
    setDescription('');
    setFormError('');
    setSubmitModalOpen(true);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 30 * 1024 * 1024) {
        setFormError('Kích thước tệp không được vượt quá 30MB');
        setSelectedFile(null);
        return;
      }
      setSelectedFile(file);
      const safeCurrentTitle = typeof title === 'string' ? title.trim() : '';
      if (!safeCurrentTitle) {
        setTitle(file.name || '');
      }
      setFormError('');
    }
  };

  const handleSubmitFile = async (e) => {
    e.preventDefault();

    if (!guidesData.canSubmit) {
      setFormError(
        guidesData.submitBlockReason ||
          'Bạn chưa đủ điều kiện nộp file tài liệu thực tập.',
      );
      return;
    }

    if (!selectedFile) {
      setFormError('Vui lòng chọn một tệp tài liệu để nộp');
      return;
    }

    const safeTitle =
      typeof title === 'string' && title.trim()
        ? title.trim()
        : selectedFile.name || '';

    const safeCategory =
      typeof category === 'string' && category.trim()
        ? category.trim()
        : '';

    if (!safeCategory) {
      setFormError('Vui lòng chọn phân loại tài liệu');
      return;
    }

    const hasActiveReport = submissions.some(
      (sub) =>
        /báo cáo/i.test(sub.category || '') &&
        sub.status !== 'REJECTED' &&
        sub.status !== 'NEEDS_REVISION',
    );

    if (hasActiveReport && /báo cáo/i.test(safeCategory)) {
      setFormError(
        'Hồ sơ thực tập đã có file báo cáo đang có hiệu lực. Vui lòng gỡ file cũ trước khi nộp file mới.',
      );
      return;
    }

    const safeDescription =
      typeof description === 'string' ? description.trim() : '';

    setUploading(true);
    setFormError('');
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('title', safeTitle);
      formData.append('category', safeCategory);
      if (currentTerm?._id) {
        formData.append('academicTermId', currentTerm._id);
      }
      if (guidesData?.internship?._id) {
        formData.append('internshipId', guidesData.internship._id);
      }
      if (safeDescription) {
        formData.append('description', safeDescription);
      }

      const res = await internshipDocumentApi.createStudentSubmission(formData);
      if (res?.success) {
        showToast('Nộp file tài liệu thực tập thành công!', 'success');
        setSubmitModalOpen(false);
        loadData();
      }
    } catch (err) {
      setFormError(err.response?.data?.message || err.message || 'Lỗi khi nộp file');
    } finally {
      setUploading(false);
    }
  };

  const handleOpenDelete = (doc) => {
    setDeletingDoc(doc);
    setDeleteModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!deletingDoc) return;
    setDeleting(true);
    try {
      const res = await internshipDocumentApi.deleteStudentSubmission(deletingDoc._id);
      if (res?.success) {
        showToast('Đã gỡ file tài liệu nộp thành công!', 'success');
        setDeleteModalOpen(false);
        setDeletingDoc(null);
        loadData();
      }
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Không thể xóa file', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownload = async (doc) => {
    try {
      await downloadSecuredFile(doc.fileUrl, doc.fileName || doc.title || 'tai-lieu-thuc-tap');
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Không thể tải tài liệu', 'error');
    }
  };

  if (loading && !canAccessDocuments) {
    return (
      <div className="space-y-6">
        <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-5">
          <div className="flex items-center gap-3.5 sm:gap-4">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0 shadow-xs">
              <FileText className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                Tài Liệu Thực Tập
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Xem tài liệu hướng dẫn từ Giảng viên giám sát và nộp các báo cáo thực tập
              </p>
            </div>
          </div>
        </div>
        <div className="p-8 bg-white rounded-3xl border border-slate-200/80 shadow-2xs">
          <LoadingSkeleton rows={4} cols={4} />
        </div>
      </div>
    );
  }

  if (!canAccessDocuments) {
    const isPassed = accessState.variant === 'passed';
    const isRejected = accessState.variant === 'rejected';
    const isPending = accessState.variant === 'pending' || accessState.variant === 'no_supervisor';

    return (
      <div className="space-y-6">
        {/* Thẻ tiêu đề */}
        <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-5">
          <div className="flex items-center gap-3.5 sm:gap-4">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0 shadow-xs">
              <FileText className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                Tài Liệu Thực Tập
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Xem tài liệu hướng dẫn từ Giảng viên giám sát và nộp các báo cáo thực tập
              </p>
            </div>
          </div>
        </div>

        {/* Thẻ trạng thái chưa đủ điều kiện truy cập tài liệu */}
        <div className="p-8 sm:p-12 rounded-3xl bg-white border border-slate-200/80 shadow-2xs text-center flex flex-col items-center justify-center">
          <div
            className={`w-16 h-16 rounded-3xl flex items-center justify-center mb-4 ${
              isPassed
                ? 'bg-emerald-50 text-emerald-600'
                : isPending
                ? 'bg-amber-50 text-amber-600'
                : isRejected
                ? 'bg-rose-50 text-rose-600'
                : 'bg-blue-50 text-[#123891]'
            }`}
          >
            {isPassed ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : isPending ? (
              <Clock className="w-8 h-8" />
            ) : isRejected ? (
              <AlertCircle className="w-8 h-8" />
            ) : (
              <Briefcase className="w-8 h-8" />
            )}
          </div>

          <h3 className="text-lg font-bold text-slate-800 mb-2">
            {accessState.title}
          </h3>

          {isRejected && accessState.rejectionReason && (
            <div className="p-3 mb-4 max-w-md w-full rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              Lý do từ chối: <strong>{accessState.rejectionReason}</strong>
            </div>
          )}

          <p className="text-sm text-slate-500 max-w-md mb-8 leading-relaxed">
            {accessState.description}
          </p>

          {accessState.showRegisterButton && (
            <Link
              to="/student/internship/register"
              className="inline-flex items-center gap-2 px-6 py-3 bg-[#123891] hover:bg-[#102d7d] text-white font-bold text-sm rounded-2xl shadow-sm transition"
            >
              <span>{accessState.registerButtonText || 'Đăng ký Thực tập ngay'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Thẻ tiêu đề */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-5">
        <div className="flex items-center gap-3.5 sm:gap-4">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0 shadow-xs">
            <FileText className="w-6 h-6 sm:w-7 sm:h-7" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              Tài Liệu Thực Tập
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Xem tài liệu hướng dẫn từ Giảng viên giám sát và nộp các báo cáo thực tập
            </p>
          </div>
        </div>
      </div>

      {/* Banner thông tin thực tập */}
      {guidesData.internship ? (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-50/70 to-indigo-50/50 border border-blue-200/60 shadow-2xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#123891] shrink-0" />
              <span className="text-slate-500">Doanh nghiệp:</span>
              <strong className="text-slate-900 font-bold">
                {guidesData.internship.companyName || 'Chưa cập nhật'}
              </strong>
            </div>

            {guidesData.internship.position && (
              <div className="flex items-center gap-1.5 text-slate-600">
                <Briefcase className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-slate-500">Vị trí:</span>
                <span className="font-semibold text-slate-800">
                  {guidesData.internship.position}
                </span>
              </div>
            )}
          </div>

          {guidesData.supervisor && (
            <div className="flex items-center gap-2 text-slate-600 shrink-0">
              <UserCheck className="w-4 h-4 text-emerald-600" />
              <span>
                GVGS: <strong>{formatLecturerDisplay(guidesData.supervisor.academicTitle, guidesData.supervisor.userId?.fullName || guidesData.supervisor.fullName)}</strong>
              </span>
            </div>
          )}
        </div>
      ) : null}

      {/* Banner thông báo chế độ chỉ xem khi đã hoàn thành và công bố kết quả */}
      {Boolean(guidesData?.isReadOnlyLocked) && <ReadOnlyLockedBanner />}

      {/* Thanh chuyển tab */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => {
            setActiveTab('GUIDES');
            setSearch('');
          }}
          className={`px-5 py-2.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer shrink-0 whitespace-nowrap ${
            activeTab === 'GUIDES'
              ? 'bg-[#123891] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <FolderOpen className="w-4 h-4" />
          <span>Tài liệu</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              activeTab === 'GUIDES'
                ? 'bg-white/20 text-white'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            {guidesData.documents?.length || 0}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('SUBMISSIONS');
            setSearch('');
          }}
          className={`px-5 py-2.5 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer shrink-0 whitespace-nowrap ${
            activeTab === 'SUBMISSIONS'
              ? 'bg-[#123891] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <FileCheck className="w-4 h-4" />
          <span>Nộp file</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              activeTab === 'SUBMISSIONS'
                ? 'bg-white/20 text-white'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            {submissions.length}
          </span>
        </button>
      </div>

      {/* Khu vực nội dung */}
      <div className="space-y-4">
        {/* ================= TAB 1: TÀI LIỆU TỪ GVGS ================= */}
        {activeTab === 'GUIDES' && (
          <div className="space-y-4">
            {/* Thanh công cụ tìm kiếm */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex-1 min-w-0 sm:w-80 sm:flex-none">
                <SearchInput
                  value={search}
                  onChange={(v) => setSearch(v)}
                  placeholder="Tìm theo tên file, mô tả tài liệu..."
                />
              </div>

              <button
                type="button"
                onClick={loadData}
                className="p-2 text-slate-500 hover:text-[#102d7d] hover:bg-blue-50 rounded-xl transition cursor-pointer shrink-0 border border-slate-200/60 sm:border-transparent"
                title="Tải lại danh sách"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Bảng và thẻ hiển thị cho mobile */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
              {loading ? (
                <div className="p-6">
                  <LoadingSkeleton rows={4} cols={4} />
                </div>
              ) : guidesData.documents.length === 0 ? (
                <EmptyState
                  icon={FileText}
                  title="Chưa có tài liệu hướng dẫn nào"
                  description={
                    !guidesData.hasInternship
                      ? 'Hiện tại chưa có tài liệu hướng dẫn chung nào cho học kỳ này. Bạn có thể đăng ký thực tập để được phân công Giảng viên giám sát.'
                      : 'Hiện tại chưa có tài liệu hướng dẫn nào được tải lên cho học kỳ này.'
                  }
                />
              ) : (
                <>
                  {/* Hiển thị thẻ Mobile (< 768px) */}
                  <div className="block md:hidden divide-y divide-slate-100">
                    {guidesData.documents.map((doc) => (
                      <div key={doc._id} className="p-4 space-y-2.5 hover:bg-slate-50/50 transition">
                        {/* Tiêu đề: Biểu tượng + Tiêu đề */}
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200/80 mt-0.5">
                            {getFileIcon(doc.fileName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="font-bold text-slate-900 text-sm leading-snug break-words">
                              {doc.title || doc.fileName}
                            </h4>
                            {doc.title && doc.fileName && doc.title !== doc.fileName && (
                              <p className="text-xs text-slate-500 break-all mt-0.5 font-mono">
                                {doc.fileName}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Huy hiệu: Danh mục & Phạm vi */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-200">
                            <Tag className="w-3 h-3 text-slate-400" />
                            <span>{doc.category || 'Tài liệu hướng dẫn'}</span>
                          </span>
                          {doc.scope === 'SPECIFIC' ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              Riêng bạn
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Chung sinh viên
                            </span>
                          )}
                        </div>

                        {/* Mô tả (nếu có) */}
                        {doc.description ? (
                          <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 leading-relaxed break-words">
                            {doc.description}
                          </div>
                        ) : null}

                        {/* Chân thẻ: Siêu dữ liệu & Thao tác */}
                        <div className="flex items-center justify-between pt-1 text-xs border-t border-slate-50">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            <span className="font-semibold text-slate-700">{formatFileSize(doc.fileSize)}</span>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>{formatDate(doc.createdAt)}</span>
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDownload(doc)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl transition text-xs shadow-xs cursor-pointer active:scale-95 shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải xuống</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Hiển thị bảng cho Tablet & Desktop (>= 768px) */}
                  <div className="hidden md:block overflow-x-auto custom-scrollbar">
                    <table className="w-full min-w-[720px] text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          <th className="py-3.5 px-4 text-center w-14">STT</th>
                          <th className="py-3.5 px-4 pl-6">File tài liệu</th>
                          <th className="py-3.5 px-4">Phân loại</th>
                          <th className="py-3.5 px-4">Mô tả / Hướng dẫn</th>
                          <th className="py-3.5 px-4">Phạm vi</th>
                          <th className="py-3.5 px-4 pr-6 text-right w-28"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {guidesData.documents.map((doc, idx) => (
                          <tr key={doc._id} className="hover:bg-slate-50/60 transition group">
                            {/* STT */}
                            <td className="py-3.5 px-4 text-center font-medium text-xs text-slate-500">
                              {idx + 1}
                            </td>

                            {/* Tệp tin */}
                            <td className="py-3.5 px-4 pl-6">
                              <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200/80">
                                  {getFileIcon(doc.fileName)}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 group-hover:text-[#123891] transition truncate max-w-sm">
                                    {doc.title || doc.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                                    <span>{doc.fileName}</span>
                                    <span>•</span>
                                    <span>{formatFileSize(doc.fileSize)}</span>
                                    <span>•</span>
                                    <span>{formatDate(doc.createdAt)}</span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Phân loại */}
                            <td className="py-3.5 px-4 text-xs">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-medium text-slate-700 bg-slate-100 border border-slate-200">
                                <Tag className="w-3 h-3 text-slate-400" />
                                <span>{doc.category || 'Tài liệu hướng dẫn'}</span>
                              </span>
                            </td>

                            {/* Mô tả */}
                            <td className="py-3.5 px-4 text-xs text-slate-700 max-w-xs">
                              {doc.description ? (
                                <span className="leading-relaxed line-clamp-2">{doc.description}</span>
                              ) : (
                                <span className="text-slate-400 italic">Không có mô tả</span>
                              )}
                            </td>

                            {/* Phạm vi */}
                            <td className="py-3.5 px-4">
                              {doc.scope === 'SPECIFIC' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  <span>Riêng bạn</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <span>Chung sinh viên</span>
                                </span>
                              )}
                            </td>

                            {/* Thao tác */}
                            <td className="py-3.5 px-4 pr-6 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDownload(doc)}
                                  className="p-2 text-slate-500 hover:text-[#123891] hover:bg-blue-50 rounded-xl transition cursor-pointer"
                                  title="Tải về file"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 2: NỘP FILE ================= */}
        {activeTab === 'SUBMISSIONS' && (
          <div className="space-y-4">
            {/* Banner cảnh báo (nếu chưa đủ điều kiện nộp và không phải do đã khóa hoàn thành) */}
            {!guidesData.canSubmit && !guidesData.isReadOnlyLocked && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div>
                    <strong className="font-bold text-amber-950 block">
                      {!guidesData.hasInternship
                        ? 'Chưa đủ điều kiện nộp file tài liệu'
                        : 'Hồ sơ thực tập chưa được duyệt'}
                    </strong>
                    <span className="text-amber-800 leading-relaxed">
                      {guidesData.submitBlockReason ||
                        'Bạn chỉ được phép nộp file tài liệu thực tập khi đã đăng ký thực tập thành công và hồ sơ được duyệt hợp lệ.'}
                    </span>
                  </div>
                </div>

                {!guidesData.hasInternship && (
                  <Link
                    to="/student/internship/register"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl shadow-xs transition cursor-pointer shrink-0 text-xs self-start sm:self-center"
                  >
                    <span>Đăng ký ngay</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            )}

            {/* Thanh thao tác phía trên */}
            <div className="flex items-center justify-between gap-2.5">
              {!guidesData.isReadOnlyLocked ? (
                <button
                  type="button"
                  onClick={handleOpenSubmitModal}
                  disabled={!guidesData.canSubmit}
                  title={
                    !guidesData.canSubmit
                      ? guidesData.submitBlockReason || 'Chưa đủ điều kiện nộp file'
                      : 'Nộp file mới'
                  }
                  className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 text-xs font-bold rounded-xl shadow-xs transition ${
                    guidesData.canSubmit
                      ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  <span>Nộp file mới</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={loadData}
                className="p-2 text-slate-500 hover:text-[#102d7d] hover:bg-blue-50 rounded-xl transition cursor-pointer shrink-0 border border-slate-200/60 sm:border-transparent"
                title="Tải lại danh sách"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Bảng bài nộp & Danh sách thẻ Mobile */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
              {loading ? (
                <div className="p-6">
                  <LoadingSkeleton rows={3} cols={4} />
                </div>
              ) : submissions.length === 0 ? (
                <EmptyState
                  icon={FileCheck}
                  title="Chưa có file nào được nộp"
                  description={
                    guidesData.isReadOnlyLocked
                      ? 'Không có tài liệu nào được nộp trong đợt thực tập này.'
                      : "Hãy nhấn nút '+ Nộp file mới' để gửi tài liệu, báo cáo cho Giảng viên giám sát."
                  }
                />
              ) : (
                <>
                  {/* Hiển thị thẻ Mobile (< 768px) */}
                  <div className="block md:hidden divide-y divide-slate-100">
                    {submissions.map((sub) => (
                      <div key={sub._id} className="p-4 space-y-2.5 hover:bg-slate-50/50 transition">
                        {/* Tiêu đề: Biểu tượng + Tiêu đề */}
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200/80 mt-0.5">
                            {getFileIcon(sub.fileName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="font-bold text-slate-900 text-sm leading-snug break-words">
                              {sub.title || sub.fileName}
                            </h4>
                            {sub.title && sub.fileName && sub.title !== sub.fileName && (
                              <p className="text-xs text-slate-500 break-all mt-0.5 font-mono">
                                {sub.fileName}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Huy hiệu: Danh mục & Trạng thái */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-200">
                            <Tag className="w-3 h-3 text-slate-400" />
                            <span>{sub.category || 'Báo cáo thực tập'}</span>
                          </span>
                          {renderSubmissionStatus(sub.status)}
                        </div>

                        {/* Ghi chú / Mô tả (nếu có) */}
                        {sub.description ? (
                          <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 leading-relaxed break-words">
                            {sub.description}
                          </div>
                        ) : null}

                        {/* Nhận xét / Góp ý của Giảng viên (nếu có) */}
                        {sub.lecturerComment && (
                          <div className="text-xs text-rose-700 bg-rose-50/80 p-2.5 rounded-xl border border-rose-200/70 leading-relaxed break-words flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                            <div>
                              <strong className="font-bold">Góp ý từ Giảng viên:</strong> {sub.lecturerComment}
                            </div>
                          </div>
                        )}

                        {/* Chân thẻ: Siêu dữ liệu & Các thao tác */}
                        <div className="flex items-center justify-between pt-1 text-xs border-t border-slate-50">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            <span className="font-semibold text-slate-700">{formatFileSize(sub.fileSize)}</span>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>{formatDate(sub.createdAt)}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDownload(sub)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#123891] font-bold rounded-xl transition text-xs cursor-pointer active:scale-95"
                              title="Tải về file"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Tải về</span>
                            </button>
                            {!guidesData.isReadOnlyLocked && (
                              <button
                                type="button"
                                onClick={() => handleOpenDelete(sub)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-xl transition text-xs cursor-pointer active:scale-95"
                                title="Gỡ file này"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Gỡ</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Hiển thị bảng cho Tablet & Desktop (>= 768px) */}
                  <div className="hidden md:block overflow-x-auto custom-scrollbar">
                    <table className="w-full min-w-[720px] text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          <th className="py-3.5 px-4 text-center w-14">STT</th>
                          <th className="py-3.5 px-4 pl-6">File đã nộp</th>
                          <th className="py-3.5 px-4">Phân loại</th>
                          <th className="py-3.5 px-4">Ghi chú</th>
                          <th className="py-3.5 px-4">Trạng thái</th>
                          <th className="py-3.5 px-4 pr-6 text-right w-36"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {submissions.map((sub, idx) => (
                          <tr key={sub._id} className="hover:bg-slate-50/60 transition group">
                            {/* STT */}
                            <td className="py-3.5 px-4 text-center font-medium text-xs text-slate-500">
                              {idx + 1}
                            </td>

                            {/* Tệp tin */}
                            <td className="py-3.5 px-4 pl-6">
                              <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200/80">
                                  {getFileIcon(sub.fileName)}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 group-hover:text-[#123891] transition truncate max-w-sm">
                                    {sub.title || sub.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                                    <span>{sub.fileName}</span>
                                    <span>•</span>
                                    <span>{formatFileSize(sub.fileSize)}</span>
                                    <span>•</span>
                                    <span>{formatDate(sub.createdAt)}</span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Phân loại */}
                            <td className="py-3.5 px-4 text-xs">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-medium text-slate-700 bg-slate-100 border border-slate-200">
                                <Tag className="w-3 h-3 text-slate-400" />
                                <span>{sub.category || 'Báo cáo thực tập'}</span>
                              </span>
                            </td>

                            {/* Ghi chú */}
                            <td className="py-3.5 px-4 text-xs text-slate-700 max-w-xs">
                              {sub.description ? (
                                <span className="leading-relaxed line-clamp-2">{sub.description}</span>
                              ) : (
                                <span className="text-slate-400 italic">Không có ghi chú</span>
                              )}
                            </td>

                            {/* Trạng thái */}
                            <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                              <div className="space-y-1">
                                {renderSubmissionStatus(sub.status)}
                                {sub.lecturerComment && (
                                  <div
                                    className="text-[11px] text-rose-700 bg-rose-50/80 px-2 py-0.5 rounded-md border border-rose-200/60 max-w-xs truncate"
                                    title={`Góp ý của GV: ${sub.lecturerComment}`}
                                  >
                                    <strong>GV:</strong> {sub.lecturerComment}
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Thao tác */}
                            <td className="py-3.5 px-4 pr-6 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDownload(sub)}
                                  className="p-2 text-slate-500 hover:text-[#123891] hover:bg-blue-50 rounded-xl transition cursor-pointer"
                                  title="Tải về file"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                                {!guidesData.isReadOnlyLocked && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDelete(sub)}
                                    className="p-2 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition cursor-pointer"
                                    title="Gỡ file này"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODAL: NỘP FILE MỚI */}
      {submitModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-lg w-full p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] sm:max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200">
            {/* Tiêu đề */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Nộp File Tài Liệu Thực Tập
                  </h3>
                  <p className="text-xs text-slate-500">
                    Gửi file báo cáo hoặc tài liệu cho Giảng viên giám sát
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Biểu mẫu */}
            <form onSubmit={handleSubmitFile} className="space-y-4 overflow-y-auto flex-1 overscroll-contain pr-0.5">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs flex items-center gap-2 border border-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Chọn tệp tin */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Chọn tệp tài liệu <span className="text-rose-500">*</span>
                </label>
                <div className="border-2 border-dashed border-slate-200 hover:border-[#123891] rounded-2xl p-4 text-center transition cursor-pointer bg-slate-50/50 relative">
                  <input
                    type="file"
                    onChange={handleFileChange}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar"
                  />
                  {selectedFile ? (
                    <div className="flex items-center justify-center gap-2 text-xs text-slate-800 font-semibold">
                      <FileText className="w-4 h-4 text-[#123891]" />
                      <span className="truncate max-w-xs">{selectedFile.name}</span>
                      <span className="text-slate-400 font-normal">
                        ({formatFileSize(selectedFile.size)})
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Upload className="w-6 h-6 text-slate-400 mx-auto" />
                      <div className="text-xs text-slate-600">
                        <span className="font-bold text-[#123891]">Nhấn để chọn tệp</span> hoặc kéo thả vào đây
                      </div>
                      <div className="text-[10px] text-slate-400">
                        PDF, Word, Excel, PowerPoint, ZIP, RAR (Tối đa 30MB)
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Title / Tên file */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Tiêu đề / Tên tài liệu
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ví dụ: Báo cáo thực tập tuần 4, Phiếu khảo sát doanh nghiệp..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#123891] focus:ring-1 focus:ring-[#123891] transition"
                />
              </div>

              {/* Danh mục */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Phân loại tài liệu
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#123891] focus:ring-1 focus:ring-[#123891] transition bg-white"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                {/* Cảnh báo nếu đã nộp file báo cáo và sinh viên đang chọn danh mục báo cáo */}
                {submissions.some((sub) => /báo cáo/i.test(sub.category || '')) && /báo cáo/i.test(category) && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1 mt-2">
                    <div className="font-bold flex items-center gap-1.5 text-amber-950">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Đã có file báo cáo thực tập</span>
                    </div>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      Hồ sơ thực tập đã có file báo cáo đang có hiệu lực. Bạn không thể nộp thêm file mới khi file cũ vẫn còn tồn tại. Vui lòng gỡ file cũ trước rồi mới nộp file mới.
                    </p>
                  </div>
                )}
              </div>

              {/* Mô tả */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Mô tả / Ghi chú cho GVGS
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ghi chú thêm về nội dung file hoặc các điểm cần lưu ý..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#123891] focus:ring-1 focus:ring-[#123891] transition resize-none"
                />
              </div>

              {/* Thao tác */}
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={() => setSubmitModalOpen(false)}
                  disabled={uploading}
                  className="w-full sm:w-auto px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={
                    uploading ||
                    !selectedFile ||
                    (submissions.some((sub) => /báo cáo/i.test(sub.category || '')) &&
                      /báo cáo/i.test(category))
                  }
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold rounded-xl shadow-xs transition disabled:opacity-50 cursor-pointer text-center"
                >
                  {uploading ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang tải lên...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Xác nhận nộp file</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: XÁC NHẬN GỠ FILE */}
      {deleteModalOpen && deletingDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-sm w-full p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                {/báo cáo/i.test(deletingDoc.category || '') ? 'Gỡ file báo cáo thực tập?' : 'Gỡ file đã nộp?'}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                {/báo cáo/i.test(deletingDoc.category || '') ? (
                  <>
                    File báo cáo hiện tại sẽ bị gỡ và bạn phải tải lại file mới nếu muốn tiếp tục nộp báo cáo. Bạn có chắc chắn muốn gỡ tệp{' '}
                    <strong className="text-slate-800">
                      "{deletingDoc.title || deletingDoc.fileName}"
                    </strong>{' '}
                    không?
                  </>
                ) : (
                  <>
                    Bạn có chắc chắn muốn gỡ tệp{' '}
                    <strong className="text-slate-800">
                      "{deletingDoc.title || deletingDoc.fileName}"
                    </strong>{' '}
                    khỏi hệ thống? Hành động này không thể hoàn tác.
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={deleting}
                className="w-full sm:w-auto px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="w-full sm:w-auto px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-xs transition disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5 text-center"
              >
                {deleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang xóa...</span>
                  </>
                ) : (
                  <span>Gỡ file</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudentInternshipDocumentsPage;
