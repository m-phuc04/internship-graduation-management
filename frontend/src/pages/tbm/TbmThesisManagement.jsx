import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import thesisApi from '../../api/thesisApi';
import councilApi from '../../api/councilApi';
import researchFieldApi from '../../api/researchFieldApi';
import { useToast } from '../../context/ToastContext';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import SearchInput from '../../components/common/SearchInput';
import Pagination from '../../components/common/Pagination';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import EmptyState from '../../components/common/EmptyState';
import ConfirmDialog from '../../components/common/ConfirmDialog';

import AssignReviewersModal from '../../components/thesis/AssignReviewersModal';
import AssignSupervisorModal from '../../components/thesis/AssignSupervisorModal';
import TbmThesisDetailModal from '../../components/thesis/TbmThesisDetailModal';
import ExportModal from '../../components/common/ExportModal';
import CouncilManagementSection from '../../components/thesis/CouncilManagementSection';
import AssignCouncilToThesisModal from '../../components/thesis/AssignCouncilToThesisModal';
import TopicEditRequestModal from '../../components/thesis/TopicEditRequestModal';
import { isCouncilReportTimeExpired, getThesisRegistrationWindowStatus } from '../../utils/dateUtils';
import { formatTopicTitle } from '../../utils/textUtils';
import {
  readBlindReviewerModeMap,
  writeBlindReviewerModeMap,
  setBlindReviewerModeForThesis,
  removeBlindReviewerModesForTheses,
  getBlindReviewerCountMode,
  isBlindReviewerAssignmentComplete,
} from '../../utils/blindReviewerModeUtils';

import {
  GraduationCap,
  Users,
  CheckCircle2,
  XCircle,
  Eye,
  UserCheck,
  Clock,
  BookOpen,
  Award,
  FileSpreadsheet,
  AlertCircle,
  Check,
  X,
  ChevronDown,
  CheckCheck,
  List,
  Ban,
  Trash2,
  Lock,
  Edit3,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  UserX,
} from 'lucide-react';

const viNameCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
const THESES_FETCH_LIMIT = 500;

const matchesThesisSearch = (thesis, rawQuery) => {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;

  const candidates = [
    thesis?.thesisTitle,
    thesis?.studentId?.studentCode,
    thesis?.studentId?.userId?.fullName,
    thesis?.secondStudentId?.studentCode,
    thesis?.secondStudentId?.userId?.fullName,
    thesis?.supervisorId?.lecturerCode,
    thesis?.supervisorId?.userId?.fullName,
    thesis?.reviewer1Id?.lecturerCode,
    thesis?.reviewer1Id?.userId?.fullName,
    thesis?.reviewer2Id?.lecturerCode,
    thesis?.reviewer2Id?.userId?.fullName,
    ...(Array.isArray(thesis?.reviewers)
      ? thesis.reviewers.flatMap((r) => [
          r?.lecturerId?.lecturerCode,
          r?.lecturerId?.userId?.fullName,
        ])
      : []),
  ];

  return candidates.some((val) => val && String(val).toLowerCase().includes(q));
};

