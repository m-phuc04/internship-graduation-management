import React, { useState, useEffect, useCallback } from 'react';
import Modal from '../common/Modal';
import thesisApi from '../../api/thesisApi';
import { useToast } from '../../context/ToastContext';
import {
  Award,
  CheckCircle2,
  Clock,
  Edit3,
  Send,
  SlidersHorizontal,
  Users,
  AlertCircle,
  Lock,
} from 'lucide-react';

const formatDateTime = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '—';
  return `${dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} • ${dt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
};

const TbmThesisGradingModal = ({ isOpen, onClose, thesis, onUpdated }) => {
  const { showToast } = useToast();
  const isGroup = Boolean(thesis?.studentCount === 2 && thesis?.secondStudentId);

  const [activeStudentIndex, setActiveStudentIndex] = useState(1);
  const [form, setForm] = useState({
    supervisorScore: '',
    reviewer1Score: '',
    reviewer2Score: '',
    councilScore: '',
    finalScore: '',
    comment: '',
  });
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustMode, setAdjustMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [historyData, setHistoryData] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const prefix = activeStudentIndex === 2 ? 'student2' : 'student1';
  const studentStatusObj = thesis?.studentScoreStatus?.[prefix] || {};
  const isOldTerm = Boolean(
    thesis?.academicTermId &&
      typeof thesis.academicTermId === 'object' &&
      thesis.academicTermId.status &&
      thesis.academicTermId.status !== 'ACTIVE'
  );
  const isPublished = Boolean(
    studentStatusObj.status === 'PUBLISHED' ||
      ((thesis?.publishedScores?.finalScore || thesis?.scorePublishedAt) &&
        (activeStudentIndex === 2
          ? thesis?.scores?.student2FinalScore != null || thesis?.studentScoreStatus?.student2?.status === 'UNGRADED'
          : thesis?.scores?.student1FinalScore != null ||
            thesis?.scores?.finalScore != null ||
            thesis?.studentScoreStatus?.student1?.status === 'UNGRADED'))
  );
  const isOldTermPublishedLocked = isOldTerm && isPublished;
  const isAutoFailed = Boolean(
    studentStatusObj.autoFailedAt ||
      (activeStudentIndex === 2
        ? thesis?.scores?.student2FailedStage === 'AUTO_72H_MISSING_SCORES'
        : thesis?.scores?.student1FailedStage === 'AUTO_72H_MISSING_SCORES')
  );
  const autoFailReasonText =
    studentStatusObj.autoFailReason ||
    (activeStudentIndex === 2 ? thesis?.scores?.student2FailReason : thesis?.scores?.student1FailReason) ||
    'Không hoàn thiện đủ ba cột điểm trong thời hạn quy định';
  const missingColumns = Array.isArray(studentStatusObj.missingScoreColumns)
    ? studentStatusObj.missingScoreColumns
    : [];

  const currentPublishedScore =
    activeStudentIndex === 2
      ? thesis?.scores?.student2FinalScore ?? null
      : thesis?.scores?.student1FinalScore ?? thesis?.scores?.finalScore ?? null;

  const syncFormForStudent = useCallback(
    (idx) => {
      if (!thesis) return;
      const p = idx === 2 ? 'student2' : 'student1';
      const draft = thesis.draftScores || {};
      const scores = thesis.scores || {};
      const pick = (dVal, sVal) => {
        const v = dVal !== null && dVal !== undefined ? dVal : sVal;
        return v !== null && v !== undefined ? String(v) : '';
      };
      setForm({
        supervisorScore: pick(draft[`${p}SupervisorScore`], scores[`${p}SupervisorScore`]),
        reviewer1Score: pick(draft[`${p}Reviewer1Score`], scores[`${p}Reviewer1Score`]),
        reviewer2Score: pick(draft[`${p}Reviewer2Score`], scores[`${p}Reviewer2Score`]),
        councilScore: pick(draft[`${p}CouncilScore`], scores[`${p}CouncilScore`]),
        finalScore: pick(draft[`${p}FinalScore`], scores[`${p}FinalScore`] ?? (idx === 1 ? scores.finalScore : null)),
        comment: draft[`${p}Comment`] || '',
      });
      setAdjustReason('');
      setAdjustMode(false);
    },
    [thesis]
  );

  const fetchHistory = useCallback(async () => {
    if (!thesis?._id || !isOpen) return;
    setLoadingHistory(true);
    try {
      const res = await thesisApi.getScoreHistory(thesis._id);
      if (res?.success && res?.data) {
        setHistoryData(res.data.scoreHistory || []);
      }
    } catch {
      setHistoryData(thesis?.scoreHistory || []);
    } finally {
      setLoadingHistory(false);
    }
  }, [thesis?._id, thesis?.scoreHistory, isOpen]);

  useEffect(() => {
    if (isOpen && thesis) {
      setActiveStudentIndex(1);
      syncFormForStudent(1);
      fetchHistory();
    }
  }, [isOpen, thesis, syncFormForStudent, fetchHistory]);

  const handleSwitchStudent = (idx) => {
    setActiveStudentIndex(idx);
    syncFormForStudent(idx);
  };

  if (!thesis) return null;

  const student1 = thesis.studentId;
  const student2 = thesis.secondStudentId;
  const currentStudent = activeStudentIndex === 2 ? student2 : student1;
  const termName = thesis.academicTermId?.name
    ? `${thesis.academicTermId.name}${thesis.academicTermId.academicYear ? ` (${thesis.academicTermId.academicYear})` : ''}`
    : '';

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const payload = {
        academicTermId: thesis.academicTermId?._id || thesis.academicTermId || undefined,
        studentIndex: activeStudentIndex,
        studentId: currentStudent?._id || currentStudent || undefined,
        supervisorScore: form.supervisorScore !== '' ? Number(form.supervisorScore) : undefined,
        reviewer1Score: form.reviewer1Score !== '' ? Number(form.reviewer1Score) : undefined,
        reviewer2Score: form.reviewer2Score !== '' ? Number(form.reviewer2Score) : undefined,
        councilScore: form.councilScore !== '' ? Number(form.councilScore) : undefined,
        finalScore: form.finalScore !== '' ? Number(form.finalScore) : undefined,
        comment: form.comment,
      };
      const res = await thesisApi.tbmSaveDraftScore(thesis._id, payload);
      if (res?.success) {
        showToast(`Đã lưu điểm nháp KLTN cho SV${activeStudentIndex} thành công (chưa công bố).`, 'success');
        if (onUpdated) await onUpdated(res.data);
        await fetchHistory();
      }
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Không thể lưu điểm nháp', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await thesisApi.tbmPublishScore(thesis._id, {
        studentIndex: activeStudentIndex,
        studentId: currentStudent?._id || currentStudent || undefined,
      });
      if (res?.success) {
        showToast(`Đã xác nhận và công bố điểm KLTN cho SV${activeStudentIndex} thành công!`, 'success');
        if (onUpdated) await onUpdated(res.data);
        await fetchHistory();
      }
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Không thể công bố điểm KLTN', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleAdjustPublished = async () => {
    if (!adjustReason.trim()) {
      showToast('Bắt buộc nhập lý do khi điều chỉnh điểm đã công bố.', 'error');
      return;
    }
    if (form.finalScore === '' || isNaN(Number(form.finalScore)) || Number(form.finalScore) < 0 || Number(form.finalScore) > 10) {
      showToast('Điểm tổng kết mới phải là số từ 0 đến 10.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await thesisApi.tbmAdjustScore(thesis._id, {
        studentIndex: activeStudentIndex,
        studentId: currentStudent?._id || currentStudent || undefined,
        finalScore: Number(form.finalScore),
        supervisorScore: form.supervisorScore !== '' ? Number(form.supervisorScore) : undefined,
        reviewer1Score: form.reviewer1Score !== '' ? Number(form.reviewer1Score) : undefined,
        reviewer2Score: form.reviewer2Score !== '' ? Number(form.reviewer2Score) : undefined,
        councilScore: form.councilScore !== '' ? Number(form.councilScore) : undefined,
        reason: adjustReason.trim(),
      });
      if (res?.success) {
        showToast(`Đã điều chỉnh điểm đã công bố của SV${activeStudentIndex} thành công!`, 'success');
        setAdjustMode(false);
        setAdjustReason('');
        if (onUpdated) await onUpdated(res.data);
        await fetchHistory();
      }
    } catch (err) {
      showToast(err.response?.data?.message || err.message || 'Không thể điều chỉnh điểm đã công bố', 'error');
    } finally {
      setSaving(false);
    }
  };

  const filteredHistory = historyData.filter(
    (h) => !h.studentIndex || Number(h.studentIndex) === activeStudentIndex
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="TBM Nhập, Công bố & Điều chỉnh điểm KLTN"
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4 text-xs max-h-[78vh] overflow-y-auto pr-1">
        {/* Thông tin đề tài & học kỳ */}
        <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-slate-900 text-sm">{thesis.thesisTitle}</h4>
            {termName && (
              <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-white text-[#123891] border border-blue-200">
                {termName} {thesis.academicTermId?.status === 'CLOSED' ? '• Học kỳ cũ' : ''}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600">
            Ngưỡng đạt KLTN: <strong>&ge; 4.0</strong> • Điểm SV1 và SV2 được lưu và công bố độc lập.
          </p>
        </div>

        {/* Chuyển đổi SV1 / SV2 */}
        {isGroup && (
          <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => handleSwitchStudent(1)}
              className={`flex-1 py-2 px-3 rounded-lg font-bold text-xs transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                activeStudentIndex === 1
                  ? 'bg-[#123891] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>SV1: {student1?.userId?.fullName || student1?.studentCode}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchStudent(2)}
              className={`flex-1 py-2 px-3 rounded-lg font-bold text-xs transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                activeStudentIndex === 2
                  ? 'bg-[#123891] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>SV2: {student2?.userId?.fullName || student2?.studentCode}</span>
            </button>
          </div>
        )}

        {/* Trạng thái điểm của sinh viên hiện tại */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-slate-900 text-sm">
              {currentStudent?.userId?.fullName || 'Sinh viên'} ({currentStudent?.studentCode || '—'})
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Trạng thái:{' '}
              {isPublished ? (
                <span className="font-bold text-emerald-700">Đã công bố</span>
              ) : studentStatusObj.status === 'DRAFT' ? (
                <span className="font-bold text-blue-700">Điểm nháp (chưa công bố)</span>
              ) : (
                <span className="font-semibold text-slate-500">Chưa nhập điểm</span>
              )}
            </div>
          </div>

          {isPublished && (
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-xl bg-emerald-100 text-emerald-800 font-extrabold text-sm border border-emerald-300">
                {currentPublishedScore ?? '—'} / 10
              </span>
              {!adjustMode && !isOldTermPublishedLocked && (
                <button
                  type="button"
                  onClick={() => setAdjustMode(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Điều chỉnh điểm</span>
                </button>
              )}
              {isOldTermPublishedLocked && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-100 text-amber-800 font-bold text-[11px] border border-amber-300">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Đã khóa (Học kỳ cũ)</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Banner khóa chỉnh sửa điểm đối với hồ sơ học kỳ cũ đã công bố */}
        {isOldTermPublishedLocked && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-amber-900">
            <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">Hồ sơ KLTN thuộc học kỳ cũ đã công bố — Đã khóa chỉnh sửa điểm</div>
              <p className="text-[11px] text-amber-800">
                Không cho phép nhập hoặc chỉnh sửa điểm thông thường đối với hồ sơ KLTN thuộc học kỳ không còn ACTIVE đã công bố kết quả. Bạn vẫn có thể xem đầy đủ điểm số, kết quả và lịch sử bên dưới.
              </p>
            </div>
          </div>
        )}

        {/* Banner thông báo tự động FAIL do thiếu cột điểm sau 72 giờ */}
        {isAutoFailed && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-rose-900">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">Kết quả tự động FAIL (quá hạn 72 giờ hoàn thiện điểm)</div>
              <div className="text-[11px]">
                Lý do: <strong>{autoFailReasonText}</strong>
              </div>
              {missingColumns.length > 0 && (
                <div className="text-[11px]">
                  Cột điểm còn thiếu: <strong>{missingColumns.join(', ')}</strong>
                </div>
              )}
              <div className="text-[11px] text-rose-700 font-mono">
                {studentStatusObj.publishedAt && <>Công bố: {formatDateTime(studentStatusObj.publishedAt)} • </>}
                {studentStatusObj.completionDeadlineAt && <>Hạn 72h: {formatDateTime(studentStatusObj.completionDeadlineAt)} • </>}
                {studentStatusObj.autoFailedAt && <>Tự động FAIL: {formatDateTime(studentStatusObj.autoFailedAt)}</>}
              </div>
            </div>
          </div>
        )}

        {/* Form nhập điểm nháp hoặc điều chỉnh điểm đã công bố (ẩn hoàn toàn khi bị khóa học kỳ cũ) */}
        {!isOldTermPublishedLocked && (!isPublished || adjustMode) && (
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            {adjustMode && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-amber-900">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  Đang điều chỉnh điểm đã công bố của SV{activeStudentIndex} (Điểm cũ: <strong>{currentPublishedScore ?? '—'}</strong>). Bắt buộc nhập lý do điều chỉnh.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Điểm GVHD</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={form.supervisorScore}
                  onChange={(e) => setForm((p) => ({ ...p, supervisorScore: e.target.value }))}
                  placeholder="0 - 10"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-[#123891] font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Điểm PB1</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={form.reviewer1Score}
                  onChange={(e) => setForm((p) => ({ ...p, reviewer1Score: e.target.value }))}
                  placeholder="0 - 10"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-[#123891] font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Điểm Hội đồng</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={form.councilScore}
                  onChange={(e) => setForm((p) => ({ ...p, councilScore: e.target.value }))}
                  placeholder="0 - 10"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-[#123891] font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-[#123891] mb-1">Điểm tổng kết *</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={form.finalScore}
                  onChange={(e) => setForm((p) => ({ ...p, finalScore: e.target.value }))}
                  placeholder="0 - 10 (Đạt >= 4.0)"
                  className="w-full px-3 py-2 border-2 border-blue-200 rounded-xl focus:outline-none focus:border-[#123891] font-extrabold text-[#102d7d]"
                />
              </div>
            </div>

            {adjustMode ? (
              <div>
                <label className="block font-bold text-slate-700 mb-1">Lý do điều chỉnh (bắt buộc) *</label>
                <textarea
                  rows={2}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Nhập lý do điều chỉnh điểm đã công bố..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-[#123891]"
                />
              </div>
            ) : (
              <div>
                <label className="block font-bold text-slate-700 mb-1">Ghi chú của TBM</label>
                <textarea
                  rows={2}
                  value={form.comment}
                  onChange={(e) => setForm((p) => ({ ...p, comment: e.target.value }))}
                  placeholder="Ghi chú đánh giá (tùy chọn)"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-[#123891]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              {adjustMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setAdjustMode(false);
                      setAdjustReason('');
                    }}
                    className="px-4 py-2 text-slate-600 hover:bg-slate-100 font-bold rounded-xl cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={saving || !adjustReason.trim()}
                    onClick={handleAdjustPublished}
                    className="inline-flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{saving ? 'Đang lưu...' : 'Xác nhận điều chỉnh'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveDraft}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold rounded-xl disabled:opacity-50 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{saving ? 'Đang lưu...' : 'Lưu điểm nháp'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={handlePublish}
                    className="inline-flex items-center gap-1.5 px-5 py-2 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{publishing ? 'Đang công bố...' : `Xác nhận & Công bố SV${activeStudentIndex}`}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Lịch sử điểm SV hiện tại */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
          <div className="font-bold text-slate-800 uppercase text-[11px] flex items-center gap-1.5 pb-1 border-b border-slate-200">
            <Clock className="w-3.5 h-3.5 text-[#123891]" />
            <span>Lịch sử nhập, sửa &amp; công bố điểm SV{activeStudentIndex} ({filteredHistory.length})</span>
          </div>
          {loadingHistory ? (
            <div className="text-slate-400 italic py-2">Đang tải lịch sử...</div>
          ) : filteredHistory.length === 0 ? (
            <div className="text-slate-400 italic py-2">Chưa có lịch sử thao tác điểm cho sinh viên này.</div>
          ) : (
            <div className="space-y-1.5">
              {[...filteredHistory].reverse().map((h, i) => {
                const label =
                  h.action === 'AUTO_FAIL_MISSING_SCORES'
                    ? 'Tự động FAIL (quá hạn 72h)'
                    : h.action === 'MARK_FAIL'
                    ? 'Đánh dấu rớt (0 điểm)'
                    : h.action === 'UNMARK_FAIL'
                    ? 'Mở lại đánh giá'
                    : h.action === 'REGRADE_AFTER_REOPEN'
                    ? 'Đánh giá lại sau khi mở'
                    : h.action === 'ADJUST_PUBLISHED'
                    ? 'Điều chỉnh điểm đã công bố'
                    : h.action === 'CONFIRM_PUBLISH'
                    ? 'Xác nhận & công bố'
                    : 'Lưu điểm nháp';
                const badgeCls =
                  h.action === 'AUTO_FAIL_MISSING_SCORES' || h.action === 'MARK_FAIL'
                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                    : h.action === 'UNMARK_FAIL'
                    ? 'bg-sky-100 text-sky-800 border-sky-200'
                    : h.action === 'REGRADE_AFTER_REOPEN'
                    ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                    : h.action === 'ADJUST_PUBLISHED'
                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                    : h.action === 'CONFIRM_PUBLISH'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : 'bg-blue-100 text-blue-800 border-blue-200';
                return (
                  <div
                    key={i}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 p-2.5 bg-white rounded-xl border border-slate-100 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] border ${badgeCls}`}>
                        {label}
                      </span>
                      <span className="font-mono font-semibold text-slate-800">
                        {h.previousScore ?? '—'} → {h.newScore ?? '—'}
                      </span>
                      <span className="text-slate-600">
                        bởi <strong>{h.performedBy?.fullName || h.performedBy?.email || h.performedRole || 'TBM'}</strong>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-slate-500">
                      {h.reason && <span className="italic text-amber-800">Lý do: &ldquo;{h.reason}&rdquo;</span>}
                      <span className="font-mono text-slate-400">{formatDateTime(h.performedAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 font-bold text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default TbmThesisGradingModal;
