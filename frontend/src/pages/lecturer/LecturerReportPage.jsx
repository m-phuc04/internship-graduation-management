import React, { useState, useEffect, useCallback, useRef } from 'react';
import reportApi from '../../api/reportApi';
import internshipApi from '../../api/internshipApi';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import SearchInput from '../../components/common/SearchInput';
import StatusBadge from '../../components/common/StatusBadge';
import Pagination from '../../components/common/Pagination';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import EmptyState from '../../components/common/EmptyState';
import LecturerReviewReportModal from '../../components/reports/LecturerReviewReportModal';

import {
  BookOpen,
  Paperclip,
  Award,
} from 'lucide-react';

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'SUBMITTED', label: 'Đã nộp' },
  { value: 'LATE_SUBMITTED', label: 'Nộp bổ sung' },
  { value: 'UNSUBMITTED', label: 'Chưa nộp' },
  { value: 'APPROVED', label: 'Đã xử lý' },
  { value: 'REJECTED', label: 'Yêu cầu chỉnh sửa' },
];

const DOCUMENT_CATEGORY_OPTIONS = [
  { value: '', label: 'Tất cả phân loại' },
  { value: 'Báo cáo thực tập', label: 'Báo cáo thực tập' },
  { value: 'Báo cáo tuần', label: 'Báo cáo tuần' },
  { value: 'Đề cương thực tập', label: 'Đề cương thực tập' },
  { value: 'Phiếu khảo sát', label: 'Phiếu khảo sát' },
  { value: 'Báo cáo tiến độ', label: 'Báo cáo tiến độ' },
  { value: 'Báo cáo tổng kết', label: 'Báo cáo tổng kết' },
  { value: 'Tài liệu minh chứng', label: 'Tài liệu minh chứng' },
  { value: 'Khác', label: 'Khác' },
];

const REPORT_STATUS_CONFIG = {
  SUBMITTED: { label: 'Đã nộp', variant: 'info' },
  LATE_SUBMITTED: { label: 'Nộp bổ sung', variant: 'warning' },
  APPROVED: { label: 'Đã xử lý', variant: 'success' },
  REJECTED: { label: 'Yêu cầu chỉnh sửa', variant: 'danger' },
  NEEDS_REVISION: { label: 'Yêu cầu chỉnh sửa', variant: 'danger' },
  REVIEWING: { label: 'Đang xem xét', variant: 'warning' },
  DRAFT: { label: 'Chưa nộp (Bản nháp)', variant: 'default' },
  WAITING_STUDENT_2: { label: 'Chờ SV2 xác nhận', variant: 'warning' },
};