const TbmThesisManagement = () => {
  const { showToast } = useToast();
  const { currentTerm, terms, setCurrentTerm, loading: termLoading, isReadOnly } = useAcademicTerm();
  const [searchParams] = useSearchParams();

  // Tab State: 'PROPOSED_TOPICS' | 'PRIVATE_REVIEWER' | 'COUNCIL_REVIEWER'
  const [activeMainTab, setActiveMainTab] = useState('PROPOSED_TOPICS');
  const [actionLoading, setActionLoading] = useState(false);

  // Chế độ "Tất cả học kỳ" chỉ dành riêng cho Tab 2 (Phân công phản biện kín).
  // Gắn với headerTermId hiện tại để tự động đồng bộ lại ngay khi Header đổi học kỳ.
  const headerTermId = currentTerm?._id ? String(currentTerm._id) : '';
  const [privateReviewerAllForHeaderTermId, setPrivateReviewerAllForHeaderTermId] = useState(null);
  const isPrivateReviewerAllTerms =
    activeMainTab === 'PRIVATE_REVIEWER' &&
    privateReviewerAllForHeaderTermId !== null &&
    privateReviewerAllForHeaderTermId === headerTermId;
  const effectiveThesisTermId = isPrivateReviewerAllTerms ? 'ALL' : headerTermId;

  useEffect(() => {
    const tab = searchParams.get('tab');
    const mode = searchParams.get('mode');
    if (tab === 'topics' || tab === 'proposed' || tab === 'proposed_topics') {
      setActiveMainTab('PROPOSED_TOPICS');
    } else if (tab === 'private_reviewer' || tab === 'reviewer' || tab === 'review') {
      setActiveMainTab('PRIVATE_REVIEWER');
    } else if (tab === 'council' || tab === 'council_reviewer') {
      setActiveMainTab('COUNCIL_REVIEWER');
    }

    if (mode === 'by_lecturer') {
      setTopicViewMode('BY_LECTURER');
    } else if (mode === 'table') {
      setTopicViewMode('TABLE');
    }
  }, [searchParams]);

  // ==========================================
  // TAB 1: PROPOSED TOPICS (GV ĐỀ XUẤT)
  // ==========================================
  const [proposedTopics, setProposedTopics] = useState([]);
  const [loadingProposedTopics, setLoadingProposedTopics] = useState(false);
  const [topicStatusFilter, setTopicStatusFilter] = useState('ALL');
  const [topicSearch, setTopicSearch] = useState('');
  const [topicFieldFilter, setTopicFieldFilter] = useState('ALL');
  const [systemFields, setSystemFields] = useState([]);

  useEffect(() => {
    const fetchFields = async () => {
      try {
        const res = await researchFieldApi.getAllFields();
        if (res.success && Array.isArray(res.data)) {
          setSystemFields(res.data);
        }
      } catch (err) {
        console.warn('Cannot load research fields:', err.message);
      }
    };
    fetchFields();
  }, []);

  const availableFields = React.useMemo(() => {
    const set = new Set();
    if (Array.isArray(systemFields)) {
      systemFields.forEach((f) => {
        if (f?.name) set.add(f.name.trim());
        else if (typeof f === 'string') set.add(f.trim());
      });
    }
    if (Array.isArray(proposedTopics)) {
      proposedTopics.forEach((t) => {
        if (Array.isArray(t.fields)) {
          t.fields.forEach((f) => {
            if (f && typeof f === 'string') set.add(f.trim());
          });
        }
      });
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [systemFields, proposedTopics]);
  const [topicViewMode, setTopicViewMode] = useState('TABLE'); // 'TABLE' | 'BY_LECTURER' (Mặc định Dạng bảng)
  const [expandedLecturers, setExpandedLecturers] = useState(new Set());
  const [rejectTopicModalOpen, setRejectTopicModalOpen] = useState(false);
  const [targetTopic, setTargetTopic] = useState(null);
  const [topicRejectReason, setTopicRejectReason] = useState('');
  const [topicDetailModalOpen, setTopicDetailModalOpen] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState(null);

  // States for reviewing Lecturer's Edit and Delete Requests
  const [editRequestModalOpen, setEditRequestModalOpen] = useState(false);
  const [selectedEditTopic, setSelectedEditTopic] = useState(null);

  const handleOpenEditRequestModal = (topic) => {
    setSelectedEditTopic(topic);
    setEditRequestModalOpen(true);
  };

  const [rejectEditModalOpen, setRejectEditModalOpen] = useState(false);
  const [targetTopicForRejectEdit, setTargetTopicForRejectEdit] = useState(null);
  const [rejectEditReason, setRejectEditReason] = useState('');

  const [confirmApproveDeleteOpen, setConfirmApproveDeleteOpen] = useState(false);
  const [targetTopicForApproveDelete, setTargetTopicForApproveDelete] = useState(null);

  const [rejectDeleteModalOpen, setRejectDeleteModalOpen] = useState(false);
  const [targetTopicForRejectDelete, setTargetTopicForRejectDelete] = useState(null);
  const [rejectDeleteReason, setRejectDeleteReason] = useState('');

  // Kiểm tra đề tài đã có ít nhất một sinh viên đăng ký hay chưa
  const checkHasRegisteredStudents = (topic) => {
    if (!topic) return false;
    if (typeof topic.currentGroups === 'number' && topic.currentGroups > 0) return true;
    if (Array.isArray(topic.registeredGroups) && topic.registeredGroups.some((g) => g.status !== 'CANCELLED')) return true;
    return false;
  };

  // State & Handlers cho TBM đổi tên / chỉnh sửa đề tài trực tiếp
  const [editTopicModalOpen, setEditTopicModalOpen] = useState(false);
  const [targetTopicForEdit, setTargetTopicForEdit] = useState(null);
  const [editTopicTitle, setEditTopicTitle] = useState('');
  const [editTopicDescription, setEditTopicDescription] = useState('');
  const [editTopicSubmitting, setEditTopicSubmitting] = useState(false);

  const handleOpenEditTopic = (topic) => {
    setTargetTopicForEdit(topic);
    setEditTopicTitle(topic.title || '');
    setEditTopicDescription(topic.description || '');
    setEditTopicModalOpen(true);
  };

  const handleSaveEditTopic = async (e) => {
    if (e) e.preventDefault();
    if (!targetTopicForEdit) return;
    const formatted = formatTopicTitle(editTopicTitle);
    if (!formatted.trim()) {
      showToast('Tên đề tài không được để trống', 'warning');
      return;
    }

    try {
      setEditTopicSubmitting(true);
      const res = await thesisApi.updateTopic(targetTopicForEdit._id, {
        title: formatted,
        description: editTopicDescription.trim(),
      });
      if (res.success) {
        showToast(`Đã đổi tên đề tài thành "${formatted}" thành công!`, 'success');
        setEditTopicModalOpen(false);
        setTargetTopicForEdit(null);
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Cập nhật tên đề tài thất bại', 'error');
    } finally {
      setEditTopicSubmitting(false);
    }
  };

  // State & Handlers cho TBM xóa đề tài trực tiếp
  const [confirmDeleteTopicOpen, setConfirmDeleteTopicOpen] = useState(false);
  const [targetTopicForDirectDelete, setTargetTopicForDirectDelete] = useState(null);

  const handleOpenDeleteTopic = (topic) => {
    if (checkHasRegisteredStudents(topic)) {
      showToast('Không thể xóa đề tài vì đã có sinh viên đăng ký.', 'warning');
      return;
    }
    setTargetTopicForDirectDelete(topic);
    setConfirmDeleteTopicOpen(true);
  };

  const handleConfirmDirectDeleteTopic = async () => {
    if (!targetTopicForDirectDelete) return;
    try {
      setActionLoading(true);
      const res = await thesisApi.deleteTopic(targetTopicForDirectDelete._id);
      if (res.success) {
        showToast(`Đã xóa đề tài "${targetTopicForDirectDelete.title}" thành công!`, 'success');
        setConfirmDeleteTopicOpen(false);
        setTargetTopicForDirectDelete(null);
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Xóa đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const fetchProposedTopics = useCallback(async () => {
    setLoadingProposedTopics(true);
    try {
      const res = await thesisApi.getTopicsForTbm({
        status: topicStatusFilter === 'ALL' ? '' : topicStatusFilter,
        search: topicSearch,
        academicTermId: currentTerm?._id || '',
      });
      if (res.success) {
        setProposedTopics(res.data || []);
      }
    } catch (err) {
      console.warn('Cannot load proposed topics:', err.message);
    } finally {
      setLoadingProposedTopics(false);
    }
  }, [topicStatusFilter, topicSearch, currentTerm?._id]);

  useEffect(() => {
    fetchProposedTopics();
  }, [fetchProposedTopics]);

  // Tự động mở rộng tất cả danh sách giảng viên khi người dùng đang nhập tìm kiếm
  useEffect(() => {
    if (topicSearch.trim() && proposedTopics.length > 0) {
      const allLecIds = new Set(
        proposedTopics.map((t) => t.supervisorId?._id || 'unknown').filter(Boolean)
      );
      setExpandedLecturers(allLecIds);
    }
  }, [topicSearch, proposedTopics]);

  // Sắp xếp đề tài: Lọc theo lĩnh vực, đề tài có yêu cầu Sửa/Xóa hoặc Chờ duyệt được đẩy lên đầu tiên
  const sortedProposedTopics = React.useMemo(() => {
    let list = [...proposedTopics];

    if (topicFieldFilter && topicFieldFilter !== 'ALL') {
      list = list.filter((topic) => {
        if (!Array.isArray(topic.fields)) return false;
        return topic.fields.some((f) => f && f.trim() === topicFieldFilter);
      });
    }

    return list.sort((a, b) => {
      // 1. Yêu cầu sửa / xóa từ Giảng viên cần TBM duyệt ưu tiên cao nhất
      const aHasActionReq = a.editRequest?.status === 'PENDING' || a.deleteRequest?.status === 'PENDING';
      const bHasActionReq = b.editRequest?.status === 'PENDING' || b.deleteRequest?.status === 'PENDING';
      if (aHasActionReq && !bHasActionReq) return -1;
      if (!aHasActionReq && bHasActionReq) return 1;

      // 2. Đề tài mới gửi chờ TBM duyệt (PENDING)
      const aIsPending = a.status === 'PENDING';
      const bIsPending = b.status === 'PENDING';
      if (aIsPending && !bIsPending) return -1;
      if (!aIsPending && bIsPending) return 1;

      // 3. Mới nhất lên trước
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  }, [proposedTopics, topicFieldFilter]);

  // Group topics by Lecturer
  const groupedByLecturer = React.useMemo(() => {
    const map = new Map();
    for (const topic of sortedProposedTopics) {
      const lecId = topic.supervisorId?._id || 'unknown';
      if (!map.has(lecId)) {
        map.set(lecId, {
          id: lecId,
          supervisor: topic.supervisorId,
          lecturerCode: topic.supervisorId?.lecturerCode || '—',
          fullName: topic.supervisorId?.userId?.fullName || 'Giảng viên',
          academicTitle: topic.supervisorId?.academicTitle || '',
          email: topic.supervisorId?.userId?.email || '',
          phone: topic.supervisorId?.userId?.phone || '',
          hasPendingAction: false,
          topics: [],
        });
      }
      const group = map.get(lecId);
      if (topic.editRequest?.status === 'PENDING' || topic.deleteRequest?.status === 'PENDING' || topic.status === 'PENDING') {
        group.hasPendingAction = true;
      }
      group.topics.push(topic);
    }
    const list = Array.from(map.values());
    list.sort((a, b) => {
      if (a.hasPendingAction && !b.hasPendingAction) return -1;
      if (!a.hasPendingAction && b.hasPendingAction) return 1;
      return a.fullName.localeCompare(b.fullName);
    });
    return list;
  }, [sortedProposedTopics]);

  const formatLecturerDisplay = (title, name) => {
    if (!name) return '—';
    return name.trim();
  };

  const toggleLecturerExpand = (lecId) => {
    setExpandedLecturers((prev) => {
      const next = new Set(prev);
      if (next.has(lecId)) next.delete(lecId);
      else next.add(lecId);
      return next;
    });
  };

  const expandAllLecturers = () => {
    setExpandedLecturers(new Set(groupedByLecturer.map((g) => g.id)));
  };

  const collapseAllLecturers = () => {
    setExpandedLecturers(new Set());
  };

  const handleApproveTopic = async (topic) => {
    setActionLoading(true);
    try {
      const res = await thesisApi.approveTopic(topic._id);
      if (res.success) {
        showToast(`Đã phê duyệt đề tài "${formatTopicTitle(topic.title)}" thành công! Sinh viên có thể bắt đầu đăng ký.`, 'success');
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Phê duyệt đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleBatchApproveLecturerTopics = async (lecturerGroup) => {
    const pendingTopicsOfLec = lecturerGroup.topics.filter((t) => t.status === 'PENDING');
    if (pendingTopicsOfLec.length === 0) return;

    setActionLoading(true);
    try {
      let approvedCount = 0;
      for (const t of pendingTopicsOfLec) {
        await thesisApi.approveTopic(t._id);
        approvedCount++;
      }
      showToast(`Đã duyệt tất cả ${approvedCount} đề tài của giảng viên ${lecturerGroup.fullName}!`, 'success');
      fetchProposedTopics();
    } catch (err) {
      showToast(err.message || 'Lỗi khi duyệt hàng loạt đề tài', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmRejectTopic = async (e) => {
    if (e) e.preventDefault();
    if (!targetTopic) return;
    if (!topicRejectReason.trim()) {
      showToast('Vui lòng nhập lý do từ chối đề tài', 'warning');
      return;
    }

    setActionLoading(true);
    try {
      const res = await thesisApi.rejectTopic(targetTopic._id, {
        reason: topicRejectReason.trim(),
      });
      if (res.success) {
        showToast(`Đã từ chối đề tài "${targetTopic.title}"`, 'info');
        setRejectTopicModalOpen(false);
        setTargetTopic(null);
        setTopicRejectReason('');
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Từ chối đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Handlers for Reviewing Edit Requests
  const handleApproveEditTopic = async (topic) => {
    if (!topic) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.approveEditTopic(topic._id);
      if (res.success) {
        showToast(
          `Đã duyệt yêu cầu chỉnh sửa đề tài "${formatTopicTitle(
            topic.editRequest?.newTitle || topic.title
          )}" thành công!`,
          'success'
        );
        setEditRequestModalOpen(false);
        setSelectedEditTopic(null);
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Phê duyệt chỉnh sửa đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectEditTopic = async (topic, reason) => {
    if (!topic || !reason) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.rejectEditTopic(topic._id, {
        reason: reason.trim(),
      });
      if (res.success) {
        showToast('Đã từ chối yêu cầu chỉnh sửa đề tài', 'info');
        setEditRequestModalOpen(false);
        setSelectedEditTopic(null);
        setRejectEditModalOpen(false);
        setTargetTopicForRejectEdit(null);
        setRejectEditReason('');
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Từ chối yêu cầu chỉnh sửa thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenRejectEditTopic = (topic) => {
    setTargetTopicForRejectEdit(topic);
    setRejectEditReason('');
    setRejectEditModalOpen(true);
  };

  const handleConfirmRejectEditTopic = async (e) => {
    if (e) e.preventDefault();
    if (!targetTopicForRejectEdit) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.rejectEditTopic(targetTopicForRejectEdit._id, {
        reason: rejectEditReason.trim(),
      });
      if (res.success) {
        showToast('Đã từ chối yêu cầu chỉnh sửa đề tài', 'info');
        setRejectEditModalOpen(false);
        setTargetTopicForRejectEdit(null);
        setRejectEditReason('');
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Từ chối yêu cầu chỉnh sửa thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // Handlers for Reviewing Delete Requests
  const handleOpenApproveDeleteTopic = (topic) => {
    if (checkHasRegisteredStudents(topic)) {
      showToast('Không thể xóa đề tài vì đã có sinh viên đăng ký.', 'warning');
      return;
    }
    setTargetTopicForApproveDelete(topic);
    setConfirmApproveDeleteOpen(true);
  };

  const handleConfirmApproveDeleteTopic = async () => {
    if (!targetTopicForApproveDelete) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.approveDeleteTopic(targetTopicForApproveDelete._id);
      if (res.success) {
        showToast(`Đã phê duyệt xóa đề tài "${targetTopicForApproveDelete.title}" thành công!`, 'success');
        setConfirmApproveDeleteOpen(false);
        setTargetTopicForApproveDelete(null);
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Phê duyệt xóa đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenRejectDeleteTopic = (topic) => {
    setTargetTopicForRejectDelete(topic);
    setRejectDeleteReason('');
    setRejectDeleteModalOpen(true);
  };

  const handleConfirmRejectDeleteTopic = async (e) => {
    if (e) e.preventDefault();
    if (!targetTopicForRejectDelete) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.rejectDeleteTopic(targetTopicForRejectDelete._id, {
        reason: rejectDeleteReason.trim(),
      });
      if (res.success) {
        showToast('Đã từ chối yêu cầu xóa đề tài', 'info');
        setRejectDeleteModalOpen(false);
        setTargetTopicForRejectDelete(null);
        setRejectDeleteReason('');
        fetchProposedTopics();
      }
    } catch (err) {
      showToast(err.message || 'Từ chối yêu cầu xóa thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  // ==========================================
  // TAB 2: STUDENT THESES & REVIEWERS ASSIGNMENT
  // ==========================================
  const [theses, setTheses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [timelineModalOpen, setTimelineModalOpen] = useState(false);
  const [stats, setStats] = useState({
    total: 0,
    pendingCount: 0,
    approvedCount: 0,
    assignedReviewersCount: 0,
    inProgressCount: 0,
    submittedCount: 0,
    gradedCount: 0,
    rejectedCount: 0,
    completedCount: 0,
  });

  // Query Params for Tab 2 & Tab 3
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [councilFilter, setCouncilFilter] = useState('ALL'); // 'ALL' | 'ASSIGNED' | 'UNASSIGNED' | 'POSTER' | 'ORAL'
  const [pagination, setPagination] = useState({
    page: 1,
    limit: THESES_FETCH_LIMIT,
    total: 0,
    totalPages: 1,
  });

  // Modals for Tab 2
  const [selectedThesis, setSelectedThesis] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [assignReviewersOpen, setAssignReviewersOpen] = useState(false);
  const [assignSupervisorOpen, setAssignSupervisorOpen] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [rejectConfirmOpen, setRejectConfirmOpen] = useState(false);
  const [cancelThesisConfirmOpen, setCancelThesisConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [assignCouncilToThesisModalOpen, setAssignCouncilToThesisModalOpen] = useState(false);
  const [selectedThesisForCouncil, setSelectedThesisForCouncil] = useState(null);

  const handleOpenTopicDetail = useCallback((topic) => {
    if (!topic) return;
    const topicIdStr = String(topic._id);
    const topicSupIdStr = topic.supervisorId ? String(topic.supervisorId?._id || topic.supervisorId) : null;
    const normalizedTopicTitle = (topic.title || '').trim().toLowerCase();

    const matchedThesis =
      theses.find((t) => t.topicId && String(t.topicId?._id || t.topicId) === topicIdStr) ||
      (Array.isArray(topic.registeredGroups)
        ? theses.find((t) =>
            topic.registeredGroups.some(
              (g) => g.thesisId && String(g.thesisId?._id || g.thesisId) === String(t._id)
            )
          )
        : null) ||
      theses.find((t) => {
        if (!t.thesisTitle || t.thesisTitle.trim().toLowerCase() !== normalizedTopicTitle) return false;
        if (!topicSupIdStr) return true;
        const tSupIdStr = t.supervisorId ? String(t.supervisorId?._id || t.supervisorId) : null;
        return !tSupIdStr || tSupIdStr === topicSupIdStr;
      });

    if (matchedThesis) {
      setSelectedThesis(matchedThesis);
      setDetailModalOpen(true);
      return;
    }

    const firstGroup = topic.registeredGroups?.[0];
    const student1 = topic.studentId || firstGroup?.studentId || null;
    const student2 = topic.secondStudentId || firstGroup?.secondStudentId || null;

    const topicAsThesis = {
      _id: topic._id,
      thesisTitle: formatTopicTitle(topic.title),
      description: topic.description,
      objectives: topic.objectives,
      status: topic.status === 'APPROVED' ? 'APPROVED' : topic.status === 'REJECTED' ? 'REJECTED' : 'PENDING_TBM_APPROVAL',
      createdAt: topic.createdAt,
      supervisorId: topic.supervisorId,
      supervisorName: formatLecturerDisplay(topic.supervisorId?.academicTitle, topic.supervisorId?.userId?.fullName),
      studentCount: student2 ? 2 : 1,
      studentId: student1,
      secondStudentId: student2,
      scores: topic.scores || null,
      reviewers: topic.reviewers || [],
      reviewer1Id: topic.reviewer1Id || null,
      reviewer2Id: topic.reviewer2Id || null,
      councilId: topic.councilId || null,
      startDate: topic.startDate || null,
      endDate: topic.endDate || null,
      academicTermId: topic.academicTermId || currentTerm,
    };

    setSelectedThesis(topicAsThesis);
    setDetailModalOpen(true);
  }, [theses, currentTerm]);

  const thesisCouncilStorageKey = currentTerm?._id ? `tbm_thesis_councils_${currentTerm._id}` : null;
  const [thesisCouncilMap, setThesisCouncilMap] = useState({});

  useEffect(() => {
    if (!thesisCouncilStorageKey) {
      setThesisCouncilMap({});
      return;
    }
    try {
      const saved = localStorage.getItem(thesisCouncilStorageKey);
      setThesisCouncilMap(saved ? JSON.parse(saved) || {} : {});
    } catch {
      setThesisCouncilMap({});
    }
  }, [thesisCouncilStorageKey]);

  const getCouncilsList = useCallback(() => {
    if (!currentTerm?._id) return [];
    try {
      const raw = localStorage.getItem(`tbm_councils_${currentTerm._id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((c) => ({
            ...c,
            name: (c.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim(),
            lecturers: Array.isArray(c.lecturers) ? c.lecturers : [],
          }));
        }
      }
    } catch {}
    return [];
  }, [currentTerm?._id]);

  const handleBatchAssignCouncil = async (councilId, thesisIds = []) => {
    const cIdStr = String(councilId);
    setThesisCouncilMap((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((tid) => {
        if (String(next[tid]) === cIdStr && !thesisIds.includes(tid)) {
          delete next[tid];
        }
      });
      thesisIds.forEach((tid) => {
        next[tid] = cIdStr;
      });
      if (thesisCouncilStorageKey) {
        try {
          localStorage.setItem(thesisCouncilStorageKey, JSON.stringify(next));
          window.dispatchEvent(new Event('storage'));
        } catch {}
      }
      return next;
    });
    await fetchTheses();
  };

  const handleAssignCouncilToThesis = (thesisId, councilId) => {
    const councilsList = getCouncilsList();
    const targetCouncil = councilsList.find((c) => (c.id && String(c.id) === String(councilId)) || (c._id && String(c._id) === String(councilId)));
    if (
      targetCouncil &&
      (targetCouncil.status === 'COMPLETED' ||
        targetCouncil.status === 'ARCHIVED' ||
        isCouncilReportTimeExpired(targetCouncil))
    ) {
      showToast('Phòng hội đồng đã kết thúc hoặc lưu trữ, không thể phân công đề tài!', 'error');
      return;
    }

    const currentAssignedId = thesisCouncilMap[thesisId];
    if (currentAssignedId) {
      const currentCouncil = councilsList.find((c) => (c.id && String(c.id) === String(currentAssignedId)) || (c._id && String(c._id) === String(currentAssignedId)));
      if (
        currentCouncil &&
        (currentCouncil.status === 'COMPLETED' ||
          currentCouncil.status === 'ARCHIVED' ||
          isCouncilReportTimeExpired(currentCouncil))
      ) {
        showToast('Phòng hội đồng hiện tại đã kết thúc hoặc lưu trữ, không thể thay đổi phân công!', 'error');
        return;
      }
    }

    // Persist to MongoDB
    councilApi.assignThesis({ thesisId, councilId }).catch((err) => {
      showToast(err?.message || 'Không thể phân công hội đồng cho đề tài', 'error');
    });

    setThesisCouncilMap((prev) => {
      const next = { ...prev };
      if (councilId) {
        next[thesisId] = councilId;
      } else {
        delete next[thesisId];
      }
      if (thesisCouncilStorageKey) {
        try {
          localStorage.setItem(thesisCouncilStorageKey, JSON.stringify(next));
          window.dispatchEvent(new Event('storage'));
        } catch {}
      }
      return next;
    });
  };

  // Tính Điểm HD + PB theo công thức:
  // Nếu phân công 2 GVPB: (Điểm GVHD + (Điểm GVPB1 + Điểm GVPB2)/2) / 2 (khi cả 2 đã nhập điểm)
  // Nếu phân công 1 GVPB: (Điểm GVHD + Điểm GVPB) / 2 (khi 1 GVPB đó đã nhập điểm)
  const calculateScoreHDPB = useCallback((item) => {
    const isTwo = item?.studentCount === 2 && item?.secondStudentId;
    const isSv1Failed = Boolean(item?.scores?.isStudent1Failed);
    const isSv2Failed = Boolean(item?.scores?.isStudent2Failed);

    let scoreHD = null;
    let scorePB1 = null;
    let scorePB2 = null;

    if (isTwo) {
      if (isSv1Failed && !isSv2Failed) {
        scoreHD = item.scores?.student2SupervisorScore ?? item.scores?.supervisorScore;
        scorePB1 = item.scores?.student2Reviewer1Score ?? item.scores?.reviewer1Score;
        scorePB2 = item.scores?.student2Reviewer2Score ?? item.scores?.reviewer2Score;
      } else if (isSv2Failed && !isSv1Failed) {
        scoreHD = item.scores?.student1SupervisorScore ?? item.scores?.supervisorScore;
        scorePB1 = item.scores?.student1Reviewer1Score ?? item.scores?.reviewer1Score;
        scorePB2 = item.scores?.student1Reviewer2Score ?? item.scores?.reviewer2Score;
      } else if (isSv1Failed && isSv2Failed) {
        return { score: 0, scoreHD: 0, scorePB1: 0, scorePB2: 0, avgPB: 0 };
      } else {
        scoreHD = item.scores?.supervisorScore ?? item.scores?.student1SupervisorScore;
        scorePB1 = item.scores?.reviewer1Score ?? item.scores?.student1Reviewer1Score;
        scorePB2 = item.scores?.reviewer2Score ?? item.scores?.student1Reviewer2Score;
      }
    } else {
      if (isSv1Failed) {
        return { score: 0, scoreHD: 0, scorePB1: 0, scorePB2: 0, avgPB: 0 };
      }
      scoreHD = item.scores?.supervisorScore ?? item.scores?.student1SupervisorScore;
      scorePB1 = item.scores?.reviewer1Score ?? item.scores?.student1Reviewer1Score;
      scorePB2 = item.scores?.reviewer2Score ?? item.scores?.student1Reviewer2Score;
    }

    const isAssignedPB1 = Boolean(
      item.reviewer1Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedPB2 = Boolean(
      item.reviewer2Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    const hasS1 = scorePB1 !== null && scorePB1 !== undefined && !isNaN(scorePB1) && scorePB1 !== '';
    const hasS2 = scorePB2 !== null && scorePB2 !== undefined && !isNaN(scorePB2) && scorePB2 !== '';

    let avgPB = null;
    if (isAssignedPB1 && isAssignedPB2) {
      if (hasS1 && hasS2) {
        avgPB = (Number(scorePB1) + Number(scorePB2)) / 2;
      }
    } else if (isAssignedPB1) {
      if (hasS1) avgPB = Number(scorePB1);
    } else if (isAssignedPB2) {
      if (hasS2) avgPB = Number(scorePB2);
    }

    const hasHD = scoreHD !== null && scoreHD !== undefined && !isNaN(scoreHD) && scoreHD !== '';
    const numHD = hasHD ? Number(scoreHD) : null;

    if (numHD !== null && avgPB !== null) {
      const finalScore = (numHD + avgPB) / 2;
      return {
        score: Number(finalScore.toFixed(2)),
        scoreHD: numHD,
        scorePB1: hasS1 ? Number(scorePB1) : null,
        scorePB2: hasS2 ? Number(scorePB2) : null,
        avgPB: Number(avgPB.toFixed(2)),
      };
    }

    if (numHD !== null) {
      return {
        score: Number(numHD.toFixed(2)),
        scoreHD: numHD,
        scorePB1: hasS1 ? Number(scorePB1) : null,
        scorePB2: hasS2 ? Number(scorePB2) : null,
        avgPB: null,
      };
    }

    if (avgPB !== null) {
      return {
        score: Number(avgPB.toFixed(2)),
        scoreHD: null,
        scorePB1: hasS1 ? Number(scorePB1) : null,
        scorePB2: hasS2 ? Number(scorePB2) : null,
        avgPB: Number(avgPB.toFixed(2)),
      };
    }

    return null;
  }, []);

  const calculateCouncilScore = useCallback((item, assignedCouncil) => {
    const itemCouncilScore = item.scores?.councilScore ?? item.scores?.student1CouncilScore;
    if (itemCouncilScore !== null && itemCouncilScore !== undefined && !isNaN(itemCouncilScore)) {
      return Number(Number(itemCouncilScore).toFixed(2));
    }
    if (assignedCouncil && Array.isArray(assignedCouncil.lecturers)) {
      const validScores = assignedCouncil.lecturers
        .map((l) => l.score)
        .filter((s) => s !== null && s !== undefined && !isNaN(s) && s !== '');
      if (validScores.length > 0) {
        const sum = validScores.reduce((acc, curr) => acc + Number(curr), 0);
        return Number((sum / validScores.length).toFixed(2));
      }
    }
    return null;
  }, []);

  const fetchTheses = useCallback(async () => {
    if (termLoading) return;
    if (!effectiveThesisTermId) {
      setTheses([]);
      setPagination({ page: 1, limit: THESES_FETCH_LIMIT, total: 0, totalPages: 1 });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const baseParams = {
        limit: THESES_FETCH_LIMIT,
        status: '',
        academicTermId: effectiveThesisTermId,
      };
      const firstRes = await thesisApi.getAll({ ...baseParams, page: 1 });
      if (firstRes.success) {
        let allTheses = Array.isArray(firstRes.data) ? [...firstRes.data] : [];
        const totalPages = Number(firstRes.pagination?.totalPages || 1);

        if (totalPages > 1) {
          const remainingResponses = await Promise.all(
            Array.from({ length: totalPages - 1 }, (_, i) =>
              thesisApi.getAll({ ...baseParams, page: i + 2 })
            )
          );
          for (const extraRes of remainingResponses) {
            if (extraRes?.success && Array.isArray(extraRes.data)) {
              allTheses = allTheses.concat(extraRes.data);
            }
          }
        }

        setTheses(allTheses);
        setPagination({
          page: 1,
          limit: Math.max(THESES_FETCH_LIMIT, allTheses.length),
          total: firstRes.pagination?.total ?? allTheses.length,
          totalPages: 1,
        });
        if (firstRes.stats) {
          setStats(firstRes.stats);
        }
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải danh sách khóa luận', 'error');
    } finally {
      setLoading(false);
    }
  }, [effectiveThesisTermId, termLoading, showToast]);

  useEffect(() => {
    fetchTheses();
  }, [fetchTheses]);

  // Kiểm tra đề tài đã có điểm GVHD VÀ điểm GVHD >= 4.0 để đủ điều kiện phân công phản biện kín:
  const hasSupervisorScore = useCallback((item) => {
    if (!item) return false;
    const scoreHD = item.scores?.supervisorScore ?? item.scores?.student1SupervisorScore;
    if (scoreHD === null || scoreHD === undefined || isNaN(scoreHD) || scoreHD === '') return false;
    return Number(scoreHD) >= 4.0;
  }, []);

  // Kiểm tra đề tài đã hoàn tất chấm điểm phản biện kín VÀ không bị rớt (GVHD >= 4.0, PB kín > 0):
  const hasBothReviewerScores = useCallback((item) => {
    const isTwo = item?.studentCount === 2 && item?.secondStudentId;
    const isSv1Failed = Boolean(item?.scores?.isStudent1Failed);
    const isSv2Failed = Boolean(item?.scores?.isStudent2Failed);
    if (!isTwo && isSv1Failed) return false;
    if (isTwo && isSv1Failed && isSv2Failed) return false;

    // 1. Phải đạt điểm GVHD >= 4.0 (lấy của sinh viên còn học nếu có bạn rớt)
    let scoreHD = null;
    if (isTwo) {
      if (isSv1Failed) scoreHD = item.scores?.student2SupervisorScore ?? item.scores?.supervisorScore;
      else if (isSv2Failed) scoreHD = item.scores?.student1SupervisorScore ?? item.scores?.supervisorScore;
      else scoreHD = item.scores?.supervisorScore ?? item.scores?.student1SupervisorScore;
    } else {
      scoreHD = item.scores?.supervisorScore ?? item.scores?.student1SupervisorScore;
    }

    if (scoreHD !== null && scoreHD !== undefined && !isNaN(scoreHD) && scoreHD !== '') {
      if (Number(scoreHD) < 4.0) return false;
    }

    const isAssignedPB1 = Boolean(
      item.reviewer1Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedPB2 = Boolean(
      item.reviewer2Id ||
      (Array.isArray(item.reviewers) && item.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    let s1 = null;
    let s2 = null;
    if (isTwo) {
      if (isSv1Failed) {
        s1 = item.scores?.student2Reviewer1Score ?? item.scores?.reviewer1Score;
        s2 = item.scores?.student2Reviewer2Score ?? item.scores?.reviewer2Score;
      } else if (isSv2Failed) {
        s1 = item.scores?.student1Reviewer1Score ?? item.scores?.reviewer1Score;
        s2 = item.scores?.student1Reviewer2Score ?? item.scores?.reviewer2Score;
      } else {
        s1 = item.scores?.reviewer1Score ?? item.scores?.student1Reviewer1Score;
        s2 = item.scores?.reviewer2Score ?? item.scores?.student1Reviewer2Score;
      }
    } else {
      s1 = item.scores?.reviewer1Score ?? item.scores?.student1Reviewer1Score;
      s2 = item.scores?.reviewer2Score ?? item.scores?.student1Reviewer2Score;
    }

    const hasS1 = s1 !== null && s1 !== undefined && !isNaN(s1) && s1 !== '';
    const hasS2 = s2 !== null && s2 !== undefined && !isNaN(s2) && s2 !== '';

    let avgPB = null;
    if (isAssignedPB1 && isAssignedPB2) {
      if (hasS1 && hasS2) {
        avgPB = (Number(s1) + Number(s2)) / 2;
      }
    } else if (isAssignedPB1) {
      if (hasS1) avgPB = Number(s1);
    } else if (isAssignedPB2) {
      if (hasS2) avgPB = Number(s2);
    }

    // 2. Điểm PB kín phải hoàn thành và PB kín > 0 (nếu = 0 là FAIL, không sang hội đồng)
    if (avgPB === null || avgPB === undefined || isNaN(avgPB)) return false;
    if (Number(avgPB) === 0) return false;

    return true;
  }, []);

  const privateReviewerEligibleCount = React.useMemo(() => {
    return theses.filter((t) => t.status !== 'REJECTED' && hasSupervisorScore(t)).length;
  }, [theses, hasSupervisorScore]);

  const councilEligibleCount = React.useMemo(() => {
    return theses.filter(hasBothReviewerScores).length;
  }, [theses, hasBothReviewerScores]);

  // Tính hình thức báo cáo:
  // Đề tài nằm trong top 20% điểm cao nhất (của các đề tài có điểm) VÀ điểm >= 8.0 => 'ORAL' (Báo cáo Oral)
  // Các đề tài còn lại => 'POSTER' (Báo cáo Poster)
  const thesisReportFormatMap = React.useMemo(() => {
    const eligibleTheses = theses.filter(hasBothReviewerScores);
    const total = eligibleTheses.length;
    if (total === 0) return {};

    const scoredList = eligibleTheses.map((t) => {
      const sObj = calculateScoreHDPB(t);
      return {
        id: t._id,
        score: sObj ? sObj.score : -1,
        thesis: t,
      };
    });

    // Sắp xếp điểm giảm dần
    scoredList.sort((a, b) => b.score - a.score);

    // Top 20% số lượng đề tài
    const top20Count = Math.max(1, Math.ceil(total * 0.2));
    const cutoffScore = scoredList[top20Count - 1]?.score ?? -1;

    const map = {};
    scoredList.forEach((item, index) => {
      const isTop20 = index < top20Count || (item.score === cutoffScore && item.score >= 8.0);
      if (isTop20 && item.score >= 8.0) {
        map[item.id] = 'ORAL';
      } else {
        map[item.id] = 'POSTER';
      }
    });

    return map;
  }, [theses, hasBothReviewerScores, calculateScoreHDPB]);

  const displayedTheses = React.useMemo(() => {
    let list = status === 'ALL' ? theses.filter((t) => t.status !== 'REJECTED') : theses;
    if (activeMainTab === 'PRIVATE_REVIEWER') {
      return list.filter((t) => hasSupervisorScore(t) && matchesThesisSearch(t, search));
    }
    if (activeMainTab === 'COUNCIL_REVIEWER') {
      let eligible = theses.filter((t) => hasBothReviewerScores(t) && matchesThesisSearch(t, search));

      if (councilFilter === 'ASSIGNED') {
        eligible = eligible.filter((t) => {
          const rawId = thesisCouncilMap[t._id] || (t.councilId?._id ? t.councilId._id : t.councilId);
          return Boolean(rawId);
        });
      } else if (councilFilter === 'UNASSIGNED') {
        eligible = eligible.filter((t) => {
          const rawId = thesisCouncilMap[t._id] || (t.councilId?._id ? t.councilId._id : t.councilId);
          return !rawId;
        });
      } else if (councilFilter === 'POSTER') {
        eligible = eligible.filter((t) => {
          const fmt = thesisReportFormatMap[t._id] || 'POSTER';
          return fmt === 'POSTER';
        });
      } else if (councilFilter === 'ORAL') {
        eligible = eligible.filter((t) => {
          const fmt = thesisReportFormatMap[t._id] || 'POSTER';
          return fmt === 'ORAL';
        });
      }

      return eligible;
    }
    return list;
  }, [theses, activeMainTab, hasSupervisorScore, hasBothReviewerScores, status, search, councilFilter, thesisCouncilMap, thesisReportFormatMap]);

  // ==========================================
  // TAB 2: QUẢN LÝ PHÂN CÔNG PHẢN BIỆN KÍN
  // ==========================================
  const [autoAssigningReviewers, setAutoAssigningReviewers] = useState(false);
  const [unassigningAllReviewers, setUnassigningAllReviewers] = useState(false);
  const [unassignAllConfirmOpen, setUnassignAllConfirmOpen] = useState(false);
  const [blindReviewerModeMap, setBlindReviewerModeMap] = useState(() =>
    readBlindReviewerModeMap()
  );
  const [unassignedReviewerSort, setUnassignedReviewerSort] = useState({
    column: null,
    direction: 'asc',
  });
  const [assignedReviewerSort, setAssignedReviewerSort] = useState({
    column: null,
    direction: 'asc',
  });
  const [sortAnnouncement, setSortAnnouncement] = useState('');

  // Kiểm tra đề tài đã có điểm phản biện được ghi nhận chưa (nếu có thì khóa phân công phản biện)
  const hasThesisReviewerScores = useCallback((item) => {
    const sc = item?.scores;
    if (!sc) return false;
    const hasVal = (v) =>
      v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
    return Boolean(
      hasVal(sc.reviewer1Score) ||
        hasVal(sc.reviewer2Score) ||
        hasVal(sc.reviewerScore) ||
        hasVal(sc.student1Reviewer1Score) ||
        hasVal(sc.student2Reviewer1Score) ||
        hasVal(sc.student1Reviewer2Score) ||
        hasVal(sc.student2Reviewer2Score) ||
        hasVal(sc.student1ReviewerScore) ||
        hasVal(sc.student2ReviewerScore)
    );
  }, []);

  // Kiểm tra đề tài có ít nhất 1 GVPB được phân công chưa
  const hasAnyReviewerAssigned = useCallback((item) => {
    if (!item) return false;
    return Boolean(
      item.reviewer1Id ||
        item.reviewer2Id ||
        (Array.isArray(item.reviewers) &&
          item.reviewers.some(
            (r) => (r.isPrivateReviewer || r.isCouncilReviewer) && r.lecturerId
          ))
    );
  }, []);

  // Kiểm tra đề tài đã hoàn tất phân công GVPB (1 GV khi chọn chế độ 1 GV, hoặc đủ 2 GV khi chọn chế độ 2 GV)
  const isThesisFullyAssigned = useCallback(
    (item) => isBlindReviewerAssignmentComplete(item, blindReviewerModeMap),
    [blindReviewerModeMap]
  );

  // Trích xuất tên giảng viên phản biện để sắp xếp A-Z / Z-A
  const getReviewerSortableName = useCallback((item, column) => {
    if (!item) return { pureName: '', fullDisplay: '' };
    if (column === 'reviewer1') {
      if (item.reviewer1Id) {
        const pure = (item.reviewer1Id.userId?.fullName || item.reviewer1Id.fullName || '').trim();
        const title = item.reviewer1Id.academicTitle ? `${item.reviewer1Id.academicTitle} ` : '';
        return { pureName: pure, fullDisplay: `${title}${pure}`.trim() };
      }
      if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
        const priv = item.reviewers.find((r) => r.isPrivateReviewer && r.lecturerId);
        if (priv?.lecturerId) {
          const lec = priv.lecturerId;
          const pure = (lec.userId?.fullName || lec.fullName || '').trim();
          const title = lec.academicTitle ? `${lec.academicTitle} ` : '';
          return { pureName: pure, fullDisplay: `${title}${pure}`.trim() };
        }
      }
      return { pureName: '', fullDisplay: '' };
    }

    if (column === 'reviewer2') {
      if (item.reviewer2Id) {
        const pure = (item.reviewer2Id.userId?.fullName || item.reviewer2Id.fullName || '').trim();
        const title = item.reviewer2Id.academicTitle ? `${item.reviewer2Id.academicTitle} ` : '';
        return { pureName: pure, fullDisplay: `${title}${pure}`.trim() };
      }
      if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
        const coun = item.reviewers.find((r) => r.isCouncilReviewer && r.lecturerId);
        if (coun?.lecturerId) {
          const lec = coun.lecturerId;
          const pure = (lec.userId?.fullName || lec.fullName || '').trim();
          const title = lec.academicTitle ? `${lec.academicTitle} ` : '';
          return { pureName: pure, fullDisplay: `${title}${pure}`.trim() };
        }
      }
      return { pureName: '', fullDisplay: '' };
    }

    return { pureName: '', fullDisplay: '' };
  }, []);

  const sortReviewerThesesList = useCallback(
    (list, sortState) => {
      if (!sortState?.column || !Array.isArray(list) || list.length <= 1) {
        return list;
      }
      const factor = sortState.direction === 'asc' ? 1 : -1;
      const decorated = list.map((item) => ({
        item,
        nameInfo: getReviewerSortableName(item, sortState.column),
      }));

      decorated.sort((a, b) => {
        const hasA = Boolean(a.nameInfo.pureName);
        const hasB = Boolean(b.nameInfo.pureName);
        if (hasA && !hasB) return -1;
        if (!hasA && hasB) return 1;
        if (!hasA && !hasB) return 0;

        const primaryCmp = viNameCollator.compare(a.nameInfo.pureName, b.nameInfo.pureName);
        if (primaryCmp !== 0) return factor * primaryCmp;
        return factor * viNameCollator.compare(a.nameInfo.fullDisplay, b.nameInfo.fullDisplay);
      });

      return decorated.map((d) => d.item);
    },
    [getReviewerSortableName]
  );

  // 1. Bảng 1: Đề tài chưa phân công phản biện (chưa đủ GVPB theo chế độ 1 GV / 2 GV)
  const unassignedReviewerTheses = React.useMemo(() => {
    if (activeMainTab !== 'PRIVATE_REVIEWER') return [];
    return displayedTheses.filter((t) => !isThesisFullyAssigned(t));
  }, [displayedTheses, activeMainTab, isThesisFullyAssigned]);

  const sortedUnassignedReviewerTheses = React.useMemo(
    () => sortReviewerThesesList(unassignedReviewerTheses, unassignedReviewerSort),
    [unassignedReviewerTheses, unassignedReviewerSort, sortReviewerThesesList]
  );

  // 2. Bảng 2: Đề tài đã phân công phản biện (hoàn tất theo chế độ 1 GV hoặc 2 GV)
  const assignedReviewerTheses = React.useMemo(() => {
    if (activeMainTab !== 'PRIVATE_REVIEWER') return [];
    return displayedTheses.filter((t) => isThesisFullyAssigned(t));
  }, [displayedTheses, activeMainTab, isThesisFullyAssigned]);

  const sortedAssignedReviewerTheses = React.useMemo(
    () => sortReviewerThesesList(assignedReviewerTheses, assignedReviewerSort),
    [assignedReviewerTheses, assignedReviewerSort, sortReviewerThesesList]
  );

  // Thống kê số đề tài có thể bỏ phân công (đã có ít nhất 1 GVPB và chưa có điểm phản biện)
  const { unassignableReviewerThesesCount, lockedGradedReviewerThesesCount } = React.useMemo(() => {
    if (activeMainTab !== 'PRIVATE_REVIEWER') {
      return { unassignableReviewerThesesCount: 0, lockedGradedReviewerThesesCount: 0 };
    }
    let unassignable = 0;
    let lockedGraded = 0;
    for (const t of theses) {
      if (t.status === 'REJECTED' || t.status === 'COMPLETED') continue;
      if (!hasAnyReviewerAssigned(t)) continue;
      if (hasThesisReviewerScores(t)) {
        lockedGraded++;
      } else {
        unassignable++;
      }
    }
    return {
      unassignableReviewerThesesCount: unassignable,
      lockedGradedReviewerThesesCount: lockedGraded,
    };
  }, [theses, activeMainTab, hasAnyReviewerAssigned, hasThesisReviewerScores]);

  const createToggleSortHandler = (setter, tableLabel) => (column) => {
    setter((prev) => {
      const nextDirection =
        prev.column === column && prev.direction === 'asc' ? 'desc' : 'asc';
      const colLabel = column === 'reviewer1' ? 'GVPB 1' : 'GVPB 2';
      const dirLabel = nextDirection === 'asc' ? 'tăng dần A đến Z' : 'giảm dần Z đến A';
      setSortAnnouncement(`Đã sắp xếp ${tableLabel} theo ${colLabel} ${dirLabel}`);
      return { column, direction: nextDirection };
    });
  };

  const handleToggleUnassignedSort = createToggleSortHandler(
    setUnassignedReviewerSort,
    'bảng đề tài chưa phân công phản biện'
  );
  const handleToggleAssignedSort = createToggleSortHandler(
    setAssignedReviewerSort,
    'bảng đề tài đã phân công phản biện'
  );

  // Xử lý tự động phân công theo lĩnh vực
  const handleAutoAssignReviewers = async () => {
    setAutoAssigningReviewers(true);
    try {
      const res = await thesisApi.autoAssignReviewers({
        academicTermId: currentTerm?._id || '',
      });
      if (res.success) {
        if (Array.isArray(res.data?.assignmentDetails) && res.data.assignmentDetails.length > 0) {
          setBlindReviewerModeMap((prev) => {
            const next = { ...prev };
            for (const detail of res.data.assignmentDetails) {
              if (detail?.thesisId) {
                next[String(detail.thesisId)] = 2;
              }
            }
            writeBlindReviewerModeMap(next);
            return next;
          });
        }
        showToast(res.message || 'Tự động phân công phản biện thành công!', 'success');
        await fetchTheses();
      }
    } catch (err) {
      showToast(err.message || 'Tự động phân công phản biện thất bại', 'error');
    } finally {
      setAutoAssigningReviewers(false);
    }
  };

  // Xử lý bỏ phân công tất cả (trừ các đề tài đã có điểm phản biện)
  const handleConfirmUnassignAllReviewers = async () => {
    setUnassigningAllReviewers(true);
    try {
      const res = await thesisApi.unassignAllReviewers({
        academicTermId: currentTerm?._id || '',
      });
      if (res.success) {
        const ungradedIds = theses
          .filter(
            (t) =>
              t.status !== 'REJECTED' &&
              t.status !== 'COMPLETED' &&
              !hasThesisReviewerScores(t)
          )
          .map((t) => String(t._id));
        const nextModeMap = removeBlindReviewerModesForTheses(ungradedIds);
        setBlindReviewerModeMap(nextModeMap);
        showToast(res.message || 'Đã bỏ phân công phản biện thành công!', 'success');
        setUnassignAllConfirmOpen(false);
        await fetchTheses();
      }
    } catch (err) {
      showToast(err.message || 'Bỏ phân công phản biện thất bại', 'error');
    } finally {
      setUnassigningAllReviewers(false);
    }
  };

  // Render Table Header dùng chung cho cả 2 bảng Tab 2
  const renderPrivateReviewerTableHeader = (sortState, onToggleSort) => {
    const isRev1Sorted = sortState?.column === 'reviewer1';
    const isRev2Sorted = sortState?.column === 'reviewer2';

    return (
      <thead className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
        <tr>
          <th scope="col" className="py-3.5 px-4 text-center w-14">STT</th>
          <th scope="col" className="py-3.5 px-4 min-w-[200px]">Tên đề tài KLTN</th>
          <th scope="col" className="py-3.5 px-4 min-w-[180px]">Sinh viên</th>
          <th scope="col" className="py-3.5 px-4 min-w-[160px]">GV Hướng Dẫn</th>
          <th
            scope="col"
            aria-sort={
              isRev1Sorted
                ? sortState.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined
            }
            className="py-3.5 px-4 min-w-[150px]"
          >
            <div className="inline-flex items-center gap-1">
              <span>GVPB 1</span>
              <button
                type="button"
                onClick={() => onToggleSort('reviewer1')}
                aria-label="Sắp xếp theo tên GVPB 1"
                aria-description="Sortable"
                title={
                  isRev1Sorted && sortState.direction === 'asc'
                    ? 'Sắp xếp giảm dần (Z–A)'
                    : 'Sắp xếp tăng dần (A–Z)'
                }
                className={`inline-flex items-center justify-center w-6 h-6 rounded-md transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#123891] ${
                  isRev1Sorted
                    ? 'text-[#123891] bg-blue-50 hover:bg-blue-100'
                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {isRev1Sorted ? (
                  sortState.direction === 'asc' ? (
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )
                ) : (
                  <ArrowUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </th>
          <th scope="col" className="py-3.5 px-4 text-center min-w-[100px]">Điểm GVPB 1</th>
          <th
            scope="col"
            aria-sort={
              isRev2Sorted
                ? sortState.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined
            }
            className="py-3.5 px-4 min-w-[150px]"
          >
            <div className="inline-flex items-center gap-1">
              <span>GVPB 2</span>
              <button
                type="button"
                onClick={() => onToggleSort('reviewer2')}
                aria-label="Sắp xếp theo tên GVPB 2"
                aria-description="Sortable"
                title={
                  isRev2Sorted && sortState.direction === 'asc'
                    ? 'Sắp xếp giảm dần (Z–A)'
                    : 'Sắp xếp tăng dần (A–Z)'
                }
                className={`inline-flex items-center justify-center w-6 h-6 rounded-md transition cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#123891] ${
                  isRev2Sorted
                    ? 'text-[#123891] bg-blue-50 hover:bg-blue-100'
                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {isRev2Sorted ? (
                  sortState.direction === 'asc' ? (
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )
                ) : (
                  <ArrowUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </th>
          <th scope="col" className="py-3.5 px-4 text-center min-w-[100px]">Điểm GVPB 2</th>
          <th scope="col" className="py-3.5 px-4 text-right"></th>
        </tr>
      </thead>
    );
  };

  // Render Row dùng chung cho cả 2 bảng Tab 2
  const renderPrivateReviewerRow = (item, idx) => {
    const isPending = item.status === 'PENDING_TBM_APPROVAL';

    // GVPB 1
    let rev1Name = '';
    if (item.reviewer1Id) {
      const title = item.reviewer1Id.academicTitle ? `${item.reviewer1Id.academicTitle} ` : '';
      rev1Name = `${title}${item.reviewer1Id.userId?.fullName || item.reviewer1Id.fullName || 'Giảng viên'}`;
    } else if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
      const priv = item.reviewers.find((r) => r.isPrivateReviewer && r.lecturerId);
      if (priv) {
        const lec = priv.lecturerId;
        const title = lec.academicTitle ? `${lec.academicTitle} ` : '';
        rev1Name = `${title}${lec.userId?.fullName || lec.fullName || 'Giảng viên'}`;
      }
    }

    // GVPB 2
    let rev2Name = '';
    if (item.reviewer2Id) {
      const title = item.reviewer2Id.academicTitle ? `${item.reviewer2Id.academicTitle} ` : '';
      rev2Name = `${title}${item.reviewer2Id.userId?.fullName || item.reviewer2Id.fullName || 'Giảng viên'}`;
    } else if (Array.isArray(item.reviewers) && item.reviewers.length > 0) {
      const coun = item.reviewers.find((r) => r.isCouncilReviewer && r.lecturerId);
      if (coun) {
        const lec = coun.lecturerId;
        const title = lec.academicTitle ? `${lec.academicTitle} ` : '';
        rev2Name = `${title}${lec.userId?.fullName || lec.fullName || 'Giảng viên'}`;
      }
    }

    const reviewerMode = getBlindReviewerCountMode(item, blindReviewerModeMap);
    const isOneReviewerAssigned = reviewerMode === 1 && Boolean(rev1Name) && !rev2Name;

    const score1 = item.scores?.reviewer1Score ?? item.scores?.student1Reviewer1Score;
    const score2 = item.scores?.reviewer2Score ?? item.scores?.student1Reviewer2Score;

    return (
      <tr key={item._id} className="hover:bg-slate-50/80 transition">
        {/* 1. STT */}
        <td className="py-3.5 px-4 text-center font-medium text-xs text-slate-500">
          {idx + 1}
        </td>

        {/* 2. Tên đề tài KLTN */}
        <td className="py-3.5 px-4 min-w-[200px] max-w-xs" title={item.thesisTitle}>
          <div
            onClick={() => {
              setSelectedThesis(item);
              setDetailModalOpen(true);
            }}
            className="font-bold text-slate-900 line-clamp-2 leading-snug hover:text-[#123891] cursor-pointer transition"
          >
            {item.thesisTitle}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded font-mono">
              {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
            </span>
            {Array.isArray(item.fields) && item.fields.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">
                {item.fields[0]}
                {item.fields.length > 1 ? ` +${item.fields.length - 1}` : ''}
              </span>
            )}
          </div>
        </td>

        {/* 3. Sinh viên */}
        <td className="py-3.5 px-4 whitespace-nowrap">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
              <strong className="text-slate-900">{item.studentId?.userId?.fullName}</strong>
              <span className="text-[10px] font-mono text-slate-500">({item.studentId?.studentCode})</span>
            </div>

            {item.studentCount === 2 && item.secondStudentId && (
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
                <strong className="text-slate-900">{item.secondStudentId?.userId?.fullName}</strong>
                <span className="text-[10px] font-mono text-slate-500">({item.secondStudentId?.studentCode})</span>
              </div>
            )}
          </div>
        </td>

        {/* 4. GV Hướng Dẫn */}
        <td className="py-3.5 px-4 whitespace-nowrap">
          <div className="font-semibold text-slate-900">
            {item.supervisorId?.academicTitle ? `${item.supervisorId.academicTitle} ` : ''}
            {item.supervisorId?.userId?.fullName}
          </div>
        </td>

        {/* 5. GVPB 1 */}
        <td className="py-3.5 px-4 whitespace-nowrap">
          {rev1Name ? (
            <span className="font-semibold text-slate-800">{rev1Name}</span>
          ) : (
            <span className="text-amber-600 italic font-medium">Chưa phân công</span>
          )}
        </td>

        {/* 6. Điểm GVPB 1 */}
        <td className="py-3.5 px-4 whitespace-nowrap text-center">
          {score1 !== null && score1 !== undefined ? (
            <span className="font-bold text-[#123891] font-mono text-xs bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100 shadow-2xs">
              {score1}
            </span>
          ) : (
            <span className="text-slate-400 italic text-[11px]">—</span>
          )}
        </td>

        {/* 7. GVPB 2 */}
        <td className="py-3.5 px-4 whitespace-nowrap">
          {rev2Name ? (
            <span className="font-semibold text-slate-800">{rev2Name}</span>
          ) : isOneReviewerAssigned ? (
            <span className="text-slate-400 italic text-[11px]">—</span>
          ) : (
            <span className="text-amber-600 italic font-medium">Chưa phân công</span>
          )}
        </td>

        {/* 8. Điểm GVPB 2 */}
        <td className="py-3.5 px-4 whitespace-nowrap text-center">
          {score2 !== null && score2 !== undefined ? (
            <span className="font-bold text-amber-700 font-mono text-xs bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-100 shadow-2xs">
              {score2}
            </span>
          ) : (
            <span className="text-slate-400 italic text-[11px]">—</span>
          )}
        </td>

        {/* 9. Thao tác */}
        <td className="py-3.5 px-4 whitespace-nowrap text-right">
          <div className="flex items-center justify-end gap-1.5">
            {isPending && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedThesis(item);
                    setApproveConfirmOpen(true);
                  }}
                  className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                  title="Phê duyệt đề tài"
                >
                  <CheckCircle2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedThesis(item);
                    setRejectConfirmOpen(true);
                  }}
                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                  title="Từ chối đề tài"
                >
                  <XCircle className="w-4 h-4" />
                </button>
              </>
            )}

            {/* Phân công phản biện */}
            {item.status !== 'REJECTED' &&
              item.status !== 'PENDING_TBM_APPROVAL' &&
              item.status !== 'PENDING_SUPERVISOR_APPROVAL' &&
              item.status !== 'COMPLETED' && (() => {
                const itemTermId = item.academicTermId?._id || item.academicTermId;
                const matchedTerm = Array.isArray(terms)
                  ? terms.find((t) => String(t._id) === String(itemTermId))
                  : null;
                const itemTermClosed =
                  item.academicTermId?.status === 'CLOSED' ||
                  matchedTerm?.status === 'CLOSED' ||
                  (!isPrivateReviewerAllTerms && isReadOnly);
                const hasReviewerScore = hasThesisReviewerScores(item);
                const isAssignLocked = itemTermClosed || hasReviewerScore;
                const lockTitle = hasReviewerScore
                  ? 'Đề tài đã có điểm phản biện — đã khóa phân công phản biện'
                  : itemTermClosed
                    ? 'Học kỳ đã đóng — chỉ được xem, không thể phân công phản biện'
                    : 'Phân công phản biện';
                return (
                  <button
                    type="button"
                    disabled={isAssignLocked}
                    aria-label={lockTitle}
                    onClick={() => {
                      if (isAssignLocked) return;
                      setSelectedThesis(item);
                      setAssignReviewersOpen(true);
                    }}
                    className={`p-1.5 rounded-lg transition ${
                      isAssignLocked
                        ? 'text-slate-300 cursor-not-allowed'
                        : 'text-[#123891] hover:bg-blue-50 cursor-pointer'
                    }`}
                    title={lockTitle}
                  >
                    {hasReviewerScore ? (
                      <Lock className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <UserCheck className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                );
              })()}

            <button
              type="button"
              onClick={() => {
                setSelectedThesis(item);
                setDetailModalOpen(true);
              }}
              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              title="Xem chi tiết"
            >
              <Eye className="w-4 h-4" />
            </button>

            {item.status !== 'REJECTED' && item.status !== 'COMPLETED' && (() => {
              const graded = isThesisGraded(item);
              return (
                <button
                  type="button"
                  disabled={graded}
                  onClick={() => {
                    if (graded) return;
                    setSelectedThesis(item);
                    setCancelReason('');
                    setCancelThesisConfirmOpen(true);
                  }}
                  className={`p-1.5 rounded-lg transition ${
                    graded
                      ? 'text-slate-300 cursor-not-allowed'
                      : 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                  }`}
                  title={graded ? 'Không thể hủy đề tài do đề tài đã có điểm đánh giá' : 'Hủy đề tài KLTN'}
                >
                  <Ban className="w-4 h-4" />
                </button>
              );
            })()}
          </div>
        </td>
      </tr>
    );
  };

  // Tự động kiểm tra và hủy phân công phòng nếu:
  // 1. Phòng hội đồng có GVHD của đề tài làm thành viên
  // 2. Hình thức phòng (Oral / Poster) không khớp với hình thức báo cáo của đề tài
  useEffect(() => {
    if (activeMainTab !== 'COUNCIL_REVIEWER') return;
    const councilsList = getCouncilsList();
    if (!councilsList.length || !displayedTheses.length) return;

    let changed = false;
    const nextMap = { ...thesisCouncilMap };
    const warnings = [];

    for (const item of displayedTheses) {
      const assignedCouncilId = nextMap[item._id];
      if (!assignedCouncilId) continue;

      const council = councilsList.find((c) => c.id === assignedCouncilId);
      if (!council) continue;

      // 1. Kiểm tra GVHD có trong hội đồng không
      const supId = String(item.supervisorId?._id || item.supervisorId?.id || item.supervisorId || '');
      const supCode = item.supervisorId?.lecturerCode;
      const hasSupervisor = Array.isArray(council.lecturers) && council.lecturers.some((l) => {
        const lId = String(l.lecturerId?._id || l.lecturerId || l.id || l._id || '');
        const lCode = l.lecturerCode;
        return (supId && lId && lId === supId) || (supCode && lCode && lCode === supCode);
      });

      // 2. Kiểm tra khớp hình thức báo cáo
      const reqFormat = thesisReportFormatMap[item._id] || 'POSTER';
      const isTypeMismatch = council.type && council.type !== reqFormat;

      if (hasSupervisor) {
        delete nextMap[item._id];
        changed = true;
        const supName = (item.supervisorId?.academicTitle ? item.supervisorId.academicTitle + ' ' : '') + (item.supervisorId?.userId?.fullName || 'GVHD');
        const cName = (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
        warnings.push('Đề tài "' + item.thesisTitle + '" có GVHD (' + supName + ') thuộc ' + cName + '. Hệ thống đã hủy phân công phòng cho đề tài này, vui lòng chọn phòng khác!');
      } else if (isTypeMismatch) {
        delete nextMap[item._id];
        changed = true;
        const cName = (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
        const reqText = reqFormat === 'ORAL' ? 'Báo cáo Oral' : 'Báo cáo Poster';
        warnings.push('Đề tài "' + item.thesisTitle + '" có hình thức ' + reqText + ', không khớp với ' + cName + ' (' + (council.type === 'ORAL' ? 'Oral' : 'Poster') + '). Đã hủy phân công phòng!');
      }
    }

    if (changed) {
      setThesisCouncilMap(nextMap);
      try {
        localStorage.setItem(thesisCouncilStorageKey, JSON.stringify(nextMap));
      } catch {}
      // Cleaned silently to avoid repeated toasts
    }
  }, [displayedTheses, thesisReportFormatMap, getCouncilsList, activeMainTab, thesisCouncilStorageKey, showToast]);

  // Actions for Tab 2
  const handleApprove = async () => {
    if (!selectedThesis) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.approve(selectedThesis._id);
      if (res.success) {
        showToast('Đã phê duyệt đề tài khóa luận thành công!', 'success');
        setApproveConfirmOpen(false);
        setDetailModalOpen(false);
        fetchTheses();
      }
    } catch (err) {
      showToast(err.message || 'Phê duyệt đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReject = async () => {
    if (!selectedThesis) return;
    setActionLoading(true);
    try {
      const res = await thesisApi.reject(selectedThesis._id);
      if (res.success) {
        showToast('Đã từ chối đề tài và cho phép sinh viên đăng ký lại.', 'success');
        setRejectConfirmOpen(false);
        setDetailModalOpen(false);
        fetchTheses();
      }
    } catch (err) {
      showToast(err.message || 'Từ chối đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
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

  const handleCancelThesis = async () => {
    if (!selectedThesis) return;
    if (isThesisGraded(selectedThesis)) {
      showToast('Không thể hủy đề tài do đề tài đã có điểm đánh giá', 'error');
      return;
    }
    setActionLoading(true);
    try {
      const res = await thesisApi.cancel(selectedThesis._id, {
        reason: cancelReason.trim() || 'Trưởng Bộ Môn đã hủy đề tài',
      });
      if (res.success) {
        showToast(`Đã hủy đề tài "${selectedThesis.thesisTitle}" và giải phóng đăng ký cho sinh viên.`, 'success');
        setCancelThesisConfirmOpen(false);
        setDetailModalOpen(false);
        setCancelReason('');
        fetchTheses();
      }
    } catch (err) {
      showToast(err.message || 'Hủy đề tài thất bại', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  // Get KLTN Window Badge for current term (đồng bộ theo múi giờ Asia/Ho_Chi_Minh)
  const getThesisWindowBadge = () => {
    const windowState = getThesisRegistrationWindowStatus(currentTerm);
    if (windowState.status === 'LOCKED') {
      return { text: 'Đã khóa', color: 'bg-rose-100 text-rose-800', isLocked: true };
    }
    if (windowState.status === 'UNRESTRICTED') {
      return { text: 'Mở tự do', color: 'bg-slate-100 text-slate-700', isLocked: false };
    }
    if (windowState.status === 'UPCOMING') {
      return { text: 'Sắp mở', color: 'bg-amber-100 text-amber-800', isLocked: false };
    }
    if (windowState.status === 'CLOSED') {
      return { text: 'Hết hạn', color: 'bg-rose-100 text-rose-800', isLocked: true };
    }
    return { text: 'Đang mở', color: 'bg-emerald-100 text-emerald-800', isLocked: false };
  };

  const windowBadge = getThesisWindowBadge();

  // Topic Status Badge Renderer
  const renderTopicBadge = (st) => {
    switch (st) {
      case 'APPROVED':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">Đã duyệt</span>;
      case 'REJECTED':
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800">Đã từ chối</span>;
      case 'PENDING':
      default:
        return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">Chờ duyệt</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header Banner */}
      <div className="p-4 sm:p-6 rounded-3xl bg-white border border-slate-200/80 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-5">
          <div className="flex items-center gap-3.5 sm:gap-4">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#123891] text-white flex items-center justify-center shrink-0 shadow-xs">
              <GraduationCap className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                Phân công Khóa luận Tốt nghiệp (KLTN)
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-end md:self-auto">
            {/* Nút Xuất danh sách */}
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 border border-slate-200 text-xs font-bold rounded-xl shadow-2xs transition cursor-pointer shrink-0"
              title="Xuất danh sách sinh viên & đề tài KLTN ra Excel"
              aria-label="Xuất danh sách"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>Xuất file</span>
            </button>
          </div>
        </div>

        {/* Main Tab Switcher */}
        <div className="flex items-center gap-2 mt-5 sm:mt-6 pt-4 sm:pt-5 border-t border-slate-100 overflow-x-auto no-scrollbar scroll-smooth pb-1">
          <button
            type="button"
            onClick={() => setActiveMainTab('PROPOSED_TOPICS')}
            className={`px-3.5 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap ${
              activeMainTab === 'PROPOSED_TOPICS'
                ? 'bg-[#123891] text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>1. Tất cả đề tài</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${activeMainTab === 'PROPOSED_TOPICS' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
              {proposedTopics.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMainTab('PRIVATE_REVIEWER')}
            className={`px-3.5 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap ${
              activeMainTab === 'PRIVATE_REVIEWER'
                ? 'bg-[#123891] text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <UserCheck className="w-4 h-4 shrink-0" />
            <span>2. Phân công phản biện kín</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${activeMainTab === 'PRIVATE_REVIEWER' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
              {privateReviewerEligibleCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMainTab('COUNCIL_REVIEWER')}
            className={`px-3.5 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap ${
              activeMainTab === 'COUNCIL_REVIEWER'
                ? 'bg-[#123891] text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>3. Phân công hội đồng</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${activeMainTab === 'COUNCIL_REVIEWER' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
              {councilEligibleCount}
            </span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: DUYỆT ĐỀ TÀI GIẢNG VIÊN ĐỀ XUẤT */}
      {/* ========================================================================= */}
      {activeMainTab === 'PROPOSED_TOPICS' && (
        <div className="space-y-4">
          {/* Filter & Search Bar - Đồng bộ giao diện 100% với Tab 2 */}
          <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="w-full md:w-96">
              <SearchInput
                value={topicSearch}
                onChange={(val) => setTopicSearch(val)}
                placeholder="Tìm tên đề tài, lĩnh vực, mô tả, GVHD..."
              />
            </div>

            <div className="flex items-center w-full md:w-auto">
              <select
                value={topicFieldFilter}
                onChange={(e) => setTopicFieldFilter(e.target.value)}
                className="w-full md:w-auto px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition cursor-pointer"
              >
                <option value="ALL">Tất cả lĩnh vực</option>
                {availableFields.map((fName) => (
                  <option key={fName} value={fName}>
                    {fName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 2. Hàng dưới: Chế độ xem */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex sm:inline-flex p-1 bg-slate-100 rounded-2xl border border-slate-200/80 text-xs shadow-2xs w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setTopicViewMode('BY_LECTURER')}
                className={`flex-1 sm:flex-none justify-center px-3 sm:px-3.5 py-2 rounded-xl font-bold flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap ${
                  topicViewMode === 'BY_LECTURER'
                    ? 'bg-white text-[#123891] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Theo Giảng viên</span>
              </button>
              <button
                type="button"
                onClick={() => setTopicViewMode('TABLE')}
                className={`flex-1 sm:flex-none justify-center px-3 sm:px-3.5 py-2 rounded-xl font-bold flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap ${
                  topicViewMode === 'TABLE'
                    ? 'bg-white text-[#123891] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-4 h-4 shrink-0" />
                <span>Dạng bảng</span>
              </button>
            </div>

            {/* Quick Actions for Lecturer Mode */}
            {topicViewMode === 'BY_LECTURER' && groupedByLecturer.length > 0 && (
              <div className="flex items-center gap-1.5 bg-white border border-slate-200/80 rounded-2xl p-1 shadow-2xs">
                <button
                  type="button"
                  onClick={expandAllLecturers}
                  className="px-3 py-1.5 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                  title="Mở rộng tất cả danh sách đề tài của giảng viên"
                >
                  Mở tất cả
                </button>
                <span className="text-slate-200">|</span>
                <button
                  type="button"
                  onClick={collapseAllLecturers}
                  className="px-3 py-1.5 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                  title="Thu gọn tất cả danh sách đề tài của giảng viên"
                >
                  Thu gọn
                </button>
              </div>
            )}
          </div>

          {/* ================= VIEW MODE 1: GOM NHÓM THEO GIẢNG VIÊN ================= */}
          {topicViewMode === 'BY_LECTURER' ? (
            <div className="space-y-4">
              {loadingProposedTopics ? (
                <div className="p-6 bg-white rounded-3xl border border-slate-200/80 shadow-2xs">
                  <LoadingSkeleton rows={4} cols={5} />
                </div>
              ) : groupedByLecturer.length === 0 ? (
                <div className="p-8 bg-white rounded-3xl border border-slate-200/80 shadow-2xs">
                  <EmptyState
                    title="Không có đề tài nào được đề xuất"
                    description="Khi Giảng viên tạo đề xuất danh sách đề tài KLTN, danh sách sẽ hiển thị tại đây để TBM xem xét và phê duyệt."
                  />
                </div>
              ) : (
                groupedByLecturer.map((group) => {
                  const isExpanded = expandedLecturers.has(group.id);
                  const pendingCount = group.topics.filter((t) => t.status === 'PENDING').length;
                  const approvedCount = group.topics.filter((t) => t.status === 'APPROVED').length;
                  const rejectedCount = group.topics.filter((t) => t.status === 'REJECTED').length;

                  return (
                    <div
                      key={group.id}
                      className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden transition"
                    >
                      {/* Lecturer Card Header (Clickable Accordion) */}
                      <div
                        onClick={() => toggleLecturerExpand(group.id)}
                        className="p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 bg-gradient-to-r from-slate-50/90 to-blue-50/30 border-b border-slate-100 hover:bg-slate-100/60 transition cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#0d2a75] to-[#123891] text-white flex items-center justify-center font-bold text-base shadow-sm shrink-0">
                            {group.fullName.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-bold text-slate-900 text-sm md:text-base leading-snug">
                                {formatLecturerDisplay(group.academicTitle, group.fullName)}
                              </h3>
                              
                            </div>
                            <div className="flex items-center gap-3 text-xs text-slate-500 mt-1 flex-wrap">
                              {group.email && <span>Email: {group.email}</span>}
                              {group.phone && <span>• SĐT: {group.phone}</span>}
                            </div>
                          </div>
                        </div>

                        {/* Summary Badges & Batch Action */}
                        <div
                          className="flex items-center gap-2.5 flex-wrap self-end lg:self-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="px-2.5 py-1 bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs rounded-xl">
                            Tổng: {group.topics.length} đề tài
                          </span>

                          {pendingCount > 0 && (
                            <span className="px-2.5 py-1 bg-amber-50 border border-amber-300 text-amber-800 font-extrabold text-xs rounded-xl flex items-center gap-1 animate-pulse">
                              <Clock className="w-3.5 h-3.5 text-amber-600" />
                              {pendingCount} chờ duyệt
                            </span>
                          )}

                          {approvedCount > 0 && (
                            <span className="px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-xs rounded-xl flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              {approvedCount} đã duyệt
                            </span>
                          )}

                          {rejectedCount > 0 && (
                            <span className="px-2.5 py-1 bg-rose-50 border border-rose-200 text-rose-700 font-bold text-xs rounded-xl">
                              {rejectedCount} từ chối
                            </span>
                          )}

                          {/* Batch Approve All Topics of this Lecturer */}
                          {pendingCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleBatchApproveLecturerTopics(group)}
                              disabled={actionLoading}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-emerald-600/30 transition cursor-pointer"
                              title="Duyệt tất cả đề tài đang chờ của giảng viên này"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                              <span>Duyệt tất cả ({pendingCount})</span>
                            </button>
                          )}

                          {/* Toggle Icon */}
                          <button
                            type="button"
                            onClick={() => toggleLecturerExpand(group.id)}
                            className="p-1.5 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-[#123891] hover:bg-blue-50 transition cursor-pointer"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180 text-[#123891]' : ''
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {/* Lecturer Topics Table (Visible when expanded) */}
                      {isExpanded && (
                        <div className="overflow-x-auto border-t border-slate-100">
                          <table className="w-full min-w-[950px] text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                                <th className="py-3.5 px-4 text-center w-12 shrink-0">STT</th>
                                <th className="py-3.5 px-4 min-w-[240px]">Tên đề tài KLTN</th>
                                <th className="py-3.5 px-4 min-w-[140px]">Lĩnh vực</th>
                                <th className="py-3.5 px-4 min-w-[200px]">Mô tả / Yêu cầu</th>
                                <th className="py-3.5 px-4 min-w-[230px]">Nhóm SV đăng ký nhận</th>
                                <th className="py-3.5 px-4 whitespace-nowrap">Trạng thái</th>
                                <th className="py-3.5 px-4 text-right whitespace-nowrap w-16"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {group.topics.map((topic, idx) => {
                                const isPending = topic.status === 'PENDING';
                                const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                                const maxCount = topic.maxGroups || 1;

                                return (
                                  <tr key={topic._id} className="odd:bg-white even:bg-slate-50/40 hover:bg-blue-50/30 transition-colors">
                                    <td className="align-top py-3.5 px-4 text-center font-medium text-slate-400 font-mono">
                                      {idx + 1}
                                    </td>

                                    <td className="align-top py-3.5 px-4 min-w-[240px]">
                                      <div
                                        onClick={() => handleOpenTopicDetail(topic)}
                                        className="font-bold text-slate-900 leading-snug hover:text-[#123891] cursor-pointer transition text-xs"
                                      >
                                        {formatTopicTitle(topic.title)}
                                      </div>
                                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                        Ngày gửi: {formatDate(topic.createdAt)}
                                      </div>

                                      {/* Pending Edit Request Tag & Action */}
                                      {topic.editRequest?.status === 'PENDING' && (
                                        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                            <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                                            Có yêu cầu chỉnh sửa
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => handleOpenEditRequestModal(topic)}
                                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#123891] hover:text-[#0d2a75] hover:underline cursor-pointer transition"
                                          >
                                            Xem yêu cầu
                                          </button>
                                        </div>
                                      )}

                                      {/* Pending Delete Request Box */}
                                      {topic.deleteRequest?.status === 'PENDING' && (
                                        <div className="mt-2 p-2.5 bg-rose-50 border border-rose-300 rounded-2xl text-xs space-y-1.5 shadow-2xs">
                                          <div className="font-bold text-rose-900 flex items-center gap-1 text-[11px]">
                                            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                            <span>Giảng viên yêu cầu xóa đề tài này:</span>
                                          </div>
                                          <div className="text-slate-700 bg-white p-2 rounded-xl border border-rose-200 text-[11px]">
                                            Lý do: {topic.deleteRequest?.reason || 'GV yêu cầu xóa đề tài'}
                                          </div>
                                          <div className="flex items-center gap-1.5 pt-0.5">
                                            {checkHasRegisteredStudents(topic) ? (
                                              <button
                                                type="button"
                                                disabled={true}
                                                title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                                className="px-2.5 py-1 bg-slate-200 text-slate-400 border border-slate-300 rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-not-allowed opacity-60"
                                              >
                                                <Lock className="w-3 h-3 text-slate-400" />
                                                <Trash2 className="w-3 h-3 text-slate-400" />
                                                <span>Không thể xóa (Đã có SV)</span>
                                              </button>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => handleOpenApproveDeleteTopic(topic)}
                                                disabled={actionLoading}
                                                className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 transition shadow-xs cursor-pointer"
                                              >
                                                <Trash2 className="w-3 h-3" />
                                                <span>Duyệt xóa</span>
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => handleOpenRejectDeleteTopic(topic)}
                                              disabled={actionLoading}
                                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                                            >
                                              <X className="w-3 h-3" />
                                              <span>Từ chối</span>
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </td>

                                    <td className="align-top py-3.5 px-4 min-w-[140px]">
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

                                    <td className="align-top py-3.5 px-4">
                                      <p className="text-slate-600 line-clamp-2 text-xs">
                                        {topic.description || <span className="text-slate-400 italic">Không có mô tả</span>}
                                      </p>
                                      {topic.rejectionReason && (
                                        <div className="mt-1 text-[11px] text-rose-600 bg-rose-50 p-1.5 rounded-lg border border-rose-200">
                                          <strong>Lý do từ chối:</strong> {topic.rejectionReason}
                                        </div>
                                      )}
                                    </td>

                                    {/* Nhóm sinh viên đã nhận đề tài */}
                                    <td className="align-top py-3.5 px-4">
                                      {topic.registeredGroups?.length > 0 ? (
                                        <div className="space-y-1.5">
                                          {topic.registeredGroups.map((g) => (
                                            <div
                                              key={g._id}
                                              className="p-2 bg-slate-50 border border-slate-200 rounded-xl space-y-0.5"
                                            >
                                              <div className="flex items-center justify-between text-[11px]">
                                                <span className="font-bold text-[#102d7d]">
                                                  Nhóm {g.groupOrder}:
                                                </span>
                                                <span className="text-[10px] text-slate-400 font-mono">
                                                  {formatDate(g.registeredAt)}
                                                </span>
                                              </div>
                                              <div className="text-xs font-medium text-slate-800">
                                                <strong>SV1:</strong> {g.studentId?.userId?.fullName || g.studentCode} ({g.studentCode})
                                              </div>
                                              {g.secondStudentId && (
                                                <div className="text-xs font-medium text-slate-700">
                                                  <strong>SV2:</strong> {g.secondStudentId?.userId?.fullName || g.secondStudentCode} ({g.secondStudentCode})
                                                </div>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="text-slate-400 italic text-xs">Chưa có nhóm ĐK</span>
                                      )}
                                    </td>

                                    <td className="align-top py-3.5 px-4 whitespace-nowrap">
                                      {renderTopicBadge(topic.status)}
                                    </td>

                                    <td className="align-top py-3.5 px-4 whitespace-nowrap text-right">
                                      <div className="flex items-center justify-end gap-1.5">
                                        {isPending && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => handleApproveTopic(topic)}
                                              disabled={actionLoading}
                                              className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                              title="Phê duyệt đề tài"
                                              aria-label="Phê duyệt đề tài"
                                            >
                                              <Check className="w-4 h-4" />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() => {
                                                setTargetTopic(topic);
                                                setTopicRejectReason('');
                                                setRejectTopicModalOpen(true);
                                              }}
                                              disabled={actionLoading}
                                              className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                              title="Từ chối đề tài"
                                              aria-label="Từ chối đề tài"
                                            >
                                              <X className="w-4 h-4" />
                                            </button>
                                          </>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => handleOpenEditTopic(topic)}
                                          className="p-1.5 text-[#123891] hover:text-[#0d2a75] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                                          title="Đổi tên / Chỉnh sửa đề tài"
                                          aria-label="Đổi tên đề tài"
                                        >
                                          <Edit3 className="w-4 h-4" />
                                        </button>

                                        {checkHasRegisteredStudents(topic) ? (
                                          <span
                                            className="inline-flex items-center gap-1 p-1.5 text-slate-400 bg-slate-100 rounded-lg border border-slate-200 cursor-not-allowed opacity-60"
                                            title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                          >
                                            <Lock className="w-3.5 h-3.5 text-slate-400" />
                                            <Trash2 className="w-4 h-4 text-slate-400" />
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => handleOpenDeleteTopic(topic)}
                                            disabled={actionLoading}
                                            className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer disabled:opacity-50"
                                            title="Xóa đề tài"
                                            aria-label="Xóa đề tài"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSelectedTopic(topic);
                                            setTopicDetailModalOpen(true);
                                          }}
                                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                                          title="Xem chi tiết đề tài"
                                        >
                                          <Eye className="w-4 h-4" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* ================= VIEW MODE 2: DẠNG BẢNG PHẲNG TOÀN BỘ ĐỀ TÀI ================= */
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
              {loadingProposedTopics ? (
                <div className="p-6">
                  <LoadingSkeleton rows={5} cols={6} />
                </div>
              ) : proposedTopics.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    title="Không có đề tài nào được đề xuất"
                    description="Khi Giảng viên tạo đề xuất danh sách đề tài KLTN, danh sách sẽ hiển thị tại đây để TBM xem xét và phê duyệt."
                  />
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[1120px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                        <th className="py-3.5 px-3.5 text-center w-12 shrink-0">STT</th>
                        <th className="py-3.5 px-4 min-w-[260px] max-w-sm">Tên đề tài KLTN</th>
                        <th className="py-3.5 px-3 min-w-[130px] max-w-[170px]">Lĩnh vực</th>
                        <th className="py-3.5 px-3 min-w-[150px] max-w-[180px]">Giảng viên hướng dẫn</th>
                        <th className="py-3.5 px-4 min-w-[220px] max-w-xs">Mô tả / Yêu cầu</th>
                        <th className="py-3.5 px-3 min-w-[180px] max-w-[230px]">Nhóm SV đăng ký</th>
                        <th className="py-3.5 px-3 min-w-[110px] whitespace-nowrap">Trạng thái</th>
                        <th className="py-3.5 px-3 w-16 text-right whitespace-nowrap"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sortedProposedTopics.map((topic, idx) => {
                        const isPending = topic.status === 'PENDING';
                        const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                        const maxCount = topic.maxGroups || 1;

                        return (
                          <tr key={topic._id} className="odd:bg-white even:bg-slate-50/40 hover:bg-blue-50/30 transition-colors">
                            <td className="align-top py-3.5 px-3.5 text-center font-medium text-slate-400 font-mono">
                              {idx + 1}
                            </td>

                            <td className="align-top py-3.5 px-4 min-w-[260px] max-w-sm">
                              <div
                                onClick={() => handleOpenTopicDetail(topic)}
                                className="font-bold text-slate-900 leading-snug hover:text-[#123891] cursor-pointer transition text-xs"
                              >
                                {formatTopicTitle(topic.title)}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                Ngày gửi: {formatDate(topic.createdAt)}
                              </div>

                              {/* Pending Edit Request Tag & Action */}
                              {topic.editRequest?.status === 'PENDING' && (
                                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                    <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                                    Có yêu cầu chỉnh sửa
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditRequestModal(topic)}
                                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#123891] hover:text-[#0d2a75] hover:underline cursor-pointer transition"
                                  >
                                    Xem yêu cầu
                                  </button>
                                </div>
                              )}

                              {/* Pending Delete Request Box */}
                              {topic.deleteRequest?.status === 'PENDING' && (
                                <div className="mt-2 p-2.5 bg-rose-50 border border-rose-300 rounded-2xl text-xs space-y-1.5 shadow-2xs">
                                  <div className="font-bold text-rose-900 flex items-center gap-1 text-[11px]">
                                    <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                                    <span>Giảng viên yêu cầu xóa đề tài này:</span>
                                  </div>
                                  <div className="text-slate-700 bg-white p-2 rounded-xl border border-rose-200 text-[11px]">
                                    Lý do: {topic.deleteRequest?.reason || 'GV yêu cầu xóa đề tài'}
                                  </div>
                                  <div className="flex items-center gap-1.5 pt-0.5">
                                    {checkHasRegisteredStudents(topic) ? (
                                      <button
                                        type="button"
                                        disabled={true}
                                        title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                        className="px-2.5 py-1 bg-slate-200 text-slate-400 border border-slate-300 rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-not-allowed opacity-60"
                                      >
                                        <Lock className="w-3 h-3 text-slate-400" />
                                        <Trash2 className="w-3 h-3 text-slate-400" />
                                        <span>Không thể xóa (Đã có SV)</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenApproveDeleteTopic(topic)}
                                        disabled={actionLoading}
                                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 transition shadow-xs cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        <span>Duyệt xóa</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRejectDeleteTopic(topic)}
                                      disabled={actionLoading}
                                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                      <span>Từ chối</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="align-top py-3.5 px-3 min-w-[130px] max-w-[170px]">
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

                            <td className="align-top py-3.5 px-3 min-w-[150px] max-w-[180px]">
                              <div className="font-semibold text-slate-900">
                                {formatLecturerDisplay(topic.supervisorId?.academicTitle, topic.supervisorId?.userId?.fullName)}
                              </div>
                            </td>

                            <td className="align-top py-3.5 px-4 min-w-[220px] max-w-xs">
                              <p className="text-slate-600 line-clamp-2 text-xs">
                                {topic.description || <span className="text-slate-400 italic">Không có mô tả</span>}
                              </p>
                              {topic.rejectionReason && (
                                <div className="mt-1 text-[11px] text-rose-600 bg-rose-50 p-1.5 rounded-lg border border-rose-200">
                                  <strong>Lý do từ chối:</strong> {topic.rejectionReason}
                                </div>
                              )}
                            </td>

                            <td className="align-top py-3.5 px-3 min-w-[180px] max-w-[230px]">
                              {topic.registeredGroups?.length > 0 ? (
                                <div className="space-y-1.5">
                                  {topic.registeredGroups.map((g) => (
                                    <div key={g._id} className="text-[11px] text-slate-700 space-y-0.5">
                                      <div>
                                        <span className="font-semibold text-slate-600">SV1:</span>{' '}
                                        {g.studentId?.userId?.fullName || g.studentCode}
                                        {g.studentCode ? ` (${g.studentCode})` : ''}
                                      </div>
                                      {g.secondStudentId && (
                                        <div>
                                          <span className="font-semibold text-slate-600">SV2:</span>{' '}
                                          {g.secondStudentId?.userId?.fullName || g.secondStudentCode}
                                          {g.secondStudentCode ? ` (${g.secondStudentCode})` : ''}
                                        </div>
                                      )}
                                      <span className="text-[10px] text-slate-400 block font-mono">
                                        Ngày nhận: {formatDate(g.registeredAt)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400 italic text-xs">Chưa có nhóm</span>
                              )}
                            </td>

                            <td className="align-top py-3.5 px-3 min-w-[110px] whitespace-nowrap">
                              {renderTopicBadge(topic.status)}
                            </td>

                            <td className="align-top py-3.5 px-3 w-16 whitespace-nowrap text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {isPending && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleApproveTopic(topic)}
                                      disabled={actionLoading}
                                      className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                      title="Phê duyệt đề tài"
                                      aria-label="Phê duyệt đề tài"
                                    >
                                      <Check className="w-4 h-4" />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTargetTopic(topic);
                                        setTopicRejectReason('');
                                        setRejectTopicModalOpen(true);
                                      }}
                                      disabled={actionLoading}
                                      className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                      title="Từ chối đề tài"
                                      aria-label="Từ chối đề tài"
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  </>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleOpenEditTopic(topic)}
                                  className="p-1.5 text-[#123891] hover:text-[#0d2a75] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                                  title="Đổi tên / Chỉnh sửa đề tài"
                                  aria-label="Đổi tên đề tài"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>

                                {checkHasRegisteredStudents(topic) ? (
                                  <span
                                    className="inline-flex items-center gap-1 p-1.5 text-slate-400 bg-slate-100 rounded-lg border border-slate-200 cursor-not-allowed opacity-60"
                                    title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                  >
                                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                                    <Trash2 className="w-4 h-4 text-slate-400" />
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDeleteTopic(topic)}
                                    disabled={actionLoading}
                                    className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer disabled:opacity-50"
                                    title="Xóa đề tài"
                                    aria-label="Xóa đề tài"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedTopic(topic);
                                    setTopicDetailModalOpen(true);
                                  }}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                                  title="Xem chi tiết"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>

                  {/* Mobile Card List */}
                  <div className="md:hidden divide-y divide-slate-100">
                    {sortedProposedTopics.map((topic, idx) => {
                      const isPending = topic.status === 'PENDING';
                      const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                      const maxCount = topic.maxGroups || 1;

                      return (
                        <div
                          key={topic._id}
                          className="p-4 space-y-3 bg-white hover:bg-slate-50/60 transition"
                        >
                          {/* Header: STT + Title */}
                          <div className="flex items-start gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] font-mono font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                              {idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div
                                onClick={() => handleOpenTopicDetail(topic)}
                                className="font-bold text-slate-900 leading-snug hover:text-[#123891] cursor-pointer transition text-sm line-clamp-2"
                              >
                                {formatTopicTitle(topic.title)}
                              </div>
                              <div className="text-[10.5px] text-slate-400 font-mono mt-0.5">
                                Ngày gửi: {formatDate(topic.createdAt)}
                              </div>
                            </div>
                          </div>

                          {/* Status and Field Tags */}
                          <div className="flex flex-wrap items-center gap-1.5 pl-8.5">
                            {renderTopicBadge(topic.status)}

                            {Array.isArray(topic.fields) && topic.fields.map((f, fIdx) => (
                              <span
                                key={fIdx}
                                className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                              >
                                {f}
                              </span>
                            ))}
                          </div>

                          {/* Supervisor (GVHD) */}
                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs ml-8.5 space-y-1">
                            <div className="text-[10px] text-slate-400 uppercase font-bold">Giảng viên hướng dẫn</div>
                            <div className="font-semibold text-slate-900">
                              {formatLecturerDisplay(topic.supervisorId?.academicTitle, topic.supervisorId?.userId?.fullName)}
                            </div>
                          </div>

                          {/* Description / Rejection reason */}
                          {topic.description && (
                            <div className="text-xs text-slate-600 line-clamp-2 pl-8.5">
                              {topic.description}
                            </div>
                          )}

                          {topic.rejectionReason && (
                            <div className="text-[11px] text-rose-600 bg-rose-50 p-2 rounded-xl border border-rose-200 ml-8.5">
                              <strong>Lý do từ chối:</strong> {topic.rejectionReason}
                            </div>
                          )}

                          {/* Pending Edit Request Tag & Action */}
                          {topic.editRequest?.status === 'PENDING' && (
                            <div className="ml-8.5 flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                                Có yêu cầu chỉnh sửa
                              </span>
                              <button
                                type="button"
                                onClick={() => handleOpenEditRequestModal(topic)}
                                className="text-[11px] font-bold text-[#123891] hover:underline cursor-pointer"
                              >
                                Xem yêu cầu
                              </button>
                            </div>
                          )}

                          {/* Pending Delete Request Box */}
                          {topic.deleteRequest?.status === 'PENDING' && (
                            <div className="ml-8.5 p-2.5 bg-rose-50 border border-rose-300 rounded-2xl text-xs space-y-1.5 shadow-2xs">
                              <div className="font-bold text-rose-900 flex items-center gap-1 text-[11px]">
                                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span>Giảng viên yêu cầu xóa đề tài này:</span>
                              </div>
                              <div className="text-slate-700 bg-white p-2 rounded-xl border border-rose-200 text-[11px]">
                                Lý do: {topic.deleteRequest?.reason || 'GV yêu cầu xóa đề tài'}
                              </div>
                              <div className="flex items-center gap-1.5 pt-0.5">
                                {checkHasRegisteredStudents(topic) ? (
                                  <button
                                    type="button"
                                    disabled={true}
                                    title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                    className="px-2.5 py-1 bg-slate-200 text-slate-400 border border-slate-300 rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-not-allowed opacity-60"
                                  >
                                    <Lock className="w-3 h-3 text-slate-400" />
                                    <Trash2 className="w-3 h-3 text-slate-400" />
                                    <span>Không thể xóa (Đã có SV)</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenApproveDeleteTopic(topic)}
                                    disabled={actionLoading}
                                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 transition shadow-xs cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Duyệt xóa</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenRejectDeleteTopic(topic)}
                                  disabled={actionLoading}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                  <span>Từ chối</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Registered Groups (if any) */}
                          {topic.registeredGroups?.length > 0 && (
                            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs ml-8.5 space-y-1">
                              <div className="text-[10px] text-slate-400 uppercase font-bold">Nhóm SV đăng ký:</div>
                              {topic.registeredGroups.map((g) => (
                                <div key={g._id} className="text-[11px] text-slate-700 space-y-0.5">
                                  <div>
                                    <span className="font-semibold text-slate-600">SV1:</span>{' '}
                                    {g.studentId?.userId?.fullName || g.studentCode}
                                    {g.studentCode ? ` (${g.studentCode})` : ''}
                                  </div>
                                  {g.secondStudentId && (
                                    <div>
                                      <span className="font-semibold text-slate-600">SV2:</span>{' '}
                                      {g.secondStudentId?.userId?.fullName || g.secondStudentCode}
                                      {g.secondStudentCode ? ` (${g.secondStudentCode})` : ''}
                                    </div>
                                  )}
                                  <span className="text-[10px] text-slate-400 block font-mono">
                                    Ngày nhận: {formatDate(g.registeredAt)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Action buttons */}
                          <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100 pl-8.5">
                            {isPending && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApproveTopic(topic)}
                                  disabled={actionLoading}
                                  className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                  title="Phê duyệt đề tài"
                                  aria-label="Phê duyệt đề tài"
                                >
                                  <Check className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setTargetTopic(topic);
                                    setTopicRejectReason('');
                                    setRejectTopicModalOpen(true);
                                  }}
                                  disabled={actionLoading}
                                  className="p-1.5 text-rose-600 hover:text-rose-700 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                                  title="Từ chối đề tài"
                                  aria-label="Từ chối đề tài"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => handleOpenEditTopic(topic)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-[#123891] hover:text-[#0d2a75] bg-blue-50 hover:bg-blue-100 rounded-xl text-xs font-semibold transition cursor-pointer"
                              title="Đổi tên / Chỉnh sửa đề tài"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa tên</span>
                            </button>

                            {checkHasRegisteredStudents(topic) ? (
                              <button
                                type="button"
                                disabled={true}
                                title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-slate-400 bg-slate-100 border border-slate-200 rounded-xl text-xs font-semibold cursor-not-allowed opacity-60"
                              >
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                                <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                                <span>Xóa</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenDeleteTopic(topic)}
                                disabled={actionLoading}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                                title="Xóa đề tài"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Xóa</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTopic(topic);
                                setTopicDetailModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold transition cursor-pointer"
                              title="Xem chi tiết"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>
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
      )}

      {/* ========================================================================= */}
      {/* TAB 2 & 3: PHÂN CÔNG PHẢN BIỆN KÍN & PHÂN CÔNG HỘI ĐỒNG */}
      {/* ========================================================================= */}
      {(activeMainTab === 'PRIVATE_REVIEWER' || activeMainTab === 'COUNCIL_REVIEWER') && (
        <div className="space-y-6">
          {/* Bảng Phòng Hội Đồng (Dành riêng cho Tab 3: Phân công hội đồng) */}
          {activeMainTab === 'COUNCIL_REVIEWER' && (
            <CouncilManagementSection
                theses={theses.filter(hasBothReviewerScores)}
                thesisCouncilMap={thesisCouncilMap}
                thesisReportFormatMap={thesisReportFormatMap}
                onBatchAssignCouncil={handleBatchAssignCouncil}
                onRefreshTheses={fetchTheses}
              />
          )}



          {/* Filter & Search Bar */}
          <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="w-full md:w-96">
              <SearchInput
                value={search}
                onChange={(val) => {
                  setSearch(val);
                  setPage(1);
                }}
                placeholder="Tìm MSSV SV1, SV2, Tên SV, Tên đề tài, GVHD..."
              />
            </div>

            <div className="flex items-center w-full md:w-auto">
              {activeMainTab === 'COUNCIL_REVIEWER' ? (
                <select
                  value={councilFilter}
                  onChange={(e) => {
                    setCouncilFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full md:w-auto px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition cursor-pointer"
                >
                  <option value="ALL">Tất cả đề tài</option>
                  <option value="ASSIGNED">Đã phân công</option>
                  <option value="UNASSIGNED">Chưa phân công</option>
                  <option value="POSTER">Báo cáo Poster</option>
                  <option value="ORAL">Báo cáo Oral</option>
                </select>
              ) : (
                <select
                  value={isPrivateReviewerAllTerms ? 'ALL' : headerTermId}
                  disabled={termLoading || !Array.isArray(terms) || terms.length === 0}
                  onChange={(e) => {
                    const nextTermId = e.target.value;
                    if (nextTermId === 'ALL') {
                      setPrivateReviewerAllForHeaderTermId(headerTermId);
                    } else if (nextTermId) {
                      setPrivateReviewerAllForHeaderTermId(null);
                      if (nextTermId !== headerTermId) {
                        setCurrentTerm(nextTermId);
                      }
                    }
                  }}
                  aria-label="Chọn học kỳ"
                  className="w-full md:w-auto min-w-[230px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition cursor-pointer disabled:opacity-60"
                >
                  {termLoading ? (
                    <option value="">Đang tải học kỳ...</option>
                  ) : (
                    <>
                      {!headerTermId && !isPrivateReviewerAllTerms && (
                        <option value="" disabled>
                          Chưa có học kỳ ACTIVE — Chọn học kỳ
                        </option>
                      )}
                      <option value="ALL">Tất cả học kỳ</option>
                      {Array.isArray(terms) &&
                        terms.map((t) => (
                          <option key={t._id} value={t._id}>
                            {t.name} ({t.academicYear}) •{' '}
                            {t.status === 'ACTIVE'
                              ? 'Đang diễn ra'
                              : t.status === 'CLOSED'
                                ? 'Đã đóng'
                                : 'Sắp diễn ra'}
                          </option>
                        ))}
                    </>
                  )}
                </select>
              )}
            </div>
          </div>

          {/* ======================================================== */}
          {/* TAB 2: HAI BẢNG RIÊNG BIỆT CHO PHẢN BIỆN KÍN             */}
          {/* ======================================================== */}
          {activeMainTab === 'PRIVATE_REVIEWER' ? (
            loading ? (
              <div className="p-6 bg-white rounded-3xl border border-slate-200/80 shadow-2xs">
                <LoadingSkeleton rows={5} cols={6} />
              </div>
            ) : displayedTheses.length === 0 ? (
              <div className="p-8 bg-white rounded-3xl border border-slate-200/80 shadow-2xs">
                <EmptyState
                  title="Chưa có đề tài nào có điểm GVHD để phân công phản biện kín"
                  description="Chỉ các đề tài đã được Giảng viên hướng dẫn (GVHD) chấm điểm đạt yêu cầu mới xuất hiện tại đây để phân công phản biện kín."
                />
              </div>
            ) : (
              <div className="space-y-6">
                <div role="status" className="sr-only">
                  {sortAnnouncement}
                </div>

                {/* ---------------------------------------------------- */}
                {/* BẢNG 1: ĐỀ TÀI CHƯA PHÂN CÔNG PHẢN BIỆN              */}
                {/* ---------------------------------------------------- */}
                <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/60">
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-base font-bold text-slate-900">
                        Đề tài chưa phân công phản biện
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700 font-mono">
                        {unassignedReviewerTheses.length} đề tài
                      </span>
                    </div>

                    {/* Nhóm nút Tự động phân công & Bỏ phân công tất cả */}
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Nút Tự động phân công theo lĩnh vực */}
                      <button
                        type="button"
                        disabled={
                          isPrivateReviewerAllTerms ||
                          isReadOnly ||
                          autoAssigningReviewers ||
                          unassigningAllReviewers ||
                          unassignedReviewerTheses.length === 0
                        }
                        onClick={handleAutoAssignReviewers}
                        className="inline-flex items-center justify-center px-4 py-2.5 bg-[#123891] hover:bg-[#102d7d] border border-transparent disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl shadow-xs hover:shadow transition cursor-pointer shrink-0"
                        title={
                          isPrivateReviewerAllTerms
                            ? 'Vui lòng chọn một học kỳ cụ thể đang hoạt động để tự động phân công phản biện'
                            : isReadOnly
                              ? 'Học kỳ đã đóng — chỉ được xem, không thể phân công phản biện'
                              : 'Tự động ghép cặp đối ứng giảng viên cùng lĩnh vực (tối đa 5 GVPB 1 & 5 GVPB 2 mỗi GV, không trùng GVHD)'
                        }
                      >
                        <span>{autoAssigningReviewers ? 'Đang phân công...' : 'Tự động phân công theo lĩnh vực'}</span>
                      </button>

                      {/* Nút Bỏ phân công tất cả */}
                      <button
                        type="button"
                        disabled={
                          isPrivateReviewerAllTerms ||
                          isReadOnly ||
                          unassigningAllReviewers ||
                          autoAssigningReviewers ||
                          unassignableReviewerThesesCount === 0
                        }
                        onClick={() => setUnassignAllConfirmOpen(true)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 disabled:opacity-50 disabled:cursor-not-allowed font-bold text-xs rounded-xl shadow-2xs transition cursor-pointer shrink-0"
                        title={
                          isPrivateReviewerAllTerms
                            ? 'Vui lòng chọn một học kỳ cụ thể đang hoạt động để bỏ phân công phản biện'
                            : isReadOnly
                              ? 'Học kỳ đã đóng — chỉ được xem, không thể bỏ phân công phản biện'
                              : unassignableReviewerThesesCount === 0
                                ? lockedGradedReviewerThesesCount > 0
                                  ? 'Tất cả đề tài đã phân công đều đã có điểm phản biện nên được khóa giữ nguyên'
                                  : 'Hiện không có đề tài nào để bỏ phân công phản biện'
                                : 'Bỏ phân công phản biện cho các đề tài chưa có điểm phản biện trong học kỳ'
                        }
                      >
                        <UserX className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          {unassigningAllReviewers ? 'Đang bỏ phân công...' : 'Bỏ phân công tất cả'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {unassignedReviewerTheses.length === 0 ? (
                    <div className="p-8">
                      <EmptyState
                        title="Hiện không còn đề tài nào chưa phân công."
                        description=""
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[950px] text-left border-collapse text-xs">
                        {renderPrivateReviewerTableHeader(
                          unassignedReviewerSort,
                          handleToggleUnassignedSort
                        )}
                        <tbody className="divide-y divide-slate-100">
                          {sortedUnassignedReviewerTheses.map((item, idx) =>
                            renderPrivateReviewerRow(item, idx)
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* ---------------------------------------------------- */}
                {/* BẢNG 2: ĐỀ TÀI ĐÃ PHÂN CÔNG PHẢN BIỆN                */}
                {/* ---------------------------------------------------- */}
                <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/60">
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-base font-bold text-slate-900">
                        Đề tài đã phân công phản biện
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700 font-mono">
                        {assignedReviewerTheses.length} đề tài
                      </span>
                    </div>
                  </div>

                  {assignedReviewerTheses.length === 0 ? (
                    <div className="p-8">
                      <EmptyState
                        title="Chưa có đề tài nào hoàn tất phân công phản biện"
                        description="Khi các đề tài đã được phân công đủ giảng viên phản biện (1 GV hoặc 2 GV), chúng sẽ tự động hiển thị tại đây."
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[950px] text-left border-collapse text-xs">
                        {renderPrivateReviewerTableHeader(
                          assignedReviewerSort,
                          handleToggleAssignedSort
                        )}
                        <tbody className="divide-y divide-slate-100">
                          {sortedAssignedReviewerTheses.map((item, idx) =>
                            renderPrivateReviewerRow(item, idx)
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )
          ) : (
            /* ======================================================== */
            /* TAB 3: BẢNG DÀNH RIÊNG CHO PHẢN BIỆN HỘI ĐỒNG             */
            /* ======================================================== */
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
              {loading ? (
                <div className="p-6">
                  <LoadingSkeleton rows={5} cols={6} />
                </div>
              ) : displayedTheses.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    title="Chưa có đề tài nào đủ điều kiện phản biện hội đồng"
                    description="Chỉ các đề tài đã có đầy đủ điểm của Giảng viên Phản biện mới xuất hiện tại đây."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1050px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                        <th className="py-3.5 px-4 text-center w-12">STT</th>
                        <th className="py-3.5 px-4 min-w-[200px]">Tên đề tài KLTN</th>
                        <th className="py-3.5 px-4 min-w-[180px]">Sinh viên</th>
                        <th className="py-3.5 px-4 min-w-[160px]">GV Hướng Dẫn</th>
                        <th className="py-3.5 px-4 text-center min-w-[120px] whitespace-nowrap">Điểm HD + PB</th>
                        <th className="py-3.5 px-4 text-center min-w-[130px] whitespace-nowrap">Hình thức báo cáo</th>
                        <th className="py-3.5 px-4 min-w-[160px]">Phòng hội đồng</th>
                        <th className="py-3.5 px-4 text-center min-w-[110px] whitespace-nowrap">Điểm Hội đồng</th>
                        <th className="py-3.5 px-4 text-right whitespace-nowrap"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedTheses.map((item, idx) => {
                        const councilsList = getCouncilsList();
                        const rawAssignedId = thesisCouncilMap[item._id] || (item.councilId?._id ? item.councilId._id : item.councilId);
                        const assignedCouncilId = typeof rawAssignedId === 'object' && rawAssignedId !== null ? String(rawAssignedId._id || rawAssignedId.id || '') : String(rawAssignedId || '');
                        const assignedCouncil = councilsList.find((c) => (c.id && String(c.id) === assignedCouncilId) || (c._id && String(c._id) === assignedCouncilId));

                        const scoreHDPB = calculateScoreHDPB(item);
                        const councilFinalScore = calculateCouncilScore(item, assignedCouncil);
                        const isAssignedCouncilExpired = assignedCouncil
                          ? assignedCouncil.status === 'COMPLETED' ||
                            assignedCouncil.status === 'ARCHIVED' ||
                            isCouncilReportTimeExpired(assignedCouncil)
                          : false;

                        return (
                          <tr
                            key={item._id}
                            className={`transition ${isAssignedCouncilExpired ? 'bg-slate-50/40 hover:bg-slate-50/70' : 'hover:bg-slate-50/80'}`}
                          >
                            {/* 1. STT */}
                            <td className="py-3.5 px-4 text-center font-medium text-xs text-slate-500">
                              {idx + 1}
                            </td>

                            {/* 2. Tên đề tài KLTN */}
                            <td className="py-3.5 px-4 min-w-[200px] max-w-sm" title={item.thesisTitle}>
                              <div
                                onClick={() => {
                                  setSelectedThesis(item);
                                  setDetailModalOpen(true);
                                }}
                                className="font-bold text-slate-900 line-clamp-2 leading-snug hover:text-[#123891] cursor-pointer transition"
                              >
                                {item.thesisTitle}
                              </div>
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded font-mono mt-1">
                                {item.studentCount === 2 ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                              </span>
                            </td>

                            {/* 3. Sinh viên */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
                                  <strong className="text-slate-900">{item.studentId?.userId?.fullName}</strong>
                                  <span className="text-[10px] font-mono text-slate-500">({item.studentId?.studentCode})</span>
                                </div>

                                {item.studentCount === 2 && item.secondStudentId && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
                                    <strong className="text-slate-900">{item.secondStudentId?.userId?.fullName}</strong>
                                    <span className="text-[10px] font-mono text-slate-500">({item.secondStudentId?.studentCode})</span>
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* 4. GV Hướng Dẫn */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-slate-900">
                                {item.supervisorId?.academicTitle ? `${item.supervisorId.academicTitle} ` : ''}
                                {item.supervisorId?.userId?.fullName}
                              </div>
                            </td>

                            {/* 5. Điểm HD + PB */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-center">
                              {scoreHDPB ? (
                                <div className="inline-flex flex-col items-center">
                                  <span className="font-bold text-slate-800 font-mono text-xs bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                                    {scoreHDPB.score}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">—</span>
                              )}
                            </td>

                            {/* 6. Hình thức báo cáo */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-center">
                              {(() => {
                                const fmt = thesisReportFormatMap[item._id] || 'POSTER';
                                return fmt === 'ORAL' ? (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                    <Award className="w-3.5 h-3.5 text-amber-600" />
                                    Báo cáo Oral
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                    Báo cáo Poster
                                  </span>
                                );
                              })()}
                            </td>

                            {/* 7. Phòng hội đồng */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {assignedCouncil ? (
                                <div className="space-y-0.5">
                                  <div className="font-bold text-[#102d7d] flex items-center gap-1.5">
                                    <span>{assignedCouncil.name}</span>
                                    {assignedCouncil.room && (
                                      <span className="text-[10px] font-normal text-slate-500 font-mono bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200">
                                        {assignedCouncil.room}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-rose-600 font-medium italic text-[11px] bg-rose-50 px-2 py-0.5 rounded border border-rose-100">
                                  Chưa phân phòng
                                </span>
                              )}
                            </td>

                            {/* 8. Điểm Hội đồng */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-center">
                              {councilFinalScore !== null ? (
                                <span className="font-extrabold text-emerald-800 font-mono text-xs bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 shadow-2xs">
                                  {councilFinalScore}
                                </span>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">Chưa có điểm</span>
                              )}
                            </td>

                            {/* 9. Thao tác */}
                            <td className="py-3.5 px-4 whitespace-nowrap text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={isAssignedCouncilExpired}
                                  onClick={() => {
                                    setSelectedThesisForCouncil(item);
                                    setAssignCouncilToThesisModalOpen(true);
                                  }}
                                  className={`p-1.5 rounded-lg transition ${
                                    isAssignedCouncilExpired
                                      ? 'text-slate-300 cursor-not-allowed opacity-40'
                                      : 'text-[#123891] hover:bg-blue-50 cursor-pointer'
                                  }`}
                                  title={
                                    isAssignedCouncilExpired
                                      ? 'Phòng hội đồng đã kết thúc thời gian báo cáo, không thể thay đổi phân công'
                                      : 'Phân công phòng hội đồng cho đề tài'
                                  }
                                >
                                  <UserCheck className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedThesis(item);
                                    setDetailModalOpen(true);
                                  }}
                                  className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                                  title="Xem chi tiết"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>

                                {item.status !== 'REJECTED' && item.status !== 'COMPLETED' && (() => {
                                  const graded = isThesisGraded(item);
                                  return (
                                    <button
                                      type="button"
                                      disabled={graded}
                                      onClick={() => {
                                        if (graded) return;
                                        setSelectedThesis(item);
                                        setCancelReason('');
                                        setCancelThesisConfirmOpen(true);
                                      }}
                                      className={`p-1.5 rounded-lg transition ${
                                        graded
                                          ? 'text-slate-300 cursor-not-allowed'
                                          : 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                                      }`}
                                      title={graded ? 'Không thể hủy đề tài do đề tài đã có điểm đánh giá' : 'Hủy đề tài KLTN'}
                                    >
                                      <Ban className="w-4 h-4" />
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
              )}

              {/* Pagination cho Tab 3 */}
              {!loading && displayedTheses.length > 0 && pagination.totalPages > 1 && (
                <div className="border-t border-slate-100 bg-slate-50/50 px-4">
                  <Pagination
                    pagination={pagination}
                    onPageChange={setPage}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODALS */}
      {/* ========================================================================= */}

      {/* Reject Proposed Topic Modal */}
      {rejectTopicModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Từ chối đề tài KLTN</h3>
                <p className="text-xs text-slate-500">Giảng viên sẽ nhận được lý do từ chối</p>
              </div>
            </div>

            <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/70 text-xs space-y-1">
              <div className="font-semibold text-slate-800">{targetTopic?.title}</div>
              <div className="text-slate-500">
                GV: {targetTopic?.supervisorId?.academicTitle} {targetTopic?.supervisorId?.userId?.fullName}
              </div>
            </div>

            <form onSubmit={handleConfirmRejectTopic} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Lý do từ chối <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={topicRejectReason}
                  onChange={(e) => setTopicRejectReason(e.target.value)}
                  placeholder="Nhập lý do chi tiết từ chối đề tài (VD: Đề tài trùng lặp, nội dung chưa đạt yêu cầu, thiếu công nghệ mới...)"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 focus:outline-none transition resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setRejectTopicModalOpen(false);
                    setTargetTopic(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !topicRejectReason.trim()}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl transition cursor-pointer shadow-xs"
                >
                  {actionLoading ? 'Đang xử lý...' : 'Xác nhận từ chối'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Proposed Topic Detail & Registered Groups Modal */}
      {topicDetailModalOpen && selectedTopic && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chi tiết đề tài đề xuất</h3>
                  <p className="text-xs text-slate-500">Trạng thái: {renderTopicBadge(selectedTopic.status)}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTopicDetailModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 text-xs space-y-2">
              <div>
                <span className="text-slate-500">Tên đề tài:</span>
                <div className="font-bold text-slate-900 text-sm mt-0.5">{selectedTopic.title}</div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/60">
                <div>
                  <span className="text-slate-500">Giảng viên hướng dẫn:</span>
                  <div className="font-semibold text-slate-800">
                    {formatLecturerDisplay(selectedTopic.supervisorId?.academicTitle, selectedTopic.supervisorId?.userId?.fullName)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Trạng thái đăng ký:</span>
                  <div className="font-bold text-blue-700 font-mono">
                    {selectedTopic.currentGroups > 0 || selectedTopic.registeredGroups?.length > 0 ? 'Đã có nhóm đăng ký' : 'Chưa có nhóm đăng ký'}
                  </div>
                </div>
              </div>
              {selectedTopic.description && (
                <div className="pt-1 border-t border-slate-200/60">
                  <span className="text-slate-500">Mô tả:</span>
                  <div className="text-slate-700 mt-0.5 leading-relaxed">{selectedTopic.description}</div>
                </div>
              )}
            </div>

            {/* List of FIFO registered groups */}
            <div>
              <h4 className="text-xs font-bold text-slate-900 mb-2 flex items-center justify-between">
                <span>Danh sách sinh viên đã đăng ký</span>
                <span className="text-[11px] font-normal text-slate-500">
                  {selectedTopic.registeredGroups?.length || 0} nhóm đã đăng ký
                </span>
              </h4>

              {(!selectedTopic.registeredGroups || selectedTopic.registeredGroups.length === 0) ? (
                <div className="py-6 text-center text-xs text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  Chưa có sinh viên / nhóm sinh viên nào đăng ký đề tài này.
                </div>
              ) : (
                <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                  {selectedTopic.registeredGroups.map((grp, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/60">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-bold text-[10px]">
                            Nhóm #{grp.groupOrder || idx + 1}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600">
                            {grp.secondStudentId ? 'Nhóm 2 SV' : 'Cá nhân (1 SV)'}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {formatDate(grp.registeredAt)}
                        </div>
                      </div>

                      <div className={`grid ${grp.secondStudentId ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
                        <div className="p-2.5 bg-white rounded-xl border border-blue-100 space-y-0.5 text-[11px]">
                          <div className="font-bold text-[#123891] flex items-center gap-1.5 mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
                            <span>SV1: {grp.studentId?.userId?.fullName || 'Sinh viên 1'}</span>
                          </div>
                          <div><strong>MSSV:</strong> {grp.studentCode || grp.studentId?.studentCode}</div>
                          <div><strong>Lớp:</strong> {grp.studentId?.className || '—'}</div>
                          <div><strong>Email:</strong> {grp.studentId?.userId?.email || '—'}</div>
                        </div>

                        {grp.secondStudentId && (
                          <div className="p-2.5 bg-white rounded-xl border border-blue-100 space-y-0.5 text-[11px]">
                            <div className="font-bold text-[#123891] flex items-center gap-1.5 mb-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#123891]" />
                              <span>SV2: {grp.secondStudentId?.userId?.fullName || 'Sinh viên 2'}</span>
                            </div>
                            <div><strong>MSSV:</strong> {grp.secondStudentCode || grp.secondStudentId?.studentCode}</div>
                            <div><strong>Lớp:</strong> {grp.secondStudentId?.className || '—'}</div>
                            <div><strong>Email:</strong> {grp.secondStudentId?.userId?.email || '—'}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 flex-wrap gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    const t = selectedTopic;
                    setTopicDetailModalOpen(false);
                    handleOpenEditTopic(t);
                  }}
                  className="px-3.5 py-2 bg-[#123891] hover:bg-[#0d2a75] text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shadow-sm"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Đổi tên đề tài</span>
                </button>

                {checkHasRegisteredStudents(selectedTopic) ? (
                  <button
                    type="button"
                    disabled={true}
                    title="Không thể xóa đề tài vì đã có sinh viên đăng ký."
                    className="px-3.5 py-2 bg-slate-100 text-slate-400 border border-slate-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-not-allowed opacity-60"
                  >
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    <Trash2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Không thể xóa (Đã có SV đăng ký)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const t = selectedTopic;
                      setTopicDetailModalOpen(false);
                      handleOpenDeleteTopic(t);
                    }}
                    className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa đề tài</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTopicDetailModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Xem và xử lý yêu cầu chỉnh sửa đề tài */}
      <TopicEditRequestModal
        isOpen={editRequestModalOpen}
        onClose={() => {
          setEditRequestModalOpen(false);
          setSelectedEditTopic(null);
        }}
        topic={selectedEditTopic}
        onApprove={handleApproveEditTopic}
        onReject={handleRejectEditTopic}
        actionLoading={actionLoading}
      />

      {/* Modal: Từ chối yêu cầu chỉnh sửa đề tài */}
      {rejectEditModalOpen && targetTopicForRejectEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                  <X className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Từ Chối Yêu Cầu Chỉnh Sửa</h3>
                  <p className="text-xs text-slate-500">Nhập lý do từ chối yêu cầu đổi tên đề tài</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectEditModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs space-y-1">
              <div><span className="text-slate-400">Tên hiện tại:</span> <strong>{targetTopicForRejectEdit.title}</strong></div>
              <div><span className="text-slate-400">Tên yêu cầu đổi:</span> <strong className="text-amber-800">"{targetTopicForRejectEdit.editRequest?.newTitle}"</strong></div>
            </div>

            <form onSubmit={handleConfirmRejectEditTopic} className="space-y-4 text-xs">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Lý do từ chối <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={rejectEditReason}
                  onChange={(e) => setRejectEditReason(e.target.value)}
                  placeholder="Nhập lý do từ chối yêu cầu chỉnh sửa đề tài..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setRejectEditModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !rejectEditReason.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <span>Xác nhận từ chối</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Từ chối yêu cầu xóa đề tài */}
      {rejectDeleteModalOpen && targetTopicForRejectDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                  <X className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Từ Chối Yêu Cầu Xóa Đề Tài</h3>
                  <p className="text-xs text-slate-500">Nhập lý do từ chối yêu cầu xóa đề tài</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectDeleteModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs space-y-1">
              <div><span className="text-slate-400">Đề tài:</span> <strong>{targetTopicForRejectDelete.title}</strong></div>
              <div><span className="text-slate-400">Lý do GV xin xóa:</span> <span className="text-slate-700">{targetTopicForRejectDelete.deleteRequest?.reason || '—'}</span></div>
            </div>

            <form onSubmit={handleConfirmRejectDeleteTopic} className="space-y-4 text-xs">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Lý do từ chối xóa <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={rejectDeleteReason}
                  onChange={(e) => setRejectDeleteReason(e.target.value)}
                  placeholder="Nhập lý do không đồng ý xóa đề tài..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setRejectDeleteModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !rejectDeleteReason.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <span>Xác nhận từ chối</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Direct Delete Topic Dialog for TBM */}
      <ConfirmDialog
        isOpen={confirmDeleteTopicOpen}
        onClose={() => {
          setConfirmDeleteTopicOpen(false);
          setTargetTopicForDirectDelete(null);
        }}
        onConfirm={handleConfirmDirectDeleteTopic}
        title="Xác nhận Xóa Đề tài KLTN"
        message={`Bạn có chắc chắn muốn xóa đề tài "${targetTopicForDirectDelete?.title}" không? Thao tác này không thể hoàn tác.`}
        confirmText="Xác nhận xóa"
        cancelText="Hủy"
        isDanger={true}
        loading={actionLoading}
      />

      {/* Modal: TBM Chỉnh sửa tên đề tài */}
      {editTopicModalOpen && targetTopicForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chỉnh Sửa Tên Đề Tài KLTN</h3>
                  <p className="text-xs text-slate-500">Cập nhật tên đề tài. Thứ tự và danh sách SV đăng ký được giữ nguyên.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditTopicModalOpen(false);
                  setTargetTopicForEdit(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditTopic} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Tên đề tài <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={editTopicTitle}
                  onChange={(e) => setEditTopicTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#123891]"
                  placeholder="Nhập tên đề tài mới..."
                  required
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Mô tả đề tài
                </label>
                <textarea
                  rows={3}
                  value={editTopicDescription}
                  onChange={(e) => setEditTopicDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#123891] resize-none"
                  placeholder="Nhập mô tả đề tài..."
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setEditTopicModalOpen(false);
                    setTargetTopicForEdit(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={editTopicSubmitting || !editTopicTitle.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#123891] hover:bg-[#0d2a75] shadow-sm transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <span>Lưu thay đổi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Approve Delete Topic Dialog */}
      <ConfirmDialog
        isOpen={confirmApproveDeleteOpen}
        onClose={() => setConfirmApproveDeleteOpen(false)}
        onConfirm={handleConfirmApproveDeleteTopic}
        title="Xác nhận Phê duyệt Xóa Đề tài KLTN"
        message={`Bạn có chắc chắn muốn phê duyệt yêu cầu xóa đề tài "${targetTopicForApproveDelete?.title}" của Giảng viên không? Đề tài sẽ bị xóa khỏi hệ thống.`}
        confirmText="Xác nhận xóa"
        cancelText="Hủy"
        isDanger={true}
        loading={actionLoading}
      />

      {/* Tab 2 Detail Modal */}
      <TbmThesisDetailModal
        isOpen={detailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        thesis={selectedThesis}
        councils={getCouncilsList()}
        thesisCouncilMap={thesisCouncilMap}
        onTimelineUpdated={() => fetchTheses(true)}
        onApprove={(t) => {
          setSelectedThesis(t);
          setApproveConfirmOpen(true);
        }}
        onReject={(t) => {
          setSelectedThesis(t);
          setRejectConfirmOpen(true);
        }}
        onCancelThesis={(t) => {
          setSelectedThesis(t);
          setCancelReason('');
          setCancelThesisConfirmOpen(true);
        }}
        onOpenAssignReviewers={(t) => {
          if (hasThesisReviewerScores(t)) {
            showToast('Đề tài đã có điểm phản biện nên đã khóa phân công phản biện.', 'warning');
            return;
          }
          setSelectedThesis(t);
          setAssignReviewersOpen(true);
        }}
        onOpenAssignSupervisor={(t) => {
          setSelectedThesis(t);
          setAssignSupervisorOpen(true);
        }}
      />

      {/* Confirm Unassign All Reviewers Dialog */}
      <ConfirmDialog
        isOpen={unassignAllConfirmOpen}
        onClose={() => {
          if (!unassigningAllReviewers) setUnassignAllConfirmOpen(false);
        }}
        onConfirm={handleConfirmUnassignAllReviewers}
        title="Xác nhận Bỏ phân công tất cả"
        message={
          lockedGradedReviewerThesesCount > 0
            ? `Hệ thống sẽ bỏ phân công phản biện cho ${unassignableReviewerThesesCount} đề tài chưa có điểm phản biện trong học kỳ này. ${lockedGradedReviewerThesesCount} đề tài đã có điểm phản biện sẽ được giữ nguyên.`
            : `Bạn có chắc chắn muốn bỏ phân công giảng viên phản biện cho tất cả ${unassignableReviewerThesesCount} đề tài chưa có điểm phản biện trong học kỳ này không?`
        }
        confirmText="Bỏ phân công tất cả"
        cancelText="Hủy"
        isDanger={true}
        showIcon={true}
        loading={unassigningAllReviewers}
      />

      {/* Assign Reviewers Modal */}
      <AssignReviewersModal
        isOpen={assignReviewersOpen}
        onClose={() => setAssignReviewersOpen(false)}
        thesis={selectedThesis}
        onSuccess={(updatedThesis, savedMode) => {
          const targetId = updatedThesis?._id || selectedThesis?._id;
          if (targetId && (savedMode === 1 || savedMode === 2)) {
            const nextMap = setBlindReviewerModeForThesis(targetId, savedMode);
            setBlindReviewerModeMap(nextMap);
          }
          if (updatedThesis) {
            setSelectedThesis(updatedThesis);
            setTheses((prev) =>
              prev.map((t) => (t._id === updatedThesis._id ? updatedThesis : t)),
            );
          }
          fetchTheses();
        }}
      />

      {/* Assign Supervisor Modal */}
      <AssignSupervisorModal
        isOpen={assignSupervisorOpen}
        onClose={() => setAssignSupervisorOpen(false)}
        thesis={selectedThesis}
        onSuccess={(updatedThesis) => {
          if (updatedThesis) {
            setSelectedThesis(updatedThesis);
            setTheses((prev) =>
              prev.map((t) => (t._id === updatedThesis._id ? updatedThesis : t)),
            );
          }
          fetchTheses();
        }}
      />

      {/* Assign Council To Thesis Modal */}
      <AssignCouncilToThesisModal
        isOpen={assignCouncilToThesisModalOpen}
        onClose={() => {
          setAssignCouncilToThesisModalOpen(false);
          setSelectedThesisForCouncil(null);
        }}
        thesis={selectedThesisForCouncil}
        councils={getCouncilsList().filter((c) => c.status !== 'COMPLETED' && c.status !== 'ARCHIVED')}
        currentCouncilId={
          selectedThesisForCouncil
            ? typeof (thesisCouncilMap[selectedThesisForCouncil._id] || (selectedThesisForCouncil.councilId?._id ? selectedThesisForCouncil.councilId._id : selectedThesisForCouncil.councilId)) === 'object'
              ? String((selectedThesisForCouncil.councilId?._id || selectedThesisForCouncil.councilId?.id || ''))
              : String(thesisCouncilMap[selectedThesisForCouncil._id] || selectedThesisForCouncil.councilId || '')
            : ''
        }
        reportFormat={selectedThesisForCouncil ? (thesisReportFormatMap[selectedThesisForCouncil._id] || 'POSTER') : 'POSTER'}
        onAssignCouncil={handleAssignCouncilToThesis}
      />

      {/* Approve Confirm Modal */}
      <ConfirmDialog
        isOpen={approveConfirmOpen}
        onClose={() => setApproveConfirmOpen(false)}
        onConfirm={handleApprove}
        title="Xác nhận Phê duyệt Đề tài KLTN"
        message={`Bạn có chắc chắn muốn phê duyệt đề tài "${selectedThesis?.thesisTitle}"? Trạng thái đề tài sẽ chuyển sang APPROVED.`}
        confirmText="Phê duyệt ngay"
        isDanger={false}
        loading={actionLoading}
      />

      {/* Reject Confirm Modal */}
      <ConfirmDialog
        isOpen={rejectConfirmOpen}
        onClose={() => setRejectConfirmOpen(false)}
        onConfirm={handleReject}
        title="Xác nhận Từ chối Đề tài KLTN"
        message={`Bạn có chắc chắn muốn từ chối đề tài "${selectedThesis?.thesisTitle}"? Sinh viên sẽ được giải phóng cờ đăng ký và có thể nộp đề tài khác.`}
        confirmText="Từ chối đề tài"
        isDanger={true}
        loading={actionLoading}
      />

      {/* Cancel Thesis Confirm Dialog */}
      {cancelThesisConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-slate-100 p-6 space-y-4 animate-scale-up">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 flex items-center justify-center">
                <Ban className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Xác nhận Hủy Đề tài KLTN</h3>
                <p className="text-xs text-slate-500">Giải phóng trạng thái đăng ký của sinh viên</p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-xs text-slate-700 space-y-1.5">
              <div className="font-bold text-slate-900 line-clamp-2">{selectedThesis?.thesisTitle}</div>
              <div>Sinh viên 1: <strong>{selectedThesis?.studentId?.userId?.fullName || selectedThesis?.studentId?.studentCode}</strong></div>
              {selectedThesis?.secondStudentId && (
                <div>Sinh viên 2: <strong>{selectedThesis?.secondStudentId?.userId?.fullName || selectedThesis?.secondStudentId?.studentCode}</strong></div>
              )}
              <div className="text-[11px] text-rose-600 pt-1 font-medium border-t border-slate-200/60 mt-1">
                ⚠️ Hậu quả: Đề tài sẽ chuyển sang trạng thái ĐÃ HỦY (REJECTED). Toàn bộ sinh viên trong nhóm sẽ được giải phóng để đăng ký đề tài mới.
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Lý do hủy đề tài (Tùy chọn):
              </label>
              <textarea
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Nhập lý do hủy đề tài..."
                rows={3}
                className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setCancelThesisConfirmOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleCancelThesis}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm shadow-rose-600/20 transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {actionLoading ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Đang xử lý...</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>Xác nhận Hủy Đề tài</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Excel Modal */}
      <ExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Xuất danh sách đề tài Khóa luận Tốt nghiệp (KLTN)"
        type="THESIS"
        currentFilters={{ academicTermId: currentTerm?._id, status: status === 'ALL' ? '' : status, search }}
        onExport={(params) => thesisApi.exportExcel(params)}
      />


    </div>
  );
};

export default TbmThesisManagement;
