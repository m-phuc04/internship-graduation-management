import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import { useToast } from '../../context/ToastContext';
import councilApi from '../../api/councilApi';
import AssignCouncilModal from './AssignCouncilModal';
import CreateCouncilModal from './CreateCouncilModal';
import AssignThesesToCouncilModal from './AssignThesesToCouncilModal';
import MasterCouncilTimeModal from './MasterCouncilTimeModal';
import CouncilDetailHistoryModal from './CouncilDetailHistoryModal';

import { isCouncilReportTimeExpired } from '../../utils/dateUtils';
import {
  Users,
  Plus,
  UserCheck,
  Trash2,
  Clock,
  Pencil,
  PlusCircle,
  Eye,
  CheckCircle2,
  Archive,
  RotateCcw,
  AlertTriangle,
  ShieldCheck,
  Filter,
  X,
} from 'lucide-react';

const STATUS_BADGE_MAP = {
  UPCOMING: {
    label: 'Sắp diễn ra',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  IN_PROGRESS: {
    label: 'Đang diễn ra',
    className: 'bg-blue-50 text-[#123891] border-blue-200',
  },
  COMPLETED: {
    label: 'Đã kết thúc',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  ARCHIVED: {
    label: 'Đã lưu trữ',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

const getEffectiveStatus = (council) => {
  if (!council) return 'UPCOMING';
  return council.effectiveStatus || council.status || 'UPCOMING';
};

const isCouncilLocked = (council) => {
  const st = getEffectiveStatus(council);
  return st === 'COMPLETED' || st === 'ARCHIVED';
};

const CouncilManagementSection = ({
  theses = [],
  thesisCouncilMap = {},
  thesisReportFormatMap = {},
  onBatchAssignCouncil,
  onRefreshTheses,
}) => {
  const { currentTerm, loading: termLoading, isReadOnly } = useAcademicTerm();
  const { showToast } = useToast();

  const termId = currentTerm?._id || '';
  const storageKey = termId ? `tbm_councils_${termId}` : null;

  const [councils, setCouncils] = useState([]);
  const [loading, setLoading] = useState(false);

  // Tab & Filter states
  const [statusTab, setStatusTab] = useState('ACTIVE'); // 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'
  const [typeFilter, setTypeFilter] = useState('ALL'); // 'ALL' | 'ORAL' | 'POSTER'
  const [activeSubStatusFilter, setActiveSubStatusFilter] = useState('ALL'); // 'ALL' | 'UPCOMING' | 'IN_PROGRESS'

  const fetchCouncils = useCallback(async () => {
    if (termLoading || !termId) return;
    setLoading(true);
    try {
      const res = await councilApi.getAll({ academicTermId: termId });
      if (res.success) {
        const list = (res.data || []).map((c) => ({
          ...c,
          id: c._id || c.id,
          name: (c.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim(),
          status: c.status || 'UPCOMING',
          effectiveStatus: c.effectiveStatus || c.status || 'UPCOMING',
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
        setCouncils(list);
        if (storageKey) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(list));
          } catch {}
        }
      }
    } catch (err) {
      console.warn('Error fetching councils from MongoDB:', err.message);
    } finally {
      setLoading(false);
    }
  }, [termLoading, termId, storageKey]);

  useEffect(() => {
    setCouncils([]);
    setMasterReportDate('');
    setMasterReportTime('');
    setMasterStartTime('08:00');
    setMasterEndTime('11:30');
  }, [termId]);

  useEffect(() => {
    fetchCouncils();
  }, [fetchCouncils]);

  const [createCouncilModalOpen, setCreateCouncilModalOpen] = useState(false);
  const [assignCouncilModalOpen, setAssignCouncilModalOpen] = useState(false);
  const [assignThesesModalOpen, setAssignThesesModalOpen] = useState(false);
  const [targetCouncil, setTargetCouncil] = useState(null);
  const [councilForThesisAssign, setCouncilForThesisAssign] = useState(null);
  const [editingCouncil, setEditingCouncil] = useState(null);

  // Detail modal state
  const [detailCouncilId, setDetailCouncilId] = useState(null);

  // Complete modal state
  const [completeModalCouncil, setCompleteModalCouncil] = useState(null);
  const [forceCompleteChecked, setForceCompleteChecked] = useState(false);
  const [completeNote, setCompleteNote] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // Master time state
  const [masterReportDate, setMasterReportDate] = useState('');
  const [masterReportTime, setMasterReportTime] = useState('');
  const [masterStartTime, setMasterStartTime] = useState('08:00');
  const [masterEndTime, setMasterEndTime] = useState('11:30');
  const [masterTimeModalOpen, setMasterTimeModalOpen] = useState(false);

  // Sync master time from active councils if available
  useEffect(() => {
    if (councils.length > 0) {
      const withDate = councils.find((c) => c.reportDate);
      if (withDate?.reportDate) {
        try {
          const dStr = new Date(withDate.reportDate).toISOString().split('T')[0];
          setMasterReportDate(dStr);
        } catch {}
      }
      const withTime = councils.find((c) => c.reportTime);
      if (withTime?.reportTime) setMasterReportTime(withTime.reportTime);
      const withStart = councils.find((c) => c.reportStartTime);
      if (withStart?.reportStartTime) setMasterStartTime(withStart.reportStartTime);
      const withEnd = councils.find((c) => c.reportEndTime);
      if (withEnd?.reportEndTime) setMasterEndTime(withEnd.reportEndTime);
    }
  }, [councils]);

  // Tab counts
  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    let archived = 0;
    councils.forEach((c) => {
      const st = getEffectiveStatus(c);
      if (st === 'ARCHIVED') archived += 1;
      else if (st === 'COMPLETED') completed += 1;
      else active += 1;
    });
    return { active, completed, archived };
  }, [councils]);

  // Filtered councils for current tab & filters
  const filteredCouncils = useMemo(() => {
    return councils.filter((c) => {
      const st = getEffectiveStatus(c);
      if (statusTab === 'ACTIVE') {
        if (st === 'COMPLETED' || st === 'ARCHIVED') return false;
        if (activeSubStatusFilter !== 'ALL' && st !== activeSubStatusFilter) return false;
      } else if (statusTab === 'COMPLETED') {
        if (st !== 'COMPLETED') return false;
      } else if (statusTab === 'ARCHIVED') {
        if (st !== 'ARCHIVED') return false;
      }

      if (typeFilter !== 'ALL' && c.type !== typeFilter) return false;
      return true;
    });
  }, [councils, statusTab, typeFilter, activeSubStatusFilter]);

  const activeCouncilsOnly = useMemo(
    () => councils.filter((c) => !isCouncilLocked(c)),
    [councils]
  );

  const handleSaveMasterTime = async ({ reportDate, reportStartTime, reportEndTime, reportTime }) => {
    if (!termId || isReadOnly) {
      showToast('Không thể cập nhật lịch bảo vệ trong học kỳ đã đóng hoặc chưa xác định học kỳ.', 'warning');
      return;
    }
    await councilApi.bulkUpdateDate({
      academicTermId: termId,
      reportDate,
      reportStartTime,
      reportEndTime,
      reportTime,
    });
    setMasterReportDate(reportDate);
    setMasterStartTime(reportStartTime);
    setMasterEndTime(reportEndTime);
    setMasterReportTime(reportTime);
    showToast(`Đã cập nhật thời gian báo cáo (${reportTime}) cho các phòng hội đồng đang hoạt động!`, 'success');
    await fetchCouncils();
    if (onRefreshTheses) {
      await onRefreshTheses();
    }
    window.dispatchEvent(new Event('storage'));
  };

  const handleOpenAssignThesesModal = (council) => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem). Không thể phân công đề tài.', 'warning');
      return;
    }
    if (isCouncilLocked(council) || isCouncilReportTimeExpired(council)) {
      showToast('Phòng hội đồng đã kết thúc hoặc lưu trữ, không thể phân công đề tài!', 'warning');
      return;
    }
    setCouncilForThesisAssign(council);
    setAssignThesesModalOpen(true);
  };

  const handleClearEmptyCouncils = async () => {
    if (!termId || isReadOnly) {
      showToast('Không thể xóa phòng trong học kỳ đã đóng hoặc chưa xác định học kỳ.', 'warning');
      return;
    }
    if (
      window.confirm(
        'Hệ thống sẽ CHỈ xóa các phòng trống chưa có đề tài, chưa có điểm và chưa kết thúc/lưu trữ. Các phòng có dữ liệu sẽ được bảo toàn hoàn toàn. Tiếp tục?'
      )
    ) {
      try {
        const res = await councilApi.clearAll({ academicTermId: termId });
        await fetchCouncils();
        if (onRefreshTheses) {
          await onRefreshTheses();
        }
        window.dispatchEvent(new Event('storage'));
        showToast(res?.message || 'Đã xóa các phòng hội đồng trống thành công!', 'success');
      } catch (err) {
        showToast(err?.response?.data?.message || err.message || 'Không thể xóa phòng hội đồng', 'error');
      }
    }
  };

  const handleCouncilSaved = async (savedCouncil) => {
    if (editingCouncil && (isCouncilLocked(editingCouncil) || isCouncilReportTimeExpired(editingCouncil))) {
      showToast('Phòng hội đồng này đã kết thúc hoặc lưu trữ, không thể chỉnh sửa!', 'error');
      return;
    }
    const sId = editingCouncil?._id || editingCouncil?.id || savedCouncil.id || savedCouncil._id;
    try {
      if (editingCouncil && sId) {
        await councilApi.update(sId, {
          ...savedCouncil,
          academicTermId: currentTerm?._id || null,
        });
        showToast(`Đã cập nhật ${savedCouncil.name || 'hội đồng'} thành công!`, 'success');
      } else {
        await councilApi.create({
          ...savedCouncil,
          academicTermId: currentTerm?._id || null,
        });
        showToast(`Đã tạo ${savedCouncil.name || 'hội đồng'} mới thành công!`, 'success');
      }
      setEditingCouncil(null);
      await fetchCouncils();
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      showToast(err?.response?.data?.message || err.message || 'Lỗi khi lưu phòng hội đồng', 'error');
    }
  };

  const handleSaveCouncilFromAssign = async (councilId, updatedCouncil) => {
    if (isCouncilLocked(updatedCouncil) || isCouncilReportTimeExpired(updatedCouncil)) {
      showToast('Phòng hội đồng này đã kết thúc hoặc lưu trữ, không thể thay đổi phân công!', 'error');
      return;
    }
    try {
      const cId = updatedCouncil._id || updatedCouncil.id || councilId;
      await councilApi.update(cId, {
        ...updatedCouncil,
        academicTermId: currentTerm?._id || null,
      });
      await fetchCouncils();
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      showToast(err?.response?.data?.message || err.message || 'Lỗi khi lưu phân công giảng viên', 'error');
    }
  };

  const handleDeleteCouncil = async (council) => {
    const councilId = council._id || council.id;
    const cleanName = (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
    const canDelete = council.evaluationSummary?.canDelete;

    if (canDelete === false || isCouncilLocked(council)) {
      showToast(
        'Phòng đã có đề tài, điểm đánh giá hoặc dữ liệu lịch sử nên không thể xóa cứng. Vui lòng dùng chức năng Kết thúc và Lưu trữ phòng.',
        'warning'
      );
      return;
    }

    if (window.confirm(`Bạn có chắc chắn muốn xóa phòng trống "${cleanName}" không?`)) {
      try {
        await councilApi.delete(councilId);
        showToast(`Đã xóa phòng trống ${cleanName}`, 'info');
        await fetchCouncils();
        if (onRefreshTheses) await onRefreshTheses();
        window.dispatchEvent(new Event('storage'));
      } catch (err) {
        showToast(err?.response?.data?.message || err.message || 'Lỗi khi xóa phòng hội đồng', 'error');
      }
    }
  };

  const handleOpenCompleteModal = (council) => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem).', 'warning');
      return;
    }
    setCompleteModalCouncil(council);
    setForceCompleteChecked(false);
    setCompleteNote('');
  };

  const handleConfirmCompleteCouncil = async () => {
    if (!completeModalCouncil) return;
    const summary = completeModalCouncil.evaluationSummary || {};
    const isCompleteReady = Boolean(summary.allEvaluationsCompleted);

    if (!isCompleteReady) {
      if (!forceCompleteChecked) {
        showToast('Phòng vẫn còn đánh giá chưa hoàn tất. Vui lòng tick xác nhận ngoại lệ và nhập lý do.', 'warning');
        return;
      }
      if (completeNote.trim().length < 5) {
        showToast('Vui lòng nhập lý do kết thúc ngoại lệ (tối thiểu 5 ký tự).', 'warning');
        return;
      }
    }

    setActionLoading(true);
    try {
      const cId = completeModalCouncil._id || completeModalCouncil.id;
      const res = await councilApi.complete(cId, {
        forceComplete: !isCompleteReady && forceCompleteChecked,
        note: completeNote.trim(),
      });
      showToast(
        res?.message || 'Đã kết thúc phòng hội đồng và lưu bản chụp bảo toàn dữ liệu thành công!',
        'success'
      );
      setCompleteModalCouncil(null);
      await fetchCouncils();
      if (onRefreshTheses) await onRefreshTheses();
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      showToast(err?.response?.data?.message || err.message || 'Không thể kết thúc phòng hội đồng', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleArchiveCouncil = async (council) => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem).', 'warning');
      return;
    }
    const cleanName = (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
    if (
      !window.confirm(
        `Chuyển "${cleanName}" sang tab "Phòng đã lưu trữ"?\n\nToàn bộ điểm đánh giá từng thành viên, điểm trung bình hội đồng, nhận xét, danh sách đề tài và lịch sử công bố sẽ được bảo toàn hoàn toàn.`
      )
    ) {
      return;
    }

    setActionLoading(true);
    try {
      const cId = council._id || council.id;
      const res = await councilApi.archive(cId);
      showToast(res?.message || `Đã lưu trữ "${cleanName}" thành công!`, 'success');
      if (detailCouncilId && String(detailCouncilId) === String(cId)) {
        setDetailCouncilId(null);
      }
      await fetchCouncils();
      if (onRefreshTheses) await onRefreshTheses();
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      showToast(err?.response?.data?.message || err.message || 'Lỗi khi lưu trữ phòng hội đồng', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRestoreCouncil = async (council) => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem).', 'warning');
      return;
    }
    const cleanName = (council.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
    if (!window.confirm(`Khôi phục "${cleanName}" từ kho lưu trữ?`)) {
      return;
    }

    setActionLoading(true);
    try {
      const cId = council._id || council.id;
      const res = await councilApi.restore(cId);
      showToast(res?.message || `Đã khôi phục "${cleanName}" thành công!`, 'success');
      if (detailCouncilId && String(detailCouncilId) === String(cId)) {
        setDetailCouncilId(null);
      }
      await fetchCouncils();
      if (onRefreshTheses) await onRefreshTheses();
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      showToast(err?.response?.data?.message || err.message || 'Lỗi khi khôi phục phòng hội đồng', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenAssignModal = (council) => {
    if (isCouncilLocked(council) || isCouncilReportTimeExpired(council)) {
      showToast('Phòng hội đồng đã kết thúc hoặc lưu trữ, không thể phân công giảng viên!', 'warning');
      return;
    }
    setTargetCouncil(council);
    setAssignCouncilModalOpen(true);
  };

  const handleOpenEditModal = (council) => {
    if (isCouncilLocked(council) || isCouncilReportTimeExpired(council)) {
      showToast('Phòng hội đồng đã kết thúc hoặc lưu trữ, không thể chỉnh sửa!', 'warning');
      return;
    }
    setEditingCouncil(council);
    setCreateCouncilModalOpen(true);
  };

  const handleOpenCreateModal = () => {
    if (isReadOnly) {
      showToast('Học kỳ đã đóng (chế độ chỉ xem). Không thể tạo phòng mới.', 'warning');
      return;
    }
    setEditingCouncil(null);
    setCreateCouncilModalOpen(true);
  };

  const renderCouncilTable = (list, type) => {
    const isOral = type === 'ORAL';
    const title = isOral
      ? 'Danh sách Phòng Hội Đồng — Báo Cáo Oral'
      : 'Danh sách Phòng Hội Đồng — Báo Cáo Poster';
    const emptyText =
      statusTab === 'ACTIVE'
        ? `Chưa có phòng ${isOral ? 'Báo cáo Oral' : 'Báo cáo Poster'} nào đang hoạt động`
        : statusTab === 'COMPLETED'
        ? `Chưa có phòng ${isOral ? 'Báo cáo Oral' : 'Báo cáo Poster'} nào ở trạng thái Đã kết thúc`
        : `Chưa có phòng ${isOral ? 'Báo cáo Oral' : 'Báo cáo Poster'} nào trong kho lưu trữ`;

    return (
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-200/80 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className={`w-2.5 h-2.5 rounded-full ${isOral ? 'bg-[#123891]' : 'bg-indigo-600'}`} />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">{title}</h4>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                isOral
                  ? 'bg-blue-50 text-[#102d7d] border-blue-200'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
              }`}
            >
              {list.length} phòng
            </span>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">Đang tải danh sách phòng hội đồng...</div>
        ) : list.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Users className="w-9 h-9 text-slate-300 mx-auto" />
            <div className="text-xs font-bold text-slate-600">{emptyText}</div>
            {statusTab === 'ACTIVE' && (
              <p className="text-[11px] text-slate-400">
                Bấm nút &ldquo;+ Thêm phòng&rdquo; ở trên và chọn hình thức &ldquo;{isOral ? 'Báo cáo Oral' : 'Báo cáo Poster'}&rdquo; để tạo phòng.
              </p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                  <th className="py-3.5 px-4 text-center w-12">STT</th>
                  <th className="py-3.5 px-4 min-w-[155px]">Phòng hội đồng</th>
                  <th className="py-3.5 px-4 min-w-[120px] text-center">Trạng thái</th>
                  <th className="py-3.5 px-4 min-w-[155px] text-center">Thời gian báo cáo</th>
                  <th className="py-3.5 px-4 min-w-[130px] text-center">Đề tài & Tiến độ</th>
                  <th className="py-3.5 px-4 min-w-[135px]">Giảng viên 1</th>
                  <th className="py-3.5 px-4 min-w-[135px]">Giảng viên 2</th>
                  {isOral && <th className="py-3.5 px-4 min-w-[135px]">Giảng viên 3</th>}
                  <th className="py-3.5 px-4 text-right whitespace-nowrap min-w-[170px]">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((c, idx) => {
                  const cleanName = (c.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();
                  const lec1 = c.lecturers?.[0];
                  const lec2 = c.lecturers?.[1];
                  const lec3 = c.lecturers?.[2];
                  const effectiveStatus = getEffectiveStatus(c);
                  const statusMeta = STATUS_BADGE_MAP[effectiveStatus] || STATUS_BADGE_MAP.UPCOMING;
                  const lockedByStatus = isCouncilLocked(c);
                  const isTimeExpired = isCouncilReportTimeExpired(c);
                  const disableEditActions = isReadOnly || lockedByStatus || isTimeExpired;

                  const summary = c.evaluationSummary || {};
                  const cIdStr = String(c.id || c._id || '');
                  const assignedThesesCount =
                    summary.assignedThesesCount !== undefined
                      ? summary.assignedThesesCount
                      : theses.filter((t) => {
                          const assignedId = String(
                            thesisCouncilMap[t._id] ||
                              (t.councilId?._id ? t.councilId._id : t.councilId) ||
                              ''
                          );
                          return assignedId === cIdStr;
                        }).length;

                  const gradedCount = summary.gradedThesesCount ?? 0;
                  const canDelete = summary.canDelete === true && !isReadOnly && !lockedByStatus;

                  return (
                    <tr
                      key={c.id || c._id}
                      className={`transition ${
                        lockedByStatus ? 'bg-slate-50/40 hover:bg-slate-50/80' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3.5 px-4 text-center text-slate-400 font-mono font-semibold">
                        {idx + 1}
                      </td>

                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => setDetailCouncilId(c._id || c.id)}
                          className="text-left group cursor-pointer"
                          title="Nhấn để xem chi tiết phòng, đề tài và điểm thành viên"
                        >
                          <strong className="text-slate-900 group-hover:text-[#123891] group-hover:underline block font-bold leading-snug transition">
                            {cleanName}
                          </strong>
                        </button>
                        <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                          Phòng: {c.room || '—'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        {c.reportTime ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            <Clock className="w-3.5 h-3.5 text-[#123891]" />
                            <span>{c.reportTime}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center gap-1">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                              assignedThesesCount === 5
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : assignedThesesCount > 0
                                ? 'bg-blue-50 text-[#123891] border-blue-200'
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}
                          >
                            {assignedThesesCount}/5 đề tài
                          </span>
                          {assignedThesesCount > 0 && (
                            <span
                              className={`text-[10px] font-semibold ${
                                summary.allEvaluationsCompleted
                                  ? 'text-emerald-700'
                                  : gradedCount > 0 || summary.hasAnyScore
                                  ? 'text-amber-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              Đã chấm đủ: {gradedCount}/{assignedThesesCount}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {lec1 ? (
                          <div className="font-semibold text-slate-900">{lec1.fullName}</div>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">Chưa phân công</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {lec2 ? (
                          <div className="font-semibold text-slate-900">{lec2.fullName}</div>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">Chưa phân công</span>
                        )}
                      </td>

                      {isOral && (
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {lec3 ? (
                            <div className="font-semibold text-slate-900">{lec3.fullName}</div>
                          ) : (
                            <span className="text-slate-400 italic text-[11px]">Chưa phân công</span>
                          )}
                        </td>
                      )}

                      <td className="py-3.5 px-4 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* Xem chi tiết (luôn khả dụng ở mọi trạng thái) */}
                          <button
                            type="button"
                            onClick={() => setDetailCouncilId(c._id || c.id)}
                            className="p-1.5 rounded-lg text-slate-600 hover:text-[#123891] hover:bg-blue-50 transition cursor-pointer"
                            title="Xem chi tiết phòng, đề tài, điểm thành viên và lịch sử"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {/* Thao tác cho PHÒNG ĐANG HOẠT ĐỘNG */}
                          {!lockedByStatus && (
                            <>
                              <button
                                type="button"
                                disabled={disableEditActions}
                                onClick={() => handleOpenAssignThesesModal(c)}
                                className={`p-1.5 rounded-lg transition ${
                                  disableEditActions
                                    ? 'text-slate-300 cursor-not-allowed opacity-40'
                                    : 'text-[#123891] hover:bg-blue-50 cursor-pointer'
                                }`}
                                title={
                                  disableEditActions
                                    ? 'Không thể thay đổi phân công đề tài'
                                    : `Phân công đề tài cho ${cleanName} (${assignedThesesCount}/5 đề tài)`
                                }
                              >
                                <PlusCircle className="w-4 h-4" />
                              </button>

                              <button
                                type="button"
                                disabled={disableEditActions}
                                onClick={() => handleOpenAssignModal(c)}
                                className={`p-1.5 rounded-lg transition ${
                                  disableEditActions
                                    ? 'text-slate-300 cursor-not-allowed opacity-40'
                                    : 'text-slate-600 hover:bg-slate-100 cursor-pointer'
                                }`}
                                title={
                                  disableEditActions
                                    ? 'Không thể thay đổi giảng viên hội đồng'
                                    : `Phân công ${isOral ? 3 : 2} giảng viên cho ${cleanName}`
                                }
                              >
                                <UserCheck className="w-4 h-4" />
                              </button>

                              <button
                                type="button"
                                disabled={disableEditActions}
                                onClick={() => handleOpenEditModal(c)}
                                className={`p-1.5 rounded-lg transition ${
                                  disableEditActions
                                    ? 'text-slate-300 cursor-not-allowed opacity-40'
                                    : 'text-amber-600 hover:bg-amber-50 cursor-pointer'
                                }`}
                                title={
                                  disableEditActions
                                    ? 'Không thể chỉnh sửa phòng hội đồng'
                                    : `Chỉnh sửa thông tin ${cleanName}`
                                }
                              >
                                <Pencil className="w-4 h-4" />
                              </button>

                              {/* Kết thúc phòng */}
                              <button
                                type="button"
                                disabled={isReadOnly || actionLoading}
                                onClick={() => handleOpenCompleteModal(c)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition ${
                                  isReadOnly
                                    ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer'
                                }`}
                                title="Kết thúc phòng hội đồng và chụp dữ liệu lịch sử bảo toàn minh chứng"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Kết thúc</span>
                              </button>

                              {/* Xóa cứng: CHỈ cho phép khi phòng trống chưa có đề tài & chưa có điểm */}
                              <button
                                type="button"
                                disabled={!canDelete}
                                onClick={() => handleDeleteCouncil(c)}
                                className={`p-1.5 rounded-lg transition ${
                                  !canDelete
                                    ? 'text-slate-300 cursor-not-allowed opacity-40'
                                    : 'text-rose-500 hover:bg-rose-50 cursor-pointer'
                                }`}
                                title={
                                  canDelete
                                    ? 'Xóa phòng hội đồng trống này'
                                    : 'Phòng đã có đề tài hoặc điểm đánh giá, không thể xóa cứng. Hãy dùng Kết thúc & Lưu trữ.'
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {/* Thao tác cho PHÒNG ĐÃ KẾT THÚC */}
                          {effectiveStatus === 'COMPLETED' && (
                            <button
                              type="button"
                              disabled={isReadOnly || actionLoading}
                              onClick={() => handleArchiveCouncil(c)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                                isReadOnly
                                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                  : 'bg-slate-800 hover:bg-slate-900 text-white cursor-pointer'
                              }`}
                              title="Lưu trữ phòng hội đồng (bảo toàn toàn bộ điểm và lịch sử)"
                            >
                              <Archive className="w-3.5 h-3.5" />
                              <span>Lưu trữ</span>
                            </button>
                          )}

                          {/* Thao tác cho PHÒNG ĐÃ LƯU TRỮ */}
                          {effectiveStatus === 'ARCHIVED' && (
                            <button
                              type="button"
                              disabled={isReadOnly || actionLoading}
                              onClick={() => handleRestoreCouncil(c)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                                isReadOnly
                                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                  : 'bg-blue-50 hover:bg-blue-100 text-[#123891] border border-blue-200 cursor-pointer'
                              }`}
                              title="Khôi phục phòng hội đồng từ kho lưu trữ"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Khôi phục</span>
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
        )}
      </div>
    );
  };

  const oralList = filteredCouncils.filter((c) => c.type === 'ORAL');
  const posterList = filteredCouncils.filter((c) => c.type === 'POSTER');

  return (
    <div className="space-y-5">
      {/* Header Section */}
      <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#123891] to-[#1B4DA1] text-white flex items-center justify-center font-bold shadow-sm shadow-blue-200 shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 leading-tight">
              Phòng Hội Đồng Đánh Giá Khóa Luận
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Quản lý vòng đời phòng Oral/Poster, bảo toàn dữ liệu đánh giá khi kết thúc và lưu trữ
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnly && statusTab === 'ACTIVE' && activeCouncilsOnly.some((c) => c.evaluationSummary?.canDelete) && (
            <button
              type="button"
              onClick={handleClearEmptyCouncils}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-[#c5221f] rounded-2xl border border-rose-200 text-xs font-bold transition cursor-pointer"
              title="Chỉ xóa các phòng trống chưa có đề tài/điểm (bảo toàn phòng đã có dữ liệu)"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa phòng trống</span>
            </button>
          )}

          {!isReadOnly && (
            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#123891] hover:bg-[#102d7d] text-white rounded-2xl shadow-xs text-xs font-bold transition cursor-pointer"
              title="Thêm phòng hội đồng mới"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm phòng</span>
            </button>
          )}
        </div>
      </div>

      {/* Master Time Config Bar */}
      <div className="p-4 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0 border border-blue-200/80">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500">
              Thời gian báo cáo hội đồng (áp dụng cho các phòng đang hoạt động):
            </div>
            <div className="text-xs font-bold text-slate-900 mt-0.5 flex items-center gap-2">
              {masterReportTime ? (
                <span className="font-mono text-[#123891] bg-blue-50 px-2.5 py-0.5 rounded-lg border border-blue-200 font-semibold">
                  {masterReportTime}
                </span>
              ) : (
                <span className="text-slate-400 italic font-normal">
                  Chưa thiết lập thời gian báo cáo chung
                </span>
              )}
            </div>
          </div>
        </div>

        <div>
          <button
            type="button"
            disabled={isReadOnly}
            onClick={() => setMasterTimeModalOpen(true)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border transition shadow-2xs ${
              isReadOnly
                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                : 'bg-blue-50 hover:bg-blue-100 text-[#123891] border-blue-200 cursor-pointer'
            }`}
            title="Chỉnh sửa ngày và khung giờ báo cáo chung"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Chỉnh sửa thời gian</span>
          </button>
        </div>
      </div>

      {/* Lifecycle Tabs & Filter Bar */}
      <div className="p-3.5 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* 3 Status Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setStatusTab('ACTIVE')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold transition cursor-pointer ${
              statusTab === 'ACTIVE'
                ? 'bg-[#123891] text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <span>Phòng đang hoạt động</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                statusTab === 'ACTIVE' ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
              }`}
            >
              {counts.active}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab('COMPLETED')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold transition cursor-pointer ${
              statusTab === 'COMPLETED'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Phòng đã kết thúc</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                statusTab === 'COMPLETED' ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
              }`}
            >
              {counts.completed}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab('ARCHIVED')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-bold transition cursor-pointer ${
              statusTab === 'ARCHIVED'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Phòng đã lưu trữ</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                statusTab === 'ARCHIVED' ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
              }`}
            >
              {counts.archived}
            </span>
          </button>
        </div>

        {/* Filters: Hình thức Oral/Poster & Trạng thái chi tiết */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-1.5 text-slate-500 font-semibold">
            <Filter className="w-3.5 h-3.5 text-[#123891]" />
            <span className="hidden sm:inline">Lọc:</span>
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 outline-none focus:border-[#123891] cursor-pointer"
            aria-label="Lọc theo hình thức báo cáo"
          >
            <option value="ALL">Tất cả hình thức (Oral & Poster)</option>
            <option value="ORAL">Chỉ Báo cáo Oral</option>
            <option value="POSTER">Chỉ Báo cáo Poster</option>
          </select>

          {statusTab === 'ACTIVE' && (
            <select
              value={activeSubStatusFilter}
              onChange={(e) => setActiveSubStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 outline-none focus:border-[#123891] cursor-pointer"
              aria-label="Lọc theo trạng thái phòng"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="UPCOMING">Sắp diễn ra</option>
              <option value="IN_PROGRESS">Đang diễn ra</option>
            </select>
          )}
        </div>
      </div>

      {/* Info Banner on Archived Tab */}
      {statusTab === 'ARCHIVED' && (
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#123891] shrink-0" />
          <span>
            Các phòng đã lưu trữ vẫn bảo toàn toàn bộ danh sách đề tài, sinh viên, thành viên hội đồng, điểm từng thành viên, điểm trung bình hội đồng và lịch sử công bố. Nhấn <strong>Xem chi tiết</strong> để tra cứu hoặc <strong>Khôi phục</strong> khi cần.
          </span>
        </div>
      )}

      {/* Tables */}
      {(typeFilter === 'ALL' || typeFilter === 'ORAL') && renderCouncilTable(oralList, 'ORAL')}
      {(typeFilter === 'ALL' || typeFilter === 'POSTER') && renderCouncilTable(posterList, 'POSTER')}

      {/* Modal: Xác nhận Kết thúc phòng hội đồng */}
      {completeModalCouncil && (() => {
        const summary = completeModalCouncil.evaluationSummary || {};
        const isReady = Boolean(summary.allEvaluationsCompleted);
        const cleanName = (completeModalCouncil.name || 'Hội đồng').replace(/\s*\([^)]*\)/g, '').trim();

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in"
            onClick={() => !actionLoading && setCompleteModalCouncil(null)}
          >
            <div
              className="w-full max-w-lg bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-100 space-y-4 max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isReady ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {isReady ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Kết thúc phòng hội đồng</h4>
                    <p className="text-xs text-slate-500">{cleanName}</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setCompleteModalCouncil(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Readiness Checklist */}
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Đề tài</div>
                  <div className="font-extrabold text-slate-900 text-sm font-mono mt-0.5">
                    {summary.assignedThesesCount ?? 0}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Đủ điểm HĐ</div>
                  <div className="font-extrabold text-emerald-700 text-sm font-mono mt-0.5">
                    {summary.gradedThesesCount ?? 0}/{summary.assignedThesesCount ?? 0}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">Lượt chấm</div>
                  <div className="font-extrabold text-[#123891] text-sm font-mono mt-0.5">
                    {summary.completedMemberGrades ?? 0}/{summary.totalExpectedMemberGrades ?? 0}
                  </div>
                </div>
              </div>

              {isReady ? (
                <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-800 space-y-1">
                  <div className="font-bold">Tất cả đề tài trong phòng đã hoàn tất chấm điểm hội đồng.</div>
                  <p className="text-[11px] text-emerald-700">
                    Khi kết thúc, hệ thống sẽ tạo bản chụp minh chứng toàn bộ thông tin phòng, thành viên, điểm từng giảng viên và điểm trung bình hội đồng. Không có dữ liệu nào bị xóa.
                  </p>
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 space-y-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Phòng vẫn còn đánh giá chưa hoàn tất</span>
                  </div>
                  {summary.assignedThesesCount === 0 ? (
                    <p className="text-[11px]">Phòng chưa có đề tài nào được phân công.</p>
                  ) : Array.isArray(summary.incompleteTheses) && summary.incompleteTheses.length > 0 ? (
                    <ul className="space-y-1 text-[11px] list-disc pl-4 max-h-32 overflow-y-auto">
                      {summary.incompleteTheses.map((it) => (
                        <li key={it.thesisId}>
                          <strong>{it.thesisTitle}</strong> — đã chấm {it.gradedMembers}/{it.totalMembers} GV
                          {it.missingMembers?.length > 0 && (
                            <span className="text-amber-700"> (chưa chấm: {it.missingMembers.join(', ')})</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <label className="flex items-start gap-2 pt-2 border-t border-amber-200/80 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={forceCompleteChecked}
                      onChange={(e) => setForceCompleteChecked(e.target.checked)}
                      className="mt-0.5 rounded border-amber-400 text-[#123891] focus:ring-[#123891]"
                    />
                    <span className="text-[11.5px] font-semibold text-amber-950">
                      Xác nhận kết thúc ngoại lệ dù chưa đủ 100% lượt chấm (bắt buộc ghi rõ lý do bên dưới)
                    </span>
                  </label>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isReady ? 'Ghi chú kết thúc (tùy chọn)' : 'Lý do kết thúc ngoại lệ (bắt buộc)'}
                </label>
                <textarea
                  rows={2}
                  value={completeNote}
                  onChange={(e) => setCompleteNote(e.target.value)}
                  placeholder={
                    isReady
                      ? 'Ví dụ: Buổi bảo vệ hoàn tất đúng kế hoạch...'
                      : 'Nhập lý do cụ thể (ví dụ: SV vắng bảo vệ, thành viên chấm bổ sung sau...)'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#123891]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setCompleteModalCouncil(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={actionLoading || (!isReady && (!forceCompleteChecked || completeNote.trim().length < 5))}
                  onClick={handleConfirmCompleteCouncil}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition ${
                    actionLoading || (!isReady && (!forceCompleteChecked || completeNote.trim().length < 5))
                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                      : 'bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{actionLoading ? 'Đang xử lý...' : 'Xác nhận kết thúc phòng'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Xem chi tiết phòng hội đồng & lịch sử minh chứng */}
      <CouncilDetailHistoryModal
        isOpen={Boolean(detailCouncilId)}
        onClose={() => setDetailCouncilId(null)}
        councilId={detailCouncilId}
        onArchive={handleArchiveCouncil}
        onRestore={handleRestoreCouncil}
        isReadOnly={isReadOnly}
      />

      <CreateCouncilModal
        isOpen={createCouncilModalOpen}
        onClose={() => {
          setCreateCouncilModalOpen(false);
          setEditingCouncil(null);
        }}
        onCouncilSaved={handleCouncilSaved}
        existingCouncilCount={councils.length}
        councilToEdit={editingCouncil}
        masterTimeConfig={{
          reportDate: masterReportDate,
          reportStartTime: masterStartTime,
          reportEndTime: masterEndTime,
          reportTime: masterReportTime,
        }}
      />

      <AssignCouncilModal
        isOpen={assignCouncilModalOpen}
        onClose={() => setAssignCouncilModalOpen(false)}
        council={targetCouncil}
        allCouncils={activeCouncilsOnly}
        theses={theses}
        lecturerColumnCount={targetCouncil?.type === 'ORAL' ? 3 : 2}
        onSaveCouncil={handleSaveCouncilFromAssign}
      />

      <MasterCouncilTimeModal
        isOpen={masterTimeModalOpen}
        onClose={() => setMasterTimeModalOpen(false)}
        initialDate={masterReportDate}
        initialStartTime={masterStartTime}
        initialEndTime={masterEndTime}
        onSave={handleSaveMasterTime}
      />

      <AssignThesesToCouncilModal
        isOpen={assignThesesModalOpen}
        onClose={() => {
          setAssignThesesModalOpen(false);
          setCouncilForThesisAssign(null);
        }}
        council={councilForThesisAssign}
        theses={theses}
        thesisCouncilMap={thesisCouncilMap}
        thesisReportFormatMap={thesisReportFormatMap}
        allCouncils={activeCouncilsOnly}
        onAssignSuccess={async (councilId, thesisIds) => {
          if (onBatchAssignCouncil) {
            await onBatchAssignCouncil(councilId, thesisIds);
          }
          await fetchCouncils();
          if (onRefreshTheses) {
            await onRefreshTheses();
          }
        }}
      />
    </div>
  );
};

export default CouncilManagementSection;
