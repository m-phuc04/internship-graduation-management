import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import thesisApi from '../../api/thesisApi';
import thesisProgressApi from '../../api/thesisProgressApi';
import thesisDocumentApi from '../../api/thesisDocumentApi';
import { downloadSecuredFile, openSecuredFile } from '../../utils/fileUrlHelper';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import StatusBadge from '../../components/common/StatusBadge';
import UserNameClickable from '../../components/common/UserNameClickable';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import {
  Award,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Users,
  Lock,
  CheckSquare,
  Clock,
  AlertTriangle,
  FileText,
  FileSpreadsheet,
  FileCode,
  FileArchive,
  Paperclip,
  Download,
  X,
  ArrowLeft,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';

const LecturerThesisEvaluationDetailPage = () => {
  const { id } = useParams();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [thesis, setThesis] = useState(null);

  const [activeTabSection, setActiveTabSection] = useState('REPORTS'); // 'REPORTS', 'CRITERIA', 'GRADE', 'INFO'
  const [activeRoleTab, setActiveRoleTab] = useState('SUPERVISOR');
  const [student1Score, setStudent1Score] = useState('');
  const [student2Score, setStudent2Score] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [savingCriteriaOnly, setSavingCriteriaOnly] = useState(false);
  const [error, setError] = useState('');
  const [confirmFailDialog, setConfirmFailDialog] = useState({
    isOpen: false,
    studentIndex: null,
    studentName: '',
    loading: false,
  });
  const [confirmReopenDialog, setConfirmReopenDialog] = useState({
    isOpen: false,
    studentIndex: null,
    studentName: '',
    loading: false,
  });

  const handleRequestFailStudent = (studentIndex, studentName) => {
    setConfirmFailDialog({
      isOpen: true,
      studentIndex,
      studentName,
      loading: false,
    });
  };

  const handleConfirmFailStudent = async () => {
    if (!thesis?._id || !confirmFailDialog.studentIndex || confirmFailDialog.loading) return;
    setConfirmFailDialog((prev) => ({ ...prev, loading: true }));
    try {
      const currentStage = activeRoleTab || 'SUPERVISOR';
      const res = await thesisApi.markStudentFail(thesis._id, {
        studentIndex: confirmFailDialog.studentIndex,
        reason: 'Giảng viên đánh dấu không đạt (Rớt)',
        stage: currentStage,
        role: currentStage,
        ...(currentStage === 'SUPERVISOR' ? { source: 'SUPERVISOR_EVALUATION' } : {}),
      });
      if (res.success) {
        showToast(`Đã đánh dấu rớt cho sinh viên ${confirmFailDialog.studentName}!`, 'success');
        if (confirmFailDialog.studentIndex === 1) {
          setStudent1Score('0');
        } else {
          setStudent2Score('0');
        }
        setConfirmFailDialog({ isOpen: false, studentIndex: null, studentName: '', loading: false });
        fetchThesisData();
      }
    } catch (err) {
      showToast(err.message || 'Đánh dấu rớt thất bại', 'error');
      setConfirmFailDialog((prev) => ({ ...prev, loading: false }));
    }
  };

  const handleRequestReopenStudent = (studentIndex, studentName) => {
    if (user?.role !== 'TBM') return;
    setConfirmReopenDialog({
      isOpen: true,
      studentIndex,
      studentName,
      loading: false,
    });
  };

  const handleConfirmReopenStudent = async () => {
    if (user?.role !== 'TBM') return;
    if (!thesis?._id || !confirmReopenDialog.studentIndex || confirmReopenDialog.loading) return;
    setConfirmReopenDialog((prev) => ({ ...prev, loading: true }));
    try {
      const res = await thesisApi.unmarkStudentFail(thesis._id, {
        studentIndex: confirmReopenDialog.studentIndex,
      });
      if (res.success) {
        showToast(
          `Đã bỏ đánh rớt cho sinh viên ${confirmReopenDialog.studentName}. Giảng viên có thể nhập điểm mới và lưu lại.`,
          'success'
        );
        if (confirmReopenDialog.studentIndex === 1) {
          setStudent1Score('');
        } else {
          setStudent2Score('');
        }
        setError('');
        setConfirmReopenDialog({ isOpen: false, studentIndex: null, studentName: '', loading: false });
        fetchThesisData();
      }
    } catch (err) {
      showToast(err.message || 'Bỏ đánh rớt thất bại', 'error');
      setConfirmReopenDialog((prev) => ({ ...prev, loading: false }));
    }
  };

  // Progress Reports & Code State
  const [progressData, setProgressData] = useState(null);
  const [loadingProgress, setLoadingProgress] = useState(false);

  // Student Submitted Documents State (Thesis Document Module)
  const [documents, setDocuments] = useState([]);
  const [loadingDocuments, setLoadingDocuments] = useState(false);

  // Criteria & Grading Period State
  const [criteriaList, setCriteriaList] = useState([]);
  const [checkedCriteriaIds, setCheckedCriteriaIds] = useState([]);
  const [loadingCriteria, setLoadingCriteria] = useState(false);
  const [gradingPeriodInfo, setGradingPeriodInfo] = useState({
    hasPeriods: false,
    isActive: true,
    statusText: '',
    period: null,
  });

  const input1Ref = useRef(null);
  const input2Ref = useRef(null);
  const commentRef = useRef(null);

  // Fetch all thesis details
  const fetchThesisData = async () => {
    setLoading(true);
    try {
      const res = await thesisApi.getById(id);
      if (res.success && res.data) {
        const t = res.data;
        setThesis(t);
        const isSup = matchesLecturerRef(t?.supervisorId);
        const isRev1 =
          matchesLecturerRef(t?.reviewer1Id) ||
          (Array.isArray(t?.reviewers) &&
            t.reviewers.some(
              (r) => matchesLecturerRef(r.lecturerId) && r.isPrivateReviewer,
            ));
        const isRev2 =
          matchesLecturerRef(t?.reviewer2Id) ||
          (Array.isArray(t?.reviewers) &&
            t.reviewers.some(
              (r) => matchesLecturerRef(r.lecturerId) && r.isCouncilReviewer,
            ));
        let resolvedRole = activeRoleTab;
        if (user?.role !== 'TBM' && activeRoleTab === 'SUPERVISOR' && !isSup) {
          if (isRev1) {
            resolvedRole = 'REVIEWER1';
            setActiveRoleTab('REVIEWER1');
          } else if (isRev2) {
            resolvedRole = 'REVIEWER2';
            setActiveRoleTab('REVIEWER2');
          }
        }
        loadRoleData(t, resolvedRole);

        const termId = t.academicTermId?._id || t.academicTermId || '';

        // Fetch criteria and periods
        const [critRes, periodRes] = await Promise.all([
          thesisApi.getCriteria({ academicTermId: termId }),
          thesisApi.getGradingPeriods({ academicTermId: termId }),
        ]);

        if (critRes.success) {
          const fetchedCriteria = critRes.data || [];
          setCriteriaList(fetchedCriteria);

          if (Array.isArray(t.criteriaEvaluations) && t.criteriaEvaluations.length > 0) {
            const passedIds = t.criteriaEvaluations
              .filter((ce) => ce.isPassed)
              .map((ce) => (ce.criteriaId?._id || ce.criteriaId)?.toString());
            setCheckedCriteriaIds(passedIds);
          } else if (t.isCriteriaPassed) {
            setCheckedCriteriaIds(fetchedCriteria.map((c) => c._id.toString()));
          } else {
            setCheckedCriteriaIds([]);
          }
        }

        if (periodRes.success) {
          const periods = periodRes.data || [];
          if (periods.length === 0) {
            setGradingPeriodInfo({
              hasPeriods: false,
              isActive: false,
              statusText: 'Chưa mở đợt nhập điểm KLTN. Chưa thể chấm điểm.',
              period: null,
            });
          } else {
            const active = periods.find((p) => p.computedStatus === 'ACTIVE');
            const upcoming = periods.find((p) => p.computedStatus === 'UPCOMING');
            const expired = periods.filter((p) => p.computedStatus === 'EXPIRED');

            if (active) {
              setGradingPeriodInfo({
                hasPeriods: true,
                isActive: true,
                statusText: '',
                period: active,
              });
            } else if (upcoming) {
              setGradingPeriodInfo({
                hasPeriods: true,
                isActive: false,
                statusText: 'Đợt nhập điểm KLTN chưa mở. Chưa thể chấm điểm.',
                period: upcoming,
              });
            } else if (expired.length > 0) {
              setGradingPeriodInfo({
                hasPeriods: true,
                isActive: false,
                statusText: 'Đợt nhập điểm KLTN đã đóng. Không thể chấm điểm.',
                period: expired[0],
              });
            } else {
              setGradingPeriodInfo({
                hasPeriods: false,
                isActive: false,
                statusText: 'Chưa mở đợt nhập điểm KLTN. Chưa thể chấm điểm.',
                period: null,
              });
            }
          }
        }
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải thông tin chi tiết đề tài', 'error');
    } finally {
      setLoading(false);
    }
  };

  const fetchProgressData = async () => {
    if (!id) return;
    setLoadingProgress(true);
    try {
      const res = await thesisProgressApi.getByThesisId(id);
      if (res.success) {
        setProgressData(res.data);
      }
    } catch (err) {
      console.warn('Cannot load thesis progress:', err.message);
    } finally {
      setLoadingProgress(false);
    }
  };

  const fetchDocumentsData = async () => {
    if (!id) return;
    setLoadingDocuments(true);
    try {
      const res = await thesisDocumentApi.getLecturerSubmissions({ thesisId: id });
      if (res?.success) {
        setDocuments(res.data || []);
      }
    } catch (err) {
      console.warn('Cannot load thesis student documents:', err.message);
    } finally {
      setLoadingDocuments(false);
    }
  };

  useEffect(() => {
    fetchThesisData();
    fetchProgressData();
    fetchDocumentsData();
  }, [id]);

  const isCompleted = thesis?.status === 'COMPLETED';
  const isRejected = thesis?.status === 'REJECTED' && !thesis?.scores?.isStudent1Failed && !thesis?.scores?.isStudent2Failed && (thesis?.scores?.finalScore === null || thesis?.scores?.finalScore === undefined);
  const isTwoStudents = thesis?.studentCount === 2 && thesis?.secondStudentId;

  // Determine current lecturer's role on this thesis
  const currentUserIds = [
    user?._id,
    user?.id,
    user?.userId,
    user?.lecturerId,
    user?.lecturer?._id,
  ]
    .filter(Boolean)
    .map((v) => v.toString());

  const matchesLecturerRef = (lecRef) => {
    if (!lecRef || currentUserIds.length === 0) return false;
    const candidateIds = [
      lecRef?._id,
      lecRef?.id,
      lecRef?.userId?._id,
      lecRef?.userId?.id,
      typeof lecRef?.userId === 'string' ? lecRef.userId : null,
      typeof lecRef === 'string' ? lecRef : null,
    ]
      .filter(Boolean)
      .map((v) => v.toString());
    return candidateIds.some((cid) => currentUserIds.includes(cid));
  };

  const isSupervisor = matchesLecturerRef(thesis?.supervisorId);

  const isReviewer1 =
    matchesLecturerRef(thesis?.reviewer1Id) ||
    (Array.isArray(thesis?.reviewers) &&
      thesis.reviewers.some(
        (r) => matchesLecturerRef(r.lecturerId) && r.isPrivateReviewer,
      ));

  const isReviewer2 =
    matchesLecturerRef(thesis?.reviewer2Id) ||
    (Array.isArray(thesis?.reviewers) &&
      thesis.reviewers.some(
        (r) => matchesLecturerRef(r.lecturerId) && r.isCouncilReviewer,
      ));

  const isCouncil = Boolean(
    Array.isArray(thesis?.councilId?.lecturers) &&
      thesis.councilId.lecturers.some((m) => matchesLecturerRef(m.lecturerId || m)),
  );

  const isBothReviewers = isReviewer1 && isReviewer2;

  const getStudentFailedStages = (t, studentIndex) => {
    const sc = t?.scores || {};
    const isSv2 = studentIndex === 2;
    const isFailed = Boolean(isSv2 ? sc.isStudent2Failed : sc.isStudent1Failed);
    if (!isFailed) return [];
    const rawStages = isSv2 ? sc.student2FailedStages : sc.student1FailedStages;
    const singleStage = isSv2 ? sc.student2FailedStage : sc.student1FailedStage;
    const list =
      Array.isArray(rawStages) && rawStages.length > 0
        ? rawStages
        : singleStage
          ? [singleStage]
          : [];
    return list.map((st) => String(st || '').toUpperCase().trim());
  };

  const loadRoleData = (t, role) => {
    const isTwo = t?.studentCount === 2 && t?.secondStudentId;
    const sv1Stages = getStudentFailedStages(t, 1);
    const sv2Stages = getStudentFailedStages(t, 2);
    const isSv1FailedAtSup = sv1Stages.includes('SUPERVISOR');
    const isSv2FailedAtSup = sv2Stages.includes('SUPERVISOR');
    const isSv1FailedAtRev1 = sv1Stages.includes('REVIEWER_1') || sv1Stages.includes('REVIEWER1');
    const isSv2FailedAtRev1 = sv2Stages.includes('REVIEWER_1') || sv2Stages.includes('REVIEWER1');
    const isSv1FailedAtRev2 = sv1Stages.includes('REVIEWER_2') || sv1Stages.includes('REVIEWER2');
    const isSv2FailedAtRev2 = sv2Stages.includes('REVIEWER_2') || sv2Stages.includes('REVIEWER2');

    if (role === 'SUPERVISOR') {
      const s1 = t?.scores?.student1SupervisorScore ?? (!isTwo ? t?.scores?.supervisorScore : null);
      const s2 = t?.scores?.student2SupervisorScore;
      setStudent1Score(isSv1FailedAtSup ? '0' : (s1 != null ? String(s1) : ''));
      setStudent2Score(isSv2FailedAtSup ? '0' : (s2 != null ? String(s2) : ''));
      setComment(t?.supervisorComment || '');
    } else if (role === 'REVIEWER1') {
      const s1 = t?.scores?.student1Reviewer1Score ?? (!isTwo ? t?.scores?.reviewer1Score : null);
      const s2 = t?.scores?.student2Reviewer1Score;
      setStudent1Score(isSv1FailedAtRev1 ? '0' : isSv1FailedAtSup ? '' : (s1 != null ? String(s1) : ''));
      setStudent2Score(isSv2FailedAtRev1 ? '0' : isSv2FailedAtSup ? '' : (s2 != null ? String(s2) : ''));
      setComment(t?.reviewer1Comment || '');
    } else if (role === 'REVIEWER2') {
      const s1 = t?.scores?.student1Reviewer2Score ?? (!isTwo ? t?.scores?.reviewer2Score : null);
      const s2 = t?.scores?.student2Reviewer2Score;
      setStudent1Score(isSv1FailedAtRev2 ? '0' : isSv1FailedAtSup ? '' : (s1 != null ? String(s1) : ''));
      setStudent2Score(isSv2FailedAtRev2 ? '0' : isSv2FailedAtSup ? '' : (s2 != null ? String(s2) : ''));
      setComment(t?.reviewer2Comment || '');
    }
  };

  const handleRoleTabChange = (role) => {
    setActiveRoleTab(role);
    setError('');
    loadRoleData(thesis, role);
  };

  const isRoleScoreLocked =
    (activeRoleTab === 'SUPERVISOR' && thesis?.scores?.isSupervisorScoreLocked) ||
    (activeRoleTab === 'REVIEWER1' && thesis?.scores?.isReviewer1ScoreLocked) ||
    (activeRoleTab === 'REVIEWER2' && thesis?.scores?.isReviewer2ScoreLocked);

  // Stage-based locking
  const isPBKAssigned = Boolean(
    thesis?.reviewer1Id ||
    thesis?.reviewer2Id ||
    (Array.isArray(thesis?.reviewers) && thesis.reviewers.length > 0) ||
    thesis?.status === 'ASSIGNED_REVIEWERS' ||
    thesis?.status === 'DEFENSE' ||
    thesis?.status === 'COMPLETED'
  );

  const isAssignedRev1 = Boolean(
    thesis?.reviewer1Id ||
    (Array.isArray(thesis?.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
  );
  const isAssignedRev2 = Boolean(
    thesis?.reviewer2Id ||
    (Array.isArray(thesis?.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
  );

  const hasSupervisorGraded = Boolean(
    thesis?.scores?.supervisorScore != null || thesis?.scores?.student1SupervisorScore != null
  );

  const hasReviewer1Graded = Boolean(
    thesis?.scores?.reviewer1Score != null || thesis?.scores?.student1Reviewer1Score != null
  );
  const hasReviewer2Graded = Boolean(
    thesis?.scores?.reviewer2Score != null || thesis?.scores?.student1Reviewer2Score != null
  );
  const hasReviewersGraded =
    (isAssignedRev1 ? hasReviewer1Graded : true) &&
    (isAssignedRev2 ? hasReviewer2Graded : true) &&
    (hasReviewer1Graded || hasReviewer2Graded || thesis?.scores?.reviewerScore != null);

  const isPastTerm = thesis?.academicTermId?.status === 'CLOSED';

  const hasCouncilAssigned = Boolean(
    (thesis?.councilId &&
      (typeof thesis.councilId === 'object'
        ? thesis.councilId._id || thesis.councilId.id
        : String(thesis.councilId).trim())) ||
      thesis?.status === 'DEFENSE'
  );
  const assignedCouncilLabel =
    thesis?.councilId && typeof thesis.councilId === 'object' && thesis.councilId.name
      ? `${thesis.councilId.name}${thesis.councilId.room ? ` - Phòng ${thesis.councilId.room}` : ''}`
      : '';

  const isSupervisorLockedByPBK =
    activeRoleTab === 'SUPERVISOR' && isPBKAssigned;

  const isReviewerLockedByCouncil =
    (activeRoleTab === 'REVIEWER1' || activeRoleTab === 'REVIEWER2') &&
    hasCouncilAssigned;

  const isReviewerLockedBySupervisor =
    (activeRoleTab === 'REVIEWER1' || activeRoleTab === 'REVIEWER2') &&
    !hasSupervisorGraded;

  const isCouncilLockedByReviewers =
    activeRoleTab === 'COUNCIL' && !hasReviewersGraded;

  const isStageLocked =
    isPastTerm ||
    isSupervisorLockedByPBK ||
    isReviewerLockedByCouncil ||
    isReviewerLockedBySupervisor ||
    isCouncilLockedByReviewers;

  // Criteria validation
  const requiredCriteria = criteriaList.filter((c) => c.isRequired !== false);
  const allRequiredChecked =
    requiredCriteria.length === 0 ||
    requiredCriteria.every((rc) => checkedCriteriaIds.includes(rc._id.toString()));

  const isPeriodClosed = !gradingPeriodInfo.isActive;

  const isCriteriaIncompleteForSupervisor =
    activeRoleTab === 'SUPERVISOR' && !allRequiredChecked;

  const isFormLocked =
    isPastTerm ||
    isCompleted ||
    isRejected ||
    isRoleScoreLocked ||
    isPeriodClosed ||
    isStageLocked ||
    isCriteriaIncompleteForSupervisor;

  // Eligibility for topic-scoped fail-marking (assigned graders only) and global unmark-fail (TBM ONLY)
  const isStudentFinalPublished = (studentIndex) => {
    const studentKey = studentIndex === 2 ? 'student2' : 'student1';
    return Boolean(
      thesis?.publishedScores?.finalScore ||
        thesis?.studentScoreStatus?.[studentKey]?.status === 'PUBLISHED'
    );
  };

  const isStudentResultPublished = (studentIndex) => {
    const isStagePublished =
      (activeRoleTab === 'SUPERVISOR' && Boolean(thesis?.publishedScores?.supervisorScore)) ||
      (activeRoleTab === 'REVIEWER1' && (Boolean(thesis?.publishedScores?.reviewer1Score) || Boolean(thesis?.publishedScores?.reviewerScore))) ||
      (activeRoleTab === 'REVIEWER2' && (Boolean(thesis?.publishedScores?.reviewer2Score) || Boolean(thesis?.publishedScores?.reviewerScore))) ||
      (activeRoleTab === 'COUNCIL' && Boolean(thesis?.publishedScores?.councilScore));
    return isStudentFinalPublished(studentIndex) || isStagePublished;
  };

  const isAllowedGraderRole = ['LECTURER', 'TBM'].includes(user?.role);

  const isAssignedForActiveRole =
    (activeRoleTab === 'SUPERVISOR' && isSupervisor && !isSupervisorLockedByPBK) ||
    (activeRoleTab === 'REVIEWER1' && isReviewer1 && !isReviewerLockedBySupervisor && !isReviewerLockedByCouncil) ||
    (activeRoleTab === 'REVIEWER2' && isReviewer2 && !isReviewerLockedBySupervisor && !isReviewerLockedByCouncil) ||
    (activeRoleTab === 'COUNCIL' && isCouncil && !isCouncilLockedByReviewers);

  const canMarkStudentFail = (studentIndex) => {
    const isFailed =
      studentIndex === 2
        ? Boolean(thesis?.scores?.isStudent2Failed)
        : Boolean(thesis?.scores?.isStudent1Failed);
    return (
      isAllowedGraderRole &&
      isAssignedForActiveRole &&
      !isPastTerm &&
      !isCompleted &&
      !isRejected &&
      !isRoleScoreLocked &&
      !isPeriodClosed &&
      !isFailed &&
      !isStudentResultPublished(studentIndex)
    );
  };

  const canReopenStudentEvaluation = (studentIndex) => {
    // CHỈ Trưởng Bộ Môn (TBM) mới có quyền "Bỏ đánh rớt" trên tất cả đề tài
    if (user?.role !== 'TBM') return false;
    const isFailed =
      studentIndex === 2
        ? Boolean(thesis?.scores?.isStudent2Failed)
        : Boolean(thesis?.scores?.isStudent1Failed);
    if (!isFailed || isPastTerm || isCompleted || isRejected || isStudentFinalPublished(studentIndex)) {
      return false;
    }
    return true;
  };

  // Toggle criteria checkbox
  const handleToggleCriteria = (criteriaId) => {
    if (isPastTerm || isCompleted || isRejected || isSupervisorLockedByPBK) {
      return;
    }
    const idStr = criteriaId.toString();
    setCheckedCriteriaIds((prev) =>
      prev.includes(idStr) ? prev.filter((i) => i !== idStr) : [...prev, idStr],
    );
  };

  // Check all criteria
  const handleCheckAllCriteria = () => {
    if (isPastTerm || isCompleted || isRejected || isSupervisorLockedByPBK) {
      return;
    }
    setCheckedCriteriaIds(criteriaList.map((c) => c._id.toString()));
  };

  // Uncheck all criteria
  const handleUncheckAllCriteria = () => {
    if (isPastTerm || isCompleted || isRejected || isSupervisorLockedByPBK) {
      return;
    }
    setCheckedCriteriaIds([]);
  };

  // Save criteria evaluations
  const handleSaveCriteriaOnly = async () => {
    if (isPastTerm) {
      showToast('Học kỳ đã kết thúc. Không thể chỉnh sửa đánh giá điều kiện.', 'warning');
      return;
    }
    if (!thesis?._id || isCompleted || isRejected || isSupervisorLockedByPBK) return;
    setSavingCriteriaOnly(true);
    try {
      const res = await thesisApi.evaluateCriteria(thesis._id, {
        checkedCriteriaIds,
      });
      if (res.success) {
        showToast('Đã lưu đánh giá điều kiện thực hiện KLTN thành công!', 'success');
        fetchThesisData();
      }
    } catch (err) {
      showToast(err.message || 'Lưu đánh giá điều kiện thất bại', 'error');
    } finally {
      setSavingCriteriaOnly(false);
    }
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (isPastTerm) {
      showToast('Học kỳ này đã kết thúc. Bạn đang ở chế độ xem lại lịch sử, không thể chỉnh sửa hoặc chấm điểm.', 'warning');
      return;
    }
    if (isCompleted || isRejected) return;

    setError('');

    if (isSupervisorLockedByPBK) {
      const msg = 'Đề tài đã được phân công phản biện khóa luận (PBK). Giảng viên hướng dẫn không thể chỉnh sửa điểm.';
      setError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (isReviewerLockedByCouncil) {
      const msg = assignedCouncilLabel
        ? `Đề tài đã được phân công phòng hội đồng (${assignedCouncilLabel}). Điểm phản biện đã bị khóa, không thể chấm hoặc chỉnh sửa.`
        : 'Đề tài đã được phân công phòng hội đồng bảo vệ. Điểm phản biện đã bị khóa, không thể chấm hoặc chỉnh sửa.';
      setError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (isReviewerLockedBySupervisor) {
      const msg = 'Giảng viên hướng dẫn chưa hoàn thành chấm điểm. Chưa thể chấm điểm phản biện.';
      setError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (isCouncilLockedByReviewers) {
      const msg = 'Chưa thể chấm điểm hội đồng do các giảng viên phản biện chưa hoàn tất chấm điểm.';
      setError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (activeRoleTab === 'SUPERVISOR') {
      if (isPeriodClosed) {
        const msg = gradingPeriodInfo.statusText || 'Đã hết thời gian nhập điểm.';
        setError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (!allRequiredChecked) {
        const msg = 'Chưa đạt đủ tiêu chí điều kiện KLTN. Vui lòng kiểm tra và hoàn thành tiêu chí ở tab "2. Điều Kiện KLTN".';
        setError(msg);
        showToast(msg, 'warning');
        return;
      }
    }

    const isSv1Failed = Boolean(thesis?.scores?.isStudent1Failed);
    const isSv2Failed = Boolean(thesis?.scores?.isStudent2Failed);

    let num1 = null;
    if (isSv1Failed) {
      num1 = 0;
    } else {
      if (student1Score === '') {
        const msg = 'Vui lòng nhập điểm số đánh giá cho Sinh viên 1';
        setError(msg);
        showToast(msg, 'warning');
        return;
      }
      num1 = Number(student1Score);
      if (isNaN(num1) || num1 < 0 || num1 > 10) {
        const msg = 'Điểm số Sinh viên 1 phải từ 0 đến 10';
        setError(msg);
        showToast(msg, 'warning');
        return;
      }
    }

    let num2 = null;
    if (isTwoStudents) {
      if (isSv2Failed) {
        num2 = 0;
      } else {
        if (student2Score === '') {
          const msg = 'Vui lòng nhập điểm số đánh giá cho Sinh viên 2';
          setError(msg);
          showToast(msg, 'warning');
          return;
        }
        num2 = Number(student2Score);
        if (isNaN(num2) || num2 < 0 || num2 > 10) {
          const msg = 'Điểm số Sinh viên 2 phải từ 0 đến 10';
          setError(msg);
          showToast(msg, 'warning');
          return;
        }
      }
    }

    let avg = 0;
    if (isTwoStudents) {
      if (isSv1Failed && !isSv2Failed) {
        avg = num2;
      } else if (isSv2Failed && !isSv1Failed) {
        avg = num1;
      } else if (isSv1Failed && isSv2Failed) {
        avg = 0;
      } else {
        avg = num1 !== null && num2 !== null ? Number(((num1 + num2) / 2).toFixed(2)) : (num1 ?? num2 ?? 0);
      }
    } else {
      avg = isSv1Failed ? 0 : num1;
    }

    setSubmitting(true);
    try {
      const res = await thesisApi.gradeThesis(thesis._id, {
        score: avg,
        student1Score: num1,
        student2Score: num2,
        comment: comment.trim() || null,
        roleType: activeRoleTab,
        checkedCriteriaIds,
      });

      if (res.success) {
        showToast('Chấm điểm và lưu kết quả đánh giá KLTN thành công!', 'success');
        fetchThesisData();
      }
    } catch (err) {
      const msg = err.message || 'Lưu điểm đánh giá thất bại';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const formatFileSize = (bytes) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const formatDateTime = (d) => {
    if (!d) return '—';
    const date = new Date(d);
    return `${date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ${date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  };

  const getDocFileIcon = (fileName) => {
    if (!fileName) return <FileText className="w-5 h-5 text-slate-500" />;
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (ext === 'pdf') {
      return <FileText className="w-5 h-5 text-rose-600" />;
    }
    if (['doc', 'docx'].includes(ext)) {
      return <FileText className="w-5 h-5 text-blue-600" />;
    }
    if (['xls', 'xlsx'].includes(ext)) {
      return <FileSpreadsheet className="w-5 h-5 text-emerald-600" />;
    }
    if (['ppt', 'pptx'].includes(ext)) {
      return <FileCode className="w-5 h-5 text-amber-600" />;
    }
    if (['zip', 'rar', '7z'].includes(ext)) {
      return <FileArchive className="w-5 h-5 text-purple-600" />;
    }
    return <FileText className="w-5 h-5 text-slate-500" />;
  };

  const handleDownloadDoc = async (e, doc) => {
    e.stopPropagation();
    try {
      await downloadSecuredFile(doc.fileUrl, doc.fileName || 'tai-lieu-khoa-luan');
    } catch (err) {
      showToast(err.message || 'Không thể tải tệp tài liệu', 'error');
    }
  };

  const handlePreviewDoc = async (doc) => {
    try {
      await openSecuredFile(doc.fileUrl, doc.fileName);
    } catch (err) {
      showToast(err.message || 'Không thể mở tệp tài liệu', 'error');
    }
  };

  let roleTitle = 'Giảng viên đánh giá';
  let roleWeight = '30%';
  if (activeRoleTab === 'SUPERVISOR') {
    roleTitle = 'Đánh giá của Giảng viên Hướng dẫn (GVHD)';
    roleWeight = '50%';
  } else if (activeRoleTab === 'REVIEWER1') {
    roleTitle = 'Đánh giá của Giảng viên Phản biện Kín';
    roleWeight = '30%';
  } else if (activeRoleTab === 'REVIEWER2' || activeRoleTab === 'COUNCIL') {
    roleTitle = 'Đánh giá của Giảng viên Phản biện Hội đồng';
    roleWeight = '20%';
  }

  const progressList = progressData?.progressList || [];
  const stats = progressData?.stats || { total: 0, approved: 0, avgPercentage: 0 };

  if (loading) {
    return (
      <div className="space-y-6">
        <LoadingSkeleton count={3} />
      </div>
    );
  }

  if (!thesis) {
    return (
      <div className="p-8 bg-white rounded-3xl border border-slate-200 text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-rose-500 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Không tìm thấy đề tài khóa luận</h2>
        <p className="text-xs text-slate-500">Đề tài không tồn tại hoặc bạn không có quyền truy cập.</p>
        <Link
          to="/lecturer/theses"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#123891] text-white text-xs font-bold rounded-xl shadow-xs hover:bg-[#102d7d] transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại danh sách đề tài</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Breadcrumb & Navigation */}
      <div className="flex items-center justify-between gap-4">
        <Link
          to="/lecturer/theses"
          className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-[#123891] transition group"
        >
          <div className="p-2 rounded-xl bg-white border border-slate-200 group-hover:border-blue-300 group-hover:bg-blue-50/50 transition">
            <ArrowLeft className="w-4 h-4 text-slate-600 group-hover:text-[#123891]" />
          </div>
          <span>Quay lại danh sách đề tài KLTN</span>
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              fetchThesisData();
              fetchProgressData();
            }}
            className="p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition cursor-pointer shadow-2xs"
            title="Làm mới dữ liệu"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Hero Card */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#0d2a75] to-[#123891] text-white flex items-center justify-center font-bold text-xl shadow-md shadow-blue-200 shrink-0 mt-1">
              <BookOpen className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={thesis.status} size="sm" />
                <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold border border-slate-200">
                  {isTwoStudents ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                </span>
                {allRequiredChecked ? (
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Đã đạt điều kiện
                  </span>
                ) : (
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                    Chưa đạt điều kiện
                  </span>
                )}
              </div>

              <h1 className="text-lg md:text-xl font-bold text-slate-900 leading-snug">
                {thesis.thesisTitle}
              </h1>

              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 pt-1">
                <span className="font-semibold text-[#123891]">
                  SV1: {thesis.studentId?.userId?.fullName} ({thesis.studentId?.studentCode})
                </span>
                {isTwoStudents && (
                  <>
                    <span>•</span>
                    <span className="font-semibold text-[#123891]">
                      SV2: {thesis.secondStudentId?.userId?.fullName} ({thesis.secondStudentId?.studentCode})
                    </span>
                  </>
                )}
                {thesis.academicTermId?.name && (
                  <>
                    <span>•</span>
                    <span className="text-slate-500 font-mono">Học kỳ: {thesis.academicTermId.name}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Quick Score Overview Banner */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center gap-4 shrink-0">
            <div className="text-right">
              <div className="text-[10.5px] font-bold text-slate-400 uppercase">Điểm tổng kết KLTN</div>
              <div className="font-mono font-extrabold text-lg text-emerald-700 mt-0.5">
                {thesis.scores?.finalScore != null ? `${thesis.scores.finalScore} / 10` : '— / 10'}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
              <Award className="w-5 h-5" />
            </div>
          </div>
        </div>
      </div>

      {/* Lock Notice if CLOSED, COMPLETED, REJECTED, or Locked */}
      {isPastTerm ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <AlertCircle className="w-5 h-5 shrink-0 text-amber-600" />
          <div className="flex-1">
            <div className="font-bold text-sm">Học kỳ đã kết thúc (Lịch sử - {thesis.academicTermId?.name || 'CLOSED'})</div>
            <p className="text-xs text-amber-800 mt-0.5">
              Bạn đang ở chế độ <strong>Chỉ xem (Read-Only)</strong> để xem lại kết quả và đánh giá của học kỳ trước. Toàn bộ tính năng chỉnh sửa tiêu chí và nhập điểm đã được khóa.
            </p>
          </div>
          <span className="px-2.5 py-1 bg-amber-200/80 text-amber-900 rounded-xl font-bold text-[10px] uppercase tracking-wider shrink-0 border border-amber-300">
            Chỉ xem (Read-Only)
          </span>
        </div>
      ) : isCompleted ? (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-emerald-600" />
          <div>
            <div className="font-bold text-sm">Đánh giá đã hoàn thành</div>
            <p className="text-xs text-emerald-700 mt-0.5">
              Đề tài khóa luận này đã hoàn tất nghiệm thu và khóa đánh giá. Không được phép chỉnh sửa điểm và nhận xét.
            </p>
          </div>
        </div>
      ) : isRoleScoreLocked ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold text-sm">Điểm của vai trò này đang bị khóa</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Vui lòng mở khóa trên danh sách đề tài nếu bạn cần chỉnh sửa điểm hoặc nhận xét.
            </p>
          </div>
        </div>
      ) : isSupervisorLockedByPBK ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold text-sm">Giai đoạn đánh giá của GVHD đã kết thúc</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Đề tài đã được Trưởng bộ môn phân công phản biện khóa luận (PBK). Giảng viên hướng dẫn không thể chỉnh sửa điểm hay tiêu chí.
            </p>
          </div>
        </div>
      ) : isReviewerLockedByCouncil ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" aria-hidden="true" />
          <div>
            <div className="font-bold text-sm">Điểm phản biện đã bị khóa do đề tài đã có phòng hội đồng</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Đề tài đã được phân công phòng hội đồng bảo vệ{assignedCouncilLabel ? ` (${assignedCouncilLabel})` : ''}. Giảng viên phản biện không thể chấm hoặc chỉnh sửa điểm.
            </p>
          </div>
        </div>
      ) : isReviewerLockedBySupervisor ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold text-sm">Chưa đến lượt chấm điểm phản biện</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Giảng viên hướng dẫn chưa hoàn thành chấm điểm cho đề tài này. Giảng viên phản biện chỉ có thể chấm điểm sau khi GVHD đã chấm.
            </p>
          </div>
        </div>
      ) : isCouncilLockedByReviewers ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-3 shadow-2xs">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold text-sm">Chưa đến lượt chấm điểm Hội đồng</div>
            <p className="text-xs text-amber-700 mt-0.5">
              Cả 2 giảng viên phản biện chưa hoàn tất chấm điểm. Hội đồng chỉ có thể chấm điểm sau khi các phản biện đã hoàn tất.
            </p>
          </div>
        </div>
      ) : null}

      {/* 4 Main Nav Tabs */}
      <div className="flex items-center gap-2 p-1.5 bg-slate-100 rounded-2xl border border-slate-200 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setActiveTabSection('REPORTS')}
          className={`shrink-0 sm:shrink sm:flex-1 whitespace-nowrap py-3 px-3.5 sm:px-4 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer ${activeTabSection === 'REPORTS'
              ? 'bg-white text-[#102d7d] shadow-sm border border-blue-200'
              : 'text-slate-600 hover:text-slate-900'
            }`}
        >
          <FileText className="w-4 h-4" />
          <span>1. Báo Cáo & Code SV</span>
          {documents.length > 0 && (
            <span className="px-2 py-0.5 bg-blue-100 text-[#0d2a75] rounded-full text-[10.5px] font-mono">
              {documents.length} file
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTabSection('CRITERIA')}
          className={`shrink-0 sm:shrink sm:flex-1 whitespace-nowrap py-3 px-3.5 sm:px-4 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer ${activeTabSection === 'CRITERIA'
              ? 'bg-white text-emerald-700 shadow-sm border border-emerald-200'
              : 'text-slate-600 hover:text-slate-900'
            }`}
        >
          <CheckSquare className="w-4 h-4" />
          <span>2. Điều Kiện KLTN</span>
          {allRequiredChecked ? (
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          ) : (
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTabSection('GRADE')}
          className={`shrink-0 sm:shrink sm:flex-1 whitespace-nowrap py-3 px-3.5 sm:px-4 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer ${activeTabSection === 'GRADE'
              ? 'bg-white text-[#102d7d] shadow-sm border border-blue-200'
              : 'text-slate-600 hover:text-slate-900'
            }`}
        >
          <Award className="w-4 h-4" />
          <span>3. Nhập Điểm & Đánh Giá</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTabSection('INFO')}
          className={`shrink-0 sm:shrink sm:flex-1 whitespace-nowrap py-3 px-3.5 sm:px-4 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer ${activeTabSection === 'INFO'
              ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
            }`}
        >
          <Users className="w-4 h-4" />
          <span>4. Thông Tin Đề Tài & Nhóm SV</span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* TAB 1: BÁO CÁO & CODE CỦA SINH VIÊN */}
      {/* ========================================================= */}
      {activeTabSection === 'REPORTS' && (
        <div className="space-y-6">
          {/* Tài Liệu Khóa Luận (Thesis Documents Module) */}
          <div className="p-5 bg-white rounded-3xl border border-slate-200 space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center font-bold">
                  <Paperclip className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <span>Tài Liệu Khóa Luận</span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-[#102d7d] border border-blue-100 font-mono">
                      {documents.length} file
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Sinh viên nộp tài liệu khóa luận tại cổng sinh viên sẽ tự động hiển thị tại đây.
                  </p>
                </div>
              </div>

              <Link
                to="/lecturer/theses/documents"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#123891] hover:text-[#0d2a75] hover:underline cursor-pointer shrink-0"
                title="Đến trang tài liệu khóa luận"
              >
                <span>Đến trang tài liệu khóa luận</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>

            {loadingDocuments ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-[#123891]" />
                <span>Đang tải danh sách tài liệu sinh viên nộp...</span>
              </div>
            ) : documents.length === 0 ? (
              <div className="p-6 bg-slate-50/60 border border-dashed border-slate-200 rounded-2xl text-center space-y-1">
                <Paperclip className="w-6 h-6 text-slate-300 mx-auto mb-1" />
                <p className="text-xs font-semibold text-slate-600">Chưa có file tài liệu nào được nộp</p>
                <p className="text-[11px] text-slate-400">
                  Sinh viên nộp tài liệu khóa luận tại cổng sinh viên sẽ tự động hiển thị tại đây.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {documents.map((doc, dIdx) => {
                  const studentName =
                    doc.studentId?.userId?.fullName || doc.uploadedBy?.fullName || 'Sinh viên';
                  const studentCode = doc.studentId?.studentCode;
                  return (
                    <div
                      key={doc._id || dIdx}
                      className="p-3.5 bg-slate-50/70 hover:bg-blue-50/40 rounded-2xl border border-slate-200/80 hover:border-blue-200 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-white border border-slate-200/70 flex items-center justify-center shrink-0 shadow-2xs group-hover:border-blue-300 transition">
                          {getDocFileIcon(doc.fileName)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div
                            onClick={() => handlePreviewDoc(doc)}
                            className="text-xs font-bold text-slate-900 hover:text-[#123891] truncate cursor-pointer transition"
                            title={doc.fileName}
                          >
                            {doc.fileName}
                          </div>
                          <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                            <span className="font-mono text-slate-500 font-semibold">{formatFileSize(doc.fileSize)}</span>
                            <span>•</span>
                            <span>{formatDateTime(doc.createdAt)}</span>
                            <span>•</span>
                            <span className="text-slate-600 font-medium">
                              Người nộp: <strong>{studentName}</strong> {studentCode ? `(${studentCode})` : ''}
                            </span>
                          </div>
                          {doc.description && (
                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1" title={doc.description}>
                              Ghi chú: "{doc.description}"
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={(e) => handleDownloadDoc(e, doc)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-2xs"
                          title="Tải về máy"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Tải về</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Action Nav */}
          <div className="p-4 bg-white rounded-2xl border border-slate-200 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              Đã kiểm tra xong báo cáo & sản phẩm của sinh viên?
            </span>
            <button
              type="button"
              onClick={() => setActiveTabSection('CRITERIA')}
              className="px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5 shadow-xs"
            >
              <span>Chuyển sang Đánh giá điều kiện</span>
              <span>→</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 2: ĐÁNH GIÁ ĐIỀU KIỆN THỰC HIỆN KLTN (TIÊU CHÍ) */}
      {/* ========================================================= */}
      {activeTabSection === 'CRITERIA' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <span>Tiêu chí đánh giá điều kiện thực hiện KLTN <span className="text-rose-500">*</span></span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sinh viên phải đạt <strong>TẤT CẢ</strong> các tiêu chí bắt buộc dưới đây (Demo sản phẩm, Nộp đủ code, Nộp đủ báo cáo...) thì GVHD mới được phép nhập điểm đánh giá.
                </p>
              </div>

              {!isCompleted && !isRejected && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCheckAllCriteria}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl border border-emerald-200 transition cursor-pointer shadow-2xs"
                    title="Đánh dấu đạt tất cả các tiêu chí"
                  >
                    <CheckSquare className="w-4 h-4" />
                    <span>Tick tất cả</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUncheckAllCriteria}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold rounded-xl border border-slate-200 transition cursor-pointer"
                    title="Bỏ chọn tất cả tiêu chí"
                  >
                    <X className="w-4 h-4" />
                    <span>Bỏ chọn tất cả</span>
                  </button>
                </div>
              )}
            </div>

            {loadingCriteria ? (
              <div className="py-8 text-center text-slate-400 text-xs">Đang tải danh sách tiêu chí...</div>
            ) : criteriaList.length === 0 ? (
              <div className="p-6 bg-slate-50 border border-dashed rounded-2xl text-slate-500 text-center text-xs">
                Chưa có tiêu chí đánh giá nào được kích hoạt trong hệ thống.
              </div>
            ) : (
              <div className="space-y-3">
                {criteriaList.map((crit) => {
                  const isChecked = checkedCriteriaIds.includes(crit._id.toString());
                  return (
                    <label
                      key={crit._id}
                      className={`flex items-start gap-3.5 p-4 rounded-2xl border-2 transition cursor-pointer select-none ${isChecked
                          ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950 shadow-2xs'
                          : 'bg-slate-50/50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleCriteria(crit._id)}
                        disabled={isCompleted || isRejected}
                        className="w-5 h-5 text-emerald-600 rounded-lg border-slate-300 focus:ring-emerald-500 mt-0.5 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm">{crit.name}</span>
                          {crit.isRequired !== false && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200">
                              Bắt buộc
                            </span>
                          )}
                        </div>
                        {crit.description && (
                          <div className="text-xs text-slate-500 mt-1">{crit.description}</div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Status & Save Button */}
            {allRequiredChecked ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>Đã đạt tất cả tiêu chí điều kiện ({checkedCriteriaIds.length}/{requiredCriteria.length}) - Đủ điều kiện nhập điểm!</span>
                </div>
                <button
                  type="button"
                  onClick={handleSaveCriteriaOnly}
                  disabled={savingCriteriaOnly}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition cursor-pointer shrink-0 shadow-xs"
                >
                  {savingCriteriaOnly ? 'Đang lưu...' : 'Lưu điều kiện'}
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 font-semibold">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                  <span>Chưa đủ điều kiện nhập điểm ({checkedCriteriaIds.length}/{requiredCriteria.length} tiêu chí đạt).</span>
                </div>
                <button
                  type="button"
                  onClick={handleSaveCriteriaOnly}
                  disabled={savingCriteriaOnly}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs transition cursor-pointer shrink-0"
                >
                  {savingCriteriaOnly ? 'Đang lưu...' : 'Lưu tạm'}
                </button>
              </div>
            )}
          </div>

          <div className="p-4 bg-white rounded-2xl border border-slate-200 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setActiveTabSection('REPORTS')}
              className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer text-xs"
            >
              ← Xem lại Báo cáo & Code
            </button>
            <button
              type="button"
              onClick={() => setActiveTabSection('GRADE')}
              className="px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5 shadow-xs"
            >
              <span>Chuyển sang Nhập Điểm</span>
              <span>→</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 3: NHẬP ĐIỂM & ĐÁNH GIÁ TỔNG KẾT */}
      {/* ========================================================= */}
      {activeTabSection === 'GRADE' && (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-5 shadow-2xs">
            {/* Role Switching Tabs (If lecturer has multiple roles on this thesis) */}
            {isBothReviewers && (
              <div className="p-1.5 bg-slate-100 rounded-2xl flex items-center gap-2 border border-slate-200">
                <button
                  type="button"
                  onClick={() => handleRoleTabChange('REVIEWER1')}
                  className={`flex-1 py-2.5 px-4 rounded-xl font-bold text-xs transition cursor-pointer ${activeRoleTab === 'REVIEWER1'
                      ? 'bg-white text-[#102d7d] shadow-2xs border border-blue-200'
                      : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  Phản biện kín (30%)
                </button>
                <button
                  type="button"
                  onClick={() => handleRoleTabChange('REVIEWER2')}
                  className={`flex-1 py-2.5 px-4 rounded-xl font-bold text-xs transition cursor-pointer ${activeRoleTab === 'REVIEWER2'
                      ? 'bg-white text-amber-700 shadow-2xs border border-amber-200'
                      : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  Phản biện Hội đồng (20%)
                </button>
              </div>
            )}

            {/* Current Role Banner & Grading Period Notice */}
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <Award className="w-5 h-5 text-[#123891]" />
                  <span className="font-bold text-slate-900 text-sm">{roleTitle}</span>
                </div>
                <span className="px-3 py-1 rounded-xl bg-blue-50 text-[#102d7d] font-mono font-bold text-xs border border-blue-100 shadow-2xs">
                  Trọng số: {roleWeight}
                </span>
              </div>

              {/* Grading Period Banner (chỉ hiển thị thông báo ngắn gọn khi đợt nhập điểm chưa mở hoặc đã đóng) */}
              {!gradingPeriodInfo.isActive && gradingPeriodInfo.statusText && (
                <div className="p-4 rounded-2xl text-xs flex items-center gap-3 border bg-amber-50 border-amber-200 text-amber-900">
                  <Clock className="w-5 h-5 shrink-0 text-amber-600" />
                  <div className="flex-1 font-medium text-xs">{gradingPeriodInfo.statusText}</div>
                </div>
              )}
            </div>

            {/* Warning if criteria not passed yet */}
            {activeRoleTab === 'SUPERVISOR' && !allRequiredChecked && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 font-medium">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                  <span>
                    Chưa đạt đủ tiêu chí điều kiện ({checkedCriteriaIds.length}/{requiredCriteria.length}). Ô nhập điểm đang bị khóa.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTabSection('CRITERIA')}
                  className="px-4 py-2 bg-rose-600 text-white font-bold rounded-xl text-xs hover:bg-rose-700 transition shrink-0 cursor-pointer shadow-xs"
                >
                  Tick tiêu chí ngay →
                </button>
              </div>
            )}

            {error && (
              <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs flex items-center gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Score Inputs (Student 1 and Student 2) */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Nhập Điểm Đánh Giá <span className="text-rose-500">*</span> (Thang điểm 10)
                </label>
                {!isFormLocked && (
                  <span className="text-xs text-slate-400 font-normal">
                    Nhấn <kbd className="px-2 py-0.5 bg-slate-200 rounded text-slate-700 font-mono font-bold">Enter</kbd> để chuyển ô
                  </span>
                )}
              </div>

              <div className={`grid ${isTwoStudents ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-4`}>
                {/* Student 1 Box */}
                {(() => {
                  const isSv1Failed = Boolean(thesis?.scores?.isStudent1Failed);
                  const isLocked1 = isFormLocked || isSv1Failed;
                  const canMarkFail1 = canMarkStudentFail(1);
                  const canReopen1 = canReopenStudentEvaluation(1);
                  return (
                    <div className={`p-4 rounded-2xl border-2 transition space-y-3 ${isSv1Failed ? 'bg-rose-50/50 border-rose-200' : 'bg-white border-slate-200 hover:border-blue-300'}`}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-[#123891] text-xs flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${isSv1Failed ? 'bg-rose-500' : 'bg-[#123891]'}`} />
                          SV 1: {thesis.studentId?.userId?.fullName}
                        </span>
                        <div className="flex items-center gap-2 flex-wrap justify-end">
                          <span className="text-xs font-mono text-slate-400">
                            {thesis.studentId?.studentCode}
                          </span>
                          {isSv1Failed ? (
                            <>
                              <span className="px-2 py-0.5 text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200 rounded-lg">
                                Đã đánh dấu rớt (0 điểm)
                              </span>
                              {canReopen1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestReopenStudent(1, thesis.studentId?.userId?.fullName || 'Sinh viên 1')}
                                  disabled={confirmReopenDialog.loading}
                                  className="px-2.5 py-1 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Bỏ đánh rớt cho sinh viên 1 (Chỉ TBM)"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Bỏ đánh rớt</span>
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {thesis?.scores?.isStudent1Reopened && (
                                <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200 rounded-lg">
                                  Đang mở đánh giá
                                </span>
                              )}
                              {canMarkFail1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestFailStudent(1, thesis.studentId?.userId?.fullName || 'Sinh viên 1')}
                                  disabled={confirmFailDialog.loading}
                                  className="px-2.5 py-1 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Đánh dấu rớt (0 điểm) cho sinh viên 1"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                                  <span>Đánh dấu rớt (0 điểm)</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <input
                          ref={input1Ref}
                          type="number"
                          step="0.1"
                          min="0"
                          max="10"
                          value={isSv1Failed ? 0 : student1Score}
                          onChange={(e) => {
                            if (!isLocked1) {
                              setStudent1Score(e.target.value);
                              setError('');
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (isTwoStudents && input2Ref.current) {
                                input2Ref.current.focus();
                                input2Ref.current.select();
                              } else {
                                commentRef.current?.focus();
                              }
                            }
                          }}
                          placeholder={isLocked1 ? (isSv1Failed ? '0' : '—') : '0.0'}
                          disabled={submitting || isLocked1}
                          readOnly={isLocked1}
                          className={`w-24 h-14 text-center border-2 rounded-2xl text-xl font-mono font-extrabold transition ${isLocked1
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-blue-50/40 border-blue-200 text-[#123891] focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#123891]'
                            }`}
                          required={!isSv1Failed}
                        />
                    <div className="text-xs text-slate-500">
                      Điểm số / 10
                      <span className="block text-[11px] text-slate-400 font-normal">
                        {isLocked1
                          ? isSv1Failed
                            ? 'Đã bị đánh dấu rớt (FAIL)'
                            : isReviewerLockedByCouncil
                              ? 'Khóa: Đề tài đã phân công phòng hội đồng'
                              : isCriteriaIncompleteForSupervisor
                                ? 'Khóa: Chưa đạt đủ tiêu chí'
                                : isPeriodClosed
                                  ? (gradingPeriodInfo.statusText || 'Khóa: Ngoài thời gian nhập điểm')
                                  : 'Không thể chỉnh sửa'
                          : isTwoStudents
                            ? 'Nhập điểm SV1 rồi ấn Enter qua SV2'
                            : 'Nhập điểm rồi ấn Enter'}
                      </span>
                    </div>
                  </div>
                </div>
                  );
                })()}

                {/* Student 2 Box (if applicable) */}
                {isTwoStudents && (() => {
                  const isSv2Failed = Boolean(thesis?.scores?.isStudent2Failed);
                  const isLocked2 = isFormLocked || isSv2Failed;
                  const canMarkFail2 = canMarkStudentFail(2);
                  const canReopen2 = canReopenStudentEvaluation(2);
                  return (
                    <div className={`p-4 rounded-2xl border-2 transition space-y-3 ${isSv2Failed ? 'bg-rose-50/50 border-rose-200' : 'bg-white border-slate-200 hover:border-blue-300'}`}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-[#123891] text-xs flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${isSv2Failed ? 'bg-rose-500' : 'bg-[#123891]'}`} />
                          SV 2: {thesis.secondStudentId?.userId?.fullName}
                        </span>
                        <div className="flex items-center gap-2 flex-wrap justify-end">
                          <span className="text-xs font-mono text-slate-400">
                            {thesis.secondStudentId?.studentCode}
                          </span>
                          {isSv2Failed ? (
                            <>
                              <span className="px-2 py-0.5 text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200 rounded-lg">
                                Đã đánh dấu rớt (0 điểm)
                              </span>
                              {canReopen2 && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestReopenStudent(2, thesis.secondStudentId?.userId?.fullName || 'Sinh viên 2')}
                                  disabled={confirmReopenDialog.loading}
                                  className="px-2.5 py-1 text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Bỏ đánh rớt cho sinh viên 2 (Chỉ TBM)"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Bỏ đánh rớt</span>
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {thesis?.scores?.isStudent2Reopened && (
                                <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200 rounded-lg">
                                  Đang mở đánh giá
                                </span>
                              )}
                              {canMarkFail2 && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestFailStudent(2, thesis.secondStudentId?.userId?.fullName || 'Sinh viên 2')}
                                  disabled={confirmFailDialog.loading}
                                  className="px-2.5 py-1 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Đánh dấu rớt (0 điểm) cho sinh viên 2"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                                  <span>Đánh dấu rớt (0 điểm)</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <input
                          ref={input2Ref}
                          type="number"
                          step="0.1"
                          min="0"
                          max="10"
                          value={isSv2Failed ? 0 : student2Score}
                          onChange={(e) => {
                            if (!isLocked2) {
                              setStudent2Score(e.target.value);
                              setError('');
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (commentRef.current) {
                                commentRef.current.focus();
                              } else {
                                handleSubmit(e);
                              }
                            }
                          }}
                          placeholder={isLocked2 ? (isSv2Failed ? '0' : '—') : '0.0'}
                          disabled={submitting || isLocked2}
                          readOnly={isLocked2}
                          className={`w-24 h-14 text-center border-2 rounded-2xl text-xl font-mono font-extrabold transition ${isLocked2
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-blue-50/40 border-blue-200 text-[#123891] focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-[#123891]'
                            }`}
                        />
                      <div className="text-xs text-slate-500">
                        Điểm số / 10
                        <span className="block text-[11px] text-slate-400 font-normal">
                          {isLocked2
                            ? isSv2Failed
                              ? 'Đã bị đánh dấu rớt (FAIL)'
                              : isReviewerLockedByCouncil
                                ? 'Khóa: Đề tài đã phân công phòng hội đồng'
                                : isCriteriaIncompleteForSupervisor
                                  ? 'Khóa: Chưa đạt đủ tiêu chí'
                                  : isPeriodClosed
                                    ? (gradingPeriodInfo.statusText || 'Khóa: Ngoài thời gian nhập điểm')
                                    : 'Không thể chỉnh sửa'
                            : 'Nhập điểm SV2 rồi ấn Enter để lưu'}
                        </span>
                      </div>
                    </div>
                  </div>
                  );
                })()}
              </div>
            </div>

            {/* Comment Input */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nhận xét & Đánh giá chi tiết <span className="text-slate-400 font-normal">{isFormLocked ? '' : '(Tùy chọn)'}</span>
              </label>
              <textarea
                ref={commentRef}
                rows={4}
                value={comment}
                onChange={(e) => {
                  if (!isFormLocked) setComment(e.target.value);
                }}
                placeholder={
                  isFormLocked
                    ? 'Chưa có nhận xét.'
                    : 'Nhập nhận xét về tính đúng đắn, phương pháp nghiên cứu, ưu điểm và hạn chế của đề tài...'
                }
                disabled={submitting || isFormLocked}
                readOnly={isFormLocked}
                className={`w-full p-4 border rounded-2xl text-xs transition resize-none ${isFormLocked
                    ? 'bg-slate-100 border-slate-200 text-slate-700 cursor-not-allowed'
                    : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891]'
                  }`}
              />
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-4 border-t border-slate-100">
              <Link
                to="/lecturer/theses"
                className="px-5 py-2.5 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-xs"
              >
                Quay lại danh sách
              </Link>
              {!isFormLocked && (
                <button
                  type="submit"
                  disabled={submitting || isFormLocked}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl shadow-xs transition disabled:opacity-50 cursor-pointer text-xs"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{submitting ? 'Đang lưu...' : 'Lưu'}</span>
                </button>
              )}
            </div>
          </div>
        </form>
      )}

      {/* ========================================================= */}
      {/* TAB 4: THÔNG TIN ĐỀ TÀI & NHÓM SINH VIÊN */}
      {/* ========================================================= */}
      {activeTabSection === 'INFO' && (
        <div className="space-y-6">
          {/* Topic description */}
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-2xs">
            <div>
              <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider">Tên đề tài KLTN</label>
              <div className="text-base font-bold text-slate-900 mt-1">{thesis.thesisTitle}</div>
            </div>

            {thesis.description && (
              <div className="pt-2 border-t border-slate-100">
                <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider">Mô tả tóm tắt</label>
                <p className="text-xs text-slate-700 mt-1 leading-relaxed whitespace-pre-line bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  {thesis.description}
                </p>
              </div>
            )}

            {thesis.objectives && (
              <div className="pt-2 border-t border-slate-100">
                <label className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider">Mục tiêu & Yêu cầu đề tài</label>
                <p className="text-xs text-slate-700 mt-1 leading-relaxed whitespace-pre-line bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  {thesis.objectives}
                </p>
              </div>
            )}
          </div>

          {/* Student Profile Cards */}
          <div>
            <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider mb-3">
              Thông tin sinh viên thực hiện
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 rounded-3xl bg-white border border-blue-100 space-y-2.5 text-xs shadow-2xs">
                <div className="font-bold text-[#123891] flex items-center justify-between border-b border-blue-50 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#123891]" />
                    <span>Sinh viên 1 (Trưởng nhóm)</span>
                  </div>
                  <UserNameClickable
                    user={thesis.studentId}
                    name="Xem hồ sơ ↗"
                    showAvatar={false}
                    className="text-xs font-bold text-[#123891] hover:underline"
                  />
                </div>
                <div><strong>Họ tên:</strong> {thesis.studentId?.userId?.fullName}</div>
                <div><strong>MSSV:</strong> {thesis.studentId?.studentCode}</div>
                <div><strong>Lớp:</strong> {thesis.studentId?.className || '—'}</div>
                <div><strong>Ngành:</strong> {thesis.studentId?.major || thesis.studentId?.department || '—'}</div>
                <div><strong>GPA:</strong> {thesis.studentId?.gpa ?? '—'} • <strong>Tín chỉ:</strong> {thesis.studentId?.accumulatedCredits ?? thesis.studentId?.creditsAccumulated ?? '—'}</div>
                <div><strong>Email:</strong> {thesis.studentId?.userId?.email || '—'}</div>
              </div>

              {thesis.secondStudentId ? (
                <div className="p-5 rounded-3xl bg-white border border-blue-100 space-y-2.5 text-xs shadow-2xs">
                  <div className="font-bold text-[#123891] flex items-center justify-between border-b border-blue-50 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#123891]" />
                      <span>Sinh viên 2</span>
                    </div>
                    <UserNameClickable
                      user={thesis.secondStudentId}
                      name="Xem hồ sơ ↗"
                      showAvatar={false}
                      className="text-xs font-bold text-[#123891] hover:underline"
                    />
                  </div>
                  <div><strong>Họ tên:</strong> {thesis.secondStudentId?.userId?.fullName}</div>
                  <div><strong>MSSV:</strong> {thesis.secondStudentId?.studentCode}</div>
                  <div><strong>Lớp:</strong> {thesis.secondStudentId?.className || '—'}</div>
                  <div><strong>Ngành:</strong> {thesis.secondStudentId?.major || thesis.secondStudentId?.department || '—'}</div>
                  <div><strong>GPA:</strong> {thesis.secondStudentId?.gpa ?? '—'} • <strong>Tín chỉ:</strong> {thesis.secondStudentId?.accumulatedCredits ?? thesis.secondStudentId?.creditsAccumulated ?? '—'}</div>
                  <div><strong>Email:</strong> {thesis.secondStudentId?.userId?.email || '—'}</div>
                </div>
              ) : (
                <div className="p-5 rounded-3xl bg-white border border-dashed border-slate-200 text-xs flex items-center justify-center text-slate-400">
                  Đề tài thực hiện cá nhân (1 sinh viên)
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Mark Student Fail */}
      <ConfirmDialog
        isOpen={confirmFailDialog.isOpen}
        title="Xác nhận đánh dấu rớt sinh viên"
        message={`Bạn có chắc chắn muốn đánh dấu rớt (0 điểm) cho sinh viên ${confirmFailDialog.studentName}? Thao tác này sẽ tự động gán 0 điểm và khóa chấm điểm của sinh viên này.`}
        confirmText="Xác nhận rớt"
        cancelText="Hủy bỏ"
        isDanger={true}
        loading={confirmFailDialog.loading}
        onConfirm={handleConfirmFailStudent}
        onClose={() => {
          if (!confirmFailDialog.loading) {
            setConfirmFailDialog({ isOpen: false, studentIndex: null, studentName: '', loading: false });
          }
        }}
      />

      {/* Confirmation Modal: Unmark Student Fail (TBM Only) */}
      <ConfirmDialog
        isOpen={confirmReopenDialog.isOpen}
        title="Xác nhận bỏ đánh rớt"
        message={`Bạn có chắc chắn muốn bỏ đánh rớt cho sinh viên ${confirmReopenDialog.studentName}? Sau khi xác nhận, điểm của sinh viên này sẽ được mở khóa để nhập và tính lại bình thường.`}
        confirmText="Bỏ đánh rớt"
        cancelText="Hủy bỏ"
        isDanger={false}
        loading={confirmReopenDialog.loading}
        onConfirm={handleConfirmReopenStudent}
        onClose={() => {
          if (!confirmReopenDialog.loading) {
            setConfirmReopenDialog({ isOpen: false, studentIndex: null, studentName: '', loading: false });
          }
        }}
      />
    </div>
  );
};

export default LecturerThesisEvaluationDetailPage;
