import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import thesisApi from '../../api/thesisApi';
import thesisDocumentApi from '../../api/thesisDocumentApi';
import internshipApi from '../../api/internshipApi';
import thesisProgressApi from '../../api/thesisProgressApi';
import councilApi from '../../api/councilApi';
import researchFieldApi from '../../api/researchFieldApi';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import StatusBadge from '../../components/common/StatusBadge';
import SearchInput from '../../components/common/SearchInput';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import EmptyState from '../../components/common/EmptyState';
import UserNameClickable from '../../components/common/UserNameClickable';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Pagination from '../../components/common/Pagination';

import getFileUrl, { downloadSecuredFile, openSecuredFile, handleSecuredFileClick } from '../../utils/fileUrlHelper';
import { formatTopicTitle } from '../../utils/textUtils';

import {
  Award,
  BookOpen,
  MapPin,
  Users,
  User,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  Eye,
  Shield,
  Calendar,
  Check,
  Edit2,
  Edit3,
  FileText,
  FileSpreadsheet,
  FileCode,
  FileArchive,
  ExternalLink,
  Ban,
  Download,
  Paperclip,
  ChevronDown,
  Trash2,
  Lock,
} from 'lucide-react';

const LecturerThesesPage = () => {
  const { user } = useAuth();
  const [lecturerInfo, setLecturerInfo] = useState(null);
  const { showToast } = useToast();
  const { currentTerm, terms, setCurrentTerm } = useAcademicTerm();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const fetchLecturerProfile = async () => {
      try {
        const res = await internshipApi.getSupervised({ limit: 1 });
        if (res.success && res.lecturer) {
          setLecturerInfo(res.lecturer);
        }
      } catch (err) {
        // Fallback silently to auth context user
      }
    };
    fetchLecturerProfile();
  }, []);

  // Read initial tab from search query
  const getInitialTab = () => {
    if (location.search.includes('tab=topics')) return 'MY_TOPICS';
    if (location.search.includes('tab=council')) return 'COUNCIL';
    if (location.search.includes('tab=review') || location.search.includes('tab=reviewer1') || location.search.includes('tab=reviewer2')) return 'REVIEW_BLIND';
    return 'SUPERVISOR';
  };

  const [activeTab, setActiveTab] = useState(getInitialTab); // 'MY_TOPICS', 'SUPERVISOR', 'REVIEW_BLIND', 'COUNCIL'
  const [topicsSubTab, setTopicsSubTab] = useState('MY_PROPOSALS'); // 'MY_PROPOSALS' | 'APPROVED_BANK'
  const [search, setSearch] = useState('');

  // Accordion open/collapse states for GVPB 1 and GVPB 2 (default closed)
  const [reviewer1AccordionOpen, setReviewer1AccordionOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') === 'reviewer1' || params.get('open') === 'reviewer1' || params.get('open') === 'all';
  });
  const [reviewer2AccordionOpen, setReviewer2AccordionOpen] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') === 'reviewer2' || params.get('open') === 'reviewer2' || params.get('open') === 'all';
  });

  // Proposed Topics (KLTN Topic Management)
  const [myTopics, setMyTopics] = useState([]);
  const [loadingMyTopics, setLoadingMyTopics] = useState(false);
  const [createTopicModalOpen, setCreateTopicModalOpen] = useState(false);
  const [selectedTermForCreation, setSelectedTermForCreation] = useState('');
  const [batchTitleInput, setBatchTitleInput] = useState('');
  const [batchDescription, setBatchDescription] = useState('');
  const [createTopicLoading, setCreateTopicLoading] = useState(false);
  const [selectedTopicDetail, setSelectedTopicDetail] = useState(null);
  const [systemFields, setSystemFields] = useState([]);
  const [selectedTopicFields, setSelectedTopicFields] = useState([]);

  // Đếm số lượng đề tài hợp lệ đã nhập theo từng dòng
  const validTopicCount = useMemo(() => {
    if (!batchTitleInput) return 0;
    return batchTitleInput
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((line) => line.length > 0).length;
  }, [batchTitleInput]);

  useEffect(() => {
    const fetchSystemFields = async () => {
      try {
        const res = await researchFieldApi.getAllFields();
        if (res.success && Array.isArray(res.data)) {
          setSystemFields(res.data.map((f) => (typeof f === 'string' ? f : f.name)).filter(Boolean));
        }
      } catch (err) {
        console.warn('Cannot load research fields:', err.message);
      }
    };
    fetchSystemFields();
  }, []);

  // Edit & Delete Topic States (Lecturer requests -> TBM approves)
  const [editTopicModalOpen, setEditTopicModalOpen] = useState(false);
  const [selectedTopicForEdit, setSelectedTopicForEdit] = useState(null);
  const [editTopicTitle, setEditTopicTitle] = useState('');
  const [editTopicDescription, setEditTopicDescription] = useState('');
  const [confirmEditTopicDialogOpen, setConfirmEditTopicDialogOpen] = useState(false);
  const [deleteTopicDialogOpen, setDeleteTopicDialogOpen] = useState(false);
  const [selectedTopicForDelete, setSelectedTopicForDelete] = useState(null);

  // Approved topics for registration list
  const [approvedTopics, setApprovedTopics] = useState([]);
  const [loadingApprovedTopics, setLoadingApprovedTopics] = useState(false);
  const [onlyMyApprovedTopics, setOnlyMyApprovedTopics] = useState(false);
  const [approvedTopicsPage, setApprovedTopicsPage] = useState(1);
  const APPROVED_TOPICS_PAGE_SIZE = 10;

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const tab = searchParams.get('tab');
    const openParam = searchParams.get('open');

    if (location.search.includes('tab=topics')) {
      setActiveTab('MY_TOPICS');
    } else if (location.search.includes('tab=council')) {
      setActiveTab('COUNCIL');
    } else if (
      location.search.includes('tab=review') ||
      location.search.includes('tab=reviewer1') ||
      location.search.includes('tab=reviewer2')
    ) {
      setActiveTab('REVIEW_BLIND');
      if (tab === 'reviewer1' || openParam === 'reviewer1') {
        setReviewer1AccordionOpen(true);
      } else if (tab === 'reviewer2' || openParam === 'reviewer2') {
        setReviewer2AccordionOpen(true);
      } else if (openParam === 'all') {
        setReviewer1AccordionOpen(true);
        setReviewer2AccordionOpen(true);
      }
    } else if (location.search.includes('tab=supervisor') || !location.search) {
      setActiveTab('SUPERVISOR');
    }
  }, [location.search]);

  const [data, setData] = useState({
    supervisedTheses: [],
    reviewer1Theses: [],
    reviewer2Theses: [],
    allTheses: [],
    stats: {
      supervisedCount: 0,
      reviewer1Count: 0,
      reviewer2Count: 0,
      totalAssigned: 0,
    },
  });
  const [loading, setLoading] = useState(true);

  // Accept & Reject Modals
  const [acceptModalOpen, setAcceptModalOpen] = useState(false);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelThesisReason, setCancelThesisReason] = useState('');
  const [cancelThesisTarget, setCancelThesisTarget] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [targetThesis, setTargetThesis] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [detailSubmissions, setDetailSubmissions] = useState([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);

  // Load student submission files whenever detail modal opens with a valid thesis
  useEffect(() => {
    if (detailModalOpen && targetThesis?._id) {
      setLoadingSubmissions(true);
      thesisDocumentApi
        .getLecturerSubmissions({ thesisId: targetThesis._id })
        .then((res) => {
          if (res?.success) {
            setDetailSubmissions(res.data || []);
          } else {
            setDetailSubmissions([]);
          }
        })
        .catch((err) => {
          console.warn('Could not fetch submissions for thesis modal:', err);
          setDetailSubmissions([]);
        })
        .finally(() => {
          setLoadingSubmissions(false);
        });
    } else {
      setDetailSubmissions([]);
    }
  }, [detailModalOpen, targetThesis?._id]);

  const formatDateTime = (d) => {
    if (!d) return '—';
    const date = new Date(d);
    return `${date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ${date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  };

  const getSubmissionFileIcon = (fileName) => {
    if (!fileName) return <FileText className="w-4 h-4 text-slate-500" />;
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (ext === 'pdf') {
      return <FileText className="w-4 h-4 text-rose-600" />;
    }
    if (['doc', 'docx'].includes(ext)) {
      return <FileText className="w-4 h-4 text-blue-600" />;
    }
    if (['xls', 'xlsx'].includes(ext)) {
      return <FileSpreadsheet className="w-4 h-4 text-emerald-600" />;
    }
    if (['ppt', 'pptx'].includes(ext)) {
      return <FileCode className="w-4 h-4 text-amber-600" />;
    }
    if (['zip', 'rar', '7z'].includes(ext)) {
      return <FileArchive className="w-4 h-4 text-purple-600" />;
    }
    return <FileText className="w-4 h-4 text-slate-500" />;
  };

  const handleDownloadSubmissionFile = async (e, doc) => {
    e.stopPropagation();
    try {
      await downloadSecuredFile(doc.fileUrl, doc.fileName || 'file-nop-khoa-luan');
    } catch (err) {
      showToast(err.message || 'Không thể tải tệp tài liệu', 'error');
    }
  };

  const handlePreviewSubmissionFile = async (doc) => {
    try {
      await openSecuredFile(doc.fileUrl, doc.fileName);
    } catch (err) {
      showToast(err.message || 'Không thể mở tệp tài liệu', 'error');
    }
  };

  // Student Diary / Progress Modal State
  const [progressModalOpen, setProgressModalOpen] = useState(false);
  const [progressData, setProgressData] = useState(null);
  const [loadingProgress, setLoadingProgress] = useState(false);
  const [progressTargetThesis, setProgressTargetThesis] = useState(null);

  const formatFileSize = (bytes) => {
    if (!bytes || isNaN(bytes)) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  };

  const isThesisGraded = (thesis) => {
    if (!thesis) return false;
    const sc = thesis.scores;
    if (!sc) return false;
    const hasVal = (v) => v !== null && v !== undefined && v !== '';
    return Boolean(
      hasVal(sc.student1SupervisorScore) ||
      hasVal(sc.student2SupervisorScore) ||
      hasVal(sc.supervisorScore) ||
      hasVal(sc.student1Reviewer1Score) ||
      hasVal(sc.student2Reviewer1Score) ||
      hasVal(sc.reviewer1Score) ||
      hasVal(sc.student1Reviewer2Score) ||
      hasVal(sc.student2Reviewer2Score) ||
      hasVal(sc.reviewer2Score) ||
      hasVal(sc.finalScore) ||
      hasVal(sc.student1FinalScore) ||
      hasVal(sc.student2FinalScore) ||
      (Array.isArray(sc.councilLecturerScores) &&
        sc.councilLecturerScores.some(
          (c) => hasVal(c.score) || hasVal(c.student1Score) || hasVal(c.student2Score)
        ))
    );
  };

  const handleOpenProgressModal = async (thesis) => {
    if (!thesis?._id) return;
    setProgressTargetThesis(thesis);
    setProgressModalOpen(true);
    setLoadingProgress(true);
    setProgressData(null);
    try {
      const res = await thesisProgressApi.getByThesisId(thesis._id);
      if (res.success) {
        setProgressData(res.data);
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải nhật ký tiến độ khóa luận', 'error');
    } finally {
      setLoadingProgress(false);
    }
  };

  // Dedicated Grade Box Modal State
  const [gradeBoxOpen, setGradeBoxOpen] = useState(false);
  const [confirmFailDialog, setConfirmFailDialog] = useState({
    isOpen: false,
    thesis: null,
    studentIndex: null,
    studentName: '',
    loading: false,
  });
  const [confirmReopenDialog, setConfirmReopenDialog] = useState({
    isOpen: false,
    thesis: null,
    studentIndex: null,
    studentName: '',
    loading: false,
  });
  const [gradeBoxThesis, setGradeBoxThesis] = useState(null);
  const [gradeBoxRole, setGradeBoxRole] = useState('SUPERVISOR'); // 'SUPERVISOR', 'REVIEWER1', 'REVIEWER2'
  const [gradeSv1, setGradeSv1] = useState('');
  const [gradeSv2, setGradeSv2] = useState('');
  const [gradeComment, setGradeComment] = useState('');
  const [gradeSaving, setGradeSaving] = useState(false);

  // Grading Period State
  const [gradingPeriodStatus, setGradingPeriodStatus] = useState({
    canGrade: false,
    statusText: 'Chưa tạo thời gian nhập điểm KLTN. Không thể chấm điểm.',
  });

  // Council Room Data for Reviewer 2 (Phản biện hội đồng)
  const [councils, setCouncils] = useState([]);
  const [councilsMap, setCouncilsMap] = useState({});
  const [thesisCouncilMap, setThesisCouncilMap] = useState({});
  const [publishedScores, setPublishedScores] = useState({});
  const [selectedCouncilId, setSelectedCouncilId] = useState(null);

  // Council Detail Modal State (For clicking on Council in any thesis row)
  const [councilDetailModalOpen, setCouncilDetailModalOpen] = useState(false);
  const [selectedCouncilDetail, setSelectedCouncilDetail] = useState(null);
  const [selectedCouncilThesis, setSelectedCouncilThesis] = useState(null);

  const handleOpenCouncilDetail = (council, thesis = null) => {
    if (!council) return;
    const cId = council.id || council._id;
    const fullCouncil =
      (Array.isArray(councils) &&
        councils.find(
          (c) =>
            (c.id && String(c.id) === String(cId)) ||
            (c._id && String(c._id) === String(cId)),
        )) ||
      council;
    setSelectedCouncilDetail(fullCouncil);
    setSelectedCouncilThesis(thesis || null);
    setCouncilDetailModalOpen(true);
  };

  const handleCloseCouncilDetail = () => {
    setCouncilDetailModalOpen(false);
    setSelectedCouncilDetail(null);
    setSelectedCouncilThesis(null);
  };

  const loadCouncilData = useCallback(async () => {
    const termId = currentTerm?._id;
    if (!termId) {
      setCouncils([]);
      setCouncilsMap({});
      setThesisCouncilMap({});
      setPublishedScores({});
      return;
    }
    try {
      const storageKey = `tbm_councils_${termId}`;

      let loadedCouncils = [];
      let apiSuccess = false;

      // 1. Fetch directly from MongoDB councils collection
      try {
        const res = await councilApi.getAll({ academicTermId: termId });
        if (res.success && Array.isArray(res.data)) {
          apiSuccess = true;
          loadedCouncils = res.data.map((c) => ({
            ...c,
            id: c._id || c.id,
            name: (c.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim(),
            lecturers: Array.isArray(c.lecturers)
              ? c.lecturers.map((l) => ({
                  ...l,
                  lecturerId: l.lecturerId?._id || l.lecturerId?.id || l.lecturerId,
                  id: l.lecturerId?._id || l.lecturerId?.id || l.lecturerId || l.id,
                  _id: l.lecturerId?._id || l.lecturerId?.id || l.lecturerId || l._id,
                  userId: l.lecturerId?.userId?._id || l.lecturerId?.userId || l.userId,
                  fullName: l.lecturerId?.userId?.fullName || l.fullName || 'Giảng viên',
                  academicTitle: l.lecturerId?.academicTitle || l.academicTitle || 'ThS.',
                  lecturerCode: l.lecturerId?.lecturerCode || l.lecturerCode || '',
                  email: l.lecturerId?.userId?.email || l.email || '',
                }))
              : [],
          }));

          try {
            localStorage.setItem(storageKey, JSON.stringify(loadedCouncils));
          } catch {}
        }
      } catch (apiErr) {
        console.warn('API council fetch failed, checking offline storage:', apiErr.message);
      }

      // 2. Only use storage fallback if API call failed completely (e.g. offline)
      if (!apiSuccess) {
        const tryParseCouncils = (raw) => {
          if (!raw) return null;
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              return parsed.map((c) => ({
                ...c,
                name: (c.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim(),
                lecturers: Array.isArray(c.lecturers) ? c.lecturers : [],
              }));
            }
          } catch {}
          return null;
        };

        loadedCouncils = tryParseCouncils(localStorage.getItem(storageKey)) || [];
      }

      const finalCouncils = loadedCouncils;

      const map = {};
      finalCouncils.forEach((c) => {
        const cid = c.id || c._id;
        if (cid) map[cid] = c;
      });

      setCouncils(finalCouncils);
      setCouncilsMap(map);

      // 3. Load thesis-council mappings CHỈ cho học kỳ hiện tại
      let mergedThesisCouncils = {};
      try {
        const exactTc = JSON.parse(localStorage.getItem(`tbm_thesis_councils_${termId}`) || '{}');
        if (exactTc && typeof exactTc === 'object') {
          mergedThesisCouncils = { ...exactTc };
        }
      } catch (e) {}
      setThesisCouncilMap(mergedThesisCouncils);

      // 4. Load published scores CHỈ cho học kỳ hiện tại
      let mergedPub = {};
      try {
        const savedPub = JSON.parse(localStorage.getItem(`tbm_published_scores_${termId}`) || '{}');
        if (savedPub && typeof savedPub === 'object') {
          mergedPub = { ...savedPub };
        }
      } catch (e) {}
      setPublishedScores(mergedPub);
    } catch (e) {
      console.warn('Error loading council data in Lecturer page', e);
    }
  }, [currentTerm?._id]);

  useEffect(() => {
    const handleStorage = () => {
      loadCouncilData();
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleStorage);
    };
  }, [loadCouncilData]);

  useEffect(() => {
    loadCouncilData();
  }, [location.search, activeTab, loadCouncilData]);

  // Timeline edit in detail modal
  const [editingTimeline, setEditingTimeline] = useState(false);
  const [detailStartDate, setDetailStartDate] = useState('');
  const [detailEndDate, setDetailEndDate] = useState('');
  const [savingDetailTimeline, setSavingDetailTimeline] = useState(false);

  const fetchAssignedTheses = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [thesesRes, periodRes] = await Promise.all([
        thesisApi.getAssignedThesesForLecturer({
          roleType: 'ALL',
          search,
          academicTermId: currentTerm?._id || '',
        }),
        thesisApi.getGradingPeriods({
          academicTermId: currentTerm?._id || '',
        }).catch(() => ({ success: false, data: [] })),
      ]);

      if (thesesRes.success) {
        setData(thesesRes.data);
      }

      if (periodRes.success) {
        const periods = periodRes.data || [];
        if (periods.length === 0) {
          setGradingPeriodStatus({
            canGrade: false,
            statusText: 'Chưa tạo thời gian nhập điểm KLTN. Không thể chấm điểm.',
          });
        } else {
          const active = periods.find((p) => p.computedStatus === 'ACTIVE');
          const upcoming = periods.find((p) => p.computedStatus === 'UPCOMING');
          const expired = periods.filter((p) => p.computedStatus === 'EXPIRED');

          if (active) {
            setGradingPeriodStatus({
              canGrade: true,
              statusText: `Đang trong đợt nhập điểm "${active.name}" (đến ${new Date(active.endDate).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })})`,
            });
          } else if (upcoming) {
            setGradingPeriodStatus({
              canGrade: false,
              statusText: `Đợt nhập điểm "${upcoming.name}" chưa bắt đầu (bắt đầu lúc ${new Date(upcoming.startDate).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })})`,
            });
          } else if (expired.length > 0) {
            setGradingPeriodStatus({
              canGrade: false,
              statusText: 'Đã hết thời gian nhập điểm KLTN. Không thể chấm điểm.',
            });
          } else {
            setGradingPeriodStatus({
              canGrade: false,
              statusText: 'Chưa tạo thời gian nhập điểm KLTN. Không thể chấm điểm.',
            });
          }
        }
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải danh sách đề tài khóa luận', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, currentTerm?._id, showToast]);

  const fetchMyTopics = useCallback(async () => {
    setLoadingMyTopics(true);
    try {
      const res = await thesisApi.getMyCreatedTopics({
        academicTermId: currentTerm?._id || '',
      });
      if (res.success) {
        setMyTopics(res.data || []);
      }
    } catch (err) {
      console.warn('Cannot load created topics:', err.message);
    } finally {
      setLoadingMyTopics(false);
    }
  }, [currentTerm?._id]);

  const fetchApprovedTopics = useCallback(async () => {
    setLoadingApprovedTopics(true);
    try {
      const res = await thesisApi.getApprovedTopics({
        academicTermId: currentTerm?._id || '',
      });
      if (res.success) {
        setApprovedTopics(res.data || []);
      }
    } catch (err) {
      console.warn('Cannot load approved topics:', err.message);
    } finally {
      setLoadingApprovedTopics(false);
    }
  }, [currentTerm?._id]);

  useEffect(() => {
    fetchAssignedTheses();
    fetchMyTopics();
    fetchApprovedTopics();
    loadCouncilData();
  }, [fetchAssignedTheses, fetchMyTopics, fetchApprovedTopics, loadCouncilData]);

  const handleBatchCreateTopics = async (e) => {
    if (e) e.preventDefault();

    // Tách danh sách đề tài bằng ký tự xuống dòng (\n)
    // Loại bỏ khoảng trắng thừa ở đầu và cuối mỗi dòng, bỏ qua các dòng trống
    const topicTitles = (batchTitleInput || '')
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((line) => line.length > 0);

    if (topicTitles.length === 0) {
      showToast('Vui lòng nhập ít nhất một tên đề tài hợp lệ', 'error');
      return;
    }

    const targetTermId = selectedTermForCreation || currentTerm?._id || '';
    if (!targetTermId) {
      showToast('Vui lòng chọn học kỳ áp dụng cho đề tài', 'error');
      return;
    }

    setCreateTopicLoading(true);
    try {
      const res = await thesisApi.batchCreateTopics({
        topics: topicTitles,
        topicListRaw: topicTitles.join('\n'),
        defaultDescription: batchDescription.trim() || '',
        academicTermId: targetTermId,
        fields: selectedTopicFields,
      });

      if (res.success) {
        showToast(res.message || 'Tạo danh sách đề tài KLTN thành công!', 'success');
        setCreateTopicModalOpen(false);
        setBatchTitleInput('');
        setBatchDescription('');
        setSelectedTopicFields([]);
        fetchMyTopics();
      }
    } catch (err) {
      showToast(err.message || 'Tạo đề tài thất bại', 'error');
    } finally {
      setCreateTopicLoading(false);
    }
  };

  const handleOpenEditTopic = (topic) => {
    setSelectedTopicForEdit(topic);
    setEditTopicTitle(formatTopicTitle(topic.title || ''));
    setEditTopicDescription(topic.description || '');
    setEditTopicModalOpen(true);
  };

  const handleSubmitEditTopicForm = (e) => {
    if (e) e.preventDefault();
    const formatted = formatTopicTitle(editTopicTitle);
    if (!formatted.trim()) {
      showToast('Vui lòng nhập tên đề tài', 'warning');
      return;
    }
    setEditTopicTitle(formatted);
    setConfirmEditTopicDialogOpen(true);
  };

  // Kiểm tra đề tài đã có ít nhất một sinh viên đăng ký hay chưa
  const checkHasRegisteredStudents = (topic) => {
    if (!topic) return false;
    if (typeof topic.currentGroups === 'number' && topic.currentGroups > 0) return true;
    if (Array.isArray(topic.registeredGroups) && topic.registeredGroups.some((g) => g.status !== 'CANCELLED')) return true;
    return false;
  };

  // Kiểm tra đề tài thuộc quyền quản lý của GVHD hiện tại
  const isMyTopic = useCallback((topic) => {
    if (!topic) return false;
    const supId = topic.supervisorId?._id || topic.supervisorId;
    const supUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId || topic.supervisor?.userId;
    const currentUserId = user?._id;
    const currentLecturerId = lecturerInfo?._id;

    if (currentLecturerId && supId && String(supId) === String(currentLecturerId)) return true;
    if (currentUserId && supUserId && String(supUserId) === String(currentUserId)) return true;
    if (currentUserId && supId && String(supId) === String(currentUserId)) return true;
    return false;
  }, [user?._id, lecturerInfo?._id]);

  const handleConfirmSaveEditTopic = async () => {
    if (!selectedTopicForEdit) return;
    try {
      setActionLoading(true);
      const formattedTitle = formatTopicTitle(editTopicTitle);
      const res = await thesisApi.updateTopic(selectedTopicForEdit._id, {
        title: formattedTitle,
        description: editTopicDescription.trim(),
      });
      if (res.success) {
        showToast(`Đã đổi tên đề tài thành "${formattedTitle}" thành công!`, 'success');
        setConfirmEditTopicDialogOpen(false);
        setEditTopicModalOpen(false);
        setSelectedTopicForEdit(null);
        fetchMyTopics();
        fetchApprovedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Cập nhật tên đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenDeleteTopic = (topic) => {
    if (checkHasRegisteredStudents(topic)) {
      showToast('Không thể xóa đề tài vì đã có sinh viên đăng ký.', 'warning');
      return;
    }
    setSelectedTopicForDelete(topic);
    setDeleteTopicDialogOpen(true);
  };

  const handleConfirmDeleteTopic = async () => {
    if (!selectedTopicForDelete) return;
    try {
      setActionLoading(true);
      const res = await thesisApi.deleteTopic(selectedTopicForDelete._id);
      if (res.success) {
        showToast(`Đã xóa đề tài "${selectedTopicForDelete.title}" thành công!`, 'success');
        setDeleteTopicDialogOpen(false);
        setSelectedTopicForDelete(null);
        fetchMyTopics();
        fetchApprovedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Xóa đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Current list based on active tab with resilient fallback
  const supervisedTheses = (data?.supervisedTheses || (data?.theses || []).filter((t) => t.isSupervisor) || []).filter((t) => t.status !== 'REJECTED');
  const reviewer1Theses = (data?.reviewer1Theses || (data?.theses || []).filter((t) => t.isReviewer1) || []).filter((t) => t.status !== 'REJECTED');

  // Helper to find assigned council
  const getAssignedCouncil = useCallback((item) => {
    if (!item?._id) return null;
    const rawCouncilId =
      thesisCouncilMap?.[item._id] ||
      thesisCouncilMap?.[String(item._id)] ||
      (item.councilId?._id ? item.councilId._id : item.councilId) ||
      (item.council?._id || item.council?.id);

    if (!rawCouncilId) return null;

    const councilId = typeof rawCouncilId === 'object' && rawCouncilId !== null
      ? String(rawCouncilId._id || rawCouncilId.id || '')
      : String(rawCouncilId || '');

    if (!councilId || councilId === 'default_council' || councilId === '[object Object]') return null;

    if (Array.isArray(councils)) {
      const found = councils.find((c) => (c.id && String(c.id) === councilId) || (c._id && String(c._id) === councilId));
      if (found) return found;
    }
    if (item.councilId && typeof item.councilId === 'object' && item.councilId.name) {
      return item.councilId;
    }
    return null;
  }, [councils, thesisCouncilMap]);

  const isThesisAssignedToCouncil = useCallback((item) => {
    if (!item) return false;
    if (item.isCouncilAssigned || item.status === 'DEFENSE') return true;
    const rawDbCouncilId =
      (item.councilId && typeof item.councilId === 'object'
        ? item.councilId._id || item.councilId.id
        : item.councilId) ||
      (item.council && typeof item.council === 'object'
        ? item.council._id || item.council.id
        : item.council);
    if (rawDbCouncilId) {
      const str = String(rawDbCouncilId).trim();
      if (str && str !== 'null' && str !== 'undefined' && str !== 'default_council' && str !== '[object Object]') {
        return true;
      }
    }
    return Boolean(getAssignedCouncil(item));
  }, [getAssignedCouncil]);

  const getCouncilLockReason = useCallback((item) => {
    const council = getAssignedCouncil(item) || (item?.councilId && typeof item.councilId === 'object' ? item.councilId : null);
    const councilLabel = council?.name
      ? `${council.name}${council.room ? ` - Phòng ${council.room}` : ''}`
      : '';
    return councilLabel
      ? `Đề tài đã được phân công phòng hội đồng (${councilLabel}). Điểm phản biện đã bị khóa, không thể chấm hoặc chỉnh sửa.`
      : 'Đề tài đã được phân công phòng hội đồng bảo vệ. Điểm phản biện đã bị khóa, không thể chấm hoặc chỉnh sửa.';
  }, [getAssignedCouncil]);

  const formatCouncilTime = (c) => {
    if (!c) return '';
    if (c.reportStartTime && c.reportEndTime) return `${c.reportStartTime} - ${c.reportEndTime}`;
    if (c.reportTime) return c.reportTime;
    if (c.reportStartTime) return c.reportStartTime;
    if (c.defenseStartTime && c.defenseEndTime) return `${c.defenseStartTime} - ${c.defenseEndTime}`;
    if (c.defenseTime) return c.defenseTime;
    if (c.timeSlot) return c.timeSlot;
    if (c.time) return c.time;
    return '';
  };

  const formatCouncilDate = (c) => {
    if (!c) return '';
    const d = c.reportDate || c.defenseDate || c.date;
    if (!d) return '';
    try {
      return new Date(d).toLocaleDateString('vi-VN');
    } catch (e) {
      return String(d);
    }
  };

  const cleanTitle = (str) =>
    (str || '')
      .toLowerCase()
      .replace(/(ths\.|ts\.|pgs\.ts\.|gs\.ts\.|thạc sĩ|tiến sĩ|giáo sư|pgs\.|gs\.)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  // Helper to normalize strings for robust comparison (handles accents, titles, whitespace, punctuation)
  const normalizeLecturerStr = (s) =>
    (s || '')
      .toString()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/^(ths\b\.?|ts\b\.?|pgs\b\.?\s*ts\b\.?|gs\b\.?\s*ts\b\.?|thac si|tien si|giao su|pho giao su|ncs\b\.?)\s*/g, '')
      .replace(/[^a-z0-9]/g, '')
      .trim();

  // Helper to check if a council lecturer entry matches a user / lecturer
  const isSameLecturer = useCallback((lecObj, u, lecturerData) => {
    if (!lecObj) return false;
    const myIds = [
      u?._id,
      u?.userId,
      u?.lecturerId,
      u?.id,
      lecturerData?._id,
      lecturerData?.userId?._id,
      lecturerData?.userId,
      lecturerData?.id,
    ]
      .filter(Boolean)
      .map((id) => String(id).trim());

    const myCodes = [
      u?.lecturerCode,
      u?.code,
      u?.userCode,
      u?.username,
      lecturerData?.lecturerCode,
      lecturerData?.code,
    ]
      .filter(Boolean)
      .map((c) => String(c).trim().toLowerCase());

    const myNames = [
      u?.fullName,
      u?.name,
      u?.username,
      lecturerData?.fullName,
      lecturerData?.name,
      lecturerData?.userId?.fullName,
      lecturerData?.userId?.name,
    ]
      .filter(Boolean)
      .map(normalizeLecturerStr);

    const myEmails = [
      u?.email,
      lecturerData?.email,
      lecturerData?.userId?.email,
    ]
      .filter(Boolean)
      .map((e) => String(e).trim().toLowerCase());

    if (typeof lecObj === 'string') {
      const trimmed = lecObj.trim();
      if (!trimmed) return false;
      const normTrimmed = normalizeLecturerStr(trimmed);
      return (
        myIds.includes(trimmed) ||
        myCodes.includes(trimmed.toLowerCase()) ||
        (normTrimmed && normTrimmed !== 'giangvien' && myNames.some((mn) => mn && mn === normTrimmed))
      );
    }

    const lecIds = [
      lecObj.lecturerId?._id,
      lecObj.lecturerId?.id,
      lecObj.lecturerId,
      lecObj.userId?._id,
      lecObj.userId?.id,
      lecObj.userId,
      lecObj.id,
      lecObj._id,
    ]
      .filter(Boolean)
      .map((id) => String(id).trim());

    if (lecIds.length > 0 && lecIds.some((id) => myIds.includes(id))) return true;

    const lecCode = (lecObj.lecturerCode || lecObj.code || lecObj.userCode || '').trim().toLowerCase();
    if (lecCode && myCodes.includes(lecCode)) return true;

    const lecEmail = (lecObj.email || '').trim().toLowerCase();
    if (lecEmail && myEmails.includes(lecEmail)) return true;

    const rawLecName = lecObj.fullName || lecObj.name || lecObj.lecturerName || lecObj.userId?.fullName;
    const lecName = normalizeLecturerStr(rawLecName);
    if (lecName && lecName !== 'giangvien' && lecName !== 'chuaphancong') {
      for (const mn of myNames) {
        if (mn && mn !== 'giangvien' && mn === lecName) {
          return true;
        }
      }
    }

    return false;
  }, []);

  const matchTwoLecturers = useCallback((lecA, lecB) => {
    if (!lecA || !lecB) return false;
    const aIds = [
      lecA.lecturerId?._id,
      lecA.lecturerId?.id,
      lecA.lecturerId,
      lecA.userId?._id,
      lecA.userId?.id,
      lecA.userId,
      lecA.id,
      lecA._id,
    ].filter(Boolean).map((id) => String(id).trim());

    const bIds = [
      lecB.lecturerId?._id,
      lecB.lecturerId?.id,
      lecB.lecturerId,
      lecB.userId?._id,
      lecB.userId?.id,
      lecB.userId,
      lecB.id,
      lecB._id,
    ].filter(Boolean).map((id) => String(id).trim());

    if (aIds.length > 0 && bIds.length > 0 && aIds.some((id) => bIds.includes(id))) return true;

    const aCode = (lecA.lecturerCode || lecA.code || lecA.userCode || '').trim().toLowerCase();
    const bCode = (lecB.lecturerCode || lecB.code || lecB.userCode || '').trim().toLowerCase();
    if (aCode && bCode && aCode === bCode) return true;

    const aName = normalizeLecturerStr(lecA.fullName || lecA.name || lecA.lecturerName || lecA.userId?.fullName);
    const bName = normalizeLecturerStr(lecB.fullName || lecB.name || lecB.lecturerName || lecB.userId?.fullName);
    if (aName && bName && aName !== 'giangvien' && bName !== 'giangvien' && aName === bName) return true;

    return false;
  }, []);

  // Helper to check if logged-in lecturer is in a council
  const isLecturerInCouncil = useCallback(
    (council) => {
      if (!council || !Array.isArray(council.lecturers) || council.lecturers.length === 0) return false;
      return council.lecturers.some((l) => isSameLecturer(l, user, data?.lecturer));
    },
    [user, data?.lecturer, isSameLecturer]
  );

  // Computations for Council Rooms - Councils containing this lecturer
  const myCouncils = useMemo(() => {
    if (!councils || councils.length === 0) return [];
    return councils.filter((c) => isLecturerInCouncil(c));
  }, [councils, isLecturerInCouncil]);

  const activeCouncil = useMemo(() => {
    if (selectedCouncilId) {
      const found = myCouncils.find((c) => (c.id || c._id) === selectedCouncilId || String(c.id || c._id) === String(selectedCouncilId));
      if (found) return found;
    }
    return myCouncils[0] || null;
  }, [myCouncils, selectedCouncilId]);

  // Reviewer 2 Theses (DB reviewer 2 assignments)
  const reviewer2Theses = useMemo(() => {
    const rawRev2 = data?.reviewer2Theses || (data?.theses || []).filter((t) => t.isReviewer2) || [];
    return rawRev2.filter((t) => t.status !== 'REJECTED');
  }, [data]);

  const effectiveActiveCouncil = activeCouncil;

  const councilTheses = useMemo(() => {
    const allThesesPool = (data?.allTheses && data.allTheses.length > 0) ? data.allTheses : (data?.theses || []);
    if (!allThesesPool || allThesesPool.length === 0) return [];

    const targetCouncil = effectiveActiveCouncil;
    if (!targetCouncil) {
      return [];
    }

    const targetCouncilIds = [
      targetCouncil.id,
      targetCouncil._id,
      targetCouncil.councilId,
    ].filter(Boolean).map((id) => String(id).trim().toLowerCase());

    let list = allThesesPool.filter((t) => {
      if (t.status === 'REJECTED') return false;
      const tid = String(t._id || t.id || '');
      const rawCouncilId =
        thesisCouncilMap[tid] ||
        thesisCouncilMap[t._id] ||
        thesisCouncilMap[t.id] ||
        thesisCouncilMap[String(t._id)] ||
        thesisCouncilMap[String(t.id)] ||
        (t.councilId?._id ? t.councilId._id : t.councilId) ||
        t.council?._id ||
        t.council?.id;

      if (!rawCouncilId) return false;

      const normMappedId = String(
        typeof rawCouncilId === 'object' && rawCouncilId !== null
          ? (rawCouncilId._id || rawCouncilId.id || '')
          : rawCouncilId
      ).trim().toLowerCase();

      if (!normMappedId || normMappedId === '[object object]') return false;

      return targetCouncilIds.some((tcId) => normMappedId === tcId || tcId === `council-${normMappedId}` || normMappedId === `council-${tcId}`);
    });

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      return list.filter(
        (t) =>
          t.thesisTitle?.toLowerCase().includes(q) ||
          t.studentId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.studentId?.studentCode?.toLowerCase().includes(q) ||
          t.secondStudentId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.secondStudentId?.studentCode?.toLowerCase().includes(q) ||
          t.supervisorId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.reviewer1Id?.userId?.fullName?.toLowerCase().includes(q) ||
          t.reviewer2Id?.userId?.fullName?.toLowerCase().includes(q)
      );
    }

    return list;
  }, [effectiveActiveCouncil, data, thesisCouncilMap, search]);

  const stats = {
    supervisedCount: data?.stats?.supervisedCount ?? supervisedTheses.length,
    reviewer1Count: data?.stats?.reviewer1Count ?? reviewer1Theses.length,
    reviewer2Count: councilTheses.length || data?.stats?.reviewer2Count || reviewer2Theses.length,
    totalAssigned: data?.stats?.totalAssigned ?? (data?.theses?.length || 0),
  };

  const filterBySearch = useCallback(
    (list) => {
      if (!search || !search.trim()) return list;
      const q = search.trim().toLowerCase();
      return (list || []).filter(
        (t) =>
          t.thesisTitle?.toLowerCase().includes(q) ||
          t.studentId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.studentId?.studentCode?.toLowerCase().includes(q) ||
          t.secondStudentId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.secondStudentId?.studentCode?.toLowerCase().includes(q) ||
          t.supervisorId?.userId?.fullName?.toLowerCase().includes(q) ||
          t.reviewer1Id?.userId?.fullName?.toLowerCase().includes(q) ||
          t.reviewer2Id?.userId?.fullName?.toLowerCase().includes(q)
      );
    },
    [search]
  );

  const filteredSupervisedTheses = useMemo(
    () => filterBySearch(supervisedTheses),
    [supervisedTheses, filterBySearch]
  );
  const filteredReviewer1Theses = useMemo(
    () => filterBySearch(reviewer1Theses),
    [reviewer1Theses, filterBySearch]
  );
  const filteredReviewer2Theses = useMemo(
    () => filterBySearch(reviewer2Theses),
    [reviewer2Theses, filterBySearch]
  );

  let currentList = [];
  if (activeTab === 'SUPERVISOR') {
    currentList = filteredSupervisedTheses;
  } else if (activeTab === 'REVIEWER_1') {
    currentList = filteredReviewer1Theses;
  } else if (activeTab === 'REVIEWER_2') {
    currentList = filteredReviewer2Theses;
  } else if (activeTab === 'COUNCIL' || location.search.includes('tab=council')) {
    currentList = councilTheses;
  } else if (activeTab === 'REVIEW_BLIND' || location.search.includes('tab=review')) {
    currentList = [...filteredReviewer1Theses, ...filteredReviewer2Theses];
  }

  // Helper to determine if a thesis can be graded for a specific role
  const isActiveTerm = currentTerm?.status === 'ACTIVE';
  const isPastTerm = !isActiveTerm;

  const getGradingStatusForThesis = (item, role = 'SUPERVISOR') => {
    if (!item) return { canGrade: false, reason: '' };

    if (!isActiveTerm || isPastTerm || item?.academicTermId?.status !== 'ACTIVE') {
      return {
        canGrade: false,
        reason: 'Học kỳ này không ở trạng thái đang diễn ra (ACTIVE). Bạn đang ở chế độ xem lại lịch sử, không thể chỉnh sửa hoặc chấm điểm.',
      };
    }

    if (!gradingPeriodStatus.canGrade) {
      return {
        canGrade: false,
        reason: gradingPeriodStatus.statusText || 'Hiện không nằm trong thời gian nhập điểm',
      };
    }

    if (item.status === 'COMPLETED') {
      return {
        canGrade: false,
        reason: 'Đề tài đã hoàn thành nghiệm thu. Không thể chỉnh sửa điểm.',
      };
    }

    if (item.status === 'REJECTED') {
      return {
        canGrade: false,
        reason: 'Đề tài đã bị từ chối / không đạt. Không thể nhập điểm.',
      };
    }

    const isPBKAssigned = Boolean(
      item.reviewer1Id ||
      item.reviewer2Id ||
      (Array.isArray(item.reviewers) && item.reviewers.length > 0) ||
      item.status === 'ASSIGNED_REVIEWERS' ||
      item.status === 'DEFENSE' ||
      item.status === 'COMPLETED'
    );

    const isAssignedRev1 = Boolean(
      item.reviewer1Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedRev2 = Boolean(
      item.reviewer2Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    const hasSupervisorGraded = Boolean(
      item.scores?.supervisorScore != null ||
      item.scores?.student1SupervisorScore != null ||
      item.scores?.student2SupervisorScore != null
    );

    const hasReviewer1Graded = Boolean(
      item.scores?.reviewer1Score != null ||
      item.scores?.student1Reviewer1Score != null ||
      item.scores?.student2Reviewer1Score != null
    );
    const hasReviewer2Graded = Boolean(
      item.scores?.reviewer2Score != null ||
      item.scores?.student1Reviewer2Score != null ||
      item.scores?.student2Reviewer2Score != null
    );
    const hasReviewersGraded =
      (isAssignedRev1 ? hasReviewer1Graded : true) &&
      (isAssignedRev2 ? hasReviewer2Graded : true) &&
      (hasReviewer1Graded || hasReviewer2Graded || item.scores?.reviewerScore != null);

    if (role === 'SUPERVISOR' || role === 'GVHD') {
      if (isPBKAssigned) {
        return {
          canGrade: false,
          reason: 'Đề tài đã được phân công phản biện khóa luận (PBK). Giảng viên hướng dẫn không thể chỉnh sửa điểm.',
        };
      }
      return {
        canGrade: true,
        reason: 'Bấm để nhập điểm và đánh giá đề tài',
      };
    }

    if (
      role === 'REVIEWER1' ||
      role === 'REVIEWER_1' ||
      role === 'GVPB_KIN' ||
      role === 'REVIEW_BLIND' ||
      role === 'PRIVATE_REVIEWER'
    ) {
      if (isThesisAssignedToCouncil(item)) {
        return {
          canGrade: false,
          lockedByCouncil: true,
          reason: getCouncilLockReason(item),
        };
      }
      if (item.scores?.isReviewer1ScoreLocked) {
        return {
          canGrade: false,
          reason: 'Điểm phản biện kín của đề tài này đang bị khóa. Không thể chỉnh sửa điểm.',
        };
      }
      if (!hasSupervisorGraded) {
        return {
          canGrade: false,
          reason: 'Giảng viên hướng dẫn chưa hoàn thành chấm điểm. Chưa thể chấm điểm phản biện.',
        };
      }
      return {
        canGrade: true,
        reason: 'Chấm điểm Giảng viên phản biện 1',
      };
    }

    if (
      role === 'REVIEWER2' ||
      role === 'REVIEWER_2' ||
      role === 'GVPB_2' ||
      role === 'GVPB2' ||
      role === 'GVPB_HOIDONG'
    ) {
      if (isThesisAssignedToCouncil(item)) {
        return {
          canGrade: false,
          lockedByCouncil: true,
          reason: getCouncilLockReason(item),
        };
      }
      if (item.scores?.isReviewer2ScoreLocked) {
        return {
          canGrade: false,
          reason: 'Điểm phản biện 2 của đề tài này đang bị khóa. Không thể chỉnh sửa điểm.',
        };
      }
      if (!hasSupervisorGraded) {
        return {
          canGrade: false,
          reason: 'Giảng viên hướng dẫn chưa hoàn thành chấm điểm. Chưa thể chấm điểm phản biện.',
        };
      }
      return {
        canGrade: true,
        reason: 'Chấm điểm Giảng viên phản biện 2',
      };
    }

    if (role === 'COUNCIL' || role === 'HOIDONG') {
      if (!hasReviewersGraded) {
        return {
          canGrade: false,
          reason: 'Chưa thể chấm điểm hội đồng do các giảng viên phản biện được phân công chưa hoàn tất chấm điểm.',
        };
      }
      return {
        canGrade: true,
        reason: 'Chấm điểm Hội đồng',
      };
    }

    return {
      canGrade: true,
      reason: 'Chấm điểm',
    };
  };

  const handleRequestFailStudent = (thesis, studentIndex, studentName) => {
    setConfirmFailDialog({
      isOpen: true,
      thesis,
      studentIndex,
      studentName,
      loading: false,
    });
  };

  const handleConfirmFailStudent = async () => {
    if (!confirmFailDialog.thesis || !confirmFailDialog.studentIndex) return;
    setConfirmFailDialog((prev) => ({ ...prev, loading: true }));
    try {
      const stageValue =
        gradeBoxRole ||
        (activeTab === 'COUNCIL' ? 'COUNCIL' : activeTab === 'REVIEW_BLIND' ? 'REVIEWER1' : 'SUPERVISOR');
      const normalizedStage = normalizeGradeBoxStage(stageValue);
      if (
        (normalizedStage === 'REVIEWER_1' || normalizedStage === 'REVIEWER_2') &&
        isThesisAssignedToCouncil(confirmFailDialog.thesis)
      ) {
        showToast(getCouncilLockReason(confirmFailDialog.thesis), 'warning');
        setConfirmFailDialog((prev) => ({ ...prev, loading: false }));
        return;
      }
      const res = await thesisApi.markStudentFail(confirmFailDialog.thesis._id, {
        studentIndex: confirmFailDialog.studentIndex,
        reason: 'Giảng viên đánh dấu không đạt (Rớt)',
        stage: stageValue,
        role: stageValue,
        ...(normalizedStage === 'SUPERVISOR' ? { source: 'SUPERVISOR_EVALUATION' } : {}),
      });
      if (res.success) {
        showToast(`Đã đánh dấu rớt cho sinh viên ${confirmFailDialog.studentName}!`, 'success');
        if (gradeBoxThesis && gradeBoxThesis._id === confirmFailDialog.thesis._id) {
          const updated = res.data || confirmFailDialog.thesis;
          setGradeBoxThesis(updated);
          if (confirmFailDialog.studentIndex === 1) {
            setGradeSv1('0');
          } else {
            setGradeSv2('0');
          }
        }
        setConfirmFailDialog({ isOpen: false, thesis: null, studentIndex: null, studentName: '', loading: false });
        fetchAssignedTheses(true);
      }
    } catch (err) {
      showToast(err.message || 'Đánh dấu rớt thất bại', 'error');
      setConfirmFailDialog((prev) => ({ ...prev, loading: false }));
    }
  };

  const normalizeGradeBoxStage = (rawRole) => {
    const val = (rawRole || '').toUpperCase().trim();
    if (val === 'SUPERVISOR' || val === 'GVHD') return 'SUPERVISOR';
    if (val === 'REVIEWER1' || val === 'REVIEWER_1' || val === 'GVPB_KIN' || val === 'REVIEW_BLIND' || val === 'PRIVATE_REVIEWER') return 'REVIEWER_1';
    if (val === 'REVIEWER2' || val === 'REVIEWER_2' || val === 'GVPB_2' || val === 'GVPB2' || val === 'GVPB_HOIDONG') return 'REVIEWER_2';
    if (val === 'COUNCIL' || val === 'COUNCIL_MEMBER' || val === 'GV_HOIDONG' || val === 'HOIDONG') return 'COUNCIL';
    return 'SUPERVISOR';
  };

  const getStudentFailInfo = (thesis, studentIndex) => {
    const sc = thesis?.scores || {};
    const isSv2 = studentIndex === 2;
    const isFailed = Boolean(isSv2 ? sc.isStudent2Failed : sc.isStudent1Failed);
    if (!isFailed) {
      return {
        isFailed: false,
        stages: [],
        failedAtSupervisor: false,
        failedAtReviewer1: false,
        failedAtReviewer2: false,
        failedAtReviewer: false,
        failedAtCouncil: false,
        badgeLabel: '',
      };
    }
    const rawStages = isSv2 ? sc.student2FailedStages : sc.student1FailedStages;
    const singleStage = isSv2 ? sc.student2FailedStage : sc.student1FailedStage;
    const stages = (
      Array.isArray(rawStages) && rawStages.length > 0
        ? rawStages
        : singleStage
          ? [singleStage]
          : []
    ).map((st) => normalizeGradeBoxStage(st));

    const failedAtSupervisor = stages.includes('SUPERVISOR');
    const failedAtReviewer1 = stages.includes('REVIEWER_1');
    const failedAtReviewer2 = stages.includes('REVIEWER_2');
    const failedAtReviewer = failedAtReviewer1 || failedAtReviewer2;
    const failedAtCouncil = stages.includes('COUNCIL');

    const badgeLabel = failedAtSupervisor
      ? 'RỚT tại GVHD (0 điểm)'
      : failedAtReviewer1
        ? 'RỚT tại GVPB 1 (0 điểm)'
        : failedAtReviewer2
          ? 'RỚT tại GVPB 2 (0 điểm)'
          : failedAtCouncil
            ? 'RỚT tại Hội đồng (0 điểm)'
            : 'Đã đánh dấu rớt (0 điểm)';

    return {
      isFailed: true,
      stages,
      failedAtSupervisor,
      failedAtReviewer1,
      failedAtReviewer2,
      failedAtReviewer,
      failedAtCouncil,
      badgeLabel,
    };
  };

  const getCurrentLecturerIds = () =>
    [
      user?._id,
      user?.id,
      user?.userId,
      user?.lecturerId,
      user?.lecturer?._id,
      data?.lecturer?._id,
    ]
      .filter(Boolean)
      .map((v) => v.toString());

  const matchesCurrentLecturerRef = (lecRef) => {
    if (!lecRef) return false;
    const currentIds = getCurrentLecturerIds();
    if (currentIds.length === 0) return false;
    const candidateIds = [
      lecRef?._id,
      lecRef?.id,
      lecRef?.lecturerId?._id,
      lecRef?.lecturerId?.id,
      typeof lecRef?.lecturerId === 'string' ? lecRef.lecturerId : null,
      lecRef?.userId?._id,
      lecRef?.userId?.id,
      typeof lecRef?.userId === 'string' ? lecRef.userId : null,
      typeof lecRef === 'string' ? lecRef : null,
    ]
      .filter(Boolean)
      .map((v) => v.toString());
    return candidateIds.some((cid) => currentIds.includes(cid));
  };

  const isAssignedSupervisorForThesis = (thesis) => {
    if (!thesis) return false;
    if (thesis.supervisorId) return matchesCurrentLecturerRef(thesis.supervisorId);
    return Boolean(thesis.isSupervisor);
  };

  const isAssignedReviewer1ForThesis = (thesis) => {
    if (!thesis) return false;
    const hasRevRefs = Boolean(
      thesis.reviewer1Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer))
    );
    if (!hasRevRefs) return Boolean(thesis.isReviewer1);
    return (
      matchesCurrentLecturerRef(thesis.reviewer1Id) ||
      (Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some((r) => r.isPrivateReviewer && matchesCurrentLecturerRef(r.lecturerId)))
    );
  };

  const isAssignedReviewer2ForThesis = (thesis) => {
    if (!thesis) return false;
    const hasRevRefs = Boolean(
      thesis.reviewer2Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer))
    );
    if (!hasRevRefs) return Boolean(thesis.isReviewer2);
    return (
      matchesCurrentLecturerRef(thesis.reviewer2Id) ||
      (Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some((r) => r.isCouncilReviewer && matchesCurrentLecturerRef(r.lecturerId)))
    );
  };

  const isAssignedCouncilForThesis = (thesis) => {
    if (!thesis) return false;
    if (Array.isArray(thesis.councilId?.lecturers) && thesis.councilId.lecturers.length > 0) {
      return thesis.councilId.lecturers.some((m) => matchesCurrentLecturerRef(m.lecturerId || m));
    }
    if (Array.isArray(thesis.council?.lecturers) && thesis.council.lecturers.length > 0) {
      return thesis.council.lecturers.some((m) => matchesCurrentLecturerRef(m.lecturerId || m));
    }
    return Boolean(thesis.isCouncilMember || thesis.isCouncil);
  };

  const canMarkStudentFailInGradeBox = (thesis, studentIndex, role) => {
    if (!thesis) return false;
    if (!['LECTURER', 'TBM'].includes(user?.role)) return false;

    const isFailed = studentIndex === 2
      ? Boolean(thesis.scores?.isStudent2Failed)
      : Boolean(thesis.scores?.isStudent1Failed);
    if (isFailed) return false;

    if (thesis.academicTermId?.status === 'CLOSED') return false;
    if (thesis.status === 'COMPLETED' || thesis.status === 'REJECTED') return false;
    if (!gradingPeriodStatus.canGrade) return false;

    const stage = normalizeGradeBoxStage(role);
    const studentKey = studentIndex === 2 ? 'student2' : 'student1';
    const isStagePublished =
      (stage === 'SUPERVISOR' && Boolean(thesis.publishedScores?.supervisorScore)) ||
      (stage === 'REVIEWER_1' && (Boolean(thesis.publishedScores?.reviewer1Score) || Boolean(thesis.publishedScores?.reviewerScore))) ||
      (stage === 'REVIEWER_2' && (Boolean(thesis.publishedScores?.reviewer2Score) || Boolean(thesis.publishedScores?.reviewerScore))) ||
      (stage === 'COUNCIL' && Boolean(thesis.publishedScores?.councilScore));
    if (
      thesis.publishedScores?.finalScore ||
      thesis.studentScoreStatus?.[studentKey]?.status === 'PUBLISHED' ||
      isStagePublished
    ) {
      return false;
    }

    if (stage === 'SUPERVISOR') {
      if (!isAssignedSupervisorForThesis(thesis)) return false;
      const isPBKAssigned = Boolean(
        thesis.reviewer1Id ||
        thesis.reviewer2Id ||
        (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0) ||
        thesis.status === 'ASSIGNED_REVIEWERS' ||
        thesis.status === 'DEFENSE' ||
        thesis.status === 'COMPLETED'
      );
      if (isPBKAssigned || thesis.scores?.isSupervisorScoreLocked) return false;
      return true;
    }

    if (stage === 'REVIEWER_1') {
      if (!isAssignedReviewer1ForThesis(thesis)) return false;
      if (isThesisAssignedToCouncil(thesis)) return false;
      if (thesis.scores?.isReviewer1ScoreLocked) return false;
      return true;
    }

    if (stage === 'REVIEWER_2') {
      if (!isAssignedReviewer2ForThesis(thesis)) return false;
      if (isThesisAssignedToCouncil(thesis)) return false;
      if (thesis.scores?.isReviewer2ScoreLocked) return false;
      return true;
    }

    if (stage === 'COUNCIL') {
      if (!isAssignedCouncilForThesis(thesis)) return false;
      return true;
    }

    return false;
  };

  const canReopenStudentInGradeBox = (thesis, studentIndex) => {
    // CHỈ Trưởng Bộ Môn (TBM) mới có quyền "Bỏ đánh rớt" (trên tất cả đề tài)
    if (user?.role !== 'TBM') return false;
    if (!thesis) return false;

    const isFailed = studentIndex === 2
      ? Boolean(thesis.scores?.isStudent2Failed)
      : Boolean(thesis.scores?.isStudent1Failed);
    if (!isFailed) return false;

    if (thesis.academicTermId?.status === 'CLOSED') return false;
    if (thesis.status === 'COMPLETED' || thesis.status === 'REJECTED') return false;

    const studentKey = studentIndex === 2 ? 'student2' : 'student1';
    if (thesis.publishedScores?.finalScore || thesis.studentScoreStatus?.[studentKey]?.status === 'PUBLISHED') {
      return false;
    }

    return true;
  };

  const handleRequestReopenStudent = (thesis, studentIndex, studentName) => {
    if (user?.role !== 'TBM') return;
    setConfirmReopenDialog({
      isOpen: true,
      thesis,
      studentIndex,
      studentName,
      loading: false,
    });
  };

  const handleConfirmReopenStudent = async () => {
    if (user?.role !== 'TBM') return;
    if (!confirmReopenDialog.thesis || !confirmReopenDialog.studentIndex || confirmReopenDialog.loading) return;
    setConfirmReopenDialog((prev) => ({ ...prev, loading: true }));
    try {
      const res = await thesisApi.unmarkStudentFail(confirmReopenDialog.thesis._id, {
        studentIndex: confirmReopenDialog.studentIndex,
      });
      if (res.success) {
        showToast(
          `Đã bỏ đánh rớt cho sinh viên ${confirmReopenDialog.studentName}. Giảng viên có thể nhập lại điểm.`,
          'success'
        );
        if (gradeBoxThesis && gradeBoxThesis._id === confirmReopenDialog.thesis._id) {
          const updated = res.data || confirmReopenDialog.thesis;
          setGradeBoxThesis(updated);
          if (confirmReopenDialog.studentIndex === 1) {
            setGradeSv1('');
          } else {
            setGradeSv2('');
          }
        }
        setConfirmReopenDialog({ isOpen: false, thesis: null, studentIndex: null, studentName: '', loading: false });
        fetchAssignedTheses(true);
      }
    } catch (err) {
      showToast(err.message || 'Bỏ đánh rớt thất bại', 'error');
      setConfirmReopenDialog((prev) => ({ ...prev, loading: false }));
    }
  };

  // Open Grade Box Modal
  const handleOpenGradeBox = (thesis, targetRole = null) => {
    const resolvedReviewBlindRole =
      thesis?.isReviewer2 && !thesis?.isReviewer1 ? 'REVIEWER2' : 'REVIEWER1';
    const role =
      targetRole ||
      (activeTab === 'REVIEWER_1'
        ? 'REVIEWER1'
        : activeTab === 'REVIEW_BLIND'
          ? resolvedReviewBlindRole
          : activeTab === 'COUNCIL'
            ? 'COUNCIL'
            : activeTab === 'REVIEWER_2'
              ? 'REVIEWER2'
              : 'SUPERVISOR');

    const gradeStatus = getGradingStatusForThesis(thesis, role);
    if (!gradeStatus.canGrade) {
      showToast(gradeStatus.reason || 'Chưa thể chấm điểm ở giai đoạn này', 'warning');
      return;
    }

    if (activeTab === 'SUPERVISOR' && !targetRole) {
      navigate(`/lecturer/theses/${thesis._id}/evaluate`);
      return;
    }
    setGradeBoxThesis(thesis);
    setGradeBoxRole(role);

    const isTwo = thesis.studentCount === 2 && thesis.secondStudentId;
    let s1 = '';
    let s2 = '';
    let c = '';

    if (role === 'SUPERVISOR') {
      s1 = thesis.scores?.student1SupervisorScore !== null && thesis.scores?.student1SupervisorScore !== undefined
        ? thesis.scores.student1SupervisorScore
        : !isTwo && thesis.scores?.supervisorScore !== null && thesis.scores?.supervisorScore !== undefined
          ? thesis.scores.supervisorScore
          : '';
      s2 = thesis.scores?.student2SupervisorScore !== null && thesis.scores?.student2SupervisorScore !== undefined
        ? thesis.scores.student2SupervisorScore
        : '';
      c = thesis.supervisorComment || thesis.scores?.supervisorComment || '';
    } else if (role === 'REVIEWER1') {
      s1 = thesis.scores?.student1Reviewer1Score !== null && thesis.scores?.student1Reviewer1Score !== undefined
        ? thesis.scores.student1Reviewer1Score
        : !isTwo && thesis.scores?.reviewer1Score !== null && thesis.scores?.reviewer1Score !== undefined
          ? thesis.scores.reviewer1Score
          : '';
      s2 = thesis.scores?.student2Reviewer1Score !== null && thesis.scores?.student2Reviewer1Score !== undefined
        ? thesis.scores.student2Reviewer1Score
        : '';
      c = thesis.reviewer1Comment || thesis.scores?.reviewer1Comment || '';
    } else if (role === 'REVIEWER2') {
      s1 = thesis.scores?.student1Reviewer2Score !== null && thesis.scores?.student1Reviewer2Score !== undefined
        ? thesis.scores.student1Reviewer2Score
        : !isTwo && thesis.scores?.reviewer2Score !== null && thesis.scores?.reviewer2Score !== undefined
          ? thesis.scores.reviewer2Score
          : '';
      s2 = thesis.scores?.student2Reviewer2Score !== null && thesis.scores?.student2Reviewer2Score !== undefined
        ? thesis.scores.student2Reviewer2Score
        : '';
      c = thesis.reviewer2Comment || thesis.scores?.reviewer2Comment || '';
    } else if (role === 'COUNCIL' || role === 'COUNCIL_MEMBER') {
      const myEntry = Array.isArray(thesis.scores?.councilLecturerScores)
        ? thesis.scores.councilLecturerScores.find((e) => isSameLecturer(e, user, data?.lecturer))
        : null;
      s1 = myEntry?.student1Score !== null && myEntry?.student1Score !== undefined
        ? myEntry.student1Score
        : !isTwo && myEntry?.score !== null && myEntry?.score !== undefined
          ? myEntry.score
          : '';
      s2 = myEntry?.student2Score !== null && myEntry?.student2Score !== undefined
        ? myEntry.student2Score
        : '';
      c = myEntry?.comment || '';
    }

    const sv1Fail = getStudentFailInfo(thesis, 1);
    const sv2Fail = getStudentFailInfo(thesis, 2);
    const currentStage = normalizeGradeBoxStage(role);
    const sv1FailedAtCurrent = sv1Fail.isFailed && sv1Fail.stages.includes(currentStage);
    const sv2FailedAtCurrent = sv2Fail.isFailed && sv2Fail.stages.includes(currentStage);

    setGradeSv1(
      sv1FailedAtCurrent
        ? '0'
        : sv1Fail.isFailed
          ? ''
          : (s1 !== '' && s1 !== null && s1 !== undefined ? String(s1) : '')
    );
    setGradeSv2(
      sv2FailedAtCurrent
        ? '0'
        : sv2Fail.isFailed
          ? ''
          : (s2 !== '' && s2 !== null && s2 !== undefined ? String(s2) : '')
    );
    setGradeComment(c || '');
    setGradeBoxOpen(true);
  };

  const handleConfirmGradeBox = async (e) => {
    if (e) e.preventDefault();
    if (!gradeBoxThesis) return;
    const currentGradeStatus = getGradingStatusForThesis(gradeBoxThesis, gradeBoxRole);
    if (!currentGradeStatus.canGrade) {
      showToast(currentGradeStatus.reason || 'Không thể chỉnh sửa điểm ở giai đoạn này', 'warning');
      return;
    }
    if (!gradingPeriodStatus.canGrade) {
      showToast(gradingPeriodStatus.statusText || 'Hiện không nằm trong thời gian nhập điểm', 'error');
      return;
    }

    const isTwo = gradeBoxThesis.studentCount === 2 && gradeBoxThesis.secondStudentId;
    const sv1Fail = getStudentFailInfo(gradeBoxThesis, 1);
    const sv2Fail = getStudentFailInfo(gradeBoxThesis, 2);
    const isSv1Failed = sv1Fail.isFailed;
    const isSv2Failed = sv2Fail.isFailed;

    let val1 = null;
    if (isSv1Failed) {
      val1 = null;
    } else {
      if (gradeSv1 === '' || gradeSv1 === null || gradeSv1 === undefined) {
        showToast('Vui lòng nhập điểm cho Sinh viên 1 (SV1)!', 'warning');
        return;
      }
      val1 = Number(gradeSv1);
      if (isNaN(val1) || val1 < 0 || val1 > 10) {
        showToast('Điểm số SV1 phải là số hợp lệ từ 0 đến 10', 'warning');
        return;
      }
    }

    let val2 = null;
    if (isTwo) {
      if (isSv2Failed) {
        val2 = null;
      } else {
        if (gradeSv2 === '' || gradeSv2 === null || gradeSv2 === undefined) {
          showToast('Vui lòng nhập điểm cho Sinh viên 2 (SV2)!', 'warning');
          return;
        }
        val2 = Number(gradeSv2);
        if (isNaN(val2) || val2 < 0 || val2 > 10) {
          showToast('Điểm số SV2 phải là số hợp lệ từ 0 đến 10', 'warning');
          return;
        }
      }
    }

    let avgScore = 0;
    if (isTwo) {
      if (isSv1Failed && !isSv2Failed) {
        avgScore = val2;
      } else if (isSv2Failed && !isSv1Failed) {
        avgScore = val1;
      } else if (isSv1Failed && isSv2Failed) {
        avgScore = 0;
      } else {
        avgScore = val1 !== null && val2 !== null ? Number(((val1 + val2) / 2).toFixed(2)) : (val1 ?? val2 ?? 0);
      }
    } else {
      avgScore = isSv1Failed ? 0 : val1;
    }

    setGradeSaving(true);
    try {
      const res = await thesisApi.gradeThesis(gradeBoxThesis._id, {
        score: avgScore,
        student1Score: val1,
        student2Score: val2,
        comment: gradeComment.trim(),
        roleType: gradeBoxRole,
      });

      if (res.success) {
        const updatedThesis = res.data;
        if (updatedThesis?._id) {
          const mergeThesis = (t) =>
            t && String(t._id) === String(updatedThesis._id)
              ? {
                  ...t,
                  ...updatedThesis,
                  scores: updatedThesis.scores || t.scores,
                  isSupervisor: t.isSupervisor,
                  isReviewer1: t.isReviewer1,
                  isReviewer2: t.isReviewer2,
                  roles: t.roles,
                }
              : t;
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  theses: Array.isArray(prev.theses) ? prev.theses.map(mergeThesis) : prev.theses,
                  supervisedTheses: Array.isArray(prev.supervisedTheses)
                    ? prev.supervisedTheses.map(mergeThesis)
                    : prev.supervisedTheses,
                  reviewer1Theses: Array.isArray(prev.reviewer1Theses)
                    ? prev.reviewer1Theses.map(mergeThesis)
                    : prev.reviewer1Theses,
                  reviewer2Theses: Array.isArray(prev.reviewer2Theses)
                    ? prev.reviewer2Theses.map(mergeThesis)
                    : prev.reviewer2Theses,
                }
              : prev
          );
          setTargetThesis((prev) => mergeThesis(prev));
        }
        showToast(`Đã lưu điểm thành công cho đề tài "${gradeBoxThesis.thesisTitle}"!`, 'success');
        setGradeBoxOpen(false);
        setGradeBoxThesis(null);
        await fetchAssignedTheses(true);
      }
    } catch (err) {
      showToast(err.message || 'Lưu điểm thất bại', 'error');
    } finally {
      setGradeSaving(false);
    }
  };

  const handleOpenAccept = (thesis) => {
    setTargetThesis(thesis);
    setAcceptModalOpen(true);
  };

  const handleConfirmAccept = async () => {
    if (!targetThesis) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.supervisorAccept(targetThesis._id);
      if (res.success) {
        showToast('Đã chấp nhận hướng dẫn đề tài khóa luận thành công!', 'success');
        setAcceptModalOpen(false);
        setTargetThesis(null);
        fetchAssignedTheses();
      }
    } catch (err) {
      showToast(err.message || 'Không thể chấp nhận hướng dẫn đề tài', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenReject = (thesis) => {
    setTargetThesis(thesis);
    setRejectReason('');
    setRejectModalOpen(true);
  };

  const handleConfirmReject = async (e) => {
    if (e) e.preventDefault();
    if (!rejectReason || !rejectReason.trim()) {
      showToast('Vui lòng nhập lý do từ chối hướng dẫn', 'warning');
      return;
    }
    if (!targetThesis) return;

    setActionLoading(true);
    try {
      const res = await thesisApi.supervisorReject(targetThesis._id, {
        reason: rejectReason.trim(),
      });
      if (res.success) {
        showToast('Đã từ chối hướng dẫn đề tài', 'info');
        setRejectModalOpen(false);
        setTargetThesis(null);
        setRejectReason('');
        fetchAssignedTheses();
      }
    } catch (err) {
      showToast(err.message || 'Không thể từ chối đề tài', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenCancel = (thesis) => {
    if (isThesisGraded(thesis)) {
      showToast('Không thể hủy đề tài do đề tài đã có điểm đánh giá', 'warning');
      return;
    }
    setCancelThesisTarget(thesis);
    setCancelThesisReason('');
    setCancelModalOpen(true);
  };

  const handleConfirmCancel = async (e) => {
    if (e) e.preventDefault();
    if (!cancelThesisTarget) return;
    if (isThesisGraded(cancelThesisTarget)) {
      showToast('Không thể hủy đề tài do đề tài đã có điểm đánh giá', 'warning');
      return;
    }
    if (!cancelThesisReason || !cancelThesisReason.trim()) {
      showToast('Vui lòng nhập lý do hủy đề tài', 'warning');
      return;
    }

    setActionLoading(true);
    try {
      const res = await thesisApi.supervisorCancel(cancelThesisTarget._id, {
        reason: cancelThesisReason.trim(),
      });
      if (res.success) {
        showToast(res.message || 'Đã hủy đề tài và giải phóng trạng thái đăng ký của sinh viên', 'success');
        setCancelModalOpen(false);
        setCancelThesisTarget(null);
        setCancelThesisReason('');
        fetchAssignedTheses();
      }
    } catch (err) {
      showToast(err.message || 'Không thể hủy đề tài', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenDetail = (thesis) => {
    setTargetThesis(thesis);
    const startVal = thesis.startDate || thesis.academicTermId?.startDate || '';
    const endVal = thesis.endDate || thesis.academicTermId?.endDate || '';
    setDetailStartDate(startVal ? (typeof startVal === 'string' ? startVal.split('T')[0] : new Date(startVal).toISOString().split('T')[0]) : '');
    setDetailEndDate(endVal ? (typeof endVal === 'string' ? endVal.split('T')[0] : new Date(endVal).toISOString().split('T')[0]) : '');
    setEditingTimeline(false);
    setDetailModalOpen(true);
  };

  const handleSaveDetailTimeline = async () => {
    if (!targetThesis?._id || !detailStartDate || !detailEndDate) {
      showToast('Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc', 'warning');
      return;
    }
    if (new Date(detailStartDate) >= new Date(detailEndDate)) {
      showToast('Ngày kết thúc phải diễn ra sau ngày bắt đầu', 'error');
      return;
    }

    setSavingDetailTimeline(true);
    try {
      const res = await thesisProgressApi.updateTimeline(targetThesis._id, {
        startDate: detailStartDate,
        endDate: detailEndDate,
      });

      if (res.success) {
        showToast('Cập nhật thời gian thực hiện KLTN thành công!', 'success');
        setEditingTimeline(false);
        setTargetThesis((prev) => ({
          ...prev,
          startDate: detailStartDate,
          endDate: detailEndDate,
        }));
        fetchAssignedTheses(true);
      }
    } catch (err) {
      showToast(err.message || 'Không thể cập nhật thời gian', 'error');
    } finally {
      setSavingDetailTimeline(false);
    }
  };

  const formatLecturerDisplay = (lecturer) => {
    if (!lecturer) return 'Chưa phân công';
    return lecturer.userId?.fullName || lecturer.fullName || lecturer.name || 'Giảng viên';
  };

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  // Reviewer 1 Display Name
  const getReviewer1Display = (item) => {
    if (!item) return 'Chưa phân công';
    if (item.reviewer1Id) {
      return item.reviewer1Id.userId?.fullName || item.reviewer1Id.fullName || 'Giảng viên';
    }
    if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
      const priv = item.reviewers.find((r) => r.isPrivateReviewer && r.lecturerId);
      if (priv) {
        const lec = priv.lecturerId;
        return lec.userId?.fullName || lec.fullName || 'Giảng viên';
      }
    }
    return 'Chưa phân công';
  };

  // Reviewer 2 Display Name
  const getReviewer2Display = (item) => {
    if (!item) return 'Chưa phân công';
    if (item.reviewer2Id) {
      return item.reviewer2Id.userId?.fullName || item.reviewer2Id.fullName || 'Giảng viên';
    }
    if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
      const coun = item.reviewers.find((r) => r.isCouncilReviewer && r.lecturerId);
      if (coun) {
        const lec = coun.lecturerId;
        return lec.userId?.fullName || lec.fullName || 'Giảng viên';
      }
    }
    return 'Chưa phân công';
  };



  // 4. Tổng điểm: Hiển thị khi đã công bố đầy đủ hoặc hoàn tất chấm
  const renderFinalScore = (item) => {
    const globalPub = publishedScores['GLOBAL_ALL'] || {};
    const thesisPub = publishedScores[item._id] || {};
    const dbPub = item.publishedScores || {};
    const sv1Published = item.studentScoreStatus?.student1?.status === 'PUBLISHED';
    const sv2Published = item.studentScoreStatus?.student2?.status === 'PUBLISHED';

    const isFinalPublished = Boolean(
      item.status === 'COMPLETED' ||
      dbPub.finalScore ||
      sv1Published ||
      sv2Published ||
      thesisPub.finalScore ||
      globalPub.finalScore
    );
    const isPB1Published = Boolean(
      dbPub.reviewer1Score ||
      dbPub.reviewerScore ||
      dbPub.reviewer2Score ||
      thesisPub.reviewer1Score ||
      thesisPub.reviewerScore ||
      thesisPub.reviewer2Score ||
      globalPub.reviewer1Score ||
      globalPub.reviewerScore ||
      globalPub.reviewer2Score
    );
    const isCouncilPublished = Boolean(
      dbPub.councilScore ||
      thesisPub.councilScore ||
      globalPub.councilScore
    );

    const hasVal = (v) => v !== null && v !== undefined && v !== '' && !isNaN(Number(v));
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const sv1Fail = getStudentFailInfo(item, 1);
    const sv2Fail = getStudentFailInfo(item, 2);

    const s1 = sv1Fail.isFailed
      ? 0
      : hasVal(item.scores?.student1FinalScore)
        ? Number(item.scores.student1FinalScore)
        : !isTwo && hasVal(item.scores?.finalScore)
          ? Number(item.scores.finalScore)
          : null;
    const s2 = !isTwo
      ? null
      : sv2Fail.isFailed
        ? 0
        : hasVal(item.scores?.student2FinalScore)
          ? Number(item.scores.student2FinalScore)
          : null;

    // Không làm lộ điểm nếu các thành phần chưa công bố (nhưng nếu đã có điểm tổng kết trong DB và đã công bố theo DB hoặc local thì hiển thị)
    if (!isFinalPublished && (!isPB1Published || !isCouncilPublished)) {
      return (
        <span
          className="text-amber-700 bg-amber-50 text-[10px] font-semibold px-2 py-0.5 rounded border border-amber-200 inline-block"
          title="Tổng điểm chưa được công bố"
        >
          Chưa công bố
        </span>
      );
    }

    if (isTwo) {
      if (s1 === null && s2 === null) {
        return <span className="text-slate-400 italic text-[11px]">Chưa hoàn tất</span>;
      }
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv1Fail.isFailed
                ? 'text-rose-700 bg-rose-50 border-rose-200'
                : 'text-emerald-800 bg-emerald-50 border-emerald-300'
            }`}
            title="Tổng điểm SV1"
          >
            SV1: {sv1Fail.isFailed ? '0 (Rớt)' : (s1 !== null ? s1 : '—')}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv2Fail.isFailed
                ? 'text-rose-700 bg-rose-50 border-rose-200'
                : 'text-emerald-800 bg-emerald-50 border-emerald-300'
            }`}
            title="Tổng điểm SV2"
          >
            SV2: {sv2Fail.isFailed ? '0 (Rớt)' : (s2 !== null ? s2 : '—')}
          </span>
        </div>
      );
    }

    if (s1 !== null) {
      return (
        <span
          className={`font-extrabold font-mono text-xs px-2.5 py-1 rounded-lg border shadow-2xs ${
            sv1Fail.isFailed
              ? 'text-rose-700 bg-rose-50 border-rose-200'
              : 'text-emerald-800 bg-emerald-50 border-emerald-300'
          }`}
        >
          {sv1Fail.isFailed ? '0 (Rớt)' : s1}
        </span>
      );
    }

    return <span className="text-slate-400 italic text-[11px]">Chưa hoàn tất</span>;
  };

  // 1. Điểm GVHD: Ghi nhận trực tiếp khi chấm xong
  const renderSupervisorScore = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const s1 = item.scores?.student1SupervisorScore ?? item.scores?.supervisorScore;
    const s2 = item.scores?.student2SupervisorScore;

    if (s1 === null || s1 === undefined || s1 === '') {
      return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
    }

    if (isTwo && s2 !== null && s2 !== undefined && s2 !== '') {
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV1">
            SV1: {s1}
          </span>
          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV2">
            SV2: {s2}
          </span>
        </div>
      );
    }

    return (
      <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
        {s1}
      </span>
    );
  };

  // 2. Điểm Phản biện 1 (GVPB 1)
  const renderReviewer1Score = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const s1 = isTwo
      ? item.scores?.student1Reviewer1Score
      : (item.scores?.student1Reviewer1Score ?? item.scores?.reviewer1Score);
    const s2 = item.scores?.student2Reviewer1Score;
    const hasS1 = s1 !== null && s1 !== undefined && s1 !== '';
    const hasS2 = s2 !== null && s2 !== undefined && s2 !== '';
    const sv1Fail = getStudentFailInfo(item, 1);
    const sv2Fail = getStudentFailInfo(item, 2);

    if (isTwo) {
      if (!hasS1 && !hasS2 && !sv1Fail.failedAtSupervisor && !sv2Fail.failedAtSupervisor) {
        return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
      }
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv1Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm SV1"
          >
            SV1: {sv1Fail.failedAtSupervisor ? 'Rớt GVHD' : (hasS1 ? s1 : '—')}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv2Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm SV2"
          >
            SV2: {sv2Fail.failedAtSupervisor ? 'Rớt GVHD' : (hasS2 ? s2 : '—')}
          </span>
        </div>
      );
    }

    if (!hasS1) {
      return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
    }

    return (
      <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
        {s1}
      </span>
    );
  };

  // 2b. Điểm Phản biện 2 (GVPB 2)
  const renderReviewer2Score = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const s1 = isTwo
      ? item.scores?.student1Reviewer2Score
      : (item.scores?.student1Reviewer2Score ?? item.scores?.reviewer2Score);
    const s2 = item.scores?.student2Reviewer2Score;
    const hasS1 = s1 !== null && s1 !== undefined && s1 !== '';
    const hasS2 = s2 !== null && s2 !== undefined && s2 !== '';
    const sv1Fail = getStudentFailInfo(item, 1);
    const sv2Fail = getStudentFailInfo(item, 2);

    if (isTwo) {
      if (!hasS1 && !hasS2 && !sv1Fail.failedAtSupervisor && !sv2Fail.failedAtSupervisor) {
        return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
      }
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv1Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm SV1"
          >
            SV1: {sv1Fail.failedAtSupervisor ? 'Rớt GVHD' : (hasS1 ? s1 : '—')}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv2Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm SV2"
          >
            SV2: {sv2Fail.failedAtSupervisor ? 'Rớt GVHD' : (hasS2 ? s2 : '—')}
          </span>
        </div>
      );
    }

    if (!hasS1) {
      return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
    }

    return (
      <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
        {s1}
      </span>
    );
  };

  // 2c. Điểm phản biện kín tổng hợp (Nếu phân công 2 GVPB thì trung bình cộng khi cả 2 chấm xong; nếu phân công 1 GVPB thì lấy điểm của 1 GVPB đó)
  const renderCombinedReviewerScore = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const s1_pb1 = isTwo
      ? item.scores?.student1Reviewer1Score
      : (item.scores?.student1Reviewer1Score ?? item.scores?.reviewer1Score);
    const s1_pb2 = isTwo
      ? item.scores?.student1Reviewer2Score
      : (item.scores?.student1Reviewer2Score ?? item.scores?.reviewer2Score);
    const s2_pb1 = item.scores?.student2Reviewer1Score;
    const s2_pb2 = item.scores?.student2Reviewer2Score;
    const sv1Fail = getStudentFailInfo(item, 1);
    const sv2Fail = getStudentFailInfo(item, 2);

    const hasAssignedRev1 = Boolean(
      item.reviewer1Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const hasAssignedRev2 = Boolean(
      item.reviewer2Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    const calcCombined = (pb1, pb2, failInfo) => {
      if (failInfo?.failedAtSupervisor) return null;
      if (failInfo?.failedAtReviewer) return 0;
      const has1 = pb1 !== null && pb1 !== undefined && pb1 !== '' && !isNaN(Number(pb1));
      const has2 = pb2 !== null && pb2 !== undefined && pb2 !== '' && !isNaN(Number(pb2));

      if (hasAssignedRev1 && hasAssignedRev2) {
        if (has1 && has2) {
          return Number(((Number(pb1) + Number(pb2)) / 2).toFixed(2));
        }
        return null;
      }
      if (hasAssignedRev1 && has1) {
        return Number(Number(pb1).toFixed(2));
      }
      if (hasAssignedRev2 && has2) {
        return Number(Number(pb2).toFixed(2));
      }
      return null;
    };

    const c1 = calcCombined(s1_pb1, s1_pb2, sv1Fail);
    const c2 = isTwo ? calcCombined(s2_pb1, s2_pb2, sv2Fail) : null;

    if (isTwo) {
      if (c1 === null && c2 === null) {
        return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
      }
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv1Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm PB kín SV1"
          >
            SV1: {sv1Fail.failedAtSupervisor ? 'Rớt GVHD' : (c1 !== null ? c1 : '—')}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-bold border ${
              sv2Fail.failedAtSupervisor
                ? 'text-rose-600 bg-rose-50 border-rose-200'
                : 'text-[#102d7d] bg-blue-50 border-blue-200'
            }`}
            title="Điểm PB kín SV2"
          >
            SV2: {sv2Fail.failedAtSupervisor ? 'Rớt GVHD' : (c2 !== null ? c2 : '—')}
          </span>
        </div>
      );
    }

    if (c1 !== null) {
      return (
        <span className="font-extrabold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 shadow-2xs">
          {c1}
        </span>
      );
    }

    return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
  };

  // Helper lấy thông tin điểm của một thành viên Hội đồng bất kỳ cho đề tài (không giới hạn số thành viên)
  const getCouncilMemberScoreInfo = (item, targetLec) => {
    if (!item || !targetLec) {
      return { entry: null, s1: null, s2: null, hasScore: false, hasAnyScore: false };
    }

    const councilScores = Array.isArray(item.scores?.councilLecturerScores)
      ? item.scores.councilLecturerScores.filter(
          (e) =>
            e &&
            ((e.score !== null && e.score !== undefined && e.score !== '') ||
              (e.student1Score !== null && e.student1Score !== undefined && e.student1Score !== '') ||
              (e.student2Score !== null && e.student2Score !== undefined && e.student2Score !== ''))
        )
      : [];

    const entry = councilScores.find((e) => matchTwoLecturers(targetLec, e)) || null;

    let s1 = null;
    let s2 = null;

    if (entry) {
      s1 =
        entry.student1Score !== null && entry.student1Score !== undefined && entry.student1Score !== ''
          ? Number(entry.student1Score)
          : entry.score !== null && entry.score !== undefined && entry.score !== ''
          ? Number(entry.score)
          : null;
      s2 =
        entry.student2Score !== null && entry.student2Score !== undefined && entry.student2Score !== ''
          ? Number(entry.student2Score)
          : null;
    }

    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const validS1 = s1 !== null && !isNaN(s1);
    const validS2 = s2 !== null && !isNaN(s2);
    const hasScore = validS1 && (!isTwo || validS2);
    const hasAnyScore = validS1 || validS2;

    return { entry, s1: validS1 ? s1 : null, s2: validS2 ? s2 : null, hasScore, hasAnyScore };
  };

  // Helper lấy thông tin điểm của Giảng viên Hội đồng theo vị trí (lecIndex: 0 hoặc 1)
  const getCouncilLecturerScoreInfo = (item, lecIndex) => {
    const council = activeCouncil || effectiveActiveCouncil || getAssignedCouncil(item);
    const targetLec = Array.isArray(council?.lecturers) ? council.lecturers[lecIndex] : null;
    return getCouncilMemberScoreInfo(item, targetLec);
  };

  // 3a. Điểm của từng Giảng viên Hội đồng (GVHĐ 1 - index 0, GVHĐ 2 - index 1)
  const renderCouncilLecturerScore = (item, lecIndex) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const { s1, s2, hasScore } = getCouncilLecturerScoreInfo(item, lecIndex);

    if (!hasScore) {
      return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
    }

    if (isTwo && s2 !== null && !isNaN(s2)) {
      return (
        <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV1">
            SV1: {s1}
          </span>
          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV2">
            SV2: {s2}
          </span>
        </div>
      );
    }

    return (
      <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
        {s1}
      </span>
    );
  };

  // 3b. Điểm Hội đồng tổng hợp (Tính trung bình cộng khi có >= 2 GV Hội đồng đã chấm; tách riêng SV1/SV2 và không chặn SV còn lại khi 1 SV rớt vòng trước)
  const renderCouncilAverageScore = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const sc = item.scores || {};
    const hasVal = (v) => v !== null && v !== undefined && v !== '' && !isNaN(Number(v));
    const sv1Fail = getStudentFailInfo(item, 1);
    const sv2Fail = getStudentFailInfo(item, 2);
    const entries = Array.isArray(sc.councilLecturerScores) ? sc.councilLecturerScores : [];

    const avgForStudent = (studentIndex) => {
      const vals = entries
        .map((e) => {
          if (!e) return null;
          if (studentIndex === 2) return hasVal(e.student2Score) ? Number(e.student2Score) : null;
          return hasVal(e.student1Score)
            ? Number(e.student1Score)
            : !isTwo && hasVal(e.score)
              ? Number(e.score)
              : null;
        })
        .filter((v) => v !== null);
      if (vals.length >= 2) {
        return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
      }
      return null;
    };

    const sv1Blocked = sv1Fail.failedAtSupervisor || sv1Fail.failedAtReviewer;
    const sv2Blocked = sv2Fail.failedAtSupervisor || sv2Fail.failedAtReviewer;

    const c1 = sv1Blocked
      ? null
      : sv1Fail.failedAtCouncil
        ? 0
        : hasVal(sc.student1CouncilScore)
          ? Number(sc.student1CouncilScore)
          : !isTwo && hasVal(sc.councilScore)
            ? Number(sc.councilScore)
            : avgForStudent(1);

    const c2 = !isTwo
      ? null
      : sv2Blocked
        ? null
        : sv2Fail.failedAtCouncil
          ? 0
          : hasVal(sc.student2CouncilScore)
            ? Number(sc.student2CouncilScore)
            : avgForStudent(2);

    const gradedEntryCount = entries.filter(
      (e) => e && (hasVal(e.score) || hasVal(e.student1Score) || hasVal(e.student2Score))
    ).length;

    if (isTwo) {
      if (c1 !== null || c2 !== null) {
        return (
          <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
            <span
              className={`px-1.5 py-0.5 rounded font-bold border ${
                sv1Blocked
                  ? 'text-rose-600 bg-rose-50 border-rose-200'
                  : 'text-[#102d7d] bg-blue-50 border-blue-200'
              }`}
              title="Điểm HĐ SV1"
            >
              SV1: {sv1Fail.failedAtSupervisor ? 'Rớt GVHD' : sv1Fail.failedAtReviewer ? 'Rớt GVPB' : (c1 !== null ? c1 : '—')}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded font-bold border ${
                sv2Blocked
                  ? 'text-rose-600 bg-rose-50 border-rose-200'
                  : 'text-[#102d7d] bg-blue-50 border-blue-200'
              }`}
              title="Điểm HĐ SV2"
            >
              SV2: {sv2Fail.failedAtSupervisor ? 'Rớt GVHD' : sv2Fail.failedAtReviewer ? 'Rớt GVPB' : (c2 !== null ? c2 : '—')}
            </span>
          </div>
        );
      }

      if (gradedEntryCount === 1) {
        return (
          <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-medium border border-amber-200" title="Chờ giảng viên còn lại trong hội đồng chấm điểm để tính điểm hội đồng">
            Chờ GV còn lại
          </span>
        );
      }

      return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
    }

    if (c1 !== null) {
      return (
        <span className="font-extrabold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 shadow-2xs">
          {c1}
        </span>
      );
    }

    if (gradedEntryCount === 1) {
      return (
        <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[10px] font-medium border border-amber-200" title="Chờ giảng viên còn lại trong hội đồng chấm điểm để tính điểm hội đồng">
          Chờ GV còn lại
        </span>
      );
    }

    return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
  };

  // Legacy/Fallback aliases
  const renderCouncilScore = renderCouncilAverageScore;
  const renderMyCouncilScore = (item) => {
    const isTwo = item.studentCount === 2 && item.secondStudentId;
    const myEntry = Array.isArray(item.scores?.councilLecturerScores)
      ? item.scores.councilLecturerScores.find((e) => isSameLecturer(e, user, data?.lecturer))
      : null;

    if (myEntry) {
      const s1 = myEntry.student1Score !== null && myEntry.student1Score !== undefined ? myEntry.student1Score : myEntry.score;
      const s2 = myEntry.student2Score;
      if (isTwo && s2 !== null && s2 !== undefined && s2 !== '') {
        return (
          <div className="flex flex-col items-center gap-0.5 font-mono text-[11px]">
            <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV1">
              SV1: {s1}
            </span>
            <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold" title="Điểm SV2">
              SV2: {s2}
            </span>
          </div>
        );
      }
      return (
        <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
          {s1}
        </span>
      );
    }

    return <span className="text-slate-400 italic text-[11px]">Chưa chấm</span>;
  };

  const isTopicsView = activeTab === 'MY_TOPICS' || location.search.includes('tab=topics');
  const isCouncilTab = activeTab === 'COUNCIL' || location.search.includes('tab=council');
  const isReviewView =
    activeTab === 'REVIEW_BLIND' ||
    activeTab === 'REVIEWER_1' ||
    activeTab === 'REVIEWER_2' ||
    activeTab === 'COUNCIL' ||
    location.search.includes('tab=review') ||
    location.search.includes('tab=reviewer1') ||
    location.search.includes('tab=reviewer2') ||
    location.search.includes('tab=council');
  const isEvaluationView = location.search.includes('view=evaluation');
  const isSupervisorPage =
    (activeTab === 'SUPERVISOR' || location.search.includes('tab=supervisor') || (!location.search && !isTopicsView && !isReviewView && !isEvaluationView)) &&
    !isTopicsView &&
    !isReviewView &&
    !isEvaluationView;

  // Xuất danh sách đề tài hướng dẫn (tab=supervisor) - chỉ xuất các đề tài đang hiển thị trong bảng theo bộ lọc/tìm kiếm
  const [exportingTheses, setExportingTheses] = useState(false);

  const handleExportTheses = () => {
    const listToExport = filteredSupervisedTheses || [];

    if (!listToExport || listToExport.length === 0) {
      showToast('Không có dữ liệu đề tài phù hợp để xuất file', 'info');
      return;
    }

    try {
      setExportingTheses(true);
      const termCode = currentTerm?.code ? currentTerm.code.replace(/[^a-zA-Z0-9_-]/g, '_') : 'HocKy';
      const termName = currentTerm?.name ? `${currentTerm.name} - ${currentTerm.academicYear || ''}` : '';
      const lecturerName = `${lecturerInfo?.academicTitle ? lecturerInfo.academicTitle + ' ' : ''}${lecturerInfo?.userId?.fullName || user?.fullName || ''}`;

      const statusMap = {
        PENDING: 'Chờ duyệt',
        PENDING_TBM_APPROVAL: 'Chờ TBM duyệt',
        WAITING_FOR_STUDENT2_CONFIRMATION: 'Chờ SV2 xác nhận',
        WAITING_FOR_SUPERVISOR_REQUEST: 'Chờ gửi yêu cầu GVHD',
        PENDING_SUPERVISOR_APPROVAL: 'Chờ GVHD duyệt',
        PENDING_SUPERVISOR_ACCEPTANCE: 'Đã phân công GVGS',
        APPROVED: 'Đã phê duyệt',
        ASSIGNED_REVIEWERS: 'Đã phân công PB',
        IN_PROGRESS: 'Đang thực hiện',
        SUBMITTED: 'Đã nộp báo cáo',
        GRADED: 'Đã chấm điểm',
        COMPLETED: 'Hoàn thành',
        REJECTED: 'Từ chối',
      };

      const escapeHtml = (str) => {
        if (!str) return '';
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      };

      let tableHtml = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8">
          <style>
            table { border-collapse: collapse; width: 100%; font-family: Arial, sans-serif; }
            th { background-color: #123891; color: #ffffff; font-weight: bold; text-align: center; border: 1px solid #cbd5e1; padding: 8px 10px; font-size: 11pt; }
            td { border: 1px solid #cbd5e1; padding: 6px 10px; font-size: 10pt; vertical-align: middle; }
            .text-center { text-align: center; }
            .text-left { text-align: left; }
            .header-title { font-size: 14pt; font-weight: bold; color: #123891; text-align: center; }
            .header-sub { font-size: 11pt; text-align: center; color: #475569; }
          </style>
        </head>
        <body>
          <table>
            <tr><td colspan="16" class="header-title">DANH SÁCH ĐỀ TÀI KHÓA LUẬN HƯỚNG DẪN</td></tr>
            ${termName ? `<tr><td colspan="16" class="header-sub">Học kỳ: ${escapeHtml(termName)}</td></tr>` : ''}
            ${lecturerName ? `<tr><td colspan="16" class="header-sub">Giảng viên hướng dẫn: ${escapeHtml(lecturerName)} (Mã GV: ${escapeHtml(lecturerInfo?.lecturerCode || user?.username || '')})</td></tr>` : ''}
            ${search ? `<tr><td colspan="16" class="header-sub">Từ khóa tìm kiếm: "${escapeHtml(search.trim())}" (Số lượng: ${listToExport.length} đề tài)</td></tr>` : ''}
            <tr><td colspan="16"></td></tr>
            <thead>
              <tr>
                <th style="width: 50px;">STT</th>
                <th style="width: 320px;">Tên đề tài KLTN</th>
                <th style="width: 130px;">Loại đề tài</th>
                <th style="width: 180px;">Sinh viên 1</th>
                <th style="width: 110px;">MSSV 1</th>
                <th style="width: 180px;">Sinh viên 2</th>
                <th style="width: 110px;">MSSV 2</th>
                <th style="width: 180px;">GV Hướng Dẫn</th>
                <th style="width: 160px;">GVPB 1</th>
                <th style="width: 160px;">GVPB 2</th>
                <th style="width: 160px;">Hội đồng</th>
                <th style="width: 100px;">Điểm GVHD</th>
                <th style="width: 100px;">Điểm PB kín</th>
                <th style="width: 110px;">Điểm Hội đồng</th>
                <th style="width: 100px;">Tổng điểm</th>
                <th style="width: 140px;">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
      `;

      listToExport.forEach((item, idx) => {
        const sv1Name = item.studentId?.userId?.fullName || item.studentId?.fullName || '-';
        const sv1Code = item.studentId?.studentCode || '-';
        const sv2Name = item.secondStudentId?.userId?.fullName || item.secondStudentId?.fullName || '-';
        const sv2Code = item.secondStudentId?.studentCode || '-';
        const supervisorName = formatLecturerDisplay(item.supervisorId);
        const rev1 = getReviewer1Display(item);
        const rev2 = getReviewer2Display(item);
        const council = getAssignedCouncil(item);
        const councilName = council ? (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim() : 'Chưa phân công';

        // 1. Điểm GVHD
        const isTwo = item.studentCount === 2 && item.secondStudentId;
        const s1_gvhd = item.scores?.student1SupervisorScore ?? item.scores?.supervisorScore;
        const s2_gvhd = item.scores?.student2SupervisorScore;
        let gvhdScore = '-';
        if (s1_gvhd !== null && s1_gvhd !== undefined && s1_gvhd !== '') {
          if (isTwo && s2_gvhd !== null && s2_gvhd !== undefined && s2_gvhd !== '') {
            gvhdScore = `SV1: ${s1_gvhd} | SV2: ${s2_gvhd}`;
          } else {
            gvhdScore = String(s1_gvhd);
          }
        }

        // 2. Điểm PB kín
        const s1_pb1 = item.scores?.student1Reviewer1Score ?? item.scores?.reviewer1Score;
        const s1_pb2 = item.scores?.student1Reviewer2Score ?? item.scores?.reviewer2Score;
        const s2_pb1 = item.scores?.student2Reviewer1Score;
        const s2_pb2 = item.scores?.student2Reviewer2Score;
        const hasAssignedRev1 = Boolean(
          item.reviewer1Id ||
          (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
        );
        const hasAssignedRev2 = Boolean(
          item.reviewer2Id ||
          (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
        );
        const calcCombined = (pb1, pb2) => {
          const has1 = pb1 !== null && pb1 !== undefined && pb1 !== '' && !isNaN(Number(pb1));
          const has2 = pb2 !== null && pb2 !== undefined && pb2 !== '' && !isNaN(Number(pb2));
          if (hasAssignedRev1 && hasAssignedRev2) {
            if (has1 && has2) return Number(((Number(pb1) + Number(pb2)) / 2).toFixed(2));
            return null;
          }
          if (hasAssignedRev1 && has1) return Number(Number(pb1).toFixed(2));
          if (hasAssignedRev2 && has2) return Number(Number(pb2).toFixed(2));
          return null;
        };
        const c1 = calcCombined(s1_pb1, s1_pb2);
        const c2 = isTwo ? calcCombined(s2_pb1, s2_pb2) : null;
        let gvpbScore = '-';
        if (c1 !== null) {
          if (isTwo && c2 !== null) {
            gvpbScore = `SV1: ${c1} | SV2: ${c2}`;
          } else {
            gvpbScore = String(c1);
          }
        }

        // 3. Điểm Hội đồng
        const gv1 = getCouncilLecturerScoreInfo(item, 0);
        const gv2 = getCouncilLecturerScoreInfo(item, 1);
        const hasGV1 = gv1.hasScore && (!isTwo || (gv1.s2 !== null && !isNaN(gv1.s2)));
        const hasGV2 = gv2.hasScore && (!isTwo || (gv2.s2 !== null && !isNaN(gv2.s2)));
        let hdScore = '-';
        if (hasGV1 && hasGV2) {
          const avgSv1 = Number(((gv1.s1 + gv2.s1) / 2).toFixed(2));
          if (isTwo) {
            const avgSv2 = Number(((gv1.s2 + gv2.s2) / 2).toFixed(2));
            hdScore = `SV1: ${avgSv1} | SV2: ${avgSv2}`;
          } else {
            hdScore = String(avgSv1);
          }
        } else if (hasGV1 || hasGV2) {
          const active = hasGV1 ? gv1 : gv2;
          if (isTwo && active.s2 !== null && !isNaN(active.s2)) {
            hdScore = `SV1: ${active.s1} | SV2: ${active.s2}`;
          } else {
            hdScore = String(active.s1);
          }
        }

        // 4. Tổng điểm
        const s1_final = item.scores?.student1FinalScore ?? item.scores?.finalScore;
        const s2_final = item.scores?.student2FinalScore;
        let finalScore = '-';
        if (s1_final !== null && s1_final !== undefined && s1_final !== '') {
          if (isTwo && s2_final !== null && s2_final !== undefined && s2_final !== '') {
            finalScore = `SV1: ${s1_final} | SV2: ${s2_final}`;
          } else {
            finalScore = String(s1_final);
          }
        }

        const statusText = statusMap[item.status] || item.status || '-';
        const topicType = item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)';

        tableHtml += `
          <tr>
            <td class="text-center">${idx + 1}</td>
            <td class="text-left">${escapeHtml(item.thesisTitle || '')}</td>
            <td class="text-center">${escapeHtml(topicType)}</td>
            <td class="text-left">${escapeHtml(sv1Name)}</td>
            <td class="text-center">${escapeHtml(sv1Code)}</td>
            <td class="text-left">${item.studentCount === 2 ? escapeHtml(sv2Name) : '-'}</td>
            <td class="text-center">${item.studentCount === 2 ? escapeHtml(sv2Code) : '-'}</td>
            <td class="text-left">${escapeHtml(supervisorName)}</td>
            <td class="text-left">${escapeHtml(rev1)}</td>
            <td class="text-left">${escapeHtml(rev2)}</td>
            <td class="text-left">${escapeHtml(councilName)}</td>
            <td class="text-center">${escapeHtml(gvhdScore)}</td>
            <td class="text-center">${escapeHtml(gvpbScore)}</td>
            <td class="text-center">${escapeHtml(hdScore)}</td>
            <td class="text-center">${escapeHtml(finalScore)}</td>
            <td class="text-center">${escapeHtml(statusText)}</td>
          </tr>
        `;
      });

      tableHtml += `
            </tbody>
          </table>
        </body>
        </html>
      `;

      const blob = new Blob(['\uFEFF' + tableHtml], {
        type: 'application/vnd.ms-excel;charset=utf-8',
      });
      const filename = `Danh_sach_de_tai_huong_dan_${termCode}.xls`;
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showToast(`Xuất file danh sách đề tài thành công (${listToExport.length} đề tài)!`, 'success');
    } catch (err) {
      console.error('Export error:', err);
      showToast('Không thể xuất danh sách đề tài. Vui lòng thử lại.', 'error');
    } finally {
      setExportingTheses(false);
    }
  };

  const filteredApprovedTopics = approvedTopics.filter((topic) => {
    const q = (search || '').trim().toLowerCase();
    if (!q) return true;
    return (
      topic.title?.toLowerCase().includes(q) ||
      topic.description?.toLowerCase().includes(q) ||
      topic.supervisor?.fullName?.toLowerCase().includes(q) ||
      topic.supervisor?.lecturerCode?.toLowerCase().includes(q) ||
      (Array.isArray(topic.fields) && topic.fields.some((f) => f?.toLowerCase().includes(q)))
    );
  });

  // Phân trang danh sách Tất cả đề tài (tab=topics, sub-tab=APPROVED_BANK)
  const totalApprovedPages = Math.max(1, Math.ceil(filteredApprovedTopics.length / APPROVED_TOPICS_PAGE_SIZE));

  useEffect(() => {
    if (approvedTopicsPage > totalApprovedPages) {
      setApprovedTopicsPage(1);
    }
  }, [approvedTopicsPage, totalApprovedPages]);

  useEffect(() => {
    setApprovedTopicsPage(1);
  }, [search, currentTerm?._id]);

  const paginatedApprovedTopics = useMemo(() => {
    const startIndex = (approvedTopicsPage - 1) * APPROVED_TOPICS_PAGE_SIZE;
    return filteredApprovedTopics.slice(startIndex, startIndex + APPROVED_TOPICS_PAGE_SIZE);
  }, [filteredApprovedTopics, approvedTopicsPage]);

  const filteredMyTopics = myTopics.filter((topic) => {
    const q = (search || '').trim().toLowerCase();
    if (!q) return true;
    return (
      topic.title?.toLowerCase().includes(q) ||
      topic.description?.toLowerCase().includes(q) ||
      topic.rejectionReason?.toLowerCase().includes(q) ||
      (Array.isArray(topic.fields) && topic.fields.some((f) => f?.toLowerCase().includes(q)))
    );
  });

  // Xuất danh sách đề tài đề xuất (tab=topics) - chỉ xuất các đề tài đang hiển thị trong bảng theo sub-tab và bộ lọc tìm kiếm
  const [exportingTopics, setExportingTopics] = useState(false);

  const handleExportTopics = () => {
    const listToExport = topicsSubTab === 'MY_PROPOSALS' ? filteredMyTopics : filteredApprovedTopics;

    if (!listToExport || listToExport.length === 0) {
      showToast('Không có dữ liệu đề tài phù hợp để xuất file', 'info');
      return;
    }

    try {
      setExportingTopics(true);
      const termCode = currentTerm?.code ? currentTerm.code.replace(/[^a-zA-Z0-9_-]/g, '_') : 'HocKy';
      const termName = currentTerm?.name ? `${currentTerm.name} - ${currentTerm.academicYear || ''}` : '';
      const currentLecturerName = `${lecturerInfo?.academicTitle ? lecturerInfo.academicTitle + ' ' : ''}${lecturerInfo?.userId?.fullName || user?.fullName || ''}`;
      const subTabTitle = topicsSubTab === 'MY_PROPOSALS' ? 'ĐỀ TÀI TÔI ĐÃ ĐỀ XUẤT' : 'TẤT CẢ ĐỀ TÀI KHÓA LUẬN';

      const escapeHtml = (str) => {
        if (!str) return '';
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      };

      let tableHtml = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8">
          <style>
            table { border-collapse: collapse; width: 100%; font-family: Arial, sans-serif; }
            th { background-color: #123891; color: #ffffff; font-weight: bold; text-align: center; border: 1px solid #cbd5e1; padding: 8px 10px; font-size: 11pt; }
            td { border: 1px solid #cbd5e1; padding: 6px 10px; font-size: 10pt; vertical-align: middle; }
            .text-center { text-align: center; }
            .text-left { text-align: left; }
            .header-title { font-size: 14pt; font-weight: bold; color: #123891; text-align: center; }
            .header-sub { font-size: 11pt; text-align: center; color: #475569; }
          </style>
        </head>
        <body>
          <table>
            <tr><td colspan="8" class="header-title">DANH SÁCH ${subTabTitle}</td></tr>
            ${termName ? `<tr><td colspan="8" class="header-sub">Học kỳ: ${escapeHtml(termName)}</td></tr>` : ''}
            ${currentLecturerName ? `<tr><td colspan="8" class="header-sub">Giảng viên: ${escapeHtml(currentLecturerName)} (Mã GV: ${escapeHtml(lecturerInfo?.lecturerCode || user?.username || '')})</td></tr>` : ''}
            ${search ? `<tr><td colspan="8" class="header-sub">Từ khóa tìm kiếm: "${escapeHtml(search.trim())}" (Số lượng: ${listToExport.length} đề tài)</td></tr>` : ''}
            <tr><td colspan="8"></td></tr>
            <thead>
              <tr>
                <th style="width: 50px;">STT</th>
                <th style="width: 320px;">Tên đề tài KLTN</th>
                <th style="width: 180px;">Lĩnh vực</th>
                <th style="width: 200px;">Giảng viên</th>
                <th style="width: 110px;">Mã GV</th>
                <th style="width: 350px;">Mô tả tóm tắt</th>
                <th style="width: 120px;">Ngày tạo</th>
                <th style="width: 150px;">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
      `;

      listToExport.forEach((topic, idx) => {
        const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
        const maxCount = topic.maxGroups || 1;
        const isLocked = topic.isFull || currentCount >= maxCount || (topic.registeredGroups && topic.registeredGroups.length > 0);
        const lecturerName = topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName || (user?._id === topic.supervisorId ? user?.fullName : user?.fullName || '—');
        const lecturerCode = topic.supervisor?.lecturerCode || topic.supervisorId?.lecturerCode || user?.username || '';
        const fieldsStr = Array.isArray(topic.fields) && topic.fields.length > 0 ? topic.fields.join(', ') : 'Chưa gắn lĩnh vực';
        const descriptionStr = topic.description || 'Không có mô tả';
        const createdDateStr = formatDate(topic.createdAt) || '-';

        let statusText = 'Cho phép đăng ký';
        if (topic.status === 'PENDING') {
          statusText = 'Chờ duyệt';
        } else if (topic.status === 'REJECTED') {
          statusText = 'Từ chối';
        } else if (isLocked) {
          statusText = 'Đã khóa';
        }

        tableHtml += `
          <tr>
            <td class="text-center">${idx + 1}</td>
            <td class="text-left">${escapeHtml(topic.title || '')}</td>
            <td class="text-left">${escapeHtml(fieldsStr)}</td>
            <td class="text-left">${escapeHtml(lecturerName)}</td>
            <td class="text-center">${escapeHtml(lecturerCode)}</td>
            <td class="text-left">${escapeHtml(descriptionStr)}</td>
            <td class="text-center">${escapeHtml(createdDateStr)}</td>
            <td class="text-center">${escapeHtml(statusText)}</td>
          </tr>
        `;
      });

      tableHtml += `
            </tbody>
          </table>
        </body>
        </html>
      `;

      const blob = new Blob(['\uFEFF' + tableHtml], {
        type: 'application/vnd.ms-excel;charset=utf-8',
      });
      const subTabSuffix = topicsSubTab === 'MY_PROPOSALS' ? 'de_xuat_cua_toi' : 'tat_ca_de_tai';
      const filename = `Danh_sach_${subTabSuffix}_${termCode}.xls`;
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showToast(`Xuất file danh sách đề tài thành công (${listToExport.length} đề tài)!`, 'success');
    } catch (err) {
      console.error('Export topics error:', err);
      showToast('Không thể xuất danh sách đề tài. Vui lòng thử lại.', 'error');
    } finally {
      setExportingTopics(false);
    }
  };

  return (
    <div className="space-y-6">
      {isTopicsView ? (
        /* ========================================================================= */
        /* QUẢN LÝ ĐỀ XUẤT ĐỀ TÀI KHÓA LUẬN (TÁCH 3 CARD RIÊNG BIỆT)                */
        /* ========================================================================= */
        <div className="space-y-6">
          {/* Card 1: Top Header Card */}
          <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-2xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl flex items-center justify-center font-bold text-xl shadow-md shrink-0 text-white bg-gradient-to-tr from-[#123891] to-[#1B4DA1] shadow-blue-200">
                  <BookOpen className="w-7 h-7" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-xl font-bold text-slate-900 leading-tight">
                      Danh Sách Đề Tài Khóa Luận Tốt Nghiệp
                    </h2>
                  </div>
                  <div className="text-xs text-slate-500 font-medium mt-1 flex flex-wrap items-center gap-2">
                    <span>
                      Giảng viên:{' '}
                      <strong className="text-slate-800">
                        {lecturerInfo?.academicTitle ? `${lecturerInfo.academicTitle} ` : ''}
                        {lecturerInfo?.userId?.fullName || user?.fullName}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      Mã GV:{' '}
                      <strong className="font-mono text-[#102d7d]">
                        {lecturerInfo?.lecturerCode || user?.username}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleExportTopics}
                  disabled={exportingTopics}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 border border-slate-200 rounded-xl transition cursor-pointer shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Xuất file"
                  aria-label="Xuất file danh sách đề tài đang hiển thị"
                >
                  <FileSpreadsheet className={`w-4 h-4 shrink-0 ${exportingTopics ? 'animate-bounce text-[#123891]' : ''}`} />
                  <span>Xuất file</span>
                </button>
              </div>
            </div>

            {/* Past/Non-active Term Notification Banner */}
            {!isActiveTerm && (
              <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200/90 rounded-2xl text-amber-900 text-xs shadow-2xs mt-4">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                <div className="flex-1">
                  <span className="font-bold">Đang xem học kỳ ({currentTerm?.name || 'Học kỳ'} • {currentTerm?.academicYear || ''}):</span>
                  <span className="ml-1 text-amber-800">
                    Học kỳ này không ở trạng thái đang diễn ra.
                  </span>
                </div>
              </div>
            )}

            {/* Navigation Sub-Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-200 mt-6 pt-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setTopicsSubTab('MY_PROPOSALS')}
                className={`flex items-center gap-2.5 px-5 py-3 border-b-2 font-bold text-xs transition cursor-pointer shrink-0 whitespace-nowrap ${
                  topicsSubTab === 'MY_PROPOSALS'
                    ? 'border-[#123891] text-[#123891] bg-blue-50/70 rounded-t-2xl shadow-2xs'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-t-2xl'
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>Đề tài tôi đã đề xuất</span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold font-mono ${
                  topicsSubTab === 'MY_PROPOSALS' ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-600'
                }`}>
                  {myTopics.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTopicsSubTab('APPROVED_BANK')}
                className={`flex items-center gap-2.5 px-5 py-3 border-b-2 font-bold text-xs transition cursor-pointer shrink-0 whitespace-nowrap ${
                  topicsSubTab === 'APPROVED_BANK'
                    ? 'border-[#123891] text-[#123891] bg-blue-50/70 rounded-t-2xl shadow-2xs'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-t-2xl'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>Tất cả đề tài</span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold font-mono ${
                  topicsSubTab === 'APPROVED_BANK' ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-600'
                }`}>
                  {approvedTopics.length}
                </span>
              </button>
            </div>
          </div>

          {/* Card 2: Filter & Search Bar Card */}
          <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="w-full md:w-96">
              <SearchInput
                value={search}
                onChange={(val) => setSearch(val)}
                placeholder="Tìm tên đề tài, giảng viên, mô tả..."
              />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto justify-start md:justify-end">
              {/* Academic Term Selector */}
              <select
                value={currentTerm?._id || ''}
                onChange={(e) => {
                  if (setCurrentTerm && e.target.value) {
                    setCurrentTerm(e.target.value);
                  }
                }}
                className="w-full sm:w-auto px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100 transition cursor-pointer"
              >
                {Array.isArray(terms) && terms.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name} ({t.academicYear}) {t.status === 'ACTIVE' ? '• Đang diễn ra' : '• Đã đóng'}
                  </option>
                ))}
              </select>

              {/* Nút Đề xuất đề tài */}
              {isActiveTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTermForCreation(currentTerm?._id || (terms && terms[0]?._id) || '');
                    setSelectedTopicFields([]);
                    setBatchTitleInput('');
                    setBatchDescription('');
                    setCreateTopicModalOpen(true);
                  }}
                  className="w-full sm:w-auto justify-center px-4 py-2.5 rounded-xl text-xs font-bold transition bg-[#123891] hover:bg-[#102d7d] text-white shadow-xs hover:shadow cursor-pointer shrink-0 inline-flex items-center"
                  title="Đề xuất đề tài"
                >
                  <span>Đề xuất đề tài</span>
                </button>
              )}
            </div>
          </div>

          {/* Card 3: Data Table Card */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
            {/* Table Area for Topics View */}
            {topicsSubTab === 'MY_PROPOSALS' ? (
            <div>
              {loadingMyTopics ? (
                <div className="p-6">
                  <LoadingSkeleton rows={5} cols={7} />
                </div>
              ) : filteredMyTopics.length === 0 ? (
                <div className="p-12 text-center space-y-3">
                  <BookOpen className="w-12 h-12 mx-auto text-slate-300" />
                  <div className="text-sm font-bold text-slate-700">
                    {myTopics.length === 0
                      ? 'Bạn chưa đề xuất đề tài nào trong học kỳ này'
                      : 'Không tìm thấy đề tài phù hợp với từ khóa'}
                  </div>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {myTopics.length === 0
                      ? isActiveTerm
                        ? 'Bấm nút "Đề xuất đề tài" ở trên để tạo đề tài mới gửi Trưởng Bộ Môn xét duyệt.'
                        : 'Học kỳ này không có đề tài đề xuất nào.'
                      : 'Thử thay đổi từ khóa tìm kiếm để tìm đề tài mong muốn.'}
                  </p>
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                          <th className="py-3.5 px-4 text-center w-12 font-mono">STT</th>
                          <th className="py-3.5 px-4 min-w-[240px]">Tên đề tài KLTN</th>
                          <th className="py-3.5 px-4 min-w-[140px]">Lĩnh vực</th>
                          <th className="py-3.5 px-4 min-w-[180px]">Giảng viên</th>
                          <th className="py-3.5 px-4 min-w-[200px]">Mô tả tóm tắt</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center">Ngày tạo</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center">Trạng thái</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center w-28">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredMyTopics.map((topic, idx) => {
                          const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                          const maxCount = topic.maxGroups || 1;
                          const isLocked = topic.isFull || currentCount >= maxCount || (topic.registeredGroups && topic.registeredGroups.length > 0);
                          const lecturerName = topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName || (user?._id === topic.supervisorId ? user?.fullName : user?.fullName || '—');
                          const lecturerCode = topic.supervisor?.lecturerCode || topic.supervisorId?.lecturerCode || user?.username;

                          return (
                            <tr key={topic._id} className="hover:bg-slate-50/80 transition">
                              <td className="py-3.5 px-4 text-center text-slate-400 font-mono font-semibold">
                                {idx + 1}
                              </td>
                              <td className="py-3.5 px-4 min-w-[240px]">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTopicDetail(topic)}
                                  className="text-left group cursor-pointer block"
                                  title="Bấm để xem chi tiết đề tài"
                                >
                                  <span className="text-slate-900 group-hover:text-[#123891] font-bold block leading-snug transition">
                                    {formatTopicTitle(topic.title)}
                                  </span>
                                </button>
                                {topic.editRequest?.status === 'PENDING' && (
                                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                      <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                                      Yêu cầu đổi tên đang chờ TBM duyệt
                                    </span>
                                  </div>
                                )}
                                {topic.deleteRequest?.status === 'PENDING' && (
                                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                                      <AlertCircle className="w-3 h-3 text-rose-500 shrink-0" />
                                      Yêu cầu xóa đang chờ TBM duyệt
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-4 min-w-[140px]">
                                {Array.isArray(topic.fields) && topic.fields.length > 0 ? (
                                  <div className="flex flex-wrap gap-1 max-w-[200px]">
                                    {topic.fields.map((f, fIdx) => (
                                      <span
                                        key={fIdx}
                                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      >
                                        {f}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">Chưa gắn lĩnh vực</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="font-semibold text-slate-800">
                                  {lecturerName}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 max-w-xs truncate text-slate-600">
                                {topic.description || <span className="italic text-slate-400">Không có mô tả</span>}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center text-slate-500 font-mono text-[11px]">
                                {formatDate(topic.createdAt)}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center">
                                {topic.status === 'PENDING' ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                    <span>Chờ duyệt</span>
                                  </span>
                                ) : topic.status === 'REJECTED' ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                    <span>Từ chối</span>
                                  </span>
                                ) : isLocked ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                    <span>Đã khóa</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    <span>Cho phép đăng ký</span>
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  {/* Nút Chỉnh sửa: Biểu tượng bút chì, màu xanh dương */}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditTopic(topic)}
                                    className="p-1.5 text-[#123891] hover:text-[#0d2a75] hover:bg-blue-50 rounded-lg transition cursor-pointer inline-flex items-center justify-center"
                                    title="Chỉnh sửa tên đề tài"
                                    aria-label="Chỉnh sửa tên đề tài"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>

                                  {/* Nút Xóa: Biểu tượng thùng rác (Đỏ nếu được phép, xám disabled nếu có SV) */}
                                  {checkHasRegisteredStudents(topic) ? (
                                    <button
                                      type="button"
                                      disabled={true}
                                      title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                      aria-label="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                      className="p-1.5 text-slate-400 bg-slate-100 rounded-lg border border-slate-200 cursor-not-allowed opacity-60 inline-flex items-center justify-center transition"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenDeleteTopic(topic)}
                                      className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer inline-flex items-center justify-center"
                                      title="Xóa đề tài"
                                      aria-label="Xóa đề tài"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards List */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {filteredMyTopics.map((topic, idx) => {
                      const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                      const maxCount = topic.maxGroups || 1;
                      const isLocked = topic.isFull || currentCount >= maxCount || (topic.registeredGroups && topic.registeredGroups.length > 0);
                      const lecturerName = topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName || (user?._id === topic.supervisorId ? user?.fullName : user?.fullName || '—');
                      const lecturerCode = topic.supervisor?.lecturerCode || topic.supervisorId?.lecturerCode || user?.username;

                      return (
                        <div key={topic._id} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition">
                          <div className="flex items-start gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                              {idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedTopicDetail(topic)}
                                className="text-left font-bold text-sm text-slate-900 hover:text-[#123891] leading-snug line-clamp-2 transition cursor-pointer"
                              >
                                {formatTopicTitle(topic.title)}
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pl-8.5">
                            {topic.status === 'PENDING' ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                Chờ duyệt
                              </span>
                            ) : topic.status === 'REJECTED' ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                Từ chối
                              </span>
                            ) : isLocked ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                Đã khóa
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Cho phép đăng ký
                              </span>
                            )}

                            {Array.isArray(topic.fields) && topic.fields.map((f, fIdx) => (
                              <span
                                key={fIdx}
                                className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                              >
                                {f}
                              </span>
                            ))}
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pl-8.5 pt-1 border-t border-slate-50">
                            <div>
                              <span className="text-[10px] text-slate-400 block font-medium">Giảng viên:</span>
                              <span className="font-semibold text-slate-800">{lecturerName}</span>
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] text-slate-400 block font-medium">Ngày tạo:</span>
                              <span className="font-mono text-slate-600 text-[11px]">{formatDate(topic.createdAt)}</span>
                            </div>
                          </div>

                          {topic.description && (
                            <p className="text-xs text-slate-600 line-clamp-2 pl-8.5">
                              {topic.description}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 pl-8.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setSelectedTopicDetail(topic)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditTopic(topic)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#123891]/10 hover:bg-[#123891]/20 text-[#123891] font-bold rounded-xl text-xs transition cursor-pointer"
                              title="Chỉnh sửa tên đề tài"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa tên</span>
                            </button>

                            {checkHasRegisteredStudents(topic) ? (
                              <button
                                type="button"
                                disabled={true}
                                title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                aria-label="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 text-slate-400 border border-slate-200 font-bold rounded-xl text-xs cursor-not-allowed opacity-60"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                                <span>Xóa</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenDeleteTopic(topic)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-xl text-xs transition cursor-pointer"
                                title="Xóa đề tài"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div>
              {loadingApprovedTopics ? (
                <div className="p-6">
                  <LoadingSkeleton rows={5} cols={7} />
                </div>
              ) : filteredApprovedTopics.length === 0 ? (
                <div className="p-12 text-center space-y-3">
                  <BookOpen className="w-12 h-12 mx-auto text-slate-300" />
                  <div className="text-sm font-bold text-slate-700">
                    {approvedTopics.length === 0
                      ? 'Chưa có đề tài nào được duyệt trong học kỳ này'
                      : 'Không tìm thấy đề tài phù hợp với bộ lọc'}
                  </div>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {approvedTopics.length === 0
                      ? isActiveTerm
                      : 'Bấm nút "Đề xuất đề tài" ở trên để tạo đề tài mới gửi Trưởng Bộ Môn xét duyệt.'}
                  </p>
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                          <th className="py-3.5 px-4 text-center w-12 font-mono">STT</th>
                          <th className="py-3.5 px-4 min-w-[240px]">Tên đề tài KLTN</th>
                          <th className="py-3.5 px-4 min-w-[140px]">Lĩnh vực</th>
                          <th className="py-3.5 px-4 min-w-[180px]">Giảng viên</th>
                          <th className="py-3.5 px-4 min-w-[200px]">Mô tả tóm tắt</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center">Ngày tạo</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center">Trạng thái</th>
                          <th className="py-3.5 px-4 whitespace-nowrap text-center w-28">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {paginatedApprovedTopics.map((topic, idx) => {
                          const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                          const maxCount = topic.maxGroups || 1;
                          const isLocked = topic.isFull || currentCount >= maxCount || (topic.registeredGroups && topic.registeredGroups.length > 0);
                          const lecturerName = topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName || (user?._id === topic.supervisorId ? user?.fullName : '—');
                          const lecturerCode = topic.supervisor?.lecturerCode || topic.supervisorId?.lecturerCode;

                          return (
                            <tr key={topic._id} className="hover:bg-slate-50/80 transition">
                              <td className="py-3.5 px-4 text-center text-slate-400 font-mono font-semibold">
                                {(approvedTopicsPage - 1) * APPROVED_TOPICS_PAGE_SIZE + idx + 1}
                              </td>
                              <td className="py-3.5 px-4">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTopicDetail(topic)}
                                  className="text-left group cursor-pointer"
                                  title="Bấm để xem chi tiết đề tài"
                                >
                                  <span className="text-slate-900 group-hover:text-[#123891] font-bold block leading-snug transition">
                                    {formatTopicTitle(topic.title)}
                                  </span>
                                </button>
                              </td>
                              <td className="py-3.5 px-4 min-w-[140px]">
                                {Array.isArray(topic.fields) && topic.fields.length > 0 ? (
                                  <div className="flex flex-wrap gap-1 max-w-[200px]">
                                    {topic.fields.map((f, fIdx) => (
                                      <span
                                        key={fIdx}
                                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      >
                                        {f}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">Chưa gắn lĩnh vực</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="font-semibold text-slate-800">
                                  {lecturerName}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 max-w-xs truncate text-slate-600">
                                {topic.description || <span className="italic text-slate-400">Không có mô tả</span>}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center text-slate-500 font-mono text-[11px]">
                                {formatDate(topic.createdAt)}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center">
                                {topic.status === 'PENDING' ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                    <span>Chờ duyệt</span>
                                  </span>
                                ) : topic.status === 'REJECTED' ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                    <span>Từ chối</span>
                                  </span>
                                ) : isLocked ? (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                    <span>Đã khóa</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    <span>Cho phép đăng ký</span>
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center">
                                {isMyTopic(topic) ? (
                                  <div className="flex items-center justify-center gap-1.5">
                                    {/* Nút Chỉnh sửa: Biểu tượng bút chì, màu xanh dương */}
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditTopic(topic)}
                                      className="p-1.5 text-[#123891] hover:text-[#0d2a75] hover:bg-blue-50 rounded-lg transition cursor-pointer inline-flex items-center justify-center"
                                      title="Chỉnh sửa tên đề tài"
                                      aria-label="Chỉnh sửa tên đề tài"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>

                                    {/* Nút Xóa: Biểu tượng thùng rác (Đỏ nếu được phép, xám disabled nếu có SV) */}
                                    {checkHasRegisteredStudents(topic) ? (
                                      <button
                                        type="button"
                                        disabled={true}
                                        title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                        aria-label="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                        className="p-1.5 text-slate-400 bg-slate-100 rounded-lg border border-slate-200 cursor-not-allowed opacity-60 inline-flex items-center justify-center transition"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenDeleteTopic(topic)}
                                        className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer inline-flex items-center justify-center"
                                        title="Xóa đề tài"
                                        aria-label="Xóa đề tài"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-300 font-mono text-xs select-none">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards List */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {paginatedApprovedTopics.map((topic, idx) => {
                      const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                      const maxCount = topic.maxGroups || 1;
                      const isLocked = topic.isFull || currentCount >= maxCount || (topic.registeredGroups && topic.registeredGroups.length > 0);
                      const lecturerName = topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName || (user?._id === topic.supervisorId ? user?.fullName : '—');
                      const lecturerCode = topic.supervisor?.lecturerCode || topic.supervisorId?.lecturerCode;

                      return (
                        <div key={topic._id} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition">
                          <div className="flex items-start gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                              {(approvedTopicsPage - 1) * APPROVED_TOPICS_PAGE_SIZE + idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedTopicDetail(topic)}
                                className="text-left font-bold text-sm text-slate-900 hover:text-[#123891] leading-snug line-clamp-2 transition cursor-pointer"
                              >
                                {formatTopicTitle(topic.title)}
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pl-8.5">
                            {topic.status === 'PENDING' ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                Chờ duyệt
                              </span>
                            ) : topic.status === 'REJECTED' ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                Từ chối
                              </span>
                            ) : isLocked ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#fce8e6] text-[#c5221f] border border-[#fad2cf]">
                                Đã khóa
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Cho phép đăng ký
                              </span>
                            )}

                            {Array.isArray(topic.fields) && topic.fields.map((f, fIdx) => (
                              <span
                                key={fIdx}
                                className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                              >
                                {f}
                              </span>
                            ))}
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pl-8.5 pt-1 border-t border-slate-50">
                            <div>
                              <span className="text-[10px] text-slate-400 block font-medium">Giảng viên:</span>
                              <span className="font-semibold text-slate-800">{lecturerName}</span>
                            </div>
                            <div className="text-right">
                              <span className="text-[10px] text-slate-400 block font-medium">Ngày tạo:</span>
                              <span className="font-mono text-slate-600 text-[11px]">{formatDate(topic.createdAt)}</span>
                            </div>
                          </div>

                          {topic.description && (
                            <p className="text-xs text-slate-600 line-clamp-2 pl-8.5">
                              {topic.description}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 pl-8.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setSelectedTopicDetail(topic)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>
                            {isMyTopic(topic) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditTopic(topic)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#123891]/10 hover:bg-[#123891]/20 text-[#123891] font-bold rounded-xl text-xs transition cursor-pointer"
                                  title="Chỉnh sửa tên đề tài"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Sửa tên</span>
                                </button>

                                {checkHasRegisteredStudents(topic) ? (
                                  <button
                                    type="button"
                                    disabled={true}
                                    title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                    aria-label="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 text-slate-400 border border-slate-200 font-bold rounded-xl text-xs cursor-not-allowed opacity-60"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                                    <span>Xóa</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDeleteTopic(topic)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-xl text-xs transition cursor-pointer"
                                    title="Xóa đề tài"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Xóa</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Phân trang danh sách Tất cả đề tài */}
                  {filteredApprovedTopics.length > APPROVED_TOPICS_PAGE_SIZE && (
                    <div className="border-t border-slate-100 bg-slate-50/50 px-4">
                      <Pagination
                        currentPage={approvedTopicsPage}
                        totalPages={totalApprovedPages}
                        total={filteredApprovedTopics.length}
                        limit={APPROVED_TOPICS_PAGE_SIZE}
                        onPageChange={(p) => setApprovedTopicsPage(p)}
                        itemLabel="đề tài"
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      ) : (
        <>
          {/* Top Banner */}
          <div className="p-4 sm:p-6 rounded-3xl bg-white border border-slate-200/80 shadow-2xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
                <div
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center font-bold text-xl shadow-md shrink-0 text-white ${
                    isReviewView
                      ? 'bg-gradient-to-tr from-[#0d2a75] to-[#123891] shadow-blue-200'
                      : isEvaluationView
                        ? 'bg-gradient-to-tr from-amber-500 to-[#123891] shadow-amber-200'
                        : 'bg-gradient-to-tr from-[#0d2a75] to-[#123891] shadow-blue-200'
                  }`}
                >
                  {isReviewView ? (
                    isCouncilTab ? <Award className="w-6 h-6 sm:w-7 sm:h-7" /> : <Shield className="w-6 h-6 sm:w-7 sm:h-7" />
                  ) : isEvaluationView ? (
                    <Award className="w-6 h-6 sm:w-7 sm:h-7" />
                  ) : (
                    <Users className="w-6 h-6 sm:w-7 sm:h-7" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base sm:text-xl font-bold text-slate-900 leading-snug">
                      {isReviewView
                        ? isCouncilTab
                          ? 'Chấm Điểm Phản Biện Hội Đồng (20%)'
                          : 'Chấm Điểm Phản Biện Khóa Luận (GVPB - 30%)'
                        : isEvaluationView
                          ? 'Đánh Giá Khóa Luận Tốt Nghiệp (GVHD - 50%)'
                          : 'Đề tài hướng dẫn'}
                    </h2>
                    <span
                      className={`inline-block text-[10px] sm:text-[11px] font-extrabold px-2 sm:px-2.5 py-0.5 rounded-full border uppercase tracking-wider shrink-0 ${
                        isReviewView
                          ? isCouncilTab
                            ? 'bg-blue-50 text-[#102d7d] border-blue-200'
                            : 'bg-blue-50 text-[#102d7d] border-blue-200'
                          : isEvaluationView
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-blue-50 text-[#102d7d] border-blue-200'
                      }`}
                    >
                      {isReviewView
                        ? isCouncilTab
                          ? 'PHẢN BIỆN HỘI ĐỒNG (20%)'
                          : 'PHẢN BIỆN KÍN (GVPB 1 & 2 - 30%)'
                        : isEvaluationView
                          ? 'ĐÁNH GIÁ (50%)'
                          : 'HƯỚNG DẪN (50%)'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-medium mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      Giảng viên:{' '}
                      <strong className="text-slate-800">
                        {lecturerInfo?.academicTitle ? `${lecturerInfo.academicTitle} ` : ''}
                        {lecturerInfo?.userId?.fullName || user?.fullName}
                      </strong>
                    </span>
                    <span className="text-slate-300">•</span>
                    <span>
                      Mã GV:{' '}
                      <strong className="font-mono text-[#102d7d]">
                        {lecturerInfo?.lecturerCode || user?.username}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              {!isReviewView && (
                <div className="flex items-center gap-2.5 self-end sm:self-auto">
                  {isSupervisorPage && (
                    <button
                      type="button"
                      onClick={handleExportTheses}
                      disabled={exportingTheses}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 border border-slate-200 rounded-xl transition cursor-pointer shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed"
                      title="Xuất file"
                      aria-label="Xuất file danh sách đề tài đang hiển thị"
                    >
                      <FileSpreadsheet className={`w-4 h-4 shrink-0 ${exportingTheses ? 'animate-bounce text-[#123891]' : ''}`} />
                      <span>Xuất file</span>
                    </button>
                  )}

                  {!isSupervisorPage && (
                    <button
                      onClick={() => {
                        fetchAssignedTheses();
                        fetchMyTopics();
                        fetchApprovedTopics();
                      }}
                      className="p-2.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-xl transition cursor-pointer"
                      title="Làm mới"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Past/Non-active Term Notification Banner */}
            {!isActiveTerm && (
              <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200/90 rounded-2xl text-amber-900 text-xs shadow-2xs mt-4">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                <div className="flex-1">
                  <span className="font-bold">Đang xem học kỳ ({currentTerm?.name || 'Học kỳ'} • {currentTerm?.academicYear || ''}):</span>
                  <span className="ml-1 text-amber-800">
                    Học kỳ này không ở trạng thái đang diễn ra.
                  </span>
                </div>
              </div>
            )}

            {/* Navigation Tabs for Review Section */}
            {isReviewView && (
              <div className="flex items-center gap-2 border-b border-slate-200 mt-4 sm:mt-6 pt-2 overflow-x-auto no-scrollbar scroll-smooth pb-0.5">
                <button
                  type="button"
                  onClick={() => navigate('/lecturer/theses?tab=review')}
                  className={`flex items-center gap-2 px-3.5 sm:px-5 py-2.5 sm:py-3 border-b-2 font-bold text-xs transition cursor-pointer shrink-0 whitespace-nowrap ${
                    !isCouncilTab
                      ? 'border-[#123891] text-[#123891] bg-blue-50/70 rounded-t-2xl shadow-2xs'
                      : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-t-2xl'
                  }`}
                >
                  <Shield className="w-4 h-4 shrink-0" />
                  <span>Phản biện kín (GVPB 1 & GVPB 2)</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold font-mono shrink-0 ${
                    !isCouncilTab ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {filteredReviewer1Theses.length + filteredReviewer2Theses.length} đề tài
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/lecturer/theses?tab=council')}
                  className={`flex items-center gap-2 px-3.5 sm:px-5 py-2.5 sm:py-3 border-b-2 font-bold text-xs transition cursor-pointer shrink-0 whitespace-nowrap ${
                    isCouncilTab
                      ? 'border-[#123891] text-[#123891] bg-blue-50/70 rounded-t-2xl shadow-2xs'
                      : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-t-2xl'
                  }`}
                >
                  <Award className="w-4 h-4 shrink-0" />
                  <span>Phản biện Hội đồng</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold font-mono shrink-0 ${
                    isCouncilTab ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {councilTheses.length} đề tài
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Action & Search Bar */}
          <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="w-full sm:w-96">
              <SearchInput
                value={search}
                onChange={(val) => setSearch(val)}
                placeholder="Tìm MSSV, Tên SV, Tên đề tài..."
              />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto justify-start sm:justify-end">
              {/* Academic Term Selector */}
              <select
                value={currentTerm?._id || ''}
                onChange={(e) => {
                  if (setCurrentTerm && e.target.value) {
                    setCurrentTerm(e.target.value);
                  }
                }}
                className="w-full sm:w-auto px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100 transition cursor-pointer"
              >
                {Array.isArray(terms) && terms.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name} ({t.academicYear}) {t.status === 'ACTIVE' ? '• Đang diễn ra' : '• Đã đóng'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Main Table Area */}
          {isReviewView ? (
            isCouncilTab ? (
          !effectiveActiveCouncil ? (
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs p-12 text-center space-y-3">
              <Award className="w-12 h-12 mx-auto text-slate-300" />
              <div className="text-sm font-bold text-slate-700">
                {councils.length === 0
                  ? 'Chưa có phòng hội đồng nào trong học kỳ này'
                  : 'Bạn chưa được phân công vào phòng hội đồng nào trong học kỳ này'}
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {councils.length === 0
                  ? 'Hiện tại chưa có phòng hội đồng đánh giá khóa luận nào được thiết lập.'
                  : 'Khi Trưởng Bộ Môn phân công bạn vào hội đồng và gán các đề tài bảo vệ, danh sách đề tài sẽ xuất hiện tại đây để bạn chấm điểm.'}
              </p>
            </div>
          ) : (
          <div className="space-y-6">
            {/* Council Selector Pills (if multiple councils exist for user) */}
            {myCouncils.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 p-3 bg-white rounded-2xl border border-slate-200/80 shadow-2xs">
                <span className="text-xs font-bold text-slate-500 mr-2 flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-[#123891]" />
                  Chọn phòng hội đồng:
                </span>
                {myCouncils.map((c, idx) => {
                  const cId = c.id || c._id;
                  const isActive = (effectiveActiveCouncil?.id || effectiveActiveCouncil?._id) === cId;
                  return (
                    <button
                      key={cId || idx}
                      type="button"
                      onClick={() => setSelectedCouncilId(cId)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-2 ${
                        isActive
                          ? 'bg-[#123891] text-white shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      <span>{c.name || `Hội đồng ${idx + 1}`}</span>
                      {c.room && (
                        <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${
                          isActive ? 'bg-white/20 text-white' : 'bg-white text-slate-600 border border-slate-200'
                        }`}>
                          P.{c.room}
                        </span>
                      )}
                      {formatCouncilTime(c) && (
                        <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono flex items-center gap-0.5 ${
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}>
                          <Clock className="w-2.5 h-2.5" />
                          {formatCouncilTime(c)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Active Council Information Card */}
            {effectiveActiveCouncil && (
              <div className="p-5 rounded-3xl bg-gradient-to-r from-blue-50/90 via-blue-50/50 to-white border border-blue-200/80 shadow-2xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-[#123891] text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                      <Award className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900 leading-tight">
                        {effectiveActiveCouncil.name || 'Hội đồng Đánh giá Khóa Luận Tốt Nghiệp'}
                      </h3>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-600">
                        {effectiveActiveCouncil.room && (
                          <span className="flex items-center gap-1 font-semibold text-[#123891]">
                            <MapPin className="w-3.5 h-3.5 text-[#123891]" />
                            Phòng: <span className="font-bold">{effectiveActiveCouncil.room}</span>
                          </span>
                        )}
                        <span className="flex items-center gap-1 text-slate-500">
                          <Calendar className="w-3.5 h-3.5" />
                          {effectiveActiveCouncil.reportDate ? new Date(effectiveActiveCouncil.reportDate).toLocaleDateString('vi-VN') : 'Lịch theo thông báo khoa'}
                        </span>
                        {formatCouncilTime(effectiveActiveCouncil) && (
                          <span className="flex items-center gap-1 text-slate-700 font-mono font-bold bg-white px-2 py-0.5 rounded-md border border-blue-200 shadow-2xs">
                            <Clock className="w-3.5 h-3.5 text-[#123891]" />
                            {formatCouncilTime(effectiveActiveCouncil)}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-blue-100/80 text-[#102d7d] border border-blue-200">
                          {effectiveActiveCouncil.type === 'POSTER' ? 'Báo cáo Poster' : 'Báo cáo Oral / Hội đồng'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="px-3 py-1 rounded-full bg-white text-[#102d7d] font-extrabold text-xs font-mono border border-blue-200 shadow-2xs">
                      {councilTheses.length} đề tài trong hội đồng
                    </span>
                  </div>
                </div>

                {/* Council Lecturers List */}
                {Array.isArray(effectiveActiveCouncil.lecturers) && effectiveActiveCouncil.lecturers.length > 0 && (
                  <div className="pt-2 border-t border-blue-100/70 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-slate-500 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#123891]" />
                      Thành viên hội đồng:
                    </span>
                    {effectiveActiveCouncil.lecturers.map((lec, lIdx) => {
                      const isMe = isSameLecturer(lec, user, data?.lecturer);
                      return (
                        <span
                          key={lIdx}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] ${
                            isMe
                              ? 'bg-[#123891] text-white font-bold border-[#123891] shadow-2xs'
                              : 'bg-white/80 text-slate-700 font-medium border-blue-100'
                          }`}
                        >
                          <span>{lec.name || lec.fullName || `GV ${lIdx + 1}`}</span>
                          {lec.role && <span className="opacity-75 text-[10px]">({lec.role})</span>}
                          {isMe && <span className="text-[10px] bg-white/20 px-1 rounded ml-0.5 font-bold">Bạn</span>}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Table: Đề tài Hội đồng */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
              <div className="p-4 sm:px-6 sm:py-4 bg-gradient-to-r from-blue-50/90 to-blue-50/40 border-b border-blue-100/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#123891] text-white flex items-center justify-center font-bold shadow-xs shrink-0">
                    <Award className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>Danh Sách Đề Tài Phản Biện Hội Đồng</span>
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Nhập điểm đánh giá bảo vệ trực tiếp trước Hội đồng cho từng đề tài
                    </p>
                  </div>
                </div>
                <span className="px-3 py-1 rounded-full bg-white text-[#102d7d] font-bold text-xs font-mono border border-blue-200 shadow-2xs shrink-0 whitespace-nowrap">
                  {councilTheses.length} đề tài
                </span>
              </div>

              {loading ? (
                <div className="p-6">
                  <LoadingSkeleton rows={4} cols={7} />
                </div>
              ) : councilTheses.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    title="Chưa có đề tài nào trong hội đồng này"
                    description="Hiện tại chưa có đề tài khóa luận nào được phân công vào hội đồng bạn phụ trách hoặc chưa khớp từ khóa tìm kiếm."
                  />
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                          <th className="py-3.5 px-4 w-12 text-center">STT</th>
                          <th className="py-3.5 px-4 min-w-[230px]">Tên đề tài KLTN</th>
                          <th className="py-3.5 px-4 min-w-[180px]">Sinh viên</th>
                          <th className="py-3.5 px-4 min-w-[150px]">GV hướng dẫn</th>
                          <th className="py-3.5 px-4 min-w-[175px]">Hội đồng</th>
                          <th className="py-3.5 px-4 text-center whitespace-nowrap min-w-[125px] bg-blue-50/70 text-[#102d7d]">
                            Điểm hội đồng
                          </th>
                          <th className="py-3.5 px-4 text-right whitespace-nowrap min-w-[140px]">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {councilTheses.map((item, index) => {
                          const councilObj = effectiveActiveCouncil || getAssignedCouncil(item) || item?.councilId;
                          const timeStr = formatCouncilTime(councilObj);
                          const dateStr = formatCouncilDate(councilObj);
                          const memberCount = Array.isArray(councilObj?.lecturers) ? councilObj.lecturers.length : 0;

                          return (
                            <tr key={item._id} className="hover:bg-slate-50/80 transition">
                              <td className="py-3.5 px-4 text-center text-slate-400 font-mono font-semibold">
                                {index + 1}
                              </td>
                              <td className="py-3.5 px-4 max-w-sm">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDetail(item)}
                                  className="text-left block group cursor-pointer"
                                  title="Bấm để xem toàn bộ thông tin đề tài"
                                >
                                  <strong className="text-slate-900 group-hover:text-[#123891] line-clamp-2 leading-snug transition">
                                    {item.thesisTitle}
                                  </strong>
                                </button>
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono mt-1">
                                  {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {item.studentCount === 2 && item.secondStudentId ? (
                                  <div className="flex flex-col gap-1.5 min-w-[170px]">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV1
                                      </span>
                                      <UserNameClickable
                                        user={item.studentId}
                                        name={item.studentId?.userId?.fullName}
                                        subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV2
                                      </span>
                                      <UserNameClickable
                                        user={item.secondStudentId}
                                        name={item.secondStudentId?.userId?.fullName}
                                        subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <UserNameClickable
                                    user={item.studentId}
                                    name={item.studentId?.userId?.fullName}
                                    subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                    showAvatar={false}
                                  />
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="font-semibold text-slate-800">
                                  {formatLecturerDisplay(item.supervisorId)}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {councilObj ? (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCouncilDetail(councilObj, item)}
                                    className="text-left group cursor-pointer p-2 -m-2 rounded-xl hover:bg-blue-50/80 transition block w-full max-w-[240px]"
                                    title="Nhấn để xem danh sách thành viên và điểm đánh giá hội đồng"
                                  >
                                    <div className="space-y-1">
                                      <div className="font-bold text-[#123891] group-hover:text-[#0d2a75] group-hover:underline flex items-center gap-1.5">
                                        <span className="truncate">{councilObj.name || 'Hội đồng KLTN'}</span>
                                        <ExternalLink className="w-3 h-3 text-[#123891] opacity-75 group-hover:opacity-100 shrink-0" />
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1">
                                        {councilObj.room && (
                                          <span className="text-[10px] font-mono text-[#123891] bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100 font-semibold inline-flex items-center gap-0.5">
                                            Phòng: {councilObj.room}
                                          </span>
                                        )}
                                        {timeStr && (
                                          <span className="text-[10px] font-mono text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 font-medium inline-flex items-center gap-1">
                                            <Clock className="w-2.5 h-2.5 text-[#123891]" />
                                            {timeStr}
                                          </span>
                                        )}
                                        {!timeStr && dateStr && (
                                          <span className="text-[10px] font-mono text-slate-500 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200 inline-flex items-center gap-0.5">
                                            <Calendar className="w-2.5 h-2.5 text-slate-400" />
                                            {dateStr}
                                          </span>
                                        )}
                                      </div>
                                      {memberCount > 0 && (
                                        <div className="text-[10px] text-slate-500 group-hover:text-[#123891] flex items-center gap-1 font-medium transition">
                                          <Users className="w-3 h-3 shrink-0" />
                                          <span>{memberCount} thành viên • Xem chi tiết</span>
                                        </div>
                                      )}
                                    </div>
                                  </button>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">Chưa phân hội đồng</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-center bg-blue-50/40 font-bold">
                                {renderCouncilAverageScore(item)}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(item)}
                                    className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                                    title="Xem chi tiết đề tài"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                  {item.status !== 'REJECTED' && (() => {
                                    const gradeStatus = getGradingStatusForThesis(item, 'COUNCIL');
                                    return (
                                      <button
                                        type="button"
                                        disabled={!gradeStatus.canGrade}
                                        onClick={() => {
                                          if (!gradeStatus.canGrade) return;
                                          handleOpenGradeBox(item, 'COUNCIL');
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                          gradeStatus.canGrade
                                            ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                        }`}
                                        title={gradeStatus.reason}
                                      >
                                        <Award className="w-3.5 h-3.5" />
                                        <span>Chấm điểm</span>
                                      </button>
                                    );
                                  })()}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {councilTheses.map((item, index) => {
                      const gradeStatus = getGradingStatusForThesis(item, 'COUNCIL');
                      const councilObj = effectiveActiveCouncil || getAssignedCouncil(item) || item?.councilId;
                      const timeStr = formatCouncilTime(councilObj);
                      const dateStr = formatCouncilDate(councilObj);
                      const memberCount = Array.isArray(councilObj?.lecturers) ? councilObj.lecturers.length : 0;

                      return (
                        <div key={item._id} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition">
                          {/* 1. Header: STT & Thesis Title */}
                          <div className="flex items-start gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                              {index + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <button
                                type="button"
                                onClick={() => handleOpenDetail(item)}
                                className="text-left font-bold text-sm text-slate-900 hover:text-[#123891] leading-snug line-clamp-2 transition cursor-pointer"
                              >
                                {item.thesisTitle}
                              </button>
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono mt-1">
                                {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                              </span>
                            </div>
                          </div>

                          {/* 2. Students */}
                          <div className="space-y-1.5 pl-8.5 text-xs">
                            {item.studentCount === 2 && item.secondStudentId ? (
                              <>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                    SV1
                                  </span>
                                  <UserNameClickable
                                    user={item.studentId}
                                    name={item.studentId?.userId?.fullName}
                                    subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                    showAvatar={false}
                                  />
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                    SV2
                                  </span>
                                  <UserNameClickable
                                    user={item.secondStudentId}
                                    name={item.secondStudentId?.userId?.fullName}
                                    subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                    showAvatar={false}
                                  />
                                </div>
                              </>
                            ) : (
                              <UserNameClickable
                                user={item.studentId}
                                name={item.studentId?.userId?.fullName}
                                subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                showAvatar={false}
                              />
                            )}
                          </div>

                          {/* 3. Supervisor */}
                          <div className="text-xs pl-8.5 pt-2 border-t border-slate-50">
                            <span className="text-[10px] text-slate-400 block font-medium">GV hướng dẫn:</span>
                            <span className="font-semibold text-slate-800">{formatLecturerDisplay(item.supervisorId)}</span>
                          </div>

                          {/* 4. Clickable Council Info */}
                          <div className="pl-8.5 text-xs">
                            {councilObj ? (
                              <button
                                type="button"
                                onClick={() => handleOpenCouncilDetail(councilObj, item)}
                                className="w-full text-left p-2.5 bg-blue-50/50 hover:bg-blue-50 rounded-xl border border-blue-100/80 transition cursor-pointer group"
                                title="Nhấn để xem danh sách thành viên và điểm đánh giá hội đồng"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-[#123891] group-hover:underline text-xs truncate">
                                    {councilObj.name || 'Hội đồng KLTN'}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#123891] shrink-0">
                                    <span>Chi tiết</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px]">
                                  {councilObj.room && (
                                    <span className="text-[10px] font-mono text-[#123891] bg-white px-1.5 py-0.5 rounded border border-blue-200 font-semibold">
                                      Phòng: {councilObj.room}
                                    </span>
                                  )}
                                  {timeStr && (
                                    <span className="text-[10px] font-mono text-slate-700 bg-white px-1.5 py-0.5 rounded border border-slate-200 font-medium inline-flex items-center gap-1">
                                      <Clock className="w-2.5 h-2.5 text-[#123891]" />
                                      {timeStr}
                                    </span>
                                  )}
                                  {!timeStr && dateStr && (
                                    <span className="text-[10px] font-mono text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-200 inline-flex items-center gap-0.5">
                                      <Calendar className="w-2.5 h-2.5 text-slate-400" />
                                      {dateStr}
                                    </span>
                                  )}
                                  {memberCount > 0 && (
                                    <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                                      <Users className="w-3 h-3 text-[#123891]" />
                                      {memberCount} thành viên
                                    </span>
                                  )}
                                </div>
                              </button>
                            ) : (
                              <span className="text-slate-400 italic text-[11px]">Chưa phân hội đồng</span>
                            )}
                          </div>

                          {/* 5. Council Average Score */}
                          <div className="pl-8.5">
                            <div className="flex items-center justify-between px-3 py-2 bg-blue-50/70 rounded-xl border border-blue-100 text-xs">
                              <span className="text-[10px] text-[#123891] font-extrabold uppercase tracking-wide">
                                Điểm hội đồng
                              </span>
                              <div className="font-bold text-[#102d7d]">
                                {renderCouncilAverageScore(item)}
                              </div>
                            </div>
                          </div>

                          {/* 6. Actions */}
                          <div className="flex items-center justify-end gap-2 pl-8.5 pt-1">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(item)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                              title="Xem chi tiết đề tài"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>
                            {item.status !== 'REJECTED' && (
                              <button
                                type="button"
                                disabled={!gradeStatus.canGrade}
                                onClick={() => {
                                  if (!gradeStatus.canGrade) return;
                                  handleOpenGradeBox(item, 'COUNCIL');
                                }}
                                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                  gradeStatus.canGrade
                                    ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                }`}
                                title={gradeStatus.reason}
                              >
                                <Award className="w-3.5 h-3.5" />
                                <span>Chấm điểm</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
          )
        ) : (
          <div className="space-y-8">
            {/* Banner gợi ý chuyển sang Phản biện hội đồng nếu có đề tài hội đồng */}
            {councilTheses.length > 0 && (
              <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-50 via-blue-50 to-white border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#123891] text-white flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      Bạn có <span className="text-[#123891] font-extrabold">{councilTheses.length} đề tài</span> được phân công tại <span className="text-[#123891]">Phản biện hội đồng</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Vui lòng chuyển sang tab Phản biện hội đồng để xem danh sách phòng và thực hiện chấm điểm.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/lecturer/theses?tab=council')}
                  className="px-4 py-2 bg-[#123891] hover:bg-[#102d7d] text-white font-bold text-xs rounded-xl shadow-2xs transition cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>Xem đề tài Hội đồng ({councilTheses.length})</span>
                </button>
              </div>
            )}

            {/* ========================================================================= */}
            {/* BẢNG 1: ĐỀ TÀI GIẢNG VIÊN PHẢN BIỆN 1 (GVPB 1) */}
            {/* ========================================================================= */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden transition-all">
              <button
                type="button"
                onClick={() => setReviewer1AccordionOpen((prev) => !prev)}
                className="w-full px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-blue-50/90 to-blue-50/40 border-b border-blue-100/80 flex items-center justify-between cursor-pointer hover:bg-blue-100/40 transition text-left select-none gap-2"
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#123891] text-white flex items-center justify-center font-bold shadow-xs shrink-0">
                    <Shield className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate sm:whitespace-normal">
                      <span>Đề tài Giảng viên Phản biện 1 (GVPB 1)</span>
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <span className="px-2.5 sm:px-3 py-1 rounded-full bg-white text-[#102d7d] font-bold text-[11px] sm:text-xs font-mono border border-blue-200 shadow-2xs whitespace-nowrap">
                    {filteredReviewer1Theses.length} đề tài
                  </span>
                  <div className={`p-1.5 rounded-lg bg-white/90 border border-blue-200 text-[#123891] transition-transform duration-200 ${reviewer1AccordionOpen ? 'rotate-180 bg-blue-100' : ''}`}>
                    <ChevronDown className="w-4 h-4" />
                  </div>
                </div>
              </button>

              {reviewer1AccordionOpen && (
                <div className="animate-in slide-in-from-top-2 duration-200">
                  {loading ? (
                    <div className="p-6">
                      <LoadingSkeleton rows={4} cols={10} />
                    </div>
                  ) : filteredReviewer1Theses.length === 0 ? (
                    <div className="p-8">
                      <EmptyState
                        title="Chưa có đề tài nào làm Giảng viên phản biện 1"
                        description="Bạn hiện chưa được phân công làm GVPB 1 cho đề tài nào trong học kỳ này hoặc chưa khớp với từ khóa tìm kiếm."
                      />
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full min-w-[950px] text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                            <th className="py-3 px-2 w-10 text-center">STT</th>
                            <th className="py-3 px-3 min-w-[170px]">Tên đề tài KLTN</th>
                            <th className="py-3 px-3 min-w-[140px]">Sinh viên</th>
                            <th className="py-3 px-3 min-w-[120px]">GV Hướng Dẫn</th>
                            <th className="py-3 px-3 min-w-[120px] bg-blue-50/70 text-[#102d7d]">GVPB 1 (Bạn)</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[90px] bg-blue-50/70 text-[#102d7d]">Điểm GVPB 1</th>
                            <th className="py-3 px-3 min-w-[120px]">GVPB 2</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[90px]">Điểm GVPB 2</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[95px]">Điểm phản biện kín</th>
                            <th className="py-3 px-3 text-right whitespace-nowrap min-w-[100px]"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredReviewer1Theses.map((item, index) => {
                            return (
                              <tr key={item._id} className="hover:bg-slate-50/80 transition">
                                <td className="py-3 px-2 text-center text-slate-400 font-mono font-semibold">
                                  {index + 1}
                                </td>
                                <td className="py-3 px-3 max-w-sm">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(item)}
                                    className="text-left block group cursor-pointer"
                                    title="Bấm để xem toàn bộ thông tin đề tài"
                                  >
                                    <strong className="text-slate-900 group-hover:text-[#123891] line-clamp-2 leading-snug transition">
                                      {item.thesisTitle}
                                    </strong>
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                                      {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                                    </span>
                                    {isThesisAssignedToCouncil(item) && (
                                      <span
                                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full"
                                        title={getCouncilLockReason(item)}
                                      >
                                        <Lock className="w-2.5 h-2.5 text-amber-600 shrink-0" aria-hidden="true" />
                                        <span>
                                          {(() => {
                                            const c = getAssignedCouncil(item) || (item.councilId && typeof item.councilId === 'object' ? item.councilId : null);
                                            return c?.name ? `Đã có HĐ: ${c.name}` : 'Đã phân công HĐ';
                                          })()}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {item.studentCount === 2 && item.secondStudentId ? (
                                    <div className="flex flex-col gap-1.5 min-w-[140px]">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                          SV1
                                        </span>
                                        <UserNameClickable
                                          user={item.studentId}
                                          name={item.studentId?.userId?.fullName}
                                          subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                          showAvatar={false}
                                        />
                                      </div>
                                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                                        <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                          SV2
                                        </span>
                                        <UserNameClickable
                                          user={item.secondStudentId}
                                          name={item.secondStudentId?.userId?.fullName}
                                          subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                          showAvatar={false}
                                        />
                                      </div>
                                    </div>
                                  ) : (
                                    <UserNameClickable
                                      user={item.studentId}
                                      name={item.studentId?.userId?.fullName}
                                      subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                      showAvatar={false}
                                    />
                                  )}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <div className="font-semibold text-slate-800">
                                    {formatLecturerDisplay(item.supervisorId)}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap bg-blue-50/40 font-semibold text-[#102d7d]">
                                  {getReviewer1Display(item)}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center bg-blue-50/40 font-bold">
                                  {renderReviewer1Score(item)}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {getReviewer2Display(item) !== 'Chưa phân công' ? (
                                    <span className="font-semibold text-slate-800">
                                      {getReviewer2Display(item)}
                                    </span>
                                  ) : (
                                    <span className="text-amber-600 italic text-[11px]">Chưa phân công</span>
                                  )}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center">
                                  {renderReviewer2Score(item)}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center">
                                  {renderCombinedReviewerScore(item)}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenDetail(item)}
                                      className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                                      title="Xem chi tiết đề tài"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    {item.status !== 'REJECTED' && (() => {
                                      const gradeStatus = getGradingStatusForThesis(item, 'REVIEWER1');
                                      return (
                                        <span title={gradeStatus.reason} className="inline-flex">
                                          <button
                                            type="button"
                                            disabled={!gradeStatus.canGrade}
                                            aria-description={gradeStatus.reason}
                                            onClick={() => {
                                              if (!gradeStatus.canGrade) return;
                                              handleOpenGradeBox(item, 'REVIEWER1');
                                            }}
                                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                              gradeStatus.canGrade
                                                ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                                : gradeStatus.lockedByCouncil
                                                  ? 'bg-amber-50 text-amber-800/80 border border-amber-200 cursor-not-allowed'
                                                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                            }`}
                                            title={gradeStatus.reason}
                                          >
                                            {gradeStatus.lockedByCouncil ? (
                                              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                            ) : (
                                              <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                            )}
                                            <span>{gradeStatus.lockedByCouncil ? 'Đã khóa điểm' : 'Chấm điểm'}</span>
                                          </button>
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      </div>

                      {/* Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-100">
                        {filteredReviewer1Theses.map((item, index) => {
                          const gradeStatus = getGradingStatusForThesis(item, 'REVIEWER1');
                          return (
                            <div key={item._id} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition">
                              <div className="flex items-start gap-2.5">
                                <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                                  {index + 1}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(item)}
                                    className="text-left font-bold text-sm text-slate-900 hover:text-[#123891] leading-snug line-clamp-2 transition cursor-pointer"
                                  >
                                    {item.thesisTitle}
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                                      {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                                    </span>
                                    {isThesisAssignedToCouncil(item) && (
                                      <span
                                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full"
                                        title={getCouncilLockReason(item)}
                                      >
                                        <Lock className="w-2.5 h-2.5 text-amber-600 shrink-0" aria-hidden="true" />
                                        <span>
                                          {(() => {
                                            const c = getAssignedCouncil(item) || (item.councilId && typeof item.councilId === 'object' ? item.councilId : null);
                                            return c?.name ? `Đã có HĐ: ${c.name}` : 'Đã phân công HĐ';
                                          })()}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1.5 pl-8.5 text-xs">
                                {item.studentCount === 2 && item.secondStudentId ? (
                                  <>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV1
                                      </span>
                                      <UserNameClickable
                                        user={item.studentId}
                                        name={item.studentId?.userId?.fullName}
                                        subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV2
                                      </span>
                                      <UserNameClickable
                                        user={item.secondStudentId}
                                        name={item.secondStudentId?.userId?.fullName}
                                        subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                  </>
                                ) : (
                                  <UserNameClickable
                                    user={item.studentId}
                                    name={item.studentId?.userId?.fullName}
                                    subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                    showAvatar={false}
                                  />
                                )}
                              </div>

                              <div className="grid grid-cols-2 gap-2 text-xs pl-8.5 pt-2 border-t border-slate-50">
                                <div>
                                  <span className="text-[10px] text-slate-400 block font-medium">GV Hướng Dẫn:</span>
                                  <span className="font-semibold text-slate-800">{formatLecturerDisplay(item.supervisorId)}</span>
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-400 block font-medium">GVPB 2:</span>
                                  <span className="text-slate-700">{getReviewer2Display(item)}</span>
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-1.5 pl-8.5 p-2 bg-slate-50/70 rounded-xl text-center text-xs">
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">Điểm GVPB 1 (Bạn)</span>
                                  <span className="font-bold text-[#102d7d]">{renderReviewer1Score(item)}</span>
                                </div>
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">Điểm GVPB 2</span>
                                  <span className="font-bold text-slate-700">{renderReviewer2Score(item)}</span>
                                </div>
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">TB Phản biện</span>
                                  <span className="font-extrabold text-slate-900">{renderCombinedReviewerScore(item)}</span>
                                </div>
                              </div>

                              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 pl-8.5">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDetail(item)}
                                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                                  title="Xem chi tiết đề tài"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {item.status !== 'REJECTED' && (
                                  <span title={gradeStatus.reason} className="inline-flex">
                                    <button
                                      type="button"
                                      disabled={!gradeStatus.canGrade}
                                      aria-description={gradeStatus.reason}
                                      onClick={() => {
                                        if (!gradeStatus.canGrade) return;
                                        handleOpenGradeBox(item, 'REVIEWER1');
                                      }}
                                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                        gradeStatus.canGrade
                                          ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                          : gradeStatus.lockedByCouncil
                                            ? 'bg-amber-50 text-amber-800/80 border border-amber-200 cursor-not-allowed'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                      }`}
                                      title={gradeStatus.reason}
                                    >
                                      {gradeStatus.lockedByCouncil ? (
                                        <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      ) : (
                                        <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      )}
                                      <span>{gradeStatus.lockedByCouncil ? 'Đã khóa điểm' : 'Chấm điểm'}</span>
                                    </button>
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* ========================================================================= */}
            {/* BẢNG 2: ĐỀ TÀI GIẢNG VIÊN PHẢN BIỆN 2 (GVPB 2) */}
            {/* ========================================================================= */}
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden transition-all">
              <button
                type="button"
                onClick={() => setReviewer2AccordionOpen((prev) => !prev)}
                className="w-full px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-blue-50/90 to-blue-50/40 border-b border-blue-100/80 flex items-center justify-between cursor-pointer hover:bg-blue-100/40 transition text-left select-none gap-2"
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#123891] text-white flex items-center justify-center font-bold shadow-xs shrink-0">
                    <Award className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 truncate sm:whitespace-normal">
                      <span>Đề tài Giảng viên Phản biện 2 (GVPB 2)</span>
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <span className="px-2.5 sm:px-3 py-1 rounded-full bg-white text-[#102d7d] font-bold text-[11px] sm:text-xs font-mono border border-blue-200 shadow-2xs whitespace-nowrap">
                    {filteredReviewer2Theses.length} đề tài
                  </span>
                  <div className={`p-1.5 rounded-lg bg-white/90 border border-blue-200 text-[#123891] transition-transform duration-200 ${reviewer2AccordionOpen ? 'rotate-180 bg-blue-100' : ''}`}>
                    <ChevronDown className="w-4 h-4" />
                  </div>
                </div>
              </button>

              {reviewer2AccordionOpen && (
                <div className="animate-in slide-in-from-top-2 duration-200">
                  {loading ? (
                    <div className="p-6">
                      <LoadingSkeleton rows={4} cols={10} />
                    </div>
                  ) : filteredReviewer2Theses.length === 0 ? (
                    <div className="p-8">
                      <EmptyState
                        title="Chưa có đề tài nào làm Giảng viên phản biện 2"
                        description="Bạn hiện chưa được phân công làm GVPB 2 cho đề tài nào trong học kỳ này hoặc chưa khớp với từ khóa tìm kiếm."
                      />
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full min-w-[950px] text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                            <th className="py-3 px-2 w-10 text-center">STT</th>
                            <th className="py-3 px-3 min-w-[170px]">Tên đề tài KLTN</th>
                            <th className="py-3 px-3 min-w-[140px]">Sinh viên</th>
                            <th className="py-3 px-3 min-w-[120px]">GV Hướng Dẫn</th>
                            <th className="py-3 px-3 min-w-[120px]">GVPB 1</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[90px]">Điểm GVPB 1</th>
                            <th className="py-3 px-3 min-w-[120px] bg-blue-50/70 text-[#102d7d]">GVPB 2 (Bạn)</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[90px] bg-blue-50/70 text-[#102d7d]">Điểm GVPB 2</th>
                            <th className="py-3 px-2 text-center whitespace-nowrap min-w-[95px]">Điểm phản biện kín</th>
                            <th className="py-3 px-3 text-right whitespace-nowrap min-w-[100px]"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredReviewer2Theses.map((item, index) => {
                            return (
                              <tr key={item._id} className="hover:bg-slate-50/80 transition">
                                <td className="py-3 px-2 text-center text-slate-400 font-mono font-semibold">
                                  {index + 1}
                                </td>
                                <td className="py-3 px-3 max-w-sm">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(item)}
                                    className="text-left block group cursor-pointer"
                                    title="Bấm để xem toàn bộ thông tin đề tài"
                                  >
                                    <strong className="text-slate-900 group-hover:text-[#123891] line-clamp-2 leading-snug transition">
                                      {item.thesisTitle}
                                    </strong>
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                                      {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                                    </span>
                                    {isThesisAssignedToCouncil(item) && (
                                      <span
                                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full"
                                        title={getCouncilLockReason(item)}
                                      >
                                        <Lock className="w-2.5 h-2.5 text-amber-600 shrink-0" aria-hidden="true" />
                                        <span>
                                          {(() => {
                                            const c = getAssignedCouncil(item) || (item.councilId && typeof item.councilId === 'object' ? item.councilId : null);
                                            return c?.name ? `Đã có HĐ: ${c.name}` : 'Đã phân công HĐ';
                                          })()}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {item.studentCount === 2 && item.secondStudentId ? (
                                    <div className="flex flex-col gap-1.5 min-w-[140px]">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                          SV1
                                        </span>
                                        <UserNameClickable
                                          user={item.studentId}
                                          name={item.studentId?.userId?.fullName}
                                          subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                          showAvatar={false}
                                        />
                                      </div>
                                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                                        <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                          SV2
                                        </span>
                                        <UserNameClickable
                                          user={item.secondStudentId}
                                          name={item.secondStudentId?.userId?.fullName}
                                          subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                          showAvatar={false}
                                        />
                                      </div>
                                    </div>
                                  ) : (
                                    <UserNameClickable
                                      user={item.studentId}
                                      name={item.studentId?.userId?.fullName}
                                      subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                      showAvatar={false}
                                    />
                                  )}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <div className="font-semibold text-slate-800">
                                    {formatLecturerDisplay(item.supervisorId)}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {getReviewer1Display(item) !== 'Chưa phân công' ? (
                                    <span className="font-semibold text-slate-800">
                                      {getReviewer1Display(item)}
                                    </span>
                                  ) : (
                                    <span className="text-amber-600 italic text-[11px]">Chưa phân công</span>
                                  )}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center">
                                  {renderReviewer1Score(item)}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap bg-blue-50/40 font-semibold text-[#102d7d]">
                                  {getReviewer2Display(item)}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center bg-blue-50/40 font-bold">
                                  {renderReviewer2Score(item)}
                                </td>
                                <td className="py-3 px-2 whitespace-nowrap text-center">
                                  {renderCombinedReviewerScore(item)}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenDetail(item)}
                                      className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                                      title="Xem chi tiết đề tài"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    {item.status !== 'REJECTED' && (() => {
                                      const gradeStatus = getGradingStatusForThesis(item, 'REVIEWER2');
                                      return (
                                        <span title={gradeStatus.reason} className="inline-flex">
                                          <button
                                            type="button"
                                            disabled={!gradeStatus.canGrade}
                                            aria-description={gradeStatus.reason}
                                            onClick={() => {
                                              if (!gradeStatus.canGrade) return;
                                              handleOpenGradeBox(item, 'REVIEWER2');
                                            }}
                                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                              gradeStatus.canGrade
                                                ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                                : gradeStatus.lockedByCouncil
                                                  ? 'bg-amber-50 text-amber-800/80 border border-amber-200 cursor-not-allowed'
                                                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                            }`}
                                            title={gradeStatus.reason}
                                          >
                                            {gradeStatus.lockedByCouncil ? (
                                              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                            ) : (
                                              <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                            )}
                                            <span>{gradeStatus.lockedByCouncil ? 'Đã khóa điểm' : 'Chấm điểm'}</span>
                                          </button>
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      </div>

                      {/* Mobile Cards */}
                      <div className="md:hidden divide-y divide-slate-100">
                        {filteredReviewer2Theses.map((item, index) => {
                          const gradeStatus = getGradingStatusForThesis(item, 'REVIEWER2');
                          return (
                            <div key={item._id} className="p-4 space-y-3 bg-white hover:bg-slate-50/50 transition">
                              <div className="flex items-start gap-2.5">
                                <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                                  {index + 1}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(item)}
                                    className="text-left font-bold text-sm text-slate-900 hover:text-[#123891] leading-snug line-clamp-2 transition cursor-pointer"
                                  >
                                    {item.thesisTitle}
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                                      {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                                    </span>
                                    {isThesisAssignedToCouncil(item) && (
                                      <span
                                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full"
                                        title={getCouncilLockReason(item)}
                                      >
                                        <Lock className="w-2.5 h-2.5 text-amber-600 shrink-0" aria-hidden="true" />
                                        <span>
                                          {(() => {
                                            const c = getAssignedCouncil(item) || (item.councilId && typeof item.councilId === 'object' ? item.councilId : null);
                                            return c?.name ? `Đã có HĐ: ${c.name}` : 'Đã phân công HĐ';
                                          })()}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1.5 pl-8.5 text-xs">
                                {item.studentCount === 2 && item.secondStudentId ? (
                                  <>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV1
                                      </span>
                                      <UserNameClickable
                                        user={item.studentId}
                                        name={item.studentId?.userId?.fullName}
                                        subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                        SV2
                                      </span>
                                      <UserNameClickable
                                        user={item.secondStudentId}
                                        name={item.secondStudentId?.userId?.fullName}
                                        subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                        showAvatar={false}
                                      />
                                    </div>
                                  </>
                                ) : (
                                  <UserNameClickable
                                    user={item.studentId}
                                    name={item.studentId?.userId?.fullName}
                                    subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                    showAvatar={false}
                                  />
                                )}
                              </div>

                              <div className="grid grid-cols-2 gap-2 text-xs pl-8.5 pt-2 border-t border-slate-50">
                                <div>
                                  <span className="text-[10px] text-slate-400 block font-medium">GV Hướng Dẫn:</span>
                                  <span className="font-semibold text-slate-800">{formatLecturerDisplay(item.supervisorId)}</span>
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-400 block font-medium">GVPB 1:</span>
                                  <span className="text-slate-700">{getReviewer1Display(item)}</span>
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-1.5 pl-8.5 p-2 bg-slate-50/70 rounded-xl text-center text-xs">
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">Điểm GVPB 1</span>
                                  <span className="font-bold text-slate-700">{renderReviewer1Score(item)}</span>
                                </div>
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">Điểm GVPB 2 (Bạn)</span>
                                  <span className="font-bold text-[#102d7d]">{renderReviewer2Score(item)}</span>
                                </div>
                                <div>
                                  <span className="text-[9px] text-slate-400 block font-semibold uppercase">TB Phản biện</span>
                                  <span className="font-extrabold text-slate-900">{renderCombinedReviewerScore(item)}</span>
                                </div>
                              </div>

                              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 pl-8.5">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDetail(item)}
                                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                                  title="Xem chi tiết đề tài"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {item.status !== 'REJECTED' && (
                                  <span title={gradeStatus.reason} className="inline-flex">
                                    <button
                                      type="button"
                                      disabled={!gradeStatus.canGrade}
                                      aria-description={gradeStatus.reason}
                                      onClick={() => {
                                        if (!gradeStatus.canGrade) return;
                                        handleOpenGradeBox(item, 'REVIEWER2');
                                      }}
                                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                        gradeStatus.canGrade
                                          ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                          : gradeStatus.lockedByCouncil
                                            ? 'bg-amber-50 text-amber-800/80 border border-amber-200 cursor-not-allowed'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                      }`}
                                      title={gradeStatus.reason}
                                    >
                                      {gradeStatus.lockedByCouncil ? (
                                        <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      ) : (
                                        <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      )}
                                      <span>{gradeStatus.lockedByCouncil ? 'Đã khóa điểm' : 'Chấm điểm'}</span>
                                    </button>
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        /* ================= BẢNG 12 CỘT THEO YÊU CẦU ================= */
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
          {loading ? (
            <div className="p-6">
              <LoadingSkeleton rows={5} cols={12} />
            </div>
          ) : currentList.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="Không có đề tài nào trong danh mục này"
                description="Bạn chưa được phân công đề tài tương ứng với vai trò này hoặc chưa có kết quả tìm kiếm."
              />
            </div>
          ) : (<>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                    {/* 1. STT */}
                    <th className="py-3 px-2 w-10 text-center">STT</th>
                    {/* 2. Tên đề tài KLTN */}
                    <th className="py-3 px-3 min-w-[170px]">Tên đề tài KLTN</th>
                    {/* 3. Sinh viên */}
                    <th className="py-3 px-3 min-w-[140px]">Sinh viên</th>
                    {/* 4. GV Hướng Dẫn */}
                    <th className="py-3 px-3 min-w-[120px]">GV Hướng Dẫn</th>
                    {/* 5. GVPB 1 */}
                    <th className="py-3 px-3 min-w-[110px]">GVPB 1</th>
                    {/* 6. GVPB 2 */}
                    <th className="py-3 px-3 min-w-[110px]">GVPB 2</th>
                    {/* 7. Hội đồng */}
                    <th className="py-3 px-3 min-w-[120px]">Hội đồng</th>
                    {/* 8. Điểm GVHD */}
                    <th className="py-3 px-2 text-center whitespace-nowrap min-w-[80px]">Điểm GVHD</th>
                    {/* 9. Điểm phản biện kín */}
                    <th className="py-3 px-2 text-center whitespace-nowrap min-w-[95px]">Điểm PB kín</th>
                    {/* 10. Điểm phản biện hội đồng */}
                    <th className="py-3 px-2 text-center whitespace-nowrap min-w-[100px]">Điểm PB Hội đồng</th>
                    {/* 11. Tổng điểm */}
                    <th className="py-3 px-2 text-center whitespace-nowrap min-w-[75px]">Tổng điểm</th>
                    {/* 12. Thao tác */}
                    <th className="py-3 px-3 text-right whitespace-nowrap min-w-[100px]">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {currentList.map((item, index) => {
                    const isSupervisorTab = activeTab === 'SUPERVISOR';
                    const isPendingApproval = isSupervisorTab && item.status === 'PENDING_SUPERVISOR_APPROVAL';
                    const assignedCouncil = getAssignedCouncil(item);

                    return (
                      <tr key={item._id} className="hover:bg-slate-50/80 transition">
                        {/* 1. STT */}
                        <td className="py-3 px-2 text-center text-slate-400 font-mono font-semibold">
                          {index + 1}
                        </td>

                        {/* 2. Tên đề tài KLTN */}
                        <td className="py-3 px-3 max-w-sm">
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(item)}
                            className="text-left block group cursor-pointer"
                            title="Bấm để xem toàn bộ thông tin đề tài & phân công phản biện"
                          >
                            <strong className="text-slate-900 group-hover:text-[#123891] line-clamp-2 leading-snug transition">
                              {item.thesisTitle}
                            </strong>
                          </button>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                              {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                            </span>
                          </div>
                        </td>

                        {/* 3. Sinh viên */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {item.studentCount === 2 && item.secondStudentId ? (
                            <div className="flex flex-col gap-1.5 min-w-[140px]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                  SV1
                                </span>
                                <UserNameClickable
                                  user={item.studentId}
                                  name={item.studentId?.userId?.fullName}
                                  subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                                  showAvatar={false}
                                />
                              </div>
                              <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                                <span className="text-[9px] font-bold text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                                  SV2
                                </span>
                                <UserNameClickable
                                  user={item.secondStudentId}
                                  name={item.secondStudentId?.userId?.fullName}
                                  subtitle={item.secondStudentId?.studentCode ? `MSSV: ${item.secondStudentId.studentCode}` : ''}
                                  showAvatar={false}
                                />
                              </div>
                            </div>
                          ) : (
                            <UserNameClickable
                              user={item.studentId}
                              name={item.studentId?.userId?.fullName}
                              subtitle={item.studentId?.studentCode ? `MSSV: ${item.studentId.studentCode}` : ''}
                              showAvatar={false}
                            />
                          )}
                        </td>

                        {/* 4. GV Hướng Dẫn */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">
                            {formatLecturerDisplay(item.supervisorId)}
                          </div>
                        </td>

                        {/* 5. GVPB 1 */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {getReviewer1Display(item) !== 'Chưa phân công' ? (
                            <span className="font-semibold text-slate-800">
                              {getReviewer1Display(item)}
                            </span>
                          ) : (
                            <span className="text-amber-600 italic text-[11px]">Chưa phân công</span>
                          )}
                        </td>

                        {/* 6. GVPB 2 */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {getReviewer2Display(item) !== 'Chưa phân công' ? (
                            <span className="font-semibold text-slate-800">
                              {getReviewer2Display(item)}
                            </span>
                          ) : (
                            <span className="text-amber-600 italic text-[11px]">Chưa phân công</span>
                          )}
                        </td>

                        {/* 7. Hội đồng */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {assignedCouncil ? (
                            <button
                              type="button"
                              onClick={() => handleOpenCouncilDetail(assignedCouncil)}
                              className="text-left group cursor-pointer p-2 -m-2 rounded-xl hover:bg-blue-50/80 transition block"
                              title="Bấm để xem chi tiết Hội đồng đánh giá"
                            >
                              <div className="space-y-0.5">
                                <strong className="text-[#123891] group-hover:text-[#0d2a75] group-hover:underline font-bold text-xs flex items-center gap-1">
                                  <span>{(assignedCouncil.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim()}</span>
                                  <ExternalLink className="w-3 h-3 text-[#123891] opacity-70 group-hover:opacity-100 shrink-0" />
                                </strong>
                                {assignedCouncil.room && (
                                  <div className="text-[10px] text-slate-500 font-mono">
                                    Phòng: {assignedCouncil.room}
                                  </div>
                                )}
                                {formatCouncilTime(assignedCouncil) && (
                                  <div className="text-[10px] text-slate-600 font-mono flex items-center gap-1 mt-0.5">
                                    <Clock className="w-3 h-3 text-[#123891]" />
                                    <span>{formatCouncilTime(assignedCouncil)}</span>
                                  </div>
                                )}
                              </div>
                            </button>
                          ) : (
                            <span className="text-amber-600 italic text-[11px]">Chưa phân hội đồng</span>
                          )}
                        </td>

                        {/* 8. Điểm GVHD */}
                        <td className="py-3 px-2 whitespace-nowrap text-center">
                          {renderSupervisorScore(item)}
                        </td>

                        {/* 9. Điểm phản biện kín */}
                        <td className="py-3 px-2 whitespace-nowrap text-center">
                          {renderCombinedReviewerScore(item)}
                        </td>

                        {/* 10. Điểm phản biện hội đồng */}
                        <td className="py-3 px-2 whitespace-nowrap text-center">
                          {renderCouncilScore(item)}
                        </td>

                        {/* 11. Tổng điểm */}
                        <td className="py-3 px-2 whitespace-nowrap text-center">
                          {renderFinalScore(item)}
                        </td>

                        {/* 12. Thao tác */}
                        <td className="py-3 px-3 whitespace-nowrap text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Chi tiết button */}
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                              title="Xem chi tiết đề tài"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>

                            {/* Chấm điểm button (Mở trang đánh giá đầy đủ cho GVHD) */}
                            {item.status !== 'REJECTED' && !isPendingApproval && (() => {
                              const gradeStatus = getGradingStatusForThesis(item, 'SUPERVISOR');
                              return (
                                <button
                                  type="button"
                                  disabled={!gradeStatus.canGrade}
                                  onClick={() => {
                                    if (!gradeStatus.canGrade) return;
                                    if (activeTab === 'SUPERVISOR') {
                                      navigate(`/lecturer/theses/${item._id}/evaluate`);
                                    } else {
                                      handleOpenGradeBox(item);
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                                    gradeStatus.canGrade
                                      ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                      : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                  }`}
                                  title={gradeStatus.reason}
                                >
                                  <Award className="w-3.5 h-3.5" />
                                  <span>Chấm điểm</span>
                                </button>
                              );
                            })()}

                            {/* Hủy đề tài (GVHD) */}
                            {activeTab === 'SUPERVISOR' && item.status !== 'REJECTED' && item.status !== 'COMPLETED' && !isPendingApproval && (() => {
                              const isGraded = isThesisGraded(item);

                              return (
                                <button
                                  type="button"
                                  disabled={isGraded}
                                  onClick={() => {
                                    if (isGraded) return;
                                    handleOpenCancel(item);
                                  }}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-bold rounded-xl text-xs transition ${
                                    isGraded
                                      ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer'
                                  }`}
                                  title={
                                    isGraded
                                      ? 'Không thể hủy đề tài do đề tài đã có điểm đánh giá'
                                      : 'Hủy đề tài và giải phóng đăng ký cho sinh viên'
                                  }
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Hủy đề tài</span>
                                </button>
                              );
                            })()}

                            {/* Duyệt & Từ chối khi có yêu cầu sinh viên gửi */}
                            {isPendingApproval && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenAccept(item)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-xs transition cursor-pointer text-xs"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Duyệt</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenReject(item)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold rounded-xl transition cursor-pointer text-xs"
                                >
                                  <span>Từ chối</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Mobile Card List for Theses (< 768px) */}
            <div className="md:hidden divide-y divide-slate-100">
              {currentList.map((item, index) => {
                const isSupervisorTab = activeTab === 'SUPERVISOR';
                const isPendingApproval = isSupervisorTab && item.status === 'PENDING_SUPERVISOR_APPROVAL';
                const assignedCouncil = getAssignedCouncil(item);

                return (
                  <div
                    key={item._id}
                    className="p-4 space-y-3 bg-white hover:bg-slate-50/60 transition"
                  >
                    {/* Header: STT + Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10.5px] font-mono text-slate-400 font-bold">#{index + 1}</span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full font-mono">
                          {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                        </span>
                      </div>
                      <StatusBadge status={item.status} size="sm" />
                    </div>

                    {/* Thesis title */}
                    <div>
                      <button
                        type="button"
                        onClick={() => handleOpenDetail(item)}
                        className="text-left block group cursor-pointer w-full"
                      >
                        <h4 className="font-bold text-slate-900 group-hover:text-[#123891] text-xs leading-snug line-clamp-2">
                          {item.thesisTitle}
                        </h4>
                      </button>
                    </div>

                    {/* Students list */}
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-800 truncate">
                          {item.studentCount === 2 && item.secondStudentId ? 'SV1: ' : ''}{item.studentId?.userId?.fullName || '—'}
                        </span>
                        <span className="font-mono text-[11px] text-[#102d7d] font-bold">
                          {item.studentId?.studentCode}
                        </span>
                      </div>
                      {item.studentCount === 2 && item.secondStudentId && (
                        <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                          <span className="font-bold text-slate-800 truncate">
                            SV2: {item.secondStudentId?.userId?.fullName || '—'}
                          </span>
                          <span className="font-mono text-[11px] text-[#102d7d] font-bold">
                            {item.secondStudentId?.studentCode}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Scores & Lecturers Grid */}
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                        <span className="text-slate-400 block text-[10px] uppercase font-bold">GVHD</span>
                        <span className="font-semibold text-slate-800 truncate block">
                          {formatLecturerDisplay(item.supervisorId)}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono mt-0.5 block">
                          Điểm: {renderSupervisorScore(item)}
                        </span>
                      </div>

                      <div className="p-2 rounded-xl bg-blue-50/60 border border-blue-100">
                        <span className="text-blue-600 block text-[10px] uppercase font-bold">Tổng điểm</span>
                        <div className="mt-0.5 font-bold">
                          {renderFinalScore(item)}
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => handleOpenDetail(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Chi tiết</span>
                      </button>

                      {item.status !== 'REJECTED' && !isPendingApproval && (() => {
                        const gradeStatus = getGradingStatusForThesis(item, 'SUPERVISOR');
                        return (
                          <button
                            type="button"
                            disabled={!gradeStatus.canGrade}
                            onClick={() => {
                              if (!gradeStatus.canGrade) return;
                              if (activeTab === 'SUPERVISOR') {
                                navigate('/lecturer/theses/' + item._id + '/evaluate');
                              } else {
                                handleOpenGradeBox(item);
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 font-bold rounded-xl text-xs shadow-xs transition ${
                              gradeStatus.canGrade
                                ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                            }`}
                          >
                            <Award className="w-3.5 h-3.5" />
                            <span>Chấm điểm</span>
                          </button>
                        );
                      })()}

                      {isPendingApproval && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenAccept(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition shadow-xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Duyệt</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenReject(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold rounded-xl text-xs transition"
                          >
                            <span>Từ chối</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>)}
        </div>
      )}
    </>
  )}

      {/* ========================================================================= */}
      {/* MODAL: CHẤM ĐIỂM (BOX POPUP NHẬP ĐIỂM SV1 & SV2) */}
      {/* ========================================================================= */}
      {gradeBoxOpen && gradeBoxThesis && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-100 overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div
                  className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center font-bold text-white shadow-sm shrink-0 ${
                    gradeBoxRole === 'REVIEWER1'
                      ? 'bg-blue-600 shadow-blue-200'
                      : gradeBoxRole === 'REVIEWER2'
                        ? 'bg-[#123891] shadow-blue-200'
                        : gradeBoxRole === 'COUNCIL'
                          ? 'bg-[#123891] shadow-blue-200'
                          : 'bg-[#123891] shadow-blue-200'
                  }`}
                >
                  <Award className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                    Chấm Điểm Đề Tài Khóa Luận
                  </h3>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border uppercase tracking-wider whitespace-nowrap ${
                      gradeBoxRole === 'REVIEWER1'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : gradeBoxRole === 'REVIEWER2'
                          ? 'bg-blue-50 text-[#102d7d] border-blue-200'
                          : gradeBoxRole === 'COUNCIL'
                            ? 'bg-blue-50 text-[#102d7d] border-blue-200'
                            : 'bg-blue-50 text-[#102d7d] border-blue-200'
                    }`}
                  >
                    {gradeBoxRole === 'REVIEWER1'
                      ? 'GVPB 1 (30%)'
                      : gradeBoxRole === 'REVIEWER2'
                        ? 'GVPB 2 (30%)'
                        : gradeBoxRole === 'COUNCIL'
                          ? 'HỘI ĐỒNG (20%)'
                          : 'GVHD (50%)'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setGradeBoxOpen(false);
                  setGradeBoxThesis(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Scrollable Body + Sticky Footer Form */}
            <form onSubmit={handleConfirmGradeBox} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5 sm:py-3.5 space-y-3">
                {/* Thesis Title & Student Info Card */}
                <div className="px-3 py-2.5 sm:px-3.5 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">
                      Đề tài chấm điểm
                    </span>
                    <span className="text-[10px] sm:text-[11px] text-slate-600 font-semibold bg-white px-2 py-0.5 rounded-md border border-slate-200/80">
                      {gradeBoxThesis.studentCount === 2 ? 'Nhóm 2 sinh viên' : 'Cá nhân (1 sinh viên)'}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 text-xs sm:text-sm leading-snug">
                    {gradeBoxThesis.thesisTitle}
                  </div>
                </div>

                {(gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis) && (
                  <div className="p-3 rounded-xl sm:rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
                    <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="font-medium">{getCouncilLockReason(gradeBoxThesis)}</div>
                  </div>
                )}

                {/* Other council members scores info */}
                {(gradeBoxRole === 'COUNCIL' || gradeBoxRole === 'REVIEWER2') && Array.isArray(gradeBoxThesis.scores?.councilLecturerScores) && gradeBoxThesis.scores.councilLecturerScores.length > 0 && (
                  <div className="px-3 py-2 sm:px-3.5 sm:py-2.5 bg-blue-50/70 rounded-xl sm:rounded-2xl border border-blue-200 text-xs space-y-1.5">
                    <div className="font-bold text-[#123891] flex items-center gap-1.5 text-[11px] sm:text-xs">
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span>Điểm các thành viên trong Hội đồng đã chấm:</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto">
                      {gradeBoxThesis.scores.councilLecturerScores.map((cls, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[11px] text-slate-700 bg-white/80 px-2.5 py-1 rounded-lg border border-blue-100 min-w-0">
                          <span className="font-medium truncate">• {cls.lecturerName || 'Giảng viên'}</span>
                          {gradeBoxThesis.studentCount === 2 && gradeBoxThesis.secondStudentId ? (
                            <span className="font-bold font-mono text-[#123891] shrink-0 whitespace-nowrap">
                              SV1: {gradeBoxThesis.scores?.isStudent1Failed ? 'Rớt (0)' : (cls.student1Score ?? '—')} | SV2: {gradeBoxThesis.scores?.isStudent2Failed ? 'Rớt (0)' : (cls.student2Score ?? '—')}
                            </span>
                          ) : (
                            <span className="font-bold font-mono text-[#123891] shrink-0 whitespace-nowrap">
                              {gradeBoxThesis.scores?.isStudent1Failed ? 'Rớt (0 điểm)' : `${cls.student1Score ?? cls.score ?? '—'} điểm`}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="text-[10px] text-slate-500 italic leading-tight">
                      * Điểm Hội đồng chung (20%) sẽ tự động tính bằng trung bình cộng điểm của các giảng viên.
                    </div>
                  </div>
                )}

                {/* Score Inputs Grid (2 columns on desktop when 2 students, stacked on mobile) */}
                <div className={`grid grid-cols-1 ${gradeBoxThesis.studentCount === 2 && gradeBoxThesis.secondStudentId ? 'sm:grid-cols-2' : ''} gap-2.5 sm:gap-3`}>
                  {/* SV 1 Input */}
                  <div className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border space-y-2 ${gradeBoxThesis.scores?.isStudent1Failed ? 'bg-rose-50/50 border-rose-200' : gradeBoxThesis.scores?.isStudent1Reopened ? 'bg-amber-50/50 border-amber-200' : 'bg-blue-50/60 border-blue-100'}`}>
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-[#123891] flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${gradeBoxThesis.scores?.isStudent1Failed ? 'bg-rose-500' : gradeBoxThesis.scores?.isStudent1Reopened ? 'bg-amber-500' : 'bg-[#123891]'}`} />
                          <span className="truncate">SV1: {gradeBoxThesis.studentId?.userId?.fullName || 'Sinh viên 1'}</span>
                        </div>
                        <div className="font-mono text-slate-500 text-[11px] pl-3.5">
                          MSSV: {gradeBoxThesis.studentId?.studentCode || '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                        {gradeBoxThesis.scores?.isStudent1Failed ? (() => {
                          const fail1 = getStudentFailInfo(gradeBoxThesis, 1);
                          return (
                            <>
                              <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200 rounded-lg">
                                {fail1.badgeLabel}
                              </span>
                              {canReopenStudentInGradeBox(gradeBoxThesis, 1) && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestReopenStudent(gradeBoxThesis, 1, gradeBoxThesis.studentId?.userId?.fullName || 'Sinh viên 1')}
                                  disabled={confirmReopenDialog.loading}
                                  className="px-2 py-0.5 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Bỏ đánh rớt cho sinh viên 1 (Chỉ TBM)"
                                >
                                  <RefreshCw className="w-3 h-3 text-amber-600" />
                                  <span>Bỏ rớt</span>
                                </button>
                              )}
                            </>
                          );
                        })() : (
                          <>
                            {gradeBoxThesis.scores?.isStudent1Reopened && (
                              <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 rounded-lg">
                                Đang mở đánh giá
                              </span>
                            )}
                            {canMarkStudentFailInGradeBox(gradeBoxThesis, 1, gradeBoxRole) && (
                              <button
                                type="button"
                                onClick={() => handleRequestFailStudent(gradeBoxThesis, 1, gradeBoxThesis.studentId?.userId?.fullName || 'Sinh viên 1')}
                                className="px-2 py-0.5 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition flex items-center gap-1 cursor-pointer"
                                title="Đánh dấu rớt cho sinh viên này"
                              >
                                <AlertTriangle className="w-3 h-3 text-rose-600" />
                                <span>Rớt</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] sm:text-xs font-bold text-slate-700 whitespace-nowrap">
                        Điểm (Thang 10) <span className="text-rose-500">*</span>:
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="10"
                        required={!gradeBoxThesis.scores?.isStudent1Failed}
                        disabled={Boolean(gradeBoxThesis.scores?.isStudent1Failed) || ((gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis))}
                        value={gradeBoxThesis.scores?.isStudent1Failed ? 0 : gradeSv1}
                        onChange={(e) => setGradeSv1(e.target.value)}
                        placeholder={gradeBoxThesis.scores?.isStudent1Failed ? '0 (Đã rớt)' : '0 - 10...'}
                        className={`w-full px-2.5 py-1.5 border rounded-xl text-sm font-bold font-mono focus:outline-none ${gradeBoxThesis.scores?.isStudent1Failed || ((gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis)) ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed' : 'bg-white border-blue-200 text-slate-900 focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891]'}`}
                      />
                    </div>
                  </div>

                  {/* SV 2 Input (If 2 students) */}
                  {gradeBoxThesis.studentCount === 2 && gradeBoxThesis.secondStudentId && (
                    <div className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border space-y-2 ${gradeBoxThesis.scores?.isStudent2Failed ? 'bg-rose-50/50 border-rose-200' : gradeBoxThesis.scores?.isStudent2Reopened ? 'bg-amber-50/50 border-amber-200' : 'bg-blue-50/60 border-blue-100'}`}>
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-[#123891] flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${gradeBoxThesis.scores?.isStudent2Failed ? 'bg-rose-500' : gradeBoxThesis.scores?.isStudent2Reopened ? 'bg-amber-500' : 'bg-[#123891]'}`} />
                            <span className="truncate">SV2: {gradeBoxThesis.secondStudentId?.userId?.fullName || 'Sinh viên 2'}</span>
                          </div>
                          <div className="font-mono text-slate-500 text-[11px] pl-3.5">
                            MSSV: {gradeBoxThesis.secondStudentId?.studentCode || '—'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                          {gradeBoxThesis.scores?.isStudent2Failed ? (() => {
                            const fail2 = getStudentFailInfo(gradeBoxThesis, 2);
                            return (
                              <>
                                <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200 rounded-lg">
                                  {fail2.badgeLabel}
                                </span>
                                {canReopenStudentInGradeBox(gradeBoxThesis, 2) && (
                                  <button
                                    type="button"
                                    onClick={() => handleRequestReopenStudent(gradeBoxThesis, 2, gradeBoxThesis.secondStudentId?.userId?.fullName || 'Sinh viên 2')}
                                    disabled={confirmReopenDialog.loading}
                                    className="px-2 py-0.5 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    title="Bỏ đánh rớt cho sinh viên 2 (Chỉ TBM)"
                                  >
                                    <RefreshCw className="w-3 h-3 text-amber-600" />
                                    <span>Bỏ rớt</span>
                                  </button>
                                )}
                              </>
                            );
                          })() : (
                            <>
                              {gradeBoxThesis.scores?.isStudent2Reopened && (
                                <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 rounded-lg">
                                  Đang mở đánh giá
                                </span>
                              )}
                              {canMarkStudentFailInGradeBox(gradeBoxThesis, 2, gradeBoxRole) && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestFailStudent(gradeBoxThesis, 2, gradeBoxThesis.secondStudentId?.userId?.fullName || 'Sinh viên 2')}
                                  className="px-2 py-0.5 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition flex items-center gap-1 cursor-pointer"
                                  title="Đánh dấu rớt cho sinh viên này"
                                >
                                  <AlertTriangle className="w-3 h-3 text-rose-600" />
                                  <span>Rớt</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] sm:text-xs font-bold text-slate-700 whitespace-nowrap">
                          Điểm (Thang 10) <span className="text-rose-500">*</span>:
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="10"
                          required={!gradeBoxThesis.scores?.isStudent2Failed}
                          disabled={Boolean(gradeBoxThesis.scores?.isStudent2Failed) || ((gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis))}
                          value={gradeBoxThesis.scores?.isStudent2Failed ? 0 : gradeSv2}
                          onChange={(e) => setGradeSv2(e.target.value)}
                          placeholder={gradeBoxThesis.scores?.isStudent2Failed ? '0 (Đã rớt)' : '0 - 10...'}
                          className={`w-full px-2.5 py-1.5 border rounded-xl text-sm font-bold font-mono focus:outline-none ${gradeBoxThesis.scores?.isStudent2Failed || ((gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis)) ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed' : 'bg-white border-blue-200 text-slate-900 focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891]'}`}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Comment / Evaluation (Optional) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nhận xét & Góp ý (Tùy chọn)
                  </label>
                  <textarea
                    rows={2}
                    value={gradeComment}
                    disabled={(gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis)}
                    onChange={(e) => setGradeComment(e.target.value)}
                    placeholder="Nhập nhận xét về tiến độ thực hiện, chất lượng đề tài, điểm mạnh & hạn chế..."
                    className={`w-full text-xs p-2.5 rounded-xl border outline-none transition resize-none ${(gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis) ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed' : 'border-slate-200 focus:border-[#123891] focus:ring-2 focus:ring-blue-100'}`}
                  />
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2 px-4 py-3 sm:px-5 sm:py-3.5 border-t border-slate-100 bg-slate-50/60 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setGradeBoxOpen(false);
                    setGradeBoxThesis(null);
                  }}
                  disabled={gradeSaving}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={gradeSaving || ((gradeBoxRole === 'REVIEWER1' || gradeBoxRole === 'REVIEWER2') && isThesisAssignedToCouncil(gradeBoxThesis))}
                  className="px-5 py-2 bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold rounded-xl shadow-md shadow-blue-100 transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5"
                >
                  {gradeSaving ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang lưu điểm...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Xác nhận</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Accept / Approve Confirmation Modal */}
      {acceptModalOpen && targetThesis && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0 font-bold">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Xác Nhận Duyệt Đề Tài</h3>
                <p className="text-xs text-slate-500">Phê duyệt đề tài khóa luận của sinh viên</p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-2">
              <div>
                <span className="text-slate-400">Tên đề tài:</span>
                <strong className="block text-slate-900 mt-0.5">{targetThesis.thesisTitle}</strong>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60">
                <div>
                  <span className="text-slate-400">Sinh viên 1:</span>
                  <div className="font-semibold text-slate-800">
                    {targetThesis.studentId?.userId?.fullName} ({targetThesis.studentId?.studentCode})
                  </div>
                </div>
                {targetThesis.secondStudentId && (
                  <div>
                    <span className="text-slate-400">Sinh viên 2:</span>
                    <div className="font-semibold text-slate-800">
                      {targetThesis.secondStudentId?.userId?.fullName} ({targetThesis.secondStudentId?.studentCode})
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAcceptModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmAccept}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition"
              >
                {actionLoading ? 'Đang xử lý...' : 'Xác nhận'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalOpen && targetThesis && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <form onSubmit={handleConfirmReject} className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 font-bold">
                <Shield className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Từ Chối Hướng Dẫn Đề Tài</h3>
                <p className="text-xs text-slate-500">Vui lòng cung cấp lý do từ chối cụ thể</p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs">
              <span className="text-slate-400">Đề tài:</span>
              <strong className="block text-slate-900 mt-0.5">{targetThesis.thesisTitle}</strong>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Lý do từ chối <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Nhập lý do từ chối (ví dụ: Trùng hướng nghiên cứu, quá tải chuyên môn, đề tài chưa phù hợp...)"
                className="w-full text-xs p-3 rounded-2xl border border-slate-200 focus:border-rose-400 focus:ring-2 focus:ring-rose-200 outline-hidden transition resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={actionLoading || !rejectReason.trim()}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl shadow-xs transition"
              >
                {actionLoading ? 'Đang gửi...' : 'Xác nhận từ chối'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Thesis Modal (GVHD) */}
      {cancelModalOpen && cancelThesisTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <form onSubmit={handleConfirmCancel} className="w-full max-w-lg bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 font-bold">
                <Ban className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Xác Nhận Hủy Đề Tài Khóa Luận</h3>
                <p className="text-xs text-slate-500">Thao tác này sẽ hủy đề tài và giải phóng quyền đăng ký đề tài mới cho sinh viên.</p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-2">
              <div>
                <span className="text-slate-400">Đề tài:</span>
                <strong className="block text-slate-900 mt-0.5">{cancelThesisTarget.thesisTitle}</strong>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60">
                <div>
                  <span className="text-slate-400">Sinh viên 1:</span>
                  <div className="font-semibold text-slate-800">
                    {cancelThesisTarget.studentId?.userId?.fullName || cancelThesisTarget.studentId?.fullName} ({cancelThesisTarget.studentId?.studentCode})
                  </div>
                </div>
                {cancelThesisTarget.secondStudentId && (
                  <div>
                    <span className="text-slate-400">Sinh viên 2:</span>
                    <div className="font-semibold text-slate-800">
                      {cancelThesisTarget.secondStudentId?.userId?.fullName || cancelThesisTarget.secondStudentId?.fullName} ({cancelThesisTarget.secondStudentId?.studentCode})
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1">
              <p className="font-bold">Hậu quả của việc hủy đề tài:</p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>Đề tài sẽ được chuyển sang trạng thái đã hủy (REJECTED).</li>
                <li>Trạng thái đăng ký của tất cả sinh viên trong nhóm sẽ được giải phóng hoàn toàn.</li>
                <li>Sinh viên có thể tiến hành đăng ký đề tài mới trong thời gian quy định.</li>
              </ul>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Lý do hủy đề tài <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                required
                value={cancelThesisReason}
                onChange={(e) => setCancelThesisReason(e.target.value)}
                placeholder="Nhập lý do hủy đề tài (bắt buộc)..."
                className="w-full text-xs p-3 rounded-2xl border border-slate-200 focus:border-rose-400 focus:ring-2 focus:ring-rose-200 outline-none transition resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setCancelModalOpen(false);
                  setCancelThesisTarget(null);
                  setCancelThesisReason('');
                }}
                disabled={actionLoading}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Quay lại
              </button>
              <button
                type="submit"
                disabled={actionLoading || !cancelThesisReason.trim()}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                {actionLoading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang hủy...</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>Xác nhận hủy đề tài</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Comprehensive Detail Modal */}
      {detailModalOpen && targetThesis && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-3xl bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-5 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-[#123891] flex items-center justify-center font-bold">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chi Tiết Đề Tài Khóa Luận</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <StatusBadge status={targetThesis.status} size="sm" />
                    <span className="text-[11px] text-slate-400 font-mono">
                      {targetThesis.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      • Ngày tạo: {formatDate(targetThesis.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDetailModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Topic Info */}
            <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/60 space-y-3">
              <div>
                <label className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Tên đề tài</label>
                <div className="text-sm font-bold text-slate-900 mt-0.5">{targetThesis.thesisTitle}</div>
              </div>

              {targetThesis.description && (
                <div>
                  <label className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Mô tả tóm tắt</label>
                  <p className="text-xs text-slate-700 mt-0.5 leading-relaxed whitespace-pre-line">
                    {targetThesis.description}
                  </p>
                </div>
              )}

              {targetThesis.objectives && (
                <div>
                  <label className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Mục tiêu & Yêu cầu đề tài</label>
                  <p className="text-xs text-slate-700 mt-0.5 leading-relaxed whitespace-pre-line">
                    {targetThesis.objectives}
                  </p>
                </div>
              )}
            </div>

            {/* Students Info */}
            <div>
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-2">
                Sinh viên thực hiện
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-100 space-y-2 text-xs">
                  <div className="font-bold text-[#123891] flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#123891]" />
                      <span>Sinh viên 1 (Trưởng nhóm)</span>
                    </div>
                    <UserNameClickable
                      user={targetThesis.studentId}
                      name="Xem hồ sơ ↗"
                      showAvatar={false}
                      className="text-[11px] font-bold text-[#123891] hover:underline"
                    />
                  </div>
                  <div><strong>Họ tên:</strong> {targetThesis.studentId?.userId?.fullName}</div>
                  <div><strong>MSSV:</strong> {targetThesis.studentId?.studentCode}</div>
                  <div><strong>Lớp:</strong> {targetThesis.studentId?.className || '—'}</div>
                  <div><strong>Ngành:</strong> {targetThesis.studentId?.major || targetThesis.studentId?.department || '—'}</div>
                  <div><strong>GPA:</strong> {targetThesis.studentId?.gpa ?? '—'} • <strong>Tín chỉ:</strong> {targetThesis.studentId?.accumulatedCredits ?? targetThesis.studentId?.creditsAccumulated ?? '—'}</div>
                  <div><strong>Email:</strong> {targetThesis.studentId?.userId?.email || '—'}</div>
                </div>

                {targetThesis.secondStudentId ? (
                  <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-100 space-y-2 text-xs">
                    <div className="font-bold text-[#123891] flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-[#123891]" />
                        <span>Sinh viên 2</span>
                      </div>
                      <UserNameClickable
                        user={targetThesis.secondStudentId}
                        name="Xem hồ sơ ↗"
                        showAvatar={false}
                        className="text-[11px] font-bold text-[#123891] hover:underline"
                      />
                    </div>
                    <div><strong>Họ tên:</strong> {targetThesis.secondStudentId?.userId?.fullName}</div>
                    <div><strong>MSSV:</strong> {targetThesis.secondStudentId?.studentCode}</div>
                    <div><strong>Lớp:</strong> {targetThesis.secondStudentId?.className || '—'}</div>
                    <div><strong>Ngành:</strong> {targetThesis.secondStudentId?.major || targetThesis.secondStudentId?.department || '—'}</div>
                    <div><strong>GPA:</strong> {targetThesis.secondStudentId?.gpa ?? '—'} • <strong>Tín chỉ:</strong> {targetThesis.secondStudentId?.accumulatedCredits ?? targetThesis.secondStudentId?.creditsAccumulated ?? '—'}</div>
                    <div><strong>Email:</strong> {targetThesis.secondStudentId?.userId?.email || '—'}</div>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-xs flex items-center justify-center text-slate-400">
                    Đề tài thực hiện cá nhân (1 sinh viên)
                  </div>
                )}
              </div>
            </div>

            {/* Thời gian thực hiện KLTN & Nhật ký */}
            <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-100/90 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#123891]" />
                  <span className="font-bold text-xs text-[#123891] uppercase tracking-wider">
                    Thời Gian Thực Hiện KLTN
                  </span>
                  {targetThesis.startDate ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-blue-100 text-[#102d7d] rounded-md">
                      Đã sửa đổi bởi GVHD
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-100 text-slate-600 rounded-md">
                      Mặc định
                    </span>
                  )}
                </div>

                {activeTab === 'SUPERVISOR' && !editingTimeline && (
                  <button
                    type="button"
                    onClick={() => setEditingTimeline(true)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#123891] hover:text-[#0d2a75] hover:underline cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Đổi thời gian</span>
                  </button>
                )}
              </div>

              {!editingTimeline ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-white p-3 rounded-xl border border-blue-100/80">
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Ngày bắt đầu KLTN</div>
                    <div className="font-bold text-slate-900 font-mono text-sm mt-0.5">
                      {detailStartDate ? new Date(detailStartDate).toLocaleDateString('vi-VN') : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {targetThesis.startDate ? '• Thời gian GVHD đã tùy chỉnh' : '• Mặc định: Ngày bắt đầu học kỳ'}
                    </div>
                  </div>

                  <div className="bg-white p-3 rounded-xl border border-blue-100/80">
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Ngày kết thúc KLTN</div>
                    <div className="font-bold text-slate-900 font-mono text-sm mt-0.5">
                      {detailEndDate ? new Date(detailEndDate).toLocaleDateString('vi-VN') : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {targetThesis.endDate ? '• Thời gian GVHD đã tùy chỉnh' : '• Mặc định: Ngày kết thúc học kỳ'}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 bg-white p-4 rounded-2xl border border-blue-200 animate-in fade-in">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Ngày bắt đầu KLTN <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="date"
                        value={detailStartDate}
                        onChange={(e) => setDetailStartDate(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Ngày kết thúc KLTN <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="date"
                        value={detailEndDate}
                        onChange={(e) => setDetailEndDate(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891]"
                      />
                    </div>
                  </div>

                  {detailStartDate && detailEndDate && new Date(detailStartDate) < new Date(detailEndDate) && (
                    <div className="text-[11px] text-[#102d7d] bg-blue-50 px-3 py-1.5 rounded-xl font-medium flex items-center justify-between">
                      <span>Tổng số tuần dự kiến:</span>
                      <strong className="font-mono font-bold text-xs text-[#0d2a75]">
                        {Math.ceil((new Date(detailEndDate) - new Date(detailStartDate)) / (1000 * 60 * 60 * 24 * 7))} tuần
                      </strong>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setEditingTimeline(false)}
                      disabled={savingDetailTimeline}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDetailTimeline}
                      disabled={savingDetailTimeline}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{savingDetailTimeline ? 'Đang lưu...' : 'Lưu thời gian'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* File Nộp Của Sinh Viên (Submitted Files) */}
            <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/60 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Paperclip className="w-4 h-4 text-[#123891]" />
                  <span className="font-bold text-xs text-[#123891] uppercase tracking-wider">
                    File Nộp ({detailSubmissions.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDetailModalOpen(false);
                    navigate('/lecturer/theses/documents');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#123891] hover:text-[#0d2a75] hover:underline cursor-pointer"
                  title="Chuyển đến trang Quản lý tài liệu khóa luận"
                >
                  <span>Xem tại trang Tài liệu</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>

              {loadingSubmissions ? (
                <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500 font-medium">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#123891]" />
                  <span>Đang tải danh sách file nộp...</span>
                </div>
              ) : detailSubmissions.length === 0 ? (
                <div className="p-4 rounded-xl bg-white border border-dashed border-slate-200 text-center">
                  <Paperclip className="w-5 h-5 text-slate-300 mx-auto mb-1" />
                  <p className="text-xs font-medium text-slate-500">Chưa có file nào do sinh viên nộp cho đề tài này</p>
                  <p className="text-[10.5px] text-slate-400 mt-0.5">
                    Các file báo cáo, bản nháp hoặc sản phẩm do sinh viên nộp sẽ hiển thị trực tiếp tại đây.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {detailSubmissions.map((sub, sIdx) => {
                    const studentName =
                      sub.studentId?.userId?.fullName || sub.uploadedBy?.fullName || 'Sinh viên';
                    const studentCode = sub.studentId?.studentCode;
                    return (
                      <div
                        key={sub._id || sIdx}
                        className="p-3 bg-white rounded-xl border border-slate-200/70 hover:border-blue-200 hover:shadow-2xs transition flex items-center justify-between gap-3 group"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 group-hover:bg-blue-50 transition">
                            {getSubmissionFileIcon(sub.fileName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              className="text-xs font-bold text-slate-800 hover:text-[#123891] truncate cursor-pointer transition"
                              onClick={() => handlePreviewSubmissionFile(sub)}
                              title={sub.fileName}
                            >
                              {sub.fileName}
                            </div>
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                              <span className="font-mono text-slate-500">{formatFileSize(sub.fileSize)}</span>
                              <span>•</span>
                              <span>{formatDateTime(sub.createdAt)}</span>
                              <span>•</span>
                              <span className="text-slate-600 font-medium">
                                {studentName} {studentCode ? `(${studentCode})` : ''}
                              </span>
                            </div>
                            {sub.description && (
                              <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1" title={sub.description}>
                                "{sub.description}"
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePreviewSubmissionFile(sub)}
                            className="p-1.5 text-slate-500 hover:text-[#123891] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Xem / Mở file trong tab mới"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDownloadSubmissionFile(e, sub)}
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                            title="Tải về file"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Kết quả khóa luận (Hiển thị riêng từng SV cho đề tài 2 SV; giữ 4 cột cho đề tài 1 SV) */}
            {(() => {
              const sc = targetThesis.scores || {};
              const hasVal = (v) => v !== null && v !== undefined && v !== '';
              const isTwo = Boolean(targetThesis.studentCount === 2 && targetThesis.secondStudentId);
              const isAssignedPB1 = Boolean(
                targetThesis.reviewer1Id ||
                  (Array.isArray(targetThesis.reviewers) &&
                    targetThesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
              );
              const isAssignedPB2 = Boolean(
                targetThesis.reviewer2Id ||
                  (Array.isArray(targetThesis.reviewers) &&
                    targetThesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
              );

              const formatPbKin = (r1, r2, combined, failInfo = null) => {
                if (failInfo?.failedAtSupervisor) return '—';
                if (failInfo?.failedAtReviewer) return '0';
                const has1 = hasVal(r1);
                const has2 = hasVal(r2);
                if (isAssignedPB1 && isAssignedPB2) {
                  if (has1 && has2) return `${((Number(r1) + Number(r2)) / 2).toFixed(1)}`;
                  return '—';
                }
                if (isAssignedPB1 && has1) return `${Number(r1)}`;
                if (isAssignedPB2 && has2) return `${Number(r2)}`;
                if (!isAssignedPB1 && !isAssignedPB2 && hasVal(combined)) return `${Number(combined)}`;
                return '—';
              };

              const buildSvBreakdown = (studentIndex) => {
                const isSv2 = studentIndex === 2;
                const studentObj = isSv2 ? targetThesis.secondStudentId : targetThesis.studentId;
                const failInfo = getStudentFailInfo(targetThesis, studentIndex);
                const isFailed = failInfo.isFailed;
                const isReopened = Boolean(isSv2 ? sc.isStudent2Reopened : sc.isStudent1Reopened);
                const supRaw = isSv2 ? sc.student2SupervisorScore : sc.student1SupervisorScore;
                const rev1Raw = isSv2 ? sc.student2Reviewer1Score : sc.student1Reviewer1Score;
                const rev2Raw = isSv2 ? sc.student2Reviewer2Score : sc.student1Reviewer2Score;
                const revCombinedRaw = isSv2 ? sc.student2ReviewerScore : sc.student1ReviewerScore;
                const councilRaw = isSv2 ? sc.student2CouncilScore : sc.student1CouncilScore;
                const finalRaw = isSv2 ? sc.student2FinalScore : sc.student1FinalScore;

                return {
                  studentIndex,
                  label: `SV ${studentIndex}`,
                  fullName: studentObj?.userId?.fullName || `Sinh viên ${studentIndex}`,
                  studentCode: studentObj?.studentCode || '',
                  isFailed,
                  failBadgeLabel: failInfo.badgeLabel || 'RỚT (0 điểm)',
                  isReopened,
                  supDisplay: hasVal(supRaw) ? supRaw : (failInfo.failedAtSupervisor ? 0 : '—'),
                  rev1Raw: !failInfo.failedAtSupervisor && hasVal(rev1Raw) ? rev1Raw : null,
                  rev2Raw: !failInfo.failedAtSupervisor && hasVal(rev2Raw) ? rev2Raw : null,
                  pbKinDisplay: formatPbKin(rev1Raw, rev2Raw, revCombinedRaw, failInfo),
                  councilDisplay: failInfo.failedAtSupervisor || failInfo.failedAtReviewer ? '—' : (hasVal(councilRaw) ? councilRaw : '—'),
                  finalDisplay: isFailed ? '0 / 10' : (hasVal(finalRaw) ? `${finalRaw} / 10` : '—'),
                };
              };

              const supSingle = sc.supervisorScore ?? sc.student1SupervisorScore;
              const rev1Single = sc.reviewer1Score ?? sc.student1Reviewer1Score;
              const rev2Single = sc.reviewer2Score ?? sc.student1Reviewer2Score;
              const councilSingle = sc.councilScore ?? sc.student1CouncilScore;
              const finalSingle = sc.finalScore ?? sc.student1FinalScore;
              const pbKinSingle = formatPbKin(rev1Single, rev2Single, sc.reviewerScore);

              return (
                <div className="p-4 rounded-2xl bg-blue-50/40 border border-blue-100 space-y-3">
                  <div className="font-bold text-slate-800 text-[11px] uppercase tracking-wider flex items-center gap-2">
                    <Award className="w-4 h-4 text-[#123891]" />
                    <span>Kết quả khóa luận</span>
                  </div>

                  {isTwo ? (
                    <div className="space-y-3">
                      {[buildSvBreakdown(1), buildSvBreakdown(2)].map((item) => (
                        <div
                          key={item.studentIndex}
                          className={`p-3 rounded-xl border space-y-2.5 ${
                            item.isFailed
                              ? 'bg-rose-50/50 border-rose-200'
                              : 'bg-white/80 border-blue-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                              <span className="px-2 py-0.5 rounded-md bg-blue-100 text-[#123891] font-mono text-[10.5px]">
                                {item.label}
                              </span>
                              <span>{item.fullName}</span>
                              {item.studentCode && (
                                <span className="font-mono font-normal text-[11px] text-slate-400">
                                  ({item.studentCode})
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {item.isFailed && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-200 text-[10.5px] font-bold">
                                  {item.failBadgeLabel}
                                </span>
                              )}
                              {!item.isFailed && item.isReopened && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200 text-[10.5px] font-bold">
                                  Đang mở đánh giá
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div className="p-2.5 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                              <div className="text-[10px] text-slate-400 font-bold uppercase">GVHD (50%)</div>
                              <div
                                className={`text-base font-mono font-bold mt-1 ${
                                  item.isFailed && Number(item.supDisplay) === 0 ? 'text-rose-600' : 'text-slate-900'
                                }`}
                              >
                                {item.supDisplay}
                              </div>
                            </div>

                            <div className="p-2.5 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                              <div className="text-[10px] text-slate-400 font-bold uppercase">PB Kín (30%)</div>
                              <div className="text-base font-mono font-bold text-[#102d7d] mt-1">
                                {item.pbKinDisplay}
                              </div>
                              {(item.rev1Raw !== null || item.rev2Raw !== null) && (
                                <div className="text-[9.5px] text-slate-400 font-mono mt-0.5">
                                  GVPB1: {item.rev1Raw ?? '—'} | GVPB2: {item.rev2Raw ?? '—'}
                                </div>
                              )}
                            </div>

                            <div className="p-2.5 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                              <div className="text-[10px] text-slate-400 font-bold uppercase">Hội đồng (20%)</div>
                              <div className="text-base font-mono font-bold text-amber-700 mt-1">
                                {item.councilDisplay}
                              </div>
                            </div>

                            <div
                              className={`p-2.5 rounded-xl border text-center shadow-2xs ${
                                item.isFailed
                                  ? 'bg-rose-50 border-rose-200'
                                  : 'bg-emerald-50 border-emerald-200'
                              }`}
                            >
                              <div
                                className={`text-[10px] font-bold uppercase ${
                                  item.isFailed ? 'text-rose-700' : 'text-emerald-700'
                                }`}
                              >
                                Tổng kết
                              </div>
                              <div
                                className={`text-base font-mono font-extrabold mt-1 ${
                                  item.isFailed ? 'text-rose-700' : 'text-emerald-800'
                                }`}
                              >
                                {item.finalDisplay}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="p-3 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                        <div className="text-[10px] text-slate-400 font-bold uppercase">GVHD (50%)</div>
                        <div className="text-base font-mono font-bold text-slate-900 mt-1">
                          {hasVal(supSingle) ? supSingle : '—'}
                        </div>
                      </div>

                      <div className="p-3 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                        <div className="text-[10px] text-slate-400 font-bold uppercase">PB Kín (30%)</div>
                        <div className="text-base font-mono font-bold text-[#102d7d] mt-1">
                          {pbKinSingle}
                        </div>
                        {(hasVal(rev1Single) || hasVal(rev2Single)) && (
                          <div className="text-[9.5px] text-slate-400 font-mono mt-0.5">
                            GVPB1: {hasVal(rev1Single) ? rev1Single : '—'} | GVPB2: {hasVal(rev2Single) ? rev2Single : '—'}
                          </div>
                        )}
                      </div>

                      <div className="p-3 bg-white rounded-xl border border-slate-200 text-center shadow-2xs">
                        <div className="text-[10px] text-slate-400 font-bold uppercase">Hội đồng (20%)</div>
                        <div className="text-base font-mono font-bold text-amber-700 mt-1">
                          {hasVal(councilSingle) ? councilSingle : '—'}
                        </div>
                      </div>

                      <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-center shadow-2xs">
                        <div className="text-[10px] text-emerald-700 font-bold uppercase">Tổng kết</div>
                        <div className="text-base font-mono font-extrabold text-emerald-800 mt-1">
                          {hasVal(finalSingle) ? `${finalSingle} / 10` : '—'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Actions inside Detail Modal */}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-2">
                {targetThesis.status !== 'REJECTED' &&
                  targetThesis.status !== 'PENDING_SUPERVISOR_APPROVAL' &&
                  targetThesis.status !== 'PENDING_TBM_APPROVAL' && (
                    <button
                      type="button"
                      onClick={() => handleOpenProgressModal(targetThesis)}
                      className="px-3.5 py-2 text-xs font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 bg-blue-50 hover:bg-blue-100 text-[#102d7d] border border-blue-200 cursor-pointer"
                      title="Xem nhật ký và tiến độ thực hiện của sinh viên"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#123891]" />
                      <span>Nhật ký</span>
                    </button>
                  )}

                {targetThesis.status === 'PENDING_SUPERVISOR_APPROVAL' && activeTab === 'SUPERVISOR' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDetailModalOpen(false);
                        handleOpenAccept(targetThesis);
                      }}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Duyệt đề tài</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailModalOpen(false);
                        handleOpenReject(targetThesis);
                      }}
                      className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5"
                    >
                      <span>Từ chối</span>
                    </button>
                  </div>
                )}

                {targetThesis.status !== 'REJECTED' &&
                  targetThesis.status !== 'PENDING_SUPERVISOR_APPROVAL' &&
                  targetThesis.status !== 'PENDING_TBM_APPROVAL' && (() => {
                    const modalRole =
                      activeTab === 'REVIEWER_1'
                        ? 'REVIEWER1'
                        : activeTab === 'REVIEW_BLIND'
                          ? (targetThesis.isReviewer2 && !targetThesis.isReviewer1 ? 'REVIEWER2' : 'REVIEWER1')
                          : activeTab === 'COUNCIL'
                            ? 'COUNCIL'
                            : activeTab === 'REVIEWER_2'
                              ? 'REVIEWER2'
                              : 'SUPERVISOR';
                    const gradeStatus = getGradingStatusForThesis(targetThesis, modalRole);
                    return (
                      <span title={gradeStatus.reason} className="inline-flex">
                        <button
                          type="button"
                          disabled={!gradeStatus.canGrade}
                          aria-description={gradeStatus.reason}
                          onClick={() => {
                            if (!gradeStatus.canGrade) return;
                            setDetailModalOpen(false);
                            if (activeTab === 'SUPERVISOR') {
                              navigate(`/lecturer/theses/${targetThesis._id}/evaluate`);
                            } else {
                              handleOpenGradeBox(targetThesis, modalRole);
                            }
                          }}
                          className={`px-4 py-2 text-xs font-bold rounded-xl shadow-xs transition flex items-center gap-1.5 ${
                            gradeStatus.canGrade
                              ? 'bg-[#123891] hover:bg-[#102d7d] text-white cursor-pointer'
                              : gradeStatus.lockedByCouncil
                                ? 'bg-amber-50 text-amber-800/80 border border-amber-200 cursor-not-allowed'
                                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                          }`}
                          title={gradeStatus.reason}
                        >
                          {gradeStatus.lockedByCouncil ? (
                            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>{gradeStatus.lockedByCouncil ? 'Đã khóa điểm' : 'Chấm điểm'}</span>
                        </button>
                      </span>
                    );
                  })()}
              </div>

              <button
                type="button"
                onClick={() => setDetailModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Tạo danh sách đề tài KLTN hàng loạt */}
      {createTopicModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center font-bold">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Đề Xuất Danh Sách Đề Tài KLTN</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateTopicModalOpen(false);
                  setSelectedTopicFields([]);
                }}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBatchCreateTopics} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Danh sách tên đề tài <span className="text-rose-500">*</span>
                  </label>
                  {validTopicCount > 0 && (
                    <span className="text-[11px] font-semibold text-[#123891] bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-full">
                      Đã nhập {validTopicCount} đề tài
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mb-2">
                  Nhập mỗi đề tài trên một dòng riêng (nhấn Enter để thêm đề tài mới).
                </p>
                <textarea
                  value={batchTitleInput}
                  onChange={(e) => setBatchTitleInput(e.target.value)}
                  required
                  className="w-full h-[165px] min-h-[150px] max-h-[220px] p-3 sm:p-3.5 bg-slate-50 focus:bg-white border border-slate-200 focus:border-[#123891] rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 transition resize-y overflow-y-auto leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Giảng viên hướng dẫn
                </label>
                <div className="px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-2">
                  <User className="w-4 h-4 text-slate-500" />
                  <span>{user?.fullName}</span>
                </div>
              </div>

              {/* Lĩnh vực */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Lĩnh vực
                  </label>
                  {selectedTopicFields.length > 0 && (
                    <span className="text-[11px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                      Đã chọn {selectedTopicFields.length} lĩnh vực
                    </span>
                  )}
                </div>

                {systemFields.length === 0 ? (
                  <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
                    Chưa có danh mục lĩnh vực nào trên hệ thống
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 p-3 bg-slate-50 border border-slate-200 rounded-2xl max-h-40 overflow-y-auto">
                    {systemFields.map((fName) => {
                      const isSelected = selectedTopicFields.includes(fName);
                      return (
                        <button
                          key={fName}
                          type="button"
                          onClick={() => {
                            setSelectedTopicFields((prev) =>
                              prev.includes(fName)
                                ? prev.filter((item) => item !== fName)
                                : [...prev, fName]
                            );
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer select-none ${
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
                          <span>{fName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Mô tả
                </label>
                <textarea
                  rows={3}
                  value={batchDescription}
                  onChange={(e) => setBatchDescription(e.target.value)}
                  placeholder="Yêu cầu công nghệ, mục tiêu nghiên cứu..."
                  className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setCreateTopicModalOpen(false);
                    setSelectedTopicFields([]);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  disabled={createTopicLoading}
                  className="w-full sm:w-auto px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white rounded-xl text-xs font-bold shadow-xs hover:shadow transition disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer text-center"
                >
                  {createTopicLoading ? 'Đang tạo...' : 'Gửi đề xuất đề tài'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Xem chi tiết đề tài đề xuất & Danh sách nhóm đăng ký */}
      {selectedTopicDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center font-bold">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chi Tiết Đề Tài Đề Xuất</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs font-bold text-slate-500">
                      Trạng thái: {selectedTopicDetail.currentGroups > 0 ? 'Đã có nhóm đăng ký' : 'Chưa có nhóm đăng ký'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTopicDetail(null)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              {/* Alert nếu đang có yêu cầu chỉnh sửa chờ TBM duyệt */}
              {selectedTopicDetail.editRequest?.status === 'PENDING' && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-xs text-amber-900">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold">Đề tài đang có yêu cầu chỉnh sửa tên chờ TBM phê duyệt:</div>
                    <div className="text-amber-950">
                      Tên đề tài đề xuất mới: <strong>"{formatTopicTitle(selectedTopicDetail.editRequest?.newTitle)}"</strong>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Tên đề tài</label>
                <div className="text-sm font-bold text-slate-900 mt-1">{formatTopicTitle(selectedTopicDetail.title)}</div>
              </div>

              {/* Lĩnh vực */}
              {Array.isArray(selectedTopicDetail.fields) && selectedTopicDetail.fields.length > 0 && (
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Lĩnh vực</label>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {selectedTopicDetail.fields.map((f, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {selectedTopicDetail.description && (
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Mô tả đề tài</label>
                  <p className="text-xs text-slate-700 mt-1 leading-relaxed bg-slate-50 p-3 rounded-2xl border border-slate-100 whitespace-pre-line">
                    {selectedTopicDetail.description}
                  </p>
                </div>
              )}

              {/* Registered Groups List (FIFO) */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-2">
                  Danh sách nhóm sinh viên đăng ký
                </label>
                {selectedTopicDetail.registeredGroups?.length > 0 ? (
                  <div className="space-y-3">
                    {selectedTopicDetail.registeredGroups.map((group) => (
                      <div
                        key={group._id}
                        className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 text-xs"
                      >
                        <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-slate-200/60">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-0.5 rounded-full bg-blue-600 text-white font-bold text-[10px]">
                              Nhóm #{group.groupOrder}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600">
                              {group.secondStudentId ? 'Nhóm 2 sinh viên' : 'Cá nhân (1 SV)'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            ĐK lúc: {new Date(group.registeredAt).toLocaleString('vi-VN')}
                          </div>
                        </div>

                        <div className={`grid ${group.secondStudentId ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-3`}>
                          <div className="p-3 bg-white rounded-xl border border-blue-100 space-y-1">
                            <div className="font-bold text-[#123891] flex items-center gap-1.5 mb-1">
                              <span className="w-2 h-2 rounded-full bg-[#123891]" />
                              <span>SV1 (Trưởng nhóm)</span>
                            </div>
                            <div>
                              <strong className="text-slate-700">Họ tên:</strong> {group.studentId?.userId?.fullName || group.studentCode}
                            </div>
                            <div>
                              <strong className="text-slate-700">MSSV:</strong> {group.studentCode || group.studentId?.studentCode}
                            </div>
                            <div>
                              <strong className="text-slate-700">Lớp:</strong> {group.studentId?.className || '—'}
                            </div>
                            <div>
                              <strong className="text-slate-700">Email:</strong> {group.studentId?.userId?.email || '—'}
                            </div>
                            {group.studentId?.userId?.phone && (
                              <div>
                                <strong className="text-slate-700">SĐT:</strong> {group.studentId.userId.phone}
                              </div>
                            )}
                          </div>

                          {group.secondStudentId && (
                            <div className="p-3 bg-white rounded-xl border border-blue-100 space-y-1">
                              <div className="font-bold text-[#123891] flex items-center gap-1.5 mb-1">
                                <span className="w-2 h-2 rounded-full bg-[#123891]" />
                                <span>SV2</span>
                              </div>
                              <div>
                                <strong className="text-slate-700">Họ tên:</strong> {group.secondStudentId?.userId?.fullName || group.secondStudentCode}
                              </div>
                              <div>
                                <strong className="text-slate-700">MSSV:</strong> {group.secondStudentCode || group.secondStudentId?.studentCode}
                              </div>
                              <div>
                                <strong className="text-slate-700">Lớp:</strong> {group.secondStudentId?.className || '—'}
                              </div>
                              <div>
                                <strong className="text-slate-700">Email:</strong> {group.secondStudentId?.userId?.email || '—'}
                              </div>
                              {group.secondStudentId?.userId?.phone && (
                                <div>
                                  <strong className="text-slate-700">SĐT:</strong> {group.secondStudentId.userId.phone}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-center text-xs text-slate-400 italic">
                    Chưa có nhóm sinh viên nào đăng ký đề tài này
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedTopicDetail(null)}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Đóng
              </button>

              <div className="flex items-center gap-2 justify-end flex-wrap">
                {isMyTopic(selectedTopicDetail) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const topic = selectedTopicDetail;
                        setSelectedTopicDetail(null);
                        handleOpenEditTopic(topic);
                      }}
                      className="w-full sm:w-auto px-4 py-2 bg-[#123891] hover:bg-[#0d2a75] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Đổi tên đề tài</span>
                    </button>

                    {checkHasRegisteredStudents(selectedTopicDetail) ? (
                      <button
                        type="button"
                        disabled={true}
                        title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                        aria-label="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                        className="w-full sm:w-auto px-4 py-2 bg-slate-100 text-slate-400 border border-slate-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-not-allowed opacity-60"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                        <span>Không thể xóa (Đã có SV đăng ký)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const topic = selectedTopicDetail;
                          setSelectedTopicDetail(null);
                          handleOpenDeleteTopic(topic);
                        }}
                        className="w-full sm:w-auto px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Xóa đề tài</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Xem chi tiết Phòng Hội đồng & Điểm thành viên */}
      {councilDetailModalOpen && selectedCouncilDetail && (() => {
        const modalDateStr = formatCouncilDate(selectedCouncilDetail);
        const modalTimeStr = formatCouncilTime(selectedCouncilDetail);
        const modalLecturers = Array.isArray(selectedCouncilDetail.lecturers) ? selectedCouncilDetail.lecturers : [];
        const isTwoStudentThesis = Boolean(
          selectedCouncilThesis && selectedCouncilThesis.studentCount === 2 && selectedCouncilThesis.secondStudentId
        );
        const formatIndividualScore = (val) => {
          if (val === null || val === undefined || isNaN(Number(val))) return '-';
          const num = Number(val);
          return Number.isInteger(num) ? num.toFixed(1) : Number(num.toFixed(2));
        };

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in"
            onClick={handleCloseCouncilDetail}
          >
            <div
              className="w-full max-w-2xl bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] sm:max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#123891] text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">
                      {(selectedCouncilDetail.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim()}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-500">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-blue-50 text-[#102d7d] border border-blue-200">
                        {selectedCouncilDetail.type === 'POSTER' ? 'Báo cáo Poster' : 'Báo cáo Hội đồng (Oral)'}
                      </span>
                      {selectedCouncilDetail.room && (
                        <span className="font-semibold text-slate-700">
                          • Phòng: {selectedCouncilDetail.room}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCloseCouncilDetail}
                  className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
                  aria-label="Đóng"
                >
                  ✕
                </button>
              </div>

              {/* General Info Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="text-[10.5px] font-bold text-slate-400 uppercase">Phòng bảo vệ</div>
                  <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#123891] shrink-0" />
                    <span>{selectedCouncilDetail.room || 'Chưa thiết lập phòng'}</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="text-[10.5px] font-bold text-slate-400 uppercase">Ngày & Thời gian bảo vệ</div>
                  <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5 flex-wrap">
                    <Clock className="w-4 h-4 text-[#123891] shrink-0" />
                    <span>
                      {modalDateStr && modalTimeStr
                        ? `${modalDateStr} • ${modalTimeStr}`
                        : modalTimeStr || modalDateStr || 'Theo lịch thông báo của khoa'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Thesis Context & Council Average Score (when opened from a thesis row) */}
              {selectedCouncilThesis && (
                <div className="p-3.5 rounded-2xl bg-blue-50/60 border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-[#123891] uppercase tracking-wider">Đề tài đang xem</div>
                    <div className="font-bold text-slate-900 mt-0.5 line-clamp-2 leading-snug">
                      {selectedCouncilThesis.thesisTitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:flex-col sm:items-end shrink-0">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Điểm hội đồng</span>
                    <div>{renderCouncilAverageScore(selectedCouncilThesis)}</div>
                  </div>
                </div>
              )}

              {selectedCouncilDetail.description && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs">
                  <div className="text-[10.5px] font-bold text-slate-400 uppercase mb-1">Ghi chú & Hướng dẫn</div>
                  <p className="text-slate-700 leading-relaxed whitespace-pre-line">{selectedCouncilDetail.description}</p>
                </div>
              )}

              {/* Council Lecturers List / Member Scores Table */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#123891]" />
                    <span>Danh sách Thành viên Hội đồng</span>
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 font-semibold">
                    {modalLecturers.length} thành viên
                  </span>
                </div>

                {modalLecturers.length > 0 ? (
                  selectedCouncilThesis ? (
                    <div className="rounded-2xl border border-slate-200/80 overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50/90 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                              <th className="py-3 px-3.5">Thành viên hội đồng</th>
                              <th className="py-3 px-3.5 text-right whitespace-nowrap">Điểm đánh giá</th>
                              <th className="py-3 px-3.5 text-center whitespace-nowrap">Trạng thái</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {modalLecturers.map((lec, idx) => {
                              const isMe = isSameLecturer(lec, user, data?.lecturer);
                              const memberScore = getCouncilMemberScoreInfo(selectedCouncilThesis, lec);
                              const roleLabel = lec.role || lec.position || lec.councilRole || '';

                              return (
                                <tr
                                  key={lec.lecturerId || lec._id || lec.id || idx}
                                  className={isMe ? 'bg-blue-50/50' : 'bg-white hover:bg-slate-50/60'}
                                >
                                  <td className="py-3 px-3.5">
                                    <div className="flex items-center gap-2.5">
                                      <div
                                        className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-[11px] shrink-0 ${
                                          isMe ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        {idx + 1}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                          <span>
                                            {lec.academicTitle ? `${lec.academicTitle} ` : ''}
                                            {lec.fullName || lec.name || `Giảng viên ${idx + 1}`}
                                          </span>
                                          {roleLabel && (
                                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold">
                                              {roleLabel}
                                            </span>
                                          )}
                                          {isMe && (
                                            <span className="px-1.5 py-0.5 rounded bg-[#123891] text-white text-[10px] font-bold">
                                              Bạn
                                            </span>
                                          )}
                                        </div>
                                        {lec.lecturerCode && (
                                          <div className="text-[10.5px] text-slate-400 font-mono mt-0.5">
                                            Mã GV: {lec.lecturerCode}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-3 px-3.5 text-right whitespace-nowrap font-mono">
                                    {memberScore.hasAnyScore ? (
                                      isTwoStudentThesis ? (
                                        <div className="inline-flex flex-col items-end gap-0.5 text-[11px]">
                                          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold">
                                            SV1: {formatIndividualScore(memberScore.s1)}
                                          </span>
                                          <span className="text-[#102d7d] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-bold">
                                            SV2: {formatIndividualScore(memberScore.s2)}
                                          </span>
                                        </div>
                                      ) : (
                                        <span className="font-extrabold text-[#123891] text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
                                          {formatIndividualScore(memberScore.s1)}
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-slate-400 font-semibold">-</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-3.5 text-center whitespace-nowrap">
                                    {memberScore.hasScore ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold">
                                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                                        <span>Đã chấm</span>
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10.5px] font-semibold">
                                        <Clock className="w-3 h-3 shrink-0" />
                                        <span>Chưa chấm</span>
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {modalLecturers.map((lec, idx) => {
                        const isMe = isSameLecturer(lec, user, data?.lecturer);
                        const roleLabel = lec.role || lec.position || lec.councilRole || '';

                        return (
                          <div
                            key={lec.lecturerId || lec._id || lec.id || idx}
                            className={`p-3.5 rounded-2xl border flex items-center justify-between flex-wrap gap-2 text-xs transition ${
                              isMe
                                ? 'bg-blue-50/80 border-blue-200 text-[#102d7d]'
                                : 'bg-white border-slate-200/80 text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                                  isMe ? 'bg-[#123891] text-white' : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {idx + 1}
                              </div>
                              <div>
                                <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                  <span>
                                    {lec.academicTitle ? `${lec.academicTitle} ` : ''}
                                    {lec.fullName || lec.name || 'Giảng viên'}
                                  </span>
                                  {roleLabel && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold">
                                      {roleLabel}
                                    </span>
                                  )}
                                  {isMe && (
                                    <span className="px-2 py-0.2 rounded bg-[#123891] text-white text-[10px] font-bold">
                                      Bạn
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-3 mt-0.5">
                                  {lec.lecturerCode && <span>Mã GV: {lec.lecturerCode}</span>}
                                  {lec.email && <span>Email: {lec.email}</span>}
                                  {lec.phone && <span>SĐT: {lec.phone}</span>}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400 italic">
                    Chưa có danh sách giảng viên trong hội đồng này
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleCloseCouncilDetail}
                  className="w-full sm:w-auto px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer text-center"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Chỉnh sửa Đề tài (GVHD) */}
      {editTopicModalOpen && selectedTopicForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 sm:space-y-5 max-h-[92vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-[#123891] flex items-center justify-center font-bold">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chỉnh Sửa Đề Tài KLTN</h3>
                  <p className="text-xs text-slate-500">
                    Chỉnh sửa tên đề tài trực tiếp. Kể cả khi đã có sinh viên đăng ký, thứ tự đăng ký và thông tin khóa luận vẫn được bảo lưu.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditTopicModalOpen(false);
                  setSelectedTopicForEdit(null);
                }}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitEditTopicForm} className="space-y-4">
              {/* Giảng viên & Học kỳ */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Giảng viên hướng dẫn</label>
                  <div className="font-bold text-slate-900 text-xs mt-1 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#123891]" />
                    <span>{user?.fullName} ({user?.username})</span>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Học kỳ áp dụng</label>
                  <div className="font-bold text-slate-900 text-xs mt-1">
                    {selectedTopicForEdit.academicTermId?.name || currentTerm?.name || 'Học kỳ'}
                  </div>
                </div>
              </div>

              {/* Tên đề tài */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Tên đề tài KLTN <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={editTopicTitle}
                  onChange={(e) => setEditTopicTitle(e.target.value)}
                  onBlur={() => setEditTopicTitle((prev) => formatTopicTitle(prev))}
                  onPaste={(e) => {
                    e.preventDefault();
                    const text = e.clipboardData.getData('text');
                    const formatted = formatTopicTitle(text);
                    const target = e.target;
                    const start = target.selectionStart;
                    const end = target.selectionEnd;
                    const cur = editTopicTitle || '';
                    const newVal = cur.slice(0, start) + formatted + cur.slice(end);
                    setEditTopicTitle(newVal);
                  }}
                  placeholder="Nhập tên đề tài khóa luận..."
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition resize-none"
                />
              </div>

              {/* Mô tả đề tài */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Mô tả / Yêu cầu đề tài
                </label>
                <textarea
                  rows={4}
                  value={editTopicDescription}
                  onChange={(e) => setEditTopicDescription(e.target.value)}
                  placeholder="Mô tả tóm tắt nội dung, công nghệ, mục tiêu đề tài..."
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition resize-none"
                />
              </div>

              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl text-xs text-[#102d7d] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#123891] shrink-0 mt-0.5" />
                <span>
                  Sau khi lưu, tên đề tài sẽ được cập nhật trực tiếp trên hệ thống. Bản ghi đề tài được giữ nguyên (ID, danh sách sinh viên đăng ký, thứ tự đăng ký, tiến độ và tài liệu liên quan không đổi).
                </span>
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setEditTopicModalOpen(false);
                    setSelectedTopicForEdit(null);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !editTopicTitle.trim()}
                  className="w-full sm:w-auto px-5 py-2.5 bg-[#123891] hover:bg-[#102d7d] text-white rounded-xl text-xs font-bold shadow-md shadow-blue-200 transition disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer text-center"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Lưu thay đổi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Save Edit Topic Dialog */}
      <ConfirmDialog
        isOpen={confirmEditTopicDialogOpen}
        title="Xác nhận đổi tên đề tài"
        message={`Bạn có chắc chắn muốn đổi tên đề tài thành "${editTopicTitle}" không? Danh sách và thứ tự sinh viên đăng ký sẽ được giữ nguyên.`}
        confirmText="Xác nhận lưu"
        cancelText="Hủy bỏ"
        isDanger={false}
        loading={actionLoading}
        onConfirm={handleConfirmSaveEditTopic}
        onClose={() => setConfirmEditTopicDialogOpen(false)}
      />

      {/* Confirm Delete Topic Dialog */}
      <ConfirmDialog
        isOpen={deleteTopicDialogOpen}
        title="Xác nhận xóa đề tài"
        message={`Bạn có chắc chắn muốn xóa đề tài "${formatTopicTitle(selectedTopicForDelete?.title)}" không? Thao tác này không thể hoàn tác.`}
        confirmText="Xác nhận xóa"
        cancelText="Hủy bỏ"
        isDanger={true}
        loading={actionLoading}
        onConfirm={handleConfirmDeleteTopic}
        onClose={() => {
          setDeleteTopicDialogOpen(false);
          setSelectedTopicForDelete(null);
        }}
      />

      {/* Confirmation Modal: Mark Student Fail */}
      <ConfirmDialog
        isOpen={confirmFailDialog.isOpen}
        title="Xác nhận đánh dấu rớt sinh viên"
        message={`Bạn có chắc chắn muốn đánh dấu rớt cho sinh viên ${confirmFailDialog.studentName}? Thao tác này sẽ tự động gán 0 điểm và khóa chấm điểm của sinh viên này.`}
        confirmText="Xác nhận rớt"
        cancelText="Hủy bỏ"
        isDanger={true}
        loading={confirmFailDialog.loading}
        onConfirm={handleConfirmFailStudent}
        onClose={() => setConfirmFailDialog({ isOpen: false, thesis: null, studentIndex: null, studentName: '', loading: false })}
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
        onClose={() => setConfirmReopenDialog({ isOpen: false, thesis: null, studentIndex: null, studentName: '', loading: false })}
      />

      {/* Modal: Xem Nhật ký & Tiến độ Sinh viên */}
      {progressModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-3xl bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 max-h-[92vh] sm:max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-100 text-[#123891] flex items-center justify-center font-bold shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Nhật Ký & Tiến Độ Khóa Luận
                  </h3>
                  <p className="text-xs text-slate-500 line-clamp-1">
                    {progressTargetThesis?.thesisTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProgressModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-4">
              {loadingProgress ? (
                <div className="py-12 text-center text-slate-400">
                  <LoadingSkeleton rows={4} cols={1} />
                </div>
              ) : (() => {
                const progressList =
                  progressData?.progressList ||
                  progressData?.data ||
                  (Array.isArray(progressData)
                    ? progressData
                    : progressData?.weeks?.map((w) => w.progress).filter(Boolean) || []);
                const stats = progressData?.stats || {
                  total: progressList.length,
                  approved: progressList.filter((p) => p.status === 'APPROVED').length,
                  avgPercentage: progressList[progressList.length - 1]?.completionPercentage || 0,
                };

                return (
                  <>
                    {/* Progress summary banner */}
                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3 bg-blue-50/60 rounded-2xl border border-blue-100 text-center">
                        <div className="text-[10.5px] font-bold text-[#102d7d] uppercase">Tổng nhật ký nộp</div>
                        <div className="text-base font-extrabold text-[#123891] font-mono mt-0.5">
                          {progressList.length}
                        </div>
                      </div>
                      <div className="p-3 bg-emerald-50/60 rounded-2xl border border-emerald-100 text-center">
                        <div className="text-[10.5px] font-bold text-emerald-700 uppercase">GVHD Đã duyệt</div>
                        <div className="text-base font-extrabold text-emerald-950 font-mono mt-0.5">
                          {stats.approved || 0}
                        </div>
                      </div>
                      <div className="p-3 bg-blue-50/60 rounded-2xl border border-blue-100 text-center">
                        <div className="text-[10.5px] font-bold text-[#102d7d] uppercase">Tiến độ ước tính</div>
                        <div className="text-base font-extrabold text-[#123891] font-mono mt-0.5">
                          {stats.avgPercentage || 0}%
                        </div>
                      </div>
                    </div>

                    {progressList.length === 0 ? (
                      <div className="p-8 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-center text-slate-500 space-y-2">
                        <FileText className="w-10 h-10 text-slate-300 mx-auto" />
                        <div className="font-bold text-slate-700 text-sm">Chưa có nhật ký nào</div>
                        <p className="text-xs text-slate-400">
                          Sinh viên chưa gửi nhật ký hoặc báo cáo tiến độ tuần nào trên hệ thống.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {progressList.map((rep, idx) => (
                          <div
                            key={rep._id || idx}
                            className="p-4 bg-white border border-slate-200 rounded-2xl space-y-3 shadow-2xs hover:border-blue-300 transition"
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                              <div className="flex items-center gap-2">
                                <span className="px-2.5 py-0.5 rounded-lg bg-blue-50 text-[#102d7d] font-bold text-xs font-mono">
                                  Tuần {rep.weekNumber || idx + 1}
                                </span>
                                <strong className="text-slate-900 text-sm">{rep.title}</strong>
                              </div>
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2.5 py-0.5 rounded-lg text-xs font-bold border ${
                                    rep.status === 'APPROVED'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : rep.status === 'NEEDS_REVISION'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : 'bg-blue-50 text-[#102d7d] border-blue-200'
                                  }`}
                                >
                                  {rep.status === 'APPROVED'
                                    ? 'GVHD đã duyệt'
                                    : rep.status === 'NEEDS_REVISION'
                                    ? 'Cần chỉnh sửa'
                                    : 'Đã nộp'}
                                </span>
                                <span className="text-xs font-mono font-bold text-[#123891] bg-blue-50 px-2 py-0.5 rounded-lg">
                                  {rep.completionPercentage || 0}% Hoàn thành
                                </span>
                              </div>
                            </div>

                            {rep.description && (
                              <div className="text-xs text-slate-600 leading-relaxed whitespace-pre-line bg-slate-50 p-3 rounded-xl border border-slate-100">
                                {rep.description}
                              </div>
                            )}

                            {/* File Attachment & Submission Details */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                              {rep.file && rep.file.fileUrl ? (
                                <a
                                  href={getFileUrl(rep.file.fileUrl)}
                                  onClick={(e) => handleSecuredFileClick(e, rep.file.fileUrl, rep.file.originalName || rep.file.fileName)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#102d7d] font-bold rounded-xl border border-blue-200 transition cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span className="truncate max-w-[220px]">
                                    {rep.file.originalName || rep.file.fileName || 'File báo cáo / tài liệu'}
                                  </span>
                                  <span className="text-[11px] text-blue-400 font-normal">
                                    ({formatFileSize(rep.file.size)})
                                  </span>
                                </a>
                              ) : (
                                <span className="text-slate-400 italic text-xs">Không có file đính kèm</span>
                              )}

                              <div className="text-xs text-slate-400 flex items-center gap-3 font-mono">
                                {rep.submittedAt && (
                                  <span>Nộp: {new Date(rep.submittedAt).toLocaleDateString('vi-VN')}</span>
                                )}
                                {rep.lecturerScore !== null && rep.lecturerScore !== undefined && (
                                  <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                                    Điểm GVHD: {rep.lecturerScore}/10
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Lecturer Comment if any */}
                            {rep.lecturerComment && (
                              <div className="text-xs bg-amber-50/70 p-2.5 rounded-xl border border-amber-200/70 text-amber-900">
                                <span className="font-bold text-amber-950">Nhận xét của GVHD:</span> {rep.lecturerComment}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setProgressModalOpen(false)}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LecturerThesesPage;
