import React, { useState, useEffect, useCallback } from 'react';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';
import LoadingSkeleton from '../common/LoadingSkeleton';
import StudentReportDetailModal from './StudentReportDetailModal';
import reportApi from '../../api/reportApi';
import getFileUrl, { handleSecuredFileClick } from '../../utils/fileUrlHelper';
import { useToast } from '../../context/ToastContext';

import {
  BookOpen,
  Calendar,
  Paperclip,
  Eye,
  RefreshCw,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';

const StudentInternshipDiaryModal = ({ isOpen, onClose, internship }) => {
  const [reports, setReports] = useState([]);
  const [currentInternship, setCurrentInternship] = useState(internship);
  const [loading, setLoading] = useState(false);
  const [selectedReport, setSelectedReport] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [unlockConfirmModalOpen, setUnlockConfirmModalOpen] = useState(false);
  const [selectedWeekToUnlock, setSelectedWeekToUnlock] = useState(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const { showToast } = useToast();

  const fetchReports = useCallback(async () => {
    if (!internship?._id) return;
    setLoading(true);
    try {
      const res = await reportApi.getByInternshipId(internship._id);
      if (res.success) {
        setReports(res.data || []);
        if (res.internship) {
          setCurrentInternship(res.internship);
        }
      }
    } catch (err) {
      showToast(err.message || 'Không thể tải nhật ký thực tập của sinh viên', 'error');
      setReports([]);
    } finally {
      setLoading(false);
    }
  }, [internship?._id, showToast]);

  useEffect(() => {
    if (isOpen && internship?._id) {
      setCurrentInternship(internship);
      fetchReports();
    } else {
      setReports([]);
      setSelectedReport(null);
      setDetailModalOpen(false);
      setUnlockConfirmModalOpen(false);
      setSelectedWeekToUnlock(null);
    }
  }, [isOpen, internship, fetchReports]);

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const isWeekEnded = (date) => {
    if (!date) return false;
    const d = new Date(date);
    if (isNaN(d.getTime())) return false;
    const endOfDay = new Date(d);
    endOfDay.setHours(23, 59, 59, 999);
    return new Date().getTime() > endOfDay.getTime();
  };

  const getDurationWeeks = (intern) => {
    if (!intern) return 0;
    if (intern?.durationInWeeks && (intern.durationInWeeks === 10 || intern.durationInWeeks === 12)) {
      return intern.durationInWeeks;
    }
    if (intern?.startDate && intern?.endDate) {
      const diff = new Date(intern.endDate) - new Date(intern.startDate);
      const weeks = Math.round(diff / (1000 * 60 * 60 * 24 * 7));
      if (weeks === 10 || weeks === 12) return weeks;
    }
    return 12;
  };

  const activeInternship = currentInternship || internship;
  const totalWeeks = getDurationWeeks(activeInternship);
  const cycle = Number(activeInternship?.reportCycle) || 1;

  // Tính toán danh sách tuần đầy đủ theo chu kỳ (đặt hooks trước early return)
  const allWeeks = React.useMemo(() => {
    if (!activeInternship || totalWeeks === 0) return [];
    const result = [];
    const start = activeInternship?.startDate ? new Date(activeInternship.startDate) : null;
    const hasValidStart = start && !isNaN(start.getTime());

    for (let i = 1; i <= totalWeeks; i++) {
      if (i % cycle !== 0) continue;

      let defaultStart = null;
      let defaultEnd = null;
      if (hasValidStart) {
        defaultStart = new Date(start);
        defaultStart.setDate(defaultStart.getDate() + (i - 1) * 7);
        defaultStart.setHours(0, 0, 0, 0);

        defaultEnd = new Date(start);
        defaultEnd.setDate(defaultEnd.getDate() + (i * 7 - 1));
        defaultEnd.setHours(23, 59, 59, 999);
      }

      result.push({
        weekNumber: i,
        label: `Tuần ${i}`,
        defaultStartDate: defaultStart,
        defaultEndDate: defaultEnd,
      });
    }
    return result;
  }, [activeInternship, totalWeeks, cycle]);

  const reportMap = React.useMemo(() => {
    const map = {};
    (reports || []).forEach((r) => {
      if (r.reportType === 'WEEKLY' && r.weekNumber) {
        map[r.weekNumber] = r;
      }
    });
    return map;
  }, [reports]);

  if (!internship) return null;

  const unlockedWeeksList = activeInternship?.unlockedWeeks || [];

  const handleOpenUnlockModal = (weekNum) => {
    setSelectedWeekToUnlock(weekNum);
    setUnlockReason('');
    setUnlockConfirmModalOpen(true);
  };

  const handleConfirmUnlock = async () => {
    if (!activeInternship?._id || !selectedWeekToUnlock) return;
    setUnlocking(true);
    try {
      const res = await reportApi.unlockWeek(activeInternship._id, selectedWeekToUnlock, {
        reason: unlockReason.trim() || undefined,
      });
      if (res.success) {
        showToast(`Đã mở khóa Tuần ${selectedWeekToUnlock} thành công! Sinh viên hiện đã có thể bổ sung hoặc chỉnh sửa nhật ký.`, 'success', 6000);
        setUnlockConfirmModalOpen(false);
        fetchReports();
      }
    } catch (err) {
      showToast(err.message || 'Không thể mở khóa tuần nhật ký', 'error');
    } finally {
      setUnlocking(false);
    }
  };

  const handleRelockWeek = async (weekNum) => {
    if (!activeInternship?._id || !weekNum) return;
    try {
      const res = await reportApi.relockWeek(activeInternship._id, weekNum);
      if (res.success) {
        showToast(`Đã khóa lại Tuần ${weekNum} thành công.`, 'success');
        fetchReports();
      }
    } catch (err) {
      showToast(err.message || 'Không thể khóa lại tuần', 'error');
    }
  };

  const studentName = activeInternship.studentId?.userId?.fullName || 'Sinh viên';
  const studentCode = activeInternship.studentId?.studentCode || '—';
  const className = activeInternship.studentId?.className || '—';
  const companyName = activeInternship.companyId?.name || 'Doanh nghiệp';
  const position = activeInternship.position || 'Thực tập sinh';

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Chi Tiết Nhật Ký Thực Tập"
        maxWidth="max-w-4xl"
      >
        <div className="space-y-5 text-xs">
          {/* Thẻ thông tin sinh viên và thực tập */}
          <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#102d7d] text-white font-bold text-lg flex items-center justify-center shadow-2xs shrink-0">
                {studentName.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 text-sm">
                    {studentName}
                  </span>
                  <StatusBadge status={internship.status} size="sm" />
                </div>
                <div className="text-xs text-slate-500 font-mono flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="font-bold text-[#102d7d]">
                    MSSV: {studentCode}
                  </span>
                  <span>•</span>
                  <span>Lớp: {className}</span>
                  {internship.secondStudentId && (
                    <>
                      <span>•</span>
                      <span className="text-slate-600">
                        SV2: {internship.secondStudentId.userId?.fullName} ({internship.secondStudentId.studentCode})
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right text-xs text-slate-500 shrink-0">
              <div>Đơn vị: <strong className="text-slate-900">{companyName}</strong></div>
              <div>Vị trí: <strong className="text-slate-800">{position}</strong></div>
              <div>Chu kỳ nộp: <strong className="text-[#102d7d]">{internship.reportCycle || 1} tuần/lần</strong></div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                {formatDate(internship.startDate)} — {formatDate(internship.endDate)}
              </div>
            </div>
          </div>

          {/* Tiêu đề phụ và nút làm mới */}
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2 text-slate-800 font-bold text-xs uppercase tracking-wider">
              <BookOpen className="w-4 h-4 text-[#102d7d]" />
              <span>Tiến Độ Nhật Ký Từng Tuần ({reports.length}/{allWeeks.length || totalWeeks} tuần đã nộp)</span>
            </div>
            <button
              type="button"
              onClick={fetchReports}
              disabled={loading}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              title="Làm mới danh sách nhật ký"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Bảng dữ liệu hoặc trạng thái trống */}
          {loading ? (
            <div className="p-4 bg-white rounded-2xl border border-slate-200/80">
              <LoadingSkeleton rows={4} cols={5} />
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[750px]">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-4 pl-5 text-center w-24">Tuần</th>
                      <th className="py-3 px-4 w-44">Thời gian</th>
                      <th className="py-3 px-4 min-w-[200px]">Nội dung nhật ký</th>
                      <th className="py-3 px-4 w-36">File đính kèm</th>
                      <th className="py-3 px-4 w-36">Trạng thái tuần</th>
                      <th className="py-3 px-4 pr-5 text-right w-44">Thao tác GVHD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {allWeeks.map((week) => {
                      const report = reportMap[week.weekNumber];
                      const fileName = report?.file?.originalName || report?.file?.fileName;
                      const fileUrl = report?.file?.fileUrl ? getFileUrl(report.file.fileUrl) : '';

                      const displayStartDate = report?.weekStartDate || week.defaultStartDate;
                      const displayEndDate = report?.weekEndDate || week.defaultEndDate;
                      const isEnded = isWeekEnded(displayEndDate);

                      // Kiểm tra xem tuần này có đang được mở khóa ngoại lệ không
                      const unlockedEntry = (unlockedWeeksList || []).find(
                        (uw) => uw.weekNumber === week.weekNumber && (uw.status === 'UNLOCKED' || (!uw.relockedAt && uw.status !== 'RELOCKED'))
                      );
                      const isUnlocked = Boolean(unlockedEntry);
                      const isLateSubmitted = report?.status === 'LATE_SUBMITTED' || report?.isLateSubmission || unlockedEntry?.status === 'LATE_SUBMITTED';

                      return (
                        <tr
                          key={week.weekNumber}
                          className={`transition-colors ${
                            isUnlocked
                              ? 'bg-amber-50/40 hover:bg-amber-50/70'
                              : isLateSubmitted
                              ? 'bg-blue-50/30 hover:bg-blue-50/60'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* 1. Tuần */}
                          <td className="py-3 px-4 pl-5 text-center whitespace-nowrap">
                            <span className="inline-flex items-center justify-center font-bold text-xs px-2.5 py-1 rounded-xl bg-[#102d7d] text-white font-mono shadow-2xs">
                              {week.label}
                            </span>
                          </td>

                          {/* 2. Thời gian */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 font-mono">
                              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>
                                {displayStartDate && displayEndDate
                                  ? `${formatDate(displayStartDate)} — ${formatDate(displayEndDate)}`
                                  : displayStartDate
                                  ? formatDate(displayStartDate)
                                  : '—'}
                              </span>
                            </div>
                            {report?.submittedAt ? (
                              <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                                Nộp: {formatDate(report.submittedAt)}
                              </div>
                            ) : isEnded ? (
                              <div className="text-[10px] text-rose-600 mt-0.5 font-semibold">
                                Đã quá hạn nộp
                              </div>
                            ) : (
                              <div className="text-[10px] text-blue-600 mt-0.5 font-medium">
                                Đang trong hạn nộp
                              </div>
                            )}
                          </td>

                          {/* 3. Nội dung */}
                          <td className="py-3 px-4">
                            {report ? (
                              <div className="space-y-0.5 max-w-md">
                                <div className="font-bold text-slate-900 line-clamp-1" title={report.title}>
                                  {report.title}
                                </div>
                                {report.content ? (
                                  <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed" title={report.content}>
                                    {report.content}
                                  </p>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">Không có nội dung mô tả</span>
                                )}
                                {report.lecturerComment && (
                                  <div className="text-[10px] text-blue-700 bg-blue-50/70 border border-blue-200/60 px-2 py-0.5 rounded-md inline-block mt-0.5">
                                    <strong>Nhận xét GV:</strong> {report.lecturerComment}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-xs">
                                Chưa nộp nhật ký
                              </span>
                            )}
                          </td>

                          {/* 4. File đính kèm */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            {fileName ? (
                              fileUrl ? (
                                <a
                                  href={fileUrl}
                                  onClick={(e) => handleSecuredFileClick(e, report?.file?.fileUrl, fileName)}
                                  className="inline-flex items-center gap-1.5 text-xs text-[#102d7d] hover:underline font-semibold max-w-[150px] truncate cursor-pointer"
                                  title={`Xem/tải file: ${fileName}`}
                                >
                                  <Paperclip className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                  <span className="truncate">{fileName}</span>
                                </a>
                              ) : (
                                <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 max-w-[150px] truncate" title={fileName}>
                                  <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span className="truncate">{fileName}</span>
                                </div>
                              )
                            ) : (
                              <span className="text-slate-300 font-mono">—</span>
                            )}
                          </td>

                          {/* 5. Trạng thái tuần & nộp */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="space-y-1">
                              {/* Huy hiệu khóa / mở khóa */}
                              {isUnlocked ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                  <Unlock className="w-3 h-3 text-amber-600" />
                                  <span>Đã mở khóa</span>
                                </span>
                              ) : isLateSubmitted ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-100 text-[#123891] border border-blue-300">
                                  <CheckCircle2 className="w-3 h-3 text-blue-600" />
                                  <span>Đã nộp bổ sung</span>
                                </span>
                              ) : isEnded && !report ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-300">
                                  <Lock className="w-3 h-3 text-slate-500" />
                                  <span>Đã khóa</span>
                                </span>
                              ) : null}

                              {/* Huy hiệu trạng thái duyệt nếu có báo cáo */}
                              {report ? (
                                <div>
                                  <StatusBadge status={report.status} size="sm" />
                                  {report.lecturerScore !== null && report.lecturerScore !== undefined && (
                                    <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                                      Điểm: {Number(report.lecturerScore).toFixed(1)}/10
                                    </div>
                                  )}
                                </div>
                              ) : !isEnded && !isUnlocked ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-50 text-slate-500 border border-slate-200">
                                  Chưa nộp
                                </span>
                              ) : null}
                            </div>
                          </td>

                          {/* 6. Thao tác GVHD: Xem chi tiết & Mở khóa tuần */}
                          <td className="py-3 px-4 pr-5 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {report && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedReport(report);
                                    setDetailModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#102d7d] bg-blue-50 hover:bg-blue-100 rounded-lg transition cursor-pointer"
                                  title="Xem chi tiết nhật ký tuần này"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Chi tiết</span>
                                </button>
                              )}

                              {/* Nút Mở khóa tuần (nếu tuần đã kết thúc và chưa mở khóa) */}
                              {isEnded && !isUnlocked && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenUnlockModal(week.weekNumber)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition cursor-pointer shadow-2xs"
                                  title="Mở khóa tuần để sinh viên có thể nộp bổ sung hoặc chỉnh sửa"
                                >
                                  <Unlock className="w-3.5 h-3.5 text-amber-700" />
                                  <span>Mở khóa tuần</span>
                                </button>
                              )}

                              {/* Nút Khóa lại tuần (nếu tuần đang được mở khóa) */}
                              {isUnlocked && (
                                <button
                                  type="button"
                                  onClick={() => handleRelockWeek(week.weekNumber)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition cursor-pointer"
                                  title="Khóa lại tuần này"
                                >
                                  <Lock className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Khóa lại</span>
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
            </div>
          )}

          {/* Chân trang */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <div className="text-slate-500 text-xs">
              {reports.length > 0 ? (
                <span>
                  Đã ghi nhận <strong>{reports.length}</strong> bản nhật ký thực tập.
                </span>
              ) : (
                <span>Chưa có dữ liệu nhật ký.</span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal chi tiết báo cáo tuần */}
      <StudentReportDetailModal
        isOpen={detailModalOpen}
        onClose={() => {
          setDetailModalOpen(false);
          setSelectedReport(null);
        }}
        report={selectedReport}
      />

      {/* Modal xác nhận mở khóa tuần nhật ký */}
      {unlockConfirmModalOpen && (
        <Modal
          isOpen={unlockConfirmModalOpen}
          onClose={() => {
            if (!unlocking) {
              setUnlockConfirmModalOpen(false);
              setSelectedWeekToUnlock(null);
            }
          }}
          title="Xác Nhận Mở Khóa Tuần Nhật Ký Thực Tập"
          maxWidth="max-w-md"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-sm text-amber-950">
                  Mở khóa Tuần {selectedWeekToUnlock}
                </div>
                <p className="leading-relaxed text-xs text-amber-900">
                  Bạn có chắc chắn muốn mở khóa tuần này để sinh viên có thể bổ sung hoặc chỉnh sửa nhật ký thực tập đã nộp trễ không?
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Lý do mở khóa ngoại lệ <span className="text-slate-400 font-normal">(Tùy chọn)</span>
              </label>
              <textarea
                rows={2}
                value={unlockReason}
                onChange={(e) => setUnlockReason(e.target.value)}
                placeholder="Ví dụ: Sinh viên có đơn xin phép nộp trễ vì lý do sức khỏe..."
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={unlocking}
                onClick={() => {
                  setUnlockConfirmModalOpen(false);
                  setSelectedWeekToUnlock(null);
                }}
                className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={unlocking}
                onClick={handleConfirmUnlock}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {unlocking ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang mở khóa...</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Xác nhận mở khóa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

export default StudentInternshipDiaryModal;
