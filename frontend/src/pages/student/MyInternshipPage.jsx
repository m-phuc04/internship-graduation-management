import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import internshipApi from '../../api/internshipApi';
import dashboardApi from '../../api/dashboardApi';
import evaluationApi from '../../api/evaluationApi';
import { useToast } from '../../context/ToastContext';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import InternshipConfirmationDoc from '../../components/documents/InternshipConfirmationDoc';
import DocumentViewerModal from '../../components/documents/DocumentViewerModal';
import ReadOnlyLockedBanner from '../../components/common/ReadOnlyLockedBanner';
import { getFileUrl, handleSecuredFileClick } from '../../utils/fileUrlHelper';
import {
  Briefcase,
  Building2,
  Calendar,
  UserCheck,
  BookOpen,
  MapPin,
  Mail,
  Phone,
  Globe,
  Clock,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  FileText,
  Award,
  UploadCloud,
  ExternalLink,
  Check,
  Trash2,
} from 'lucide-react';

const formatFileSize = (bytes) => {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

const MyInternshipPage = () => {
  const { currentTerm, loading: termLoading } = useAcademicTerm();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [evalData, setEvalData] = useState(null);
  const { showToast } = useToast();
  const fetchSeqRef = useRef(0);

  // Trạng thái tải lên và gỡ file báo cáo
  const [reportFileToUpload, setReportFileToUpload] = useState(null);
  const [uploadingReport, setUploadingReport] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingReport, setDeletingReport] = useState(false);

  const fetchMyInternship = useCallback(async () => {
    if (termLoading) return;
    if (!currentTerm?._id) {
      setData(null);
      setEvalData(null);
      setLoading(false);
      return;
    }

    const reqId = ++fetchSeqRef.current;
    setLoading(true);
    try {
      // Chỉ tải dữ liệu theo học kỳ ACTIVE hiện tại (không fallback sang học kỳ cũ)
      const res = await internshipApi.getMyInternship({
        academicTermId: currentTerm._id,
      });

      if (reqId !== fetchSeqRef.current) return;
      if (res?.success && res.data) {
        setData(res.data);
      } else {
        setData(null);
      }

      // Tải dữ liệu yêu cầu đánh giá / chấm điểm trong học kỳ hiện tại nếu có API
      if (typeof evaluationApi?.getStudentEvaluationRequest === 'function') {
        try {
          const evalRes = await evaluationApi.getStudentEvaluationRequest({
            academicTermId: currentTerm._id,
          });
          if (reqId !== fetchSeqRef.current) return;
          if (evalRes?.success && evalRes.data) {
            setEvalData(evalRes.data);
          } else {
            setEvalData(null);
          }
        } catch {
          if (reqId === fetchSeqRef.current) {
            setEvalData(null);
          }
        }
      }
    } catch (err) {
      if (reqId === fetchSeqRef.current) {
        showToast(err.message || 'Không thể tải thông tin thực tập của bạn', 'error');
      }
    } finally {
      if (reqId === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [currentTerm?._id, termLoading, showToast]);

  useEffect(() => {
    fetchMyInternship();
  }, [fetchMyInternship]);

  // Tự động cuộn mượt đến phần đánh giá khi có tham số ?view=evaluation
  useEffect(() => {
    if (location.search.includes('view=evaluation')) {
      const el = document.getElementById('evaluation-section');
      if (el) {
        setTimeout(() => {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 250);
      }
    }
  }, [location.search, data]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="p-8 bg-white rounded-3xl border border-slate-200 shadow-2xs">
          <LoadingSkeleton rows={4} cols={4} />
        </div>
      </div>
    );
  }

  const rawInternship = data?.internship !== undefined ? data.internship : (data?._id ? data : null);
  const student = data?.student || rawInternship?.studentId;
  const internship = rawInternship;
  const eligibility = data?.eligibility || null;

  const isRejected = internship?.status === 'REJECTED';
  const hasActiveInternship = Boolean(
    internship && !isRejected && internship.status !== 'INACTIVE' && internship.status !== 'CANCELLED'
  );
  const canRegisterNew = Boolean(
    eligibility ? eligibility.canRegister : (data?.canRegisterNew ?? !hasActiveInternship)
  );

  // Dữ liệu đánh giá hiện tại
  const activeEvaluation = evalData?.evaluation ||
    data?.evaluation ||
    (typeof internship?.evaluation === 'object' && internship?.evaluation?._id ? internship.evaluation : null);

  const isScorePublished = Boolean(
    evalData?.isScorePublished ?? data?.isScorePublished ?? internship?.isScorePublished ?? activeEvaluation?.isScorePublished
  );

  const rawHasScore = Boolean(
    (activeEvaluation?.score !== undefined && activeEvaluation?.score !== null && !isNaN(activeEvaluation?.score)) ||
    (internship?.finalScore !== undefined && internship?.finalScore !== null) ||
    (internship?.score !== undefined && internship?.score !== null)
  );

  // Sinh viên chỉ nhìn thấy điểm khi điểm đã được công bố chính thức!
  const hasPublishedScore = Boolean(isScorePublished && rawHasScore);

  // Giảng viên đã chấm điểm nhưng TBM chưa duyệt công bố
  const isGradedPendingPublish = Boolean(
    !isScorePublished && (
      evalData?.hasGraded ||
      activeEvaluation?.hasGraded ||
      rawHasScore ||
      internship?.status === 'COMPLETED' ||
      activeEvaluation?.status === 'SUBMITTED' ||
      activeEvaluation?.status === 'CONFIRMED'
    )
  );

  const finalScoreValue = activeEvaluation?.score ?? internship?.finalScore ?? internship?.score;

  const isCompleted = Boolean(
    internship?.status === 'COMPLETED' ||
    activeEvaluation?.status === 'CONFIRMED' ||
    activeEvaluation?.status === 'COMPLETED'
  );

  // Khoảng thời gian cho phép chấm điểm
  const termInternshipCfg = evalData?.term?.internship || currentTerm?.internship || {};
  const gradingStartRaw = termInternshipCfg.gradingStart;
  const gradingEndRaw = termInternshipCfg.gradingEnd;

  const gradingStartDate = gradingStartRaw ? new Date(gradingStartRaw) : null;
  const gradingEndDate = gradingEndRaw ? new Date(gradingEndRaw) : null;

  const now = new Date();
  const isGradingNotOpen = Boolean(gradingStartDate && now < gradingStartDate);
  const isGradingExpired = Boolean(gradingEndDate && now > new Date(gradingEndDate.getTime() + 24 * 60 * 60 * 1000 - 1));

  const formatDate = (dateString) => {
    if (!dateString) return '—';
    return new Date(dateString).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const handleUploadReportFile = async (e) => {
    e.preventDefault();
    if (!reportFileToUpload) {
      showToast('Vui lòng chọn file báo cáo trước khi nộp', 'warning');
      return;
    }

    const allowedExtensions = ['.pdf', '.doc', '.docx'];
    const ext = '.' + reportFileToUpload.name.split('.').pop().toLowerCase();
    if (!allowedExtensions.includes(ext)) {
      showToast('Chỉ chấp nhận các tệp định dạng .pdf, .doc, .docx', 'error');
      return;
    }

    if (reportFileToUpload.size > 15 * 1024 * 1024) {
      showToast('Dung lượng file không được vượt quá 15MB', 'error');
      return;
    }

    setUploadingReport(true);
    try {
      const formData = new FormData();
      formData.append('file', reportFileToUpload);

      const targetId = internship?._id || null;
      const res = await internshipApi.uploadReportFile(formData, targetId);
      if (res?.success) {
        showToast('Nộp file báo cáo thực tập thành công!', 'success');
        setReportFileToUpload(null);
        fetchMyInternship();
      }
    } catch (err) {
      showToast(
        err.response?.data?.message || err.message || 'Không thể tải lên file báo cáo',
        'error',
      );
    } finally {
      setUploadingReport(false);
    }
  };

  const handleConfirmDeleteReport = async () => {
    setDeletingReport(true);
    try {
      const targetId = internship?._id || null;
      const res = await internshipApi.deleteReportFile(targetId);
      if (res?.success) {
        showToast('Đã gỡ file báo cáo thực tập thành công!', 'success');
        setDeleteConfirmOpen(false);
        setReportFileToUpload(null);
        fetchMyInternship();
      }
    } catch (err) {
      showToast(
        err.response?.data?.message || err.message || 'Không thể gỡ file báo cáo',
        'error',
      );
    } finally {
      setDeletingReport(false);
    }
  };

  const hasAssignedLecturer = Boolean(
    internship?.lecturerId ||
    internship?.supervisorId ||
    (typeof internship?.lecturerId === 'object' && internship?.lecturerId?._id)
  );

  const lecturerObj =
    typeof internship?.lecturerId === 'object'
      ? internship.lecturerId
      : typeof internship?.supervisorId === 'object'
      ? internship.supervisorId
      : null;

  const lecturerName =
    lecturerObj?.userId?.fullName ||
    lecturerObj?.fullName ||
    internship?.lecturerName ||
    'Chưa phân công';

  const docData = {
    lecturer: {
      fullName: lecturerName,
      academicTitle: lecturerObj?.academicTitle || 'ThS',
      lecturerCode: lecturerObj?.lecturerCode || '—',
      faculty: 'Khoa Công Nghệ Thông Tin',
      email: lecturerObj?.userId?.email || lecturerObj?.email || '—',
    },
    company: {
      name: internship?.companyId?.name || internship?.companyId?.companyName || 'Doanh nghiệp tiếp nhận',
      address: internship?.companyId?.address || '—',
      contactPerson: internship?.mentorName || internship?.companyId?.contactPerson || 'Bộ phận Nhân sự / Tuyển dụng',
    },
    startDate: internship?.startDate,
    endDate: internship?.endDate,
    totalWeeks: 10,
    totalStudents: 1,
    students: student
      ? [
          {
            studentCode: student.studentCode,
            fullName: student.userId?.fullName || 'Sinh viên',
            className: student.className || 'DHKTPM18A',
            position: internship?.position || 'Thực tập sinh',
          },
        ]
      : [],
  };

  if (!hasActiveInternship) {
    const isPassed = eligibility?.status === 'PASSED';
    const isPendingPrev = eligibility?.status === 'PENDING_PREVIOUS_RESULT';
    const isFailedPrev = eligibility?.status === 'FAILED';

    return (
      <div className="space-y-6">
        <div className="p-8 sm:p-12 rounded-3xl bg-white border border-slate-200/80 shadow-2xs text-center flex flex-col items-center justify-center">
          <div
            className={`w-16 h-16 rounded-3xl flex items-center justify-center mb-4 ${
              isPassed
                ? 'bg-emerald-50 text-emerald-600'
                : isPendingPrev
                ? 'bg-amber-50 text-amber-600'
                : isRejected
                ? 'bg-rose-50 text-rose-600'
                : 'bg-blue-50 text-[#123891]'
            }`}
          >
            {isPassed ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : isPendingPrev ? (
              <Clock className="w-8 h-8" />
            ) : isRejected ? (
              <AlertCircle className="w-8 h-8" />
            ) : (
              <Briefcase className="w-8 h-8" />
            )}
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-2">
            {isPassed
              ? 'Bạn đã hoàn thành và đạt Thực tập Doanh nghiệp'
              : isPendingPrev
              ? 'Hồ sơ Thực tập học kỳ trước chưa có kết quả cuối cùng'
              : isRejected
              ? 'Hồ sơ Thực tập của bạn đã bị từ chối'
              : isFailedPrev
              ? 'Bạn đủ điều kiện đăng ký lại Thực tập Doanh nghiệp'
              : 'Bạn chưa đăng ký hồ sơ Thực tập Doanh nghiệp'}
          </h3>
          {isRejected && internship?.rejectionReason && (
            <div className="p-3 mb-4 max-w-md w-full rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              Lý do từ chối: <strong>{internship.rejectionReason}</strong>
            </div>
          )}
          <p className="text-sm text-slate-500 max-w-md mb-8 leading-relaxed">
            {isPassed || isPendingPrev || isFailedPrev
              ? eligibility?.reason
              : isRejected
              ? 'Hồ sơ đăng ký trước đó của bạn đã bị từ chối. Bạn có thể tiến hành đăng ký lại hồ sơ thực tập mới.'
              : 'Hãy nộp đơn đăng ký thực tập để được Trưởng Bộ Môn xét duyệt và phân công Giảng viên Giám sát trong kỳ này.'}
          </p>

          {canRegisterNew && (
            <Link
              to="/student/internship/register"
              className="inline-flex items-center gap-2 px-6 py-3 bg-[#123891] hover:bg-[#102d7d] text-white font-bold text-sm rounded-2xl shadow-sm transition"
            >
              <span>{isRejected || isFailedPrev ? 'Đăng ký lại Thực tập' : 'Đăng ký Thực tập ngay'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Thẻ banner trên cùng */}
      <div className="p-4 sm:p-6 lg:p-8 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-6">
        <div className="flex items-start sm:items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
            <Briefcase className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                Hồ Sơ Thực Tập Doanh Nghiệp
              </h1>
              <StatusBadge status={internship.status} size="md" />
            </div>
            <p className="text-xs sm:text-sm text-slate-500 flex items-center gap-2">
              <span>Học kỳ: <strong>{internship.academicTermId?.termName || internship.academicTermId?.code || currentTerm?.termName || 'Học kỳ hiện tại'}</strong></span>
              <span>•</span>
              <span>Vị trí: <strong className="text-slate-700">{internship.position || 'Thực tập sinh'}</strong></span>
            </p>
          </div>
        </div>

      </div>

      {/* Thông báo chế độ chỉ xem khi đã hoàn thành và công bố kết quả */}
      {Boolean(data?.isReadOnlyLocked || internship?.isReadOnlyLocked) && (
        <ReadOnlyLockedBanner />
      )}

      {/* Lưới chính: Chi tiết thông tin */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Cột trái (2 cột): Thông tin sinh viên & Doanh nghiệp */}
        <div className="lg:col-span-2 space-y-4 sm:space-y-6">
          {/* Phần 1: Sinh viên & Vị trí thực tập */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4 sm:space-y-5">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <UserCheck className="w-5 h-5 text-[#123891]" />
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                1. Thông tin sinh viên thực tập
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-slate-400 block mb-0.5">Họ và tên:</span>
                <strong className="text-slate-900 text-sm">{student?.userId?.fullName || 'Sinh viên'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Mã số sinh viên (MSSV):</span>
                <strong className="text-slate-900 font-mono text-sm">{student?.studentCode || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Lớp danh nghĩa:</span>
                <span className="text-slate-700">{student?.className || '—'}</span>
              </div>
              <div>
                <span className="text-slate-400 block mb-0.5">Email liên hệ:</span>
                <span className="text-slate-700 font-mono">{student?.userId?.email || '—'}</span>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-xs space-y-2">
              <div className="font-bold text-slate-800 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#123891]" />
                <span>Thời gian thực tập dự kiến:</span>
              </div>
              <div className="flex items-center gap-4 text-slate-600">
                <span>Từ ngày: <strong>{formatDate(internship.startDate)}</strong></span>
                <span>đến ngày: <strong>{formatDate(internship.endDate)}</strong></span>
              </div>
            </div>
          </div>

          {/* Phần 2: Thông tin doanh nghiệp */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4 sm:space-y-5">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Building2 className="w-5 h-5 text-[#123891]" />
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                2. Doanh nghiệp tiếp nhận thực tập
              </h3>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-100 space-y-1">
                <div className="text-base font-bold text-slate-900">
                  {internship.companyId?.name || internship.companyId?.companyName || 'Doanh nghiệp tiếp nhận'}
                </div>
                {(internship.companyId?.code || internship.companyId?.companyCode) && (
                  <div className="text-xs text-slate-500 font-mono">
                    Mã DN: {internship.companyId?.code || internship.companyId?.companyCode}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-slate-700">
                <div className="flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>{internship.companyId?.address || '—'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="font-mono">{internship.companyId?.email || '—'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="font-mono">{internship.companyId?.phone || '—'}</span>
                </div>
                {internship.companyId?.website && (
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                    <a
                      href={internship.companyId.website.startsWith('http') ? internship.companyId.website : `https://${internship.companyId.website}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#123891] hover:underline truncate"
                    >
                      {internship.companyId.website}
                    </a>
                  </div>
                )}
              </div>

              {/* Vị trí & Thời gian thực tập tiếp nhận */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2">
                <div className="font-bold text-slate-800 flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-[#123891]" />
                  <span>Vị trí &amp; Thời gian thực tập:</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700 pt-1">
                  <div>
                    <span className="text-slate-400 block mb-0.5">Vị trí thực tập:</span>
                    <strong className="text-slate-900">{internship.position || '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-0.5">Thời gian thực tập:</span>
                    <span className="text-slate-800">
                      Từ <strong>{formatDate(internship.startDate)}</strong> đến <strong>{formatDate(internship.endDate)}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Thông tin người đánh giá tại Doanh nghiệp */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2">
                <div className="font-bold text-slate-800 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#123891]" />
                  <span>Người đánh giá tại Doanh nghiệp:</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700 pt-1">
                  <div>
                    <span className="text-slate-400 block mb-0.5">Họ và tên:</span>
                    <strong className="text-slate-900">
                      {internship.mentorName || internship.companyId?.contactPerson || '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-0.5">Chức vụ / Bộ phận:</span>
                    <span className="text-slate-800">{internship.mentorPosition || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-0.5">Email người đánh giá:</span>
                    <span className="font-mono text-slate-800">
                      {internship.mentorEmail || internship.companyId?.contactEmail || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-0.5">Số điện thoại:</span>
                    <span className="font-mono text-slate-800">
                      {internship.mentorPhone || '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Ghi chú đăng ký (nếu có) */}
              {internship.registrationNote && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
                  <span className="text-slate-400 block mb-0.5 font-semibold">Ghi chú đăng ký:</span>
                  <p className="text-slate-700 leading-relaxed italic">
                    "{internship.registrationNote}"
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Section 3: File Báo Cáo Thực Tập Doanh Nghiệp */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4 sm:space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#123891]" />
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                  3. Báo cáo thực tập doanh nghiệp (File Báo Cáo)
                </h3>
              </div>

              {internship.reportFile?.fileUrl ? (
                <span className="text-xs font-bold px-3 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5 shadow-2xs self-start sm:self-auto">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>ĐÃ NỘP BÁO CÁO</span>
                </span>
              ) : (
                <span className="text-xs font-bold px-3 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1.5 self-start sm:self-auto">
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>CHƯA NỘP FILE BÁO CÁO</span>
                </span>
              )}
            </div>

            {/* Hiển thị file đã nộp hoặc form tải lên */}
            {internship.reportFile?.fileUrl ? (
              <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200/80 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white border border-emerald-200 text-rose-500 flex items-center justify-center shadow-2xs shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-xs truncate max-w-sm">
                        {internship.reportFile.originalName || internship.reportFile.fileName}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        Dung lượng: {formatFileSize(internship.reportFile.fileSize)} • Ngày nộp:{' '}
                        {internship.reportFile.uploadedAt
                          ? new Date(internship.reportFile.uploadedAt).toLocaleString('vi-VN')
                          : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                    <a
                      href={getFileUrl(internship.reportFile.fileUrl)}
                      onClick={(e) =>
                        handleSecuredFileClick(
                          e,
                          internship.reportFile.fileUrl,
                          internship.reportFile.originalName || internship.reportFile.fileName,
                        ).catch((err) => showToast(err.message || 'Không thể mở file báo cáo', 'error'))
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-emerald-700 bg-white hover:bg-emerald-100 rounded-xl transition border border-emerald-200 shadow-2xs cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Xem file</span>
                    </a>
                    {['APPROVED', 'INTERNING', 'PENDING_SUPERVISOR_ACCEPTANCE'].includes(internship?.status) &&
                      !internship?.rejectedAt &&
                      !Boolean(data?.isReadOnlyLocked || internship?.isReadOnlyLocked) && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmOpen(true)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-600 bg-white hover:bg-rose-50 rounded-xl transition border border-rose-200 cursor-pointer shadow-2xs"
                        title="Gỡ file báo cáo hiện tại"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Gỡ file</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : Boolean(data?.isReadOnlyLocked || internship?.isReadOnlyLocked) || internship?.status === 'COMPLETED' ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-500 text-center">
                Chưa có tệp báo cáo thực tập được nộp.
              </div>
            ) : !['APPROVED', 'INTERNING', 'PENDING_SUPERVISOR_ACCEPTANCE'].includes(internship?.status) || internship?.rejectedAt ? (
              <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed font-medium">
                  Hồ sơ thực tập của bạn chưa được duyệt. Bạn chỉ có thể nộp báo cáo sau khi hồ sơ được chấp thuận.
                </span>
              </div>
            ) : (
              <form onSubmit={handleUploadReportFile} className="space-y-4">
                <div className="border-2 border-dashed border-slate-200 hover:border-[#123891] rounded-2xl p-6 text-center transition bg-slate-50/50">
                  <input
                    type="file"
                    id="internship-report-file"
                    accept=".pdf,.doc,.docx"
                    onChange={(e) => setReportFileToUpload(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <label
                    htmlFor="internship-report-file"
                    className="cursor-pointer flex flex-col items-center justify-center gap-2"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shadow-2xs">
                      <UploadCloud className="w-6 h-6" />
                    </div>
                    <div className="text-xs font-bold text-slate-800">
                      {reportFileToUpload ? (
                        <span className="text-[#123891]">
                          Đã chọn: {reportFileToUpload.name} ({formatFileSize(reportFileToUpload.size)})
                        </span>
                      ) : (
                        <span>Nhấn để chọn tệp báo cáo thực tập (.pdf, .doc, .docx)</span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Dung lượng tối đa 15MB. File báo cáo tổng kết thực tập doanh nghiệp.
                    </p>
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={!reportFileToUpload || uploadingReport}
                    className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#123891] hover:bg-[#102d7d] rounded-xl transition shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    {uploadingReport ? (
                      <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>{uploadingReport ? 'Đang tải lên...' : 'Xác nhận nộp file báo cáo'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Cột phải (1 cột): Giảng viên giám sát & Kết quả đánh giá */}
        <div className="space-y-4 sm:space-y-6">
          {/* Section 3: Giảng viên Giám sát (GVGS) */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <BookOpen className="w-5 h-5 text-[#123891]" />
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                Giảng viên Giám sát (GVGS)
              </h3>
            </div>

            {hasAssignedLecturer ? (
              <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200/80 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[11px] text-slate-500 uppercase tracking-wider block">Giảng viên Giám sát</span>
                    <span className="text-sm font-bold text-slate-900">
                      {lecturerObj?.academicTitle || 'ThS.'} {lecturerName}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px] text-slate-600 pt-1">
                  
                  <div>
                    Khoa: <span className="font-semibold text-slate-800">{lecturerObj?.faculty || 'Khoa CNTT'}</span>
                  </div>
                  <div className="sm:col-span-2">
                    Email: <span className="font-mono text-[#102d7d]">{lecturerObj?.userId?.email || lecturerObj?.email || '—'}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#123891]/5 border border-[#123891]/20 text-[#123891] text-xs leading-relaxed">
                <div className="font-bold mb-0.5 flex items-center gap-1.5 text-[#123891]">
                  <Clock className="w-4 h-4 text-[#123891]" />
                  Chờ phân công GVGS
                </div>
                <p className="text-slate-700">
                  Trưởng Bộ Môn sẽ chỉ định Giảng viên Giám sát sau khi phê duyệt hồ sơ thực tập của bạn.
                </p>
              </div>
            )}
          </div>

          {/* Section 4: Evaluation Outcome by Giảng viên Giám sát */}
          <div id="evaluation-section" className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#123891]" />
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                  Kết Quả Đánh Giá (GVGS)
                </h3>
              </div>

              {hasPublishedScore ? (
                <span className="text-[11px] font-bold px-3 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1.5 shadow-2xs">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>ĐÃ CÔNG BỐ ĐIỂM</span>
                </span>
              ) : isGradingNotOpen ? (
                <span className="text-[11px] font-bold px-3 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>Chưa mở chấm điểm</span>
                </span>
              ) : null}
            </div>

            {/* Trường hợp A: Hồ sơ thực tập đang chờ duyệt (PENDING) */}
            {internship.status === 'PENDING' && (
              <div className="p-4 rounded-2xl bg-[#123891]/5 border border-[#123891]/20 text-[#123891] text-xs leading-relaxed space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-[#123891]">
                  <Clock className="w-4 h-4 text-[#123891]" />
                  Hồ sơ thực tập đang chờ xét duyệt
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Hồ sơ đăng ký thực tập của bạn đang ở trạng thái <strong className="text-[#123891]">Chờ Trưởng Bộ Môn xét duyệt</strong>.
                </p>
              </div>
            )}

            {/* Trường hợp B1: Đã công bố điểm số */}
            {hasPublishedScore && (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/90 text-emerald-950 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-slate-900 text-sm">Kết quả đánh giá chính thức</h4>
                      <p className="text-[11.5px] text-slate-500 mt-0.5">
                        Giảng viên Giám sát: <strong>{lecturerName}</strong>
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-base font-extrabold text-emerald-700 bg-white px-3.5 py-1 rounded-xl border border-emerald-300 inline-flex items-baseline gap-1 shadow-2xs">
                        <span className="text-lg">
                          {Number(finalScoreValue) % 1 === 0 ? Number(finalScoreValue).toFixed(1) : finalScoreValue}
                        </span>
                        <span className="text-xs font-semibold text-emerald-800">/ 10 điểm</span>
                      </div>
                    </div>
                  </div>

                  {/* Nhận xét từ Giảng viên giám sát */}
                  {activeEvaluation?.comments && (
                    <div className="p-3 rounded-xl bg-white/80 border border-emerald-200/60 text-slate-700 space-y-1">
                      <div className="font-bold text-slate-800 text-[11px] uppercase">Nhận xét của Giảng viên:</div>
                      <p className="italic leading-relaxed">{activeEvaluation.comments}</p>
                    </div>
                  )}


                </div>
              </div>
            )}

            {/* Trường hợp C: Đã duyệt / Đang thực tập, chờ giảng viên chấm điểm */}
            {internship.status !== 'PENDING' && !hasPublishedScore && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-3">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#123891]" />
                  <span>Chờ Giảng viên Giám sát chấm điểm</span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Đợt thực tập của bạn đang được Giảng viên Giám sát theo dõi. Giảng viên sẽ thực hiện chấm điểm và công bố kết quả tại đây.
                </p>

                {(gradingStartDate || gradingEndDate) && (
                  <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-100 text-[11px] text-[#123891] space-y-0.5">
                    <div className="font-bold">Thời gian Giảng viên Giám sát chấm điểm:</div>
                    <div>
                      📅 {gradingStartDate ? formatDate(gradingStartDate) : 'Mở'} — {gradingEndDate ? formatDate(gradingEndDate) : 'Không giới hạn'}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Siêu dữ liệu đơn thực tập */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-slate-50 border border-slate-200/80 text-xs text-slate-500 space-y-2">
            <div className="flex justify-between">
              <span>Ngày gửi đăng ký:</span>
              <strong className="text-slate-800">{formatDate(internship.createdAt)}</strong>
            </div>
            {internship.approvedAt && (
              <div className="flex justify-between">
                <span>Ngày phê duyệt:</span>
                <strong className="text-slate-800">{formatDate(internship.approvedAt)}</strong>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal xem tài liệu */}
      {docModalOpen && (
        <DocumentViewerModal
          isOpen={docModalOpen}
          onClose={() => setDocModalOpen(false)}
          title="Giấy Xác Nhận Giám Sát Thực Tập Doanh Nghiệp"
        >
          <InternshipConfirmationDoc docData={docData} />
        </DocumentViewerModal>
      )}

      {/* Modal xác nhận gỡ file báo cáo */}
      {deleteConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Xác nhận gỡ file báo cáo</h3>
                <p className="text-xs text-slate-500">Thao tác này sẽ gỡ file báo cáo đã nộp</p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-xs text-amber-900 space-y-2">
              <p className="font-semibold text-amber-950">
                File báo cáo hiện tại sẽ bị gỡ khỏi hệ thống và bạn phải tải lại file mới nếu muốn tiếp tục nộp báo cáo.
              </p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Tệp đang nộp: <strong className="font-bold text-slate-900">{internship?.reportFile?.originalName || internship?.reportFile?.fileName}</strong>
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingReport}
                onClick={() => setDeleteConfirmOpen(false)}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingReport}
                onClick={handleConfirmDeleteReport}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 text-center"
              >
                {deletingReport ? (
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{deletingReport ? 'Đang gỡ file...' : 'Xác nhận gỡ file'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyInternshipPage;
