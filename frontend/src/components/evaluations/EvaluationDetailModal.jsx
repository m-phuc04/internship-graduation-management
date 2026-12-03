import React from 'react';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';
import IUHLogo from '../common/IUHLogo';
import {
  Building2,
  CheckCircle2,
  Users,
  Briefcase,
  UserCheck,
  Trash2,
  EyeOff,
  Clock,
  Info,
  AlertTriangle,
} from 'lucide-react';

const hasValue = (val) => val !== undefined && val !== null && String(val).trim() !== '';

const normalizeText = (val) => (hasValue(val) ? String(val).trim() : '');

const formatDate = (d, withTime = false) => {
  if (!d) return null;
  const dateObj = new Date(d);
  if (isNaN(dateObj.getTime())) return null;
  const dateStr = dateObj.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  if (withTime) {
    const timeStr = dateObj.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${timeStr} • ${dateStr}`;
  }
  return dateStr;
};

const isSafeHttpUrl = (url) => {
  if (!hasValue(url)) return false;
  return /^https?:\/\//i.test(String(url).trim());
};

const EvaluationDetailModal = ({ isOpen, onClose, internship, onDeleteEvaluation }) => {
  if (!internship) return null;

  const ev = internship.evaluation;
  const isCompleted =
    internship?.status === 'COMPLETED' ||
    ev?.status === 'CONFIRMED' ||
    ev?.status === 'COMPLETED';

  // Đọc trạng thái thống nhất từ Backend (có fallback an toàn khi mở từ nguồn khác)
  const isHidden =
    internship?.scorePublishStatus === 'HIDDEN' || ev?.scorePublishStatus === 'HIDDEN';
  const isPublished =
    !isHidden &&
    Boolean(
      internship?.scorePublishStatus === 'PUBLISHED' ||
        ev?.scorePublishStatus === 'PUBLISHED' ||
        internship?.isScorePublished ||
        ev?.isScorePublished
    );
  const rawEvalStatus = internship?.evaluationStatus || ev?.status || 'UNASSESSED';
  const isStatusInconsistent =
    typeof internship?.isStatusInconsistent === 'boolean'
      ? internship.isStatusInconsistent
      : Boolean(ev && (isPublished || isHidden) && rawEvalStatus !== 'CONFIRMED');
  const statusInconsistencyReason =
    internship?.statusInconsistencyReason ||
    (isStatusInconsistent
      ? `Dữ liệu lịch sử chưa đồng bộ: hồ sơ đang ở trạng thái "${
          isHidden ? 'Đã ẩn điểm' : 'Đã công bố điểm'
        }" nhưng trạng thái phiếu đánh giá gốc trong cơ sở dữ liệu vẫn là "${rawEvalStatus}".`
      : null);
  const effectiveEvaluationStatus =
    internship?.effectiveEvaluationStatus ||
    (!ev ? 'UNASSESSED' : isStatusInconsistent ? 'INCONSISTENT' : rawEvalStatus);
  const hasValidScore = Boolean(
    ev?.score !== undefined && ev?.score !== null && !isNaN(Number(ev?.score))
  );
  const isItemPass = Boolean(internship?.isPass);
  const isItemFail = Boolean(internship?.isFail);

  const student1 = internship.studentId;
  const student2 =
    internship.secondStudentId && typeof internship.secondStudentId === 'object'
      ? internship.secondStudentId
      : null;
  const company =
    internship.companyId && typeof internship.companyId === 'object'
      ? internship.companyId
      : null;
  const lecturer =
    internship.lecturerId && typeof internship.lecturerId === 'object'
      ? internship.lecturerId
      : null;
  const academicTerm =
    internship.academicTermId && typeof internship.academicTermId === 'object'
      ? internship.academicTermId
      : null;

  const companyName = normalizeText(company?.name || company?.companyName);
  const mentorName = normalizeText(internship.mentorName);
  const mentorPosition = normalizeText(internship.mentorPosition);
  const mentorEmail = normalizeText(internship.mentorEmail);
  const mentorPhone = normalizeText(internship.mentorPhone);

  // A. Thông tin doanh nghiệp (chỉ lấy từ bản ghi Company gắn với Internship)
  const companyContactPerson = normalizeText(company?.contactPerson);
  const companyContactEmail = normalizeText(company?.contactEmail);
  const companyEmail = normalizeText(company?.email);

  const companyFields = [
    companyName ? { label: 'Tên doanh nghiệp', value: companyName, strong: true, spanFull: true } : null,
    hasValue(company?.code) ? { label: 'Mã doanh nghiệp', value: normalizeText(company.code), mono: true } : null,
    hasValue(company?.address) ? { label: 'Địa chỉ', value: normalizeText(company.address), spanFull: true } : null,
    companyEmail ? { label: 'Email doanh nghiệp', value: companyEmail, mono: true } : null,
    hasValue(company?.phone) ? { label: 'Số điện thoại', value: normalizeText(company.phone), mono: true } : null,
    hasValue(company?.website) ? { label: 'Website', value: normalizeText(company.website), isLink: true } : null,
    companyContactPerson && companyContactPerson.toLowerCase() !== mentorName.toLowerCase()
      ? { label: 'Người liên hệ', value: companyContactPerson }
      : null,
    companyContactEmail &&
    companyContactEmail.toLowerCase() !== mentorEmail.toLowerCase() &&
    companyContactEmail.toLowerCase() !== companyEmail.toLowerCase()
      ? { label: 'Email người liên hệ', value: companyContactEmail, mono: true }
      : null,
    hasValue(company?.description)
      ? { label: 'Mô tả doanh nghiệp', value: normalizeText(company.description), spanFull: true, multiline: true }
      : null,
  ].filter(Boolean);

  // B. Thông tin thực tập (từ bản ghi Internship)
  const startDateStr = formatDate(internship.startDate);
  const endDateStr = formatDate(internship.endDate);
  const registeredAtStr = formatDate(internship.createdAt);
  const durationStr =
    internship.durationInWeeks !== undefined &&
    internship.durationInWeeks !== null &&
    !isNaN(Number(internship.durationInWeeks))
      ? `${Number(internship.durationInWeeks)} tuần`
      : null;

  const internshipFields = [
    hasValue(internship.position)
      ? { label: 'Vị trí thực tập', value: normalizeText(internship.position), strong: true, spanFull: true }
      : null,
    startDateStr ? { label: 'Thời gian bắt đầu', value: startDateStr } : null,
    endDateStr ? { label: 'Thời gian kết thúc', value: endDateStr } : null,
    durationStr ? { label: 'Thời lượng thực tập', value: durationStr } : null,
    registeredAtStr ? { label: 'Ngày gửi đăng ký', value: registeredAtStr } : null,
  ].filter(Boolean);

  const registrationNote = normalizeText(internship.registrationNote);

  // C. Người hướng dẫn / Người đánh giá tại doanh nghiệp (từ form đăng ký TTDN)
  const mentorFields = [
    mentorName ? { label: 'Họ và tên', value: mentorName, strong: true } : null,
    mentorPosition ? { label: 'Chức vụ / Bộ phận', value: mentorPosition } : null,
    mentorEmail ? { label: 'Email', value: mentorEmail, mono: true } : null,
    mentorPhone ? { label: 'Số điện thoại', value: mentorPhone, mono: true } : null,
  ].filter(Boolean);

  // D. Thông tin bổ sung (Học kỳ, GVGS, Thành viên nhóm SV2 nếu có)
  const lecturerFullName = normalizeText(
    [lecturer?.academicTitle, lecturer?.userId?.fullName].filter(hasValue).join(' ')
  );
  const termDisplay = normalizeText(
    [academicTerm?.name, academicTerm?.academicYear ? `(${academicTerm.academicYear})` : '']
      .filter(hasValue)
      .join(' ')
  );

  const extraFields = [
    termDisplay ? { label: 'Học kỳ thực tập', value: termDisplay } : null,
    lecturerFullName ? { label: 'Giảng viên giám sát', value: lecturerFullName, strong: true } : null,
    hasValue(lecturer?.userId?.email)
      ? { label: 'Email giảng viên', value: normalizeText(lecturer.userId.email), mono: true }
      : null,
  ].filter(Boolean);

  const publishHistory =
    internship?.publishHistory && internship.publishHistory.length > 0
      ? internship.publishHistory
      : ev?.publishHistory || [];

  const editHistory = Array.isArray(ev?.editHistory) ? ev.editHistory : [];

  const headerMetaParts = [
    hasValue(student1?.studentCode) ? (
      <span key="code">
        MSSV: <strong>{student1.studentCode}</strong>
      </span>
    ) : null,
    hasValue(student1?.className) ? (
      <span key="class">
        Lớp: <strong>{student1.className}</strong>
      </span>
    ) : null,
    hasValue(internship.position) ? (
      <span key="position">
        Vị trí: <strong>{internship.position}</strong>
      </span>
    ) : null,
  ].filter(Boolean);

  const submittedDateStr = formatDate(ev?.submittedAt || ev?.createdAt);

  const renderStudentCard = (studentObj, roleLabel) => {
    if (!studentObj) return null;
    const fullName = normalizeText(studentObj.userId?.fullName);
    const code = normalizeText(studentObj.studentCode);
    const className = normalizeText(studentObj.className);
    const email = normalizeText(studentObj.userId?.email);
    const phone = normalizeText(studentObj.userId?.phone);

    const items = [
      fullName ? { label: 'Họ và tên', value: fullName, strong: true } : null,
      code ? { label: 'MSSV', value: code, mono: true } : null,
      className ? { label: 'Lớp', value: className } : null,
      email ? { label: 'Email', value: email, mono: true } : null,
      phone ? { label: 'Số điện thoại', value: phone, mono: true } : null,
    ].filter(Boolean);

    if (items.length === 0) return null;

    return (
      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1.5">
        <div className="text-[11px] font-bold text-[#123891] uppercase">{roleLabel}</div>
        <div className="space-y-1 text-slate-700">
          {items.map((item) => (
            <div key={item.label} className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-slate-500">{item.label}:</span>
              <span
                className={`${item.strong ? 'font-bold text-slate-900' : 'font-medium text-slate-800'} ${
                  item.mono ? 'font-mono' : ''
                }`}
              >
                {item.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const hasRegistrationData =
    companyFields.length > 0 ||
    internshipFields.length > 0 ||
    Boolean(registrationNote) ||
    mentorFields.length > 0 ||
    Boolean(student2) ||
    extraFields.length > 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Chi tiết Phiếu Đánh giá Thực tập Doanh nghiệp (Khoa CNTT - IUH)"
      maxWidth="max-w-4xl"
    >
      <div className="space-y-5 text-xs max-h-[78vh] overflow-y-auto pr-1">
        {/* Banner tóm tắt thông tin sinh viên, điểm và trạng thái */}
            <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 text-[#123891] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <IUHLogo className="h-10 w-auto object-contain" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {hasValue(student1?.userId?.fullName) && (
                      <span className="font-bold text-slate-900 text-base">
                        {student1.userId.fullName}
                      </span>
                    )}
                    <StatusBadge
                      status={effectiveEvaluationStatus}
                      variant={isStatusInconsistent ? 'warning' : 'default'}
                      size="sm"
                    />
                    {isItemPass ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        <span>Đạt</span>
                      </span>
                    ) : isItemFail ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                        Không đạt
                      </span>
                    ) : null}
                    {isHidden ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 inline-flex items-center gap-1">
                        <EyeOff className="w-3 h-3 text-amber-600" />
                        <span>Đã ẩn điểm</span>
                      </span>
                    ) : isPublished ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        <span>Đã công bố điểm</span>
                      </span>
                    ) : hasValidScore ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                        Chưa công bố điểm
                      </span>
                    ) : null}
                  </div>

                  {headerMetaParts.length > 0 && (
                    <div className="text-xs text-slate-600 font-mono mt-0.5 flex flex-wrap items-center gap-x-1.5">
                      {headerMetaParts.map((part, idx) => (
                        <React.Fragment key={idx}>
                          {idx > 0 && <span>•</span>}
                          {part}
                        </React.Fragment>
                      ))}
                    </div>
                  )}

                  {student2 && hasValue(student2.userId?.fullName) && (
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      SV2: <strong className="text-slate-800">{student2.userId.fullName}</strong>
                      {hasValue(student2.studentCode) && (
                        <span className="font-mono ml-1">({student2.studentCode})</span>
                      )}
                    </div>
                  )}

                  {companyName && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Doanh nghiệp: <strong>{companyName}</strong>
                    </div>
                  )}
                </div>
              </div>

              {ev && (
                <div className="text-right shrink-0">
                  <div className="text-xl font-extrabold text-[#102d7d] bg-blue-100 px-3.5 py-1 rounded-xl border border-blue-300/60 inline-block">
                    {Number(ev.score) % 1 === 0 ? Number(ev.score).toFixed(1) : ev.score} / 10{' '}
                    <span className="text-xs font-semibold">điểm</span>
                  </div>
                  {submittedDateStr && (
                    <div className="text-[10px] text-slate-500 mt-1">Ngày gửi: {submittedDateStr}</div>
                  )}
                </div>
              )}
            </div>

            {isStatusInconsistent && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5 text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-bold text-amber-900">
                    Cảnh báo dữ liệu lịch sử chưa đồng bộ trạng thái
                  </div>
                  <p className="text-amber-800 leading-relaxed">
                    {statusInconsistencyReason} Hệ thống giữ nguyên dữ liệu lịch sử (không tự động ghi đè điểm hay lịch sử) để quản trị viên xác minh và chuẩn hóa.
                  </p>
                </div>
              </div>
            )}

            {!ev && (
              <div className="p-4 text-center text-slate-500 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                Sinh viên này chưa có kết quả đánh giá từ Giảng viên Giám sát.
              </div>
            )}

            {/* Nội dung thông tin đăng ký TTDN thực tế của sinh viên */}
            <div className="space-y-4">
              {!hasRegistrationData && (
                <div className="p-6 text-center text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  Không có dữ liệu đăng ký thực tập doanh nghiệp được lưu cho hồ sơ này.
                </div>
              )}

              {/* A. Thông tin doanh nghiệp */}
              {companyFields.length > 0 && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-2xs">
                  <div className="font-bold text-slate-900 uppercase text-[11px] pb-1.5 border-b border-slate-100 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-[#123891]" />
                    <span>Thông tin Doanh nghiệp</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700">
                    {companyFields.map((field) => (
                      <div key={field.label} className={field.spanFull ? 'sm:col-span-2' : ''}>
                        <span className="text-slate-500 block text-[11px] mb-0.5">{field.label}</span>
                        {field.isLink && isSafeHttpUrl(field.value) ? (
                          <a
                            href={field.value}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[#123891] hover:underline break-all"
                          >
                            {field.value}
                          </a>
                        ) : field.multiline ? (
                          <p className="p-2.5 rounded-xl bg-slate-50 text-slate-700 leading-relaxed whitespace-pre-line">
                            {field.value}
                          </p>
                        ) : (
                          <span
                            className={`${
                              field.strong ? 'font-bold text-slate-900' : 'font-medium text-slate-800'
                            } ${field.mono ? 'font-mono' : ''} break-words`}
                          >
                            {field.value}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* B. Thông tin thực tập */}
              {(internshipFields.length > 0 || registrationNote) && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-2xs">
                  <div className="font-bold text-slate-900 uppercase text-[11px] pb-1.5 border-b border-slate-100 flex items-center gap-1.5">
                    <Briefcase className="w-4 h-4 text-[#123891]" />
                    <span>Thông tin Thực tập</span>
                  </div>

                  {internshipFields.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700">
                      {internshipFields.map((field) => (
                        <div key={field.label} className={field.spanFull ? 'sm:col-span-2' : ''}>
                          <span className="text-slate-500 block text-[11px] mb-0.5">{field.label}</span>
                          <span
                            className={
                              field.strong ? 'font-bold text-slate-900 text-sm' : 'font-semibold text-slate-800'
                            }
                          >
                            {field.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {registrationNote && (
                    <div className="pt-1">
                      <span className="text-slate-500 block text-[11px] mb-1">
                        Ghi chú / Nội dung đăng ký của sinh viên
                      </span>
                      <p className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-slate-700 leading-relaxed whitespace-pre-line">
                        {registrationNote}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* C. Người hướng dẫn / Người đánh giá tại doanh nghiệp */}
              {mentorFields.length > 0 && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-2xs">
                  <div className="font-bold text-slate-900 uppercase text-[11px] pb-1.5 border-b border-slate-100 flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-[#123891]" />
                    <span>Người hướng dẫn / Người đánh giá tại Doanh nghiệp</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700">
                    {mentorFields.map((field) => (
                      <div key={field.label}>
                        <span className="text-slate-500 block text-[11px] mb-0.5">{field.label}</span>
                        <span
                          className={`${
                            field.strong ? 'font-bold text-slate-900' : 'font-medium text-slate-800'
                          } ${field.mono ? 'font-mono text-[#102d7d]' : ''} break-words`}
                        >
                          {field.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* D. Thành viên nhóm thực tập (khi có cả SV1 và SV2) */}
              {student2 && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3 shadow-2xs">
                  <div className="font-bold text-slate-900 uppercase text-[11px] pb-1.5 border-b border-slate-100 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#123891]" />
                    <span>Thành viên Nhóm Thực tập (SV1 &amp; SV2)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {renderStudentCard(student1, 'Sinh viên 1 (SV1)')}
                    {renderStudentCard(student2, 'Sinh viên 2 (SV2)')}
                  </div>
                </div>
              )}

              {/* E. Thông tin bổ sung */}
              {extraFields.length > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80 space-y-3">
                  <div className="font-bold text-slate-800 uppercase text-[11px] pb-1.5 border-b border-slate-200/70 flex items-center gap-1.5">
                    <Info className="w-4 h-4 text-[#123891]" />
                    <span>Thông tin Bổ sung</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-slate-700">
                    {extraFields.map((field) => (
                      <div key={field.label}>
                        <span className="text-slate-500 block text-[11px] mb-0.5">{field.label}</span>
                        <span
                          className={`${
                            field.strong ? 'font-bold text-slate-900' : 'font-medium text-slate-800'
                          } ${field.mono ? 'font-mono' : ''} break-words`}
                        >
                          {field.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Lịch sử nhập, chỉnh sửa và điều chỉnh điểm */}
              {editHistory.length > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                  <div className="font-bold text-slate-800 uppercase text-[11px] flex items-center gap-1.5 pb-1 border-b border-slate-200">
                    <Clock className="w-3.5 h-3.5 text-[#123891]" />
                    <span>Lịch sử nhập, sửa &amp; điều chỉnh điểm ({editHistory.length})</span>
                  </div>
                  <div className="space-y-1.5">
                    {[...editHistory].reverse().map((h, i) => {
                      const editedAtStr = formatDate(h.editedAt, true);
                      const actionLabel =
                        h.action === 'ADJUST_PUBLISHED'
                          ? 'Điều chỉnh điểm đã công bố'
                          : h.action === 'CONFIRM_PUBLISH'
                          ? 'Xác nhận & công bố'
                          : h.action === 'SAVE_DRAFT' || h.action === 'CREATE'
                          ? 'Lưu điểm nháp'
                          : 'Cập nhật điểm';
                      const badgeCls =
                        h.action === 'ADJUST_PUBLISHED'
                          ? 'bg-amber-100 text-amber-800 border border-amber-200'
                          : h.action === 'CONFIRM_PUBLISH'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-blue-100 text-blue-800 border border-blue-200';
                      return (
                        <div
                          key={i}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 p-2.5 bg-white rounded-xl border border-slate-100 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${badgeCls}`}>
                              {actionLabel}
                            </span>
                            <span className="font-mono font-semibold text-slate-800">
                              {h.previousScore !== null && h.previousScore !== undefined ? h.previousScore : '—'}
                              {' → '}
                              {h.newScore !== null && h.newScore !== undefined ? h.newScore : '—'}
                            </span>
                            {h.studentIndex && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-[10px]">
                                SV{h.studentIndex}
                              </span>
                            )}
                            <span className="text-slate-600">
                              bởi{' '}
                              <strong className="text-slate-800">
                                {h.editedBy?.fullName || h.editedBy?.email || h.performedRole || 'TBM'}
                              </strong>
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-slate-500">
                            {hasValue(h.reason) && (
                              <span className="italic text-amber-800 font-medium">
                                Lý do: &ldquo;{h.reason}&rdquo;
                              </span>
                            )}
                            {editedAtStr && (
                              <span className="font-mono text-slate-400">{editedAtStr}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Lịch sử công bố & ẩn điểm */}
              {publishHistory.length > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                  <div className="font-bold text-slate-800 uppercase text-[11px] flex items-center gap-1.5 pb-1 border-b border-slate-200">
                    <Clock className="w-3.5 h-3.5 text-[#123891]" />
                    <span>Lịch sử công bố &amp; ẩn điểm</span>
                  </div>
                  <div className="space-y-1.5">
                    {publishHistory.map((h, i) => {
                      const performedAtStr = formatDate(h.performedAt, true);
                      return (
                        <div
                          key={i}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 p-2.5 bg-white rounded-xl border border-slate-100 text-[11px]"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                h.action === 'HIDE'
                                  ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                  : h.action === 'REPUBLISH'
                                  ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                  : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {h.action === 'HIDE'
                                ? 'Đã ẩn điểm'
                                : h.action === 'REPUBLISH'
                                ? 'Công bố lại'
                                : 'Công bố điểm'}
                            </span>
                            <span className="text-slate-600">
                              bởi{' '}
                              <strong className="text-slate-800">
                                {h.performedBy?.fullName || h.performedBy?.email || 'TBM'}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-500">
                            {hasValue(h.reason) && (
                              <span className="italic text-slate-600 font-normal">
                                Lý do: &ldquo;{h.reason}&rdquo;
                              </span>
                            )}
                            {performedAtStr && (
                              <span className="font-mono text-slate-400">{performedAtStr}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
        {/* Chân trang modal */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2">
            {!isCompleted && ev && onDeleteEvaluation && (
              <button
                type="button"
                onClick={() => {
                  onDeleteEvaluation(internship);
                }}
                className="px-3.5 py-2 font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl transition inline-flex items-center gap-1.5 cursor-pointer text-xs"
                title="Xóa kết quả đánh giá của sinh viên này"
              >
                <Trash2 className="w-4 h-4" />
                <span>Xóa kết quả</span>
              </button>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 font-bold text-slate-700 hover:bg-slate-100 rounded-xl transition text-xs cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default EvaluationDetailModal;
