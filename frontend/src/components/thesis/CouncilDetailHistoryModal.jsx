import React, { useState, useEffect } from 'react';
import councilApi from '../../api/councilApi';
import {
  X,
  Award,
  MapPin,
  Clock,
  Users,
  BookOpen,
  CheckCircle2,
  Archive,
  ShieldCheck,
  History,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

const STATUS_META = {
  UPCOMING: {
    label: 'Sắp diễn ra',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  IN_PROGRESS: {
    label: 'Đang diễn ra',
    badge: 'bg-blue-50 text-[#123891] border-blue-200',
  },
  COMPLETED: {
    label: 'Đã kết thúc',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  ARCHIVED: {
    label: 'Đã lưu trữ',
    badge: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

const ACTION_LABELS = {
  CREATED: 'Khởi tạo phòng hội đồng',
  STARTED: 'Bắt đầu phiên bảo vệ',
  COMPLETED: 'Kết thúc phòng hội đồng',
  FORCE_COMPLETED: 'Kết thúc phòng (ngoại lệ)',
  ARCHIVED: 'Lưu trữ phòng hội đồng',
  RESTORED: 'Khôi phục phòng từ lưu trữ',
};

const formatDateTimeVN = (d) => {
  if (!d) return '—';
  try {
    return new Date(d).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
};

const formatScoreVal = (val) => {
  if (val === null || val === undefined || val === '' || isNaN(Number(val))) return '-';
  const num = Number(val);
  return Number.isInteger(num) ? num.toFixed(1) : Number(num.toFixed(2));
};

const CouncilDetailHistoryModal = ({
  isOpen,
  onClose,
  councilId,
  onArchive,
  onRestore,
  isReadOnly = false,
}) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeViewTab, setActiveViewTab] = useState('THESES'); // 'THESES' | 'MEMBERS' | 'HISTORY'

  useEffect(() => {
    if (!isOpen || !councilId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setActiveViewTab('THESES');

    councilApi
      .getDetail(councilId)
      .then((res) => {
        if (!cancelled) {
          if (res?.success) {
            setDetail(res.data);
          } else {
            setError(res?.message || 'Không thể tải chi tiết phòng hội đồng');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.response?.data?.message || err?.message || 'Lỗi khi tải chi tiết phòng hội đồng');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, councilId]);

  if (!isOpen) return null;

  const statusKey = detail?.effectiveStatus || detail?.status || 'UPCOMING';
  const statusMeta = STATUS_META[statusKey] || STATUS_META.UPCOMING;
  const snapshot = detail?.completionSnapshot?.capturedAt ? detail.completionSnapshot : null;

  // Chuẩn hóa danh sách thành viên (ưu tiên live populated, dự phòng snapshot nếu đã kết thúc/lưu trữ)
  const lecturersList =
    Array.isArray(detail?.lecturers) && detail.lecturers.length > 0
      ? detail.lecturers.map((l) => ({
          lecturerId: String(l.lecturerId?._id || l.lecturerId || ''),
          fullName: l.lecturerId?.userId?.fullName || l.fullName || 'Giảng viên',
          academicTitle: l.lecturerId?.academicTitle || l.academicTitle || '',
          lecturerCode: l.lecturerId?.lecturerCode || l.lecturerCode || '',
          email: l.lecturerId?.userId?.email || l.email || '',
          role: l.role || '',
        }))
      : Array.isArray(snapshot?.lecturers)
      ? snapshot.lecturers.map((l) => ({
          lecturerId: String(l.lecturerId || ''),
          fullName: l.fullName || 'Giảng viên',
          academicTitle: l.academicTitle || '',
          lecturerCode: l.lecturerCode || '',
          email: l.email || '',
          role: l.role || '',
        }))
      : [];

  // Chuẩn hóa danh sách đề tài (ưu tiên dữ liệu live kèm điểm mới nhất; nếu live rỗng thì lấy từ snapshot lịch sử)
  const liveTheses = Array.isArray(detail?.theses) ? detail.theses : [];
  const snapshotTheses = Array.isArray(snapshot?.theses) ? snapshot.theses : [];
  const thesesToDisplay =
    liveTheses.length > 0
      ? liveTheses.map((t) => ({
          id: t._id,
          thesisTitle: t.thesisTitle,
          studentCount: t.studentCount || 1,
          student1Name: t.studentId?.userId?.fullName || '—',
          student1Code: t.studentId?.studentCode || '',
          student2Name: t.secondStudentId?.userId?.fullName || '',
          student2Code: t.secondStudentId?.studentCode || '',
          supervisorName: t.supervisorId?.userId?.fullName || '—',
          councilScore: t.scores?.councilScore ?? null,
          student1CouncilScore: t.scores?.student1CouncilScore ?? null,
          student2CouncilScore: t.scores?.student2CouncilScore ?? null,
          finalScore: t.scores?.finalScore ?? null,
          student1FinalScore: t.scores?.student1FinalScore ?? null,
          student2FinalScore: t.scores?.student2FinalScore ?? null,
          councilLecturerScores: Array.isArray(t.scores?.councilLecturerScores)
            ? t.scores.councilLecturerScores
            : [],
          reviewer2Comment: t.reviewer2Comment || null,
          publishedScores: t.publishedScores || {},
          scorePublishedAt: t.scorePublishedAt || null,
        }))
      : snapshotTheses.map((t, idx) => ({
          id: t.thesisId || `snap_${idx}`,
          thesisTitle: t.thesisTitle,
          studentCount: t.studentCount || 1,
          student1Name: t.student1?.fullName || '—',
          student1Code: t.student1?.studentCode || '',
          student2Name: t.student2?.fullName || '',
          student2Code: t.student2?.studentCode || '',
          supervisorName: t.supervisorName || '—',
          councilScore: t.councilScore ?? null,
          student1CouncilScore: t.student1CouncilScore ?? null,
          student2CouncilScore: t.student2CouncilScore ?? null,
          finalScore: t.finalScore ?? null,
          student1FinalScore: t.student1FinalScore ?? null,
          student2FinalScore: t.student2FinalScore ?? null,
          councilLecturerScores: Array.isArray(t.councilLecturerScores)
            ? t.councilLecturerScores
            : [],
          reviewer2Comment: t.reviewer2Comment || null,
          publishedScores: t.publishedScores || {},
          scorePublishedAt: t.scorePublishedAt || null,
        }));

  const statusHistory = Array.isArray(detail?.statusHistory)
    ? [...detail.statusHistory].reverse()
    : [];

  const summary = detail?.evaluationSummary || {};

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-100 max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:px-6 sm:py-5 border-b border-slate-100 flex items-start justify-between gap-3 bg-gradient-to-r from-slate-50/90 to-blue-50/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#123891] text-white flex items-center justify-center shadow-sm shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 truncate">
                  {detail?.name || 'Chi tiết Phòng Hội đồng'}
                </h3>
                {detail && (
                  <>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                        detail.type === 'POSTER'
                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          : 'bg-blue-50 text-[#102d7d] border-blue-200'
                      }`}
                    >
                      {detail.type === 'POSTER' ? 'Báo cáo Poster' : 'Báo cáo Oral'}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusMeta.badge}`}>
                      {statusMeta.label}
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#123891]" />
                  Phòng: <strong className="text-slate-700">{detail?.room || 'Chưa thiết lập'}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#123891]" />
                  <span>{detail?.reportTime || 'Chưa thiết lập lịch'}</span>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              <div className="w-7 h-7 border-2 border-[#123891] border-t-transparent rounded-full animate-spin mx-auto mb-2.5" />
              Đang tải dữ liệu chi tiết phòng hội đồng...
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : detail ? (
            <>
              {/* Snapshot / Data preservation notice */}
              {snapshot && (
                <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      <strong>Dữ liệu lịch sử đã được bảo toàn:</strong> Bản chụp minh chứng được lưu lúc{' '}
                      <span className="font-mono font-semibold">{formatDateTimeVN(snapshot.capturedAt)}</span>.
                    </span>
                  </div>
                  {detail.completionNote && (
                    <span className="text-[11px] text-emerald-700 italic">
                      Ghi chú kết thúc: &ldquo;{detail.completionNote}&rdquo;
                    </span>
                  )}
                </div>
              )}

              {/* Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Thành viên HĐ</div>
                  <div className="text-base font-extrabold text-slate-900 mt-0.5 font-mono">
                    {lecturersList.length} GV
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Đề tài phân công</div>
                  <div className="text-base font-extrabold text-[#123891] mt-0.5 font-mono">
                    {thesesToDisplay.length} đề tài
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Tiến độ chấm</div>
                  <div className="text-base font-extrabold text-emerald-700 mt-0.5 font-mono">
                    {summary.completedMemberGrades ?? 0}/{summary.totalExpectedMemberGrades ?? 0} lượt
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Công bố điểm</div>
                  <div className="text-sm font-bold text-slate-800 mt-1">
                    {summary.hasPublishedScores ? (
                      <span className="text-emerald-700">Đã công bố</span>
                    ) : (
                      <span className="text-slate-500">Chưa công bố</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Inner Tabs */}
              <div className="flex items-center gap-1.5 border-b border-slate-200 pb-2 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setActiveViewTab('THESES')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shrink-0 ${
                    activeViewTab === 'THESES'
                      ? 'bg-[#123891] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Đề tài & Điểm đánh giá ({thesesToDisplay.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('MEMBERS')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shrink-0 ${
                    activeViewTab === 'MEMBERS'
                      ? 'bg-[#123891] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Thành viên Hội đồng ({lecturersList.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('HISTORY')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shrink-0 ${
                    activeViewTab === 'HISTORY'
                      ? 'bg-[#123891] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Lịch sử trạng thái ({statusHistory.length})</span>
                </button>
              </div>

              {/* TAB 1: Đề tài & Điểm từng thành viên + TB Hội đồng + Công bố */}
              {activeViewTab === 'THESES' && (
                <div className="space-y-3">
                  {thesesToDisplay.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400 italic">
                      Chưa có đề tài nào được phân công vào phòng hội đồng này.
                    </div>
                  ) : (
                    thesesToDisplay.map((t, idx) => {
                      const isTwo = t.studentCount === 2 && Boolean(t.student2Name);
                      const isPublished = Boolean(
                        t.publishedScores?.councilScore ||
                          t.publishedScores?.finalScore ||
                          t.scorePublishedAt
                      );

                      return (
                        <div
                          key={t.id}
                          className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs"
                        >
                          {/* Thesis Header */}
                          <div className="p-3.5 bg-slate-50/80 border-b border-slate-100 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-start gap-2">
                                <span className="w-5 h-5 rounded-md bg-blue-50 text-[#123891] border border-blue-200 text-[10px] font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
                                  {idx + 1}
                                </span>
                                <h4 className="font-bold text-slate-900 text-xs sm:text-[13px] leading-snug">
                                  {t.thesisTitle}
                                </h4>
                              </div>
                              <div className="pl-7 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                                <span>
                                  <strong>SV{isTwo ? '1' : ''}:</strong> {t.student1Name}
                                  {t.student1Code ? ` (${t.student1Code})` : ''}
                                </span>
                                {isTwo && (
                                  <span>
                                    <strong>SV2:</strong> {t.student2Name}
                                    {t.student2Code ? ` (${t.student2Code})` : ''}
                                  </span>
                                )}
                                <span>
                                  <strong>GVHD:</strong> {t.supervisorName}
                                </span>
                              </div>
                            </div>

                            {/* Council Average & Publish Badge */}
                            <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-1.5 shrink-0 pl-7 sm:pl-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-bold text-slate-500 uppercase">
                                  Điểm TB Hội đồng:
                                </span>
                                {isTwo ? (
                                  <span className="font-mono text-[11px] font-extrabold text-[#123891] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-lg">
                                    SV1: {formatScoreVal(t.student1CouncilScore)} • SV2:{' '}
                                    {formatScoreVal(t.student2CouncilScore)}
                                  </span>
                                ) : (
                                  <span className="font-mono text-xs font-extrabold text-[#123891] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-lg">
                                    {formatScoreVal(t.student1CouncilScore ?? t.councilScore)}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  isPublished
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-100 text-slate-500 border-slate-200'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {isPublished
                                  ? `Đã công bố${t.scorePublishedAt ? ` (${formatDateTimeVN(t.scorePublishedAt)})` : ''}`
                                  : 'Chưa công bố điểm'}
                              </span>
                            </div>
                          </div>

                          {/* Individual Member Scores Table */}
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-white text-slate-400 border-b border-slate-100 text-[10px] uppercase tracking-wider">
                                  <th className="py-2 px-3.5">Thành viên hội đồng</th>
                                  <th className="py-2 px-3.5 text-right whitespace-nowrap">Điểm cá nhân</th>
                                  <th className="py-2 px-3.5">Nhận xét & Thời điểm chấm</th>
                                  <th className="py-2 px-3.5 text-center whitespace-nowrap">Trạng thái</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {lecturersList.map((lec, lIdx) => {
                                  const scoreEntry = t.councilLecturerScores.find(
                                    (e) =>
                                      e &&
                                      String(e.lecturerId?._id || e.lecturerId || '') ===
                                        String(lec.lecturerId)
                                  );
                                  const s1 = scoreEntry?.student1Score ?? scoreEntry?.score ?? null;
                                  const s2 = scoreEntry?.student2Score ?? null;
                                  const hasGraded =
                                    s1 !== null && s1 !== undefined && !isNaN(Number(s1));

                                  return (
                                    <tr key={lec.lecturerId || lIdx} className="hover:bg-slate-50/50">
                                      <td className="py-2.5 px-3.5">
                                        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                                          <span>
                                            {lec.academicTitle ? `${lec.academicTitle} ` : ''}
                                            {lec.fullName}
                                          </span>
                                          {lec.role && (
                                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">
                                              {lec.role}
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3.5 text-right font-mono whitespace-nowrap">
                                        {hasGraded ? (
                                          isTwo ? (
                                            <span className="font-bold text-[#123891]">
                                              SV1: {formatScoreVal(s1)} | SV2: {formatScoreVal(s2)}
                                            </span>
                                          ) : (
                                            <span className="font-bold text-[#123891]">
                                              {formatScoreVal(s1)}
                                            </span>
                                          )
                                        ) : (
                                          <span className="text-slate-400">-</span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-[11px] text-slate-600">
                                        {scoreEntry?.comment ? (
                                          <p className="line-clamp-2">{scoreEntry.comment}</p>
                                        ) : (
                                          <span className="text-slate-400 italic">Không có nhận xét</span>
                                        )}
                                        {scoreEntry?.gradedAt && (
                                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                            Chấm lúc: {formatDateTimeVN(scoreEntry.gradedAt)}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-3.5 text-center whitespace-nowrap">
                                        {hasGraded ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                            Đã chấm
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-semibold">
                                            Chưa chấm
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
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB 2: Thành viên Hội đồng */}
              {activeViewTab === 'MEMBERS' && (
                <div className="space-y-2">
                  {lecturersList.length === 0 ? (
                    <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400 italic">
                      Chưa phân công thành viên hội đồng.
                    </div>
                  ) : (
                    lecturersList.map((lec, idx) => (
                      <div
                        key={lec.lecturerId || idx}
                        className="p-3.5 rounded-2xl border border-slate-200/80 bg-white flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-blue-50 text-[#123891] border border-blue-100 flex items-center justify-center font-bold shrink-0">
                            {idx + 1}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                              <span>
                                {lec.academicTitle ? `${lec.academicTitle} ` : ''}
                                {lec.fullName}
                              </span>
                              {lec.role && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold border border-slate-200">
                                  {lec.role}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-3 mt-0.5">
                              {lec.lecturerCode && <span>Mã GV: {lec.lecturerCode}</span>}
                              {lec.email && <span>Email: {lec.email}</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 3: Lịch sử trạng thái */}
              {activeViewTab === 'HISTORY' && (
                <div className="space-y-2">
                  {statusHistory.length === 0 ? (
                    <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400 italic">
                      Chưa có bản ghi lịch sử chuyển trạng thái.
                    </div>
                  ) : (
                    statusHistory.map((h, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/50 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                            <span>{ACTION_LABELS[h.action] || h.action}</span>
                            {h.fromStatus && (
                              <span className="text-[10px] font-mono text-slate-500">
                                {STATUS_META[h.fromStatus]?.label || h.fromStatus} →{' '}
                                {STATUS_META[h.toStatus]?.label || h.toStatus}
                              </span>
                            )}
                          </div>
                          {h.note && <div className="text-[11px] text-slate-600">{h.note}</div>}
                          {h.performedBy?.fullName && (
                            <div className="text-[10.5px] text-slate-500">
                              Thực hiện bởi: <strong>{h.performedBy.fullName}</strong>
                            </div>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 shrink-0">
                          {formatDateTimeVN(h.performedAt)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="p-4 sm:px-6 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            {!isReadOnly && detail?.status === 'COMPLETED' && onArchive && (
              <button
                type="button"
                onClick={() => onArchive(detail)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs transition cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Lưu trữ phòng</span>
              </button>
            )}
            {!isReadOnly && detail?.status === 'ARCHIVED' && onRestore && (
              <button
                type="button"
                onClick={() => onRestore(detail)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#123891] hover:bg-[#102d7d] text-white font-bold rounded-xl text-xs transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục phòng</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};

export default CouncilDetailHistoryModal;