const LecturerReportPage = () => {
  const { user } = useAuth();
  const { currentTerm, loading: termLoading } = useAcademicTerm();
  const fetchReqRef = useRef(0);
  const [lecturerInfo, setLecturerInfo] = useState(null);
  const [reports, setReports] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);

  // Tìm kiếm và lọc dữ liệu
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [fileCategory, setFileCategory] = useState('');
  const [page, setPage] = useState(1);

  // Modal xử lý
  const [selectedReport, setSelectedReport] = useState(null);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);

  const { showToast } = useToast();

  useEffect(() => {
    setPage(1);
    setReports([]);
    setPagination(null);
  }, [currentTerm?._id]);

  useEffect(() => {
    if (termLoading || !currentTerm?._id) return;
    const fetchLecturerProfile = async () => {
      try {
        const res = await internshipApi.getSupervised({ limit: 1, academicTermId: currentTerm._id });
        if (res.success && res.lecturer) {
          setLecturerInfo(res.lecturer);
        }
      } catch (err) {
        // Dự phòng sử dụng thông tin người dùng từ context xác thực
      }
    };
    fetchLecturerProfile();
  }, [termLoading, currentTerm?._id]);

  const fetchReports = useCallback(async () => {
    if (termLoading) return;
    if (!currentTerm?._id) {
      setLoading(false);
      return;
    }
    const reqId = ++fetchReqRef.current;
    setLoading(true);
    try {
      const res = await reportApi.getForLecturer({
        page,
        limit: 10,
        search,
        status,
        fileCategory,
        academicTermId: currentTerm._id,
      });

      if (reqId !== fetchReqRef.current) return;

      if (res.success) {
        setReports(res.data || []);
        const pag = res.pagination || null;
        setPagination(pag);
        if (pag && pag.totalPages > 0 && page > pag.totalPages) {
          setPage(pag.totalPages);
        }
      }
    } catch (err) {
      if (reqId !== fetchReqRef.current) return;
      showToast(err.message || 'Không thể tải danh sách báo cáo', 'error');
    } finally {
      if (reqId === fetchReqRef.current) setLoading(false);
    }
  }, [page, search, status, fileCategory, termLoading, currentTerm?._id, showToast]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const handleFilterChange = (setter, val) => {
    setter(val);
    setPage(1);
  };

  const getCategoryBadge = (report) => {
    if (report.reportType === 'FINAL') {
      return 'Báo cáo thực tập';
    }
    const cat = report.fileCategory || report.file?.category || report.category;
    if (cat && cat !== 'Báo cáo tuần') {
      return cat;
    }
    if (report.weekNumber) {
      return `Tuần ${report.weekNumber}`;
    }
    return cat || (report.reportType === 'WEEKLY' ? 'Báo cáo tuần' : 'Nhật ký');
  };

  const formatDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  return (
    <div className="space-y-6">
      {/* Banner tiêu đề */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#0d2a75] via-[#123891] to-[#005BAA] text-white flex items-center justify-center font-bold text-xl shadow-md shadow-blue-200 shrink-0">
            <BookOpen className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 leading-tight">
              Nhật Ký Thực Tập Sinh Viên Hướng Dẫn
            </h1>
            <div className="text-xs text-slate-500 font-medium mt-1 flex flex-wrap items-center gap-2">
              <span>
                Giảng viên:{' '}
                <strong className="text-slate-800">
                  {lecturerInfo?.academicTitle ? `${lecturerInfo.academicTitle} ` : ''}
                  {lecturerInfo?.userId?.fullName || user?.fullName}
                </strong>
              </span>
              
            </div>
          </div>
        </div>
      </div>

      {/* 1. Hàng trên: Ô tìm kiếm độc lập hoàn toàn chiếm trọn chiều rộng */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
        <SearchInput
          value={search}
          onChange={(val) => handleFilterChange(setSearch, val)}
          placeholder="Tìm theo MSSV, Tên SV, Tiêu đề nhật ký..."
          className="w-full"
        />
      </div>

      {/* 2. Hàng dưới: Thanh công cụ gồm 2 bộ lọc: Trạng thái và Phân loại tài liệu */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <select
            value={status}
            onChange={(e) => handleFilterChange(setStatus, e.target.value)}
            className="w-full py-2.5 px-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition cursor-pointer shadow-2xs"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <select
            value={fileCategory}
            onChange={(e) => handleFilterChange(setFileCategory, e.target.value)}
            className="w-full py-2.5 px-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#123891]/20 focus:border-[#123891] transition cursor-pointer shadow-2xs"
          >
            {DOCUMENT_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bảng báo cáo thực tập */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        {loading ? (
          <div className="p-6">
            <LoadingSkeleton rows={5} cols={5} />
          </div>
        ) : reports.length === 0 ? (
          <EmptyState
            title="Chưa có nhật ký nào"
            description="Hiện không tìm thấy nhật ký nào của sinh viên phù hợp với bộ lọc hoặc sinh viên chưa nộp/chưa hoàn tất xác nhận."
          />
        ) : (<>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[800px] text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3.5 px-4 pl-6 min-w-[200px]">Sinh viên</th>
                  <th className="py-3.5 px-4 whitespace-nowrap w-28">Loại / Tuần</th>
                  <th className="py-3.5 px-4 min-w-[220px]">Tiêu đề nhật ký</th>
                  <th className="py-3.5 px-4 whitespace-nowrap w-40">Thời gian nộp</th>
                  <th className="py-3.5 px-4 whitespace-nowrap w-36">Trạng thái</th>
                  <th className="py-3.5 px-4 pr-6 text-right whitespace-nowrap w-28"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {reports.map((report) => (
                  <tr
                    key={report._id}
                    className="hover:bg-slate-50/80 transition-colors group"
                  >
                    {/* Thông tin sinh viên */}
                    <td className="py-3.5 px-4 pl-6">
                      <div className="font-semibold text-slate-900 text-xs">
                        {report.studentId?.userId?.fullName}
                        <span className="text-[11px] text-[#102d7d] font-mono ml-1">
                          ({report.studentId?.studentCode})
                        </span>
                      </div>
                      {report.secondStudentId && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          + SV2: {report.secondStudentId?.userId?.fullName} ({report.secondStudentId?.studentCode})
                        </div>
                      )}
                    </td>

                    {/* Loại báo cáo */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-[#102d7d] border border-blue-200/60 font-mono">
                        {getCategoryBadge(report)}
                      </span>
                    </td>

                    {/* Tiêu đề */}
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 text-xs truncate max-w-sm">
                        {report.title}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-[11px] text-slate-400 truncate">
                          {report.internshipId?.companyId?.name || 'Doanh nghiệp'}
                        </span>
                        {report.file?.originalName && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-[#102d7d] font-semibold bg-blue-50 px-2 py-0.5 rounded-md truncate max-w-[220px]">
                            <Paperclip className="w-3 h-3 shrink-0" />
                            <span className="truncate">{report.file.originalName}</span>
                            {(report.file?.category || report.fileCategory) && (
                              <span className="ml-1 text-[9px] font-normal px-1.5 py-0.2 bg-blue-100 text-[#0d2a75] rounded-sm shrink-0">
                                {report.file?.category || report.fileCategory}
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Thời gian nộp */}
                    <td className="py-3.5 px-4 whitespace-nowrap text-xs text-slate-600">
                      <div>{formatDate(report.submittedAt || report.createdAt)}</div>
                      {report.student2ConfirmedAt && (
                        <div className="text-[10px] text-emerald-600">
                          SV2 duyệt: {formatDate(report.student2ConfirmedAt)}
                        </div>
                      )}
                    </td>

                    {/* Trạng thái (Huy hiệu chỉ đọc) */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusBadge
                        status={report.status}
                        label={REPORT_STATUS_CONFIG[report.status]?.label || report.status}
                        variant={REPORT_STATUS_CONFIG[report.status]?.variant}
                        size="sm"
                      />
                    </td>

                    {/* Actions: Dedicated "Đánh giá" Button */}
                    <td className="py-3.5 px-4 pr-6 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReport(report);
                          setReviewModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#123891] hover:bg-[#102d7d] text-white text-xs font-bold shadow-2xs transition-all active:scale-95 cursor-pointer"
                        title="Đánh giá & Xem xét Nhật ký Thực tập"
                      >
                        <Award className="w-3.5 h-3.5" />
                        <span>Đánh giá</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Danh sách thẻ Mobile (< 768px) */}
          <div className="md:hidden divide-y divide-slate-100">
            {reports.map((report) => (
              <div
                key={report._id}
                className="p-4 space-y-3 bg-white hover:bg-slate-50/60 transition"
              >
                {/* Tiêu đề: Tên sinh viên + Huy hiệu trạng thái */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 text-xs">
                      {report.studentId?.userId?.fullName}
                      <span className="text-[11px] text-[#102d7d] font-mono ml-1">
                        ({report.studentId?.studentCode})
                      </span>
                    </div>
                    {report.secondStudentId && (
                      <div className="text-[10.5px] text-slate-500 mt-0.5">
                        + SV2: {report.secondStudentId?.userId?.fullName} ({report.secondStudentId?.studentCode})
                      </div>
                    )}
                  </div>
                  <StatusBadge
                    status={report.status}
                    label={REPORT_STATUS_CONFIG[report.status]?.label || report.status}
                    variant={REPORT_STATUS_CONFIG[report.status]?.variant}
                    size="sm"
                  />
                </div>

                {/* Huy hiệu Tuần / Loại & Tiêu đề */}
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-[#102d7d] border border-blue-200/60 font-mono">
                      {getCategoryBadge(report)}
                    </span>
                    <span className="text-[11px] text-slate-400 truncate">
                      {report.internshipId?.companyId?.name || 'Doanh nghiệp'}
                    </span>
                  </div>
                  <h4 className="font-semibold text-slate-900 text-xs leading-snug line-clamp-2">
                    {report.title}
                  </h4>
                </div>

                {/* File đính kèm, ngày nộp & nút thao tác chuyên dụng */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                  {report.file?.originalName ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#102d7d] font-semibold bg-blue-50 px-2 py-1 rounded-lg truncate max-w-[180px]">
                      <Paperclip className="w-3 h-3 shrink-0" />
                      <span className="truncate">{report.file.originalName}</span>
                    </span>
                  ) : (
                    <span className="text-slate-400 italic text-[10.5px]">Không đính kèm file</span>
                  )}

                  <div className="flex items-center gap-2.5">
                    <span className="text-right text-slate-500 font-mono text-[10.5px]">
                      {formatDate(report.submittedAt || report.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedReport(report);
                        setReviewModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#123891] hover:bg-[#102d7d] text-white text-[11px] font-bold shadow-2xs transition-all active:scale-95 cursor-pointer"
                      title="Đánh giá & Xem xét Nhật ký Thực tập"
                    >
                      <Award className="w-3 h-3" />
                      <span>Đánh giá</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>)}

        {/* Phân trang */}
        {pagination && pagination.total > 10 && (
          <div className="border-t border-slate-100 bg-slate-50/50 px-4">
            <Pagination
              pagination={pagination}
              onPageChange={setPage}
              itemLabel="tài liệu"
            />
          </div>
        )}
      </div>

      {/* Modal đánh giá */}
      <LecturerReviewReportModal
        isOpen={reviewModalOpen}
        onClose={() => {
          setReviewModalOpen(false);
          setSelectedReport(null);
        }}
        report={selectedReport}
        onReviewed={fetchReports}
      />
    </div>
  );
};

export default LecturerReportPage;
