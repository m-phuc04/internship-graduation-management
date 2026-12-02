import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import thesisApi from '../../api/thesisApi';
import { useToast } from '../../context/ToastContext';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import { formatDateVN, formatFullDateVN } from '../../utils/dateUtils';
import { formatTopicTitle } from '../../utils/textUtils';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import EmptyState from '../../components/common/EmptyState';
import SearchInput from '../../components/common/SearchInput';

import {
  GraduationCap,
  Users,
  User,
  CheckCircle2,
  BookOpen,
  ShieldAlert,
  Check,
  X,
  Lock,
} from 'lucide-react';

const RegisterThesisPage = () => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { currentTerm, loading: termLoading } = useAcademicTerm();
  const profileSeqRef = useRef(0);
  const topicsSeqRef = useRef(0);

  // Registration Window & Lock calculation
  const isRegistrationLocked = Boolean(currentTerm?.thesis?.isRegistrationLocked);
  const regStart = currentTerm?.thesis?.registrationStart ? new Date(currentTerm.thesis.registrationStart) : null;
  const regEnd = currentTerm?.thesis?.registrationEnd ? new Date(currentTerm.thesis.registrationEnd) : null;
  if (regEnd) {
    if (regEnd.getHours() === 0 && regEnd.getMinutes() === 0 && regEnd.getSeconds() === 0 && regEnd.getMilliseconds() === 0) {
      regEnd.setHours(23, 59, 59, 999);
    }
  }

  const now = new Date();
  const isBeforeStart = regStart && now < regStart;
  const isPastEnd = regEnd && now > regEnd;
  const isClosedOrLocked = isRegistrationLocked || isBeforeStart || isPastEnd;

  const getLockReason = () => {
    if (isRegistrationLocked) {
      return {
        title: 'Cổng đăng ký đề tài KLTN đang bị KHÓA',
        desc: 'Trưởng Bộ Môn hiện đang tạm khóa cổng đăng ký đề tài Khóa luận tốt nghiệp. Vui lòng quay lại sau.',
        type: 'LOCKED',
      };
    }
    if (isPastEnd) {
      return {
        title: 'Đã hết thời hạn đăng ký đề tài KLTN',
        desc: `Hệ thống đã tự động khóa đăng ký do đã qua hạn chót (${formatFullDateVN(regEnd)} • ${formatDateVN(regEnd)}).`,
        type: 'EXPIRED',
      };
    }
    if (isBeforeStart) {
      return {
        title: 'Chưa đến thời gian mở cổng đăng ký đề tài KLTN',
        desc: `Cổng đăng ký đề tài dự kiến sẽ mở vào ngày ${formatFullDateVN(regStart)} (${formatDateVN(regStart)}).`,
        type: 'UPCOMING',
      };
    }
    return null;
  };

  const lockInfo = getLockReason();

  // SV1 (Current Student) & Eligibility from Backend
  const [student1, setStudent1] = useState(null);
  const [loadingStudent1, setLoadingStudent1] = useState(true);
  const [existingThesis, setExistingThesis] = useState(null);
  const [thesisEligibility, setThesisEligibility] = useState(null);

  // ==========================================
  // APPROVED TOPICS (FIFO SELECTION)
  // ==========================================
  const [approvedTopics, setApprovedTopics] = useState([]);
  const [loadingApprovedTopics, setLoadingApprovedTopics] = useState(true);
  const [topicSearch, setTopicSearch] = useState('');
  const [selectedTopicForRegistration, setSelectedTopicForRegistration] = useState(null);
  const [registerTopicModalOpen, setRegisterTopicModalOpen] = useState(false);
  const [topicStudentCount, setTopicStudentCount] = useState(1);
  const [topicSv2Code, setTopicSv2Code] = useState('');
  const [topicStudent2, setTopicStudent2] = useState(null);
  const [topicSv2Error, setTopicSv2Error] = useState('');
  const [registeringTopic, setRegisteringTopic] = useState(false);
  const [topicSearchResults, setTopicSearchResults] = useState([]);
  const [searchingStudents, setSearchingStudents] = useState(false);

  // Helper to format Date of Birth
  const formatDOB = (dob) => {
    if (!dob) return '—';
    try {
      const d = new Date(dob);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      return '—';
    }
  };

  // Helper to format Lecturer Title nicely (prevents "TS. TS.")
  const formatLecturerDisplay = (title, name) => {
    if (!name) return 'Chưa cập nhật';
    return name.trim();
  };

  // 1. Fetch Current Student Info & Check Eligibility for ACTIVE term
  const fetchStudentProfile = useCallback(async () => {
    if (termLoading) return;
    if (!currentTerm?._id) {
      setStudent1(null);
      setThesisEligibility(null);
      setExistingThesis(null);
      setLoadingStudent1(false);
      return;
    }

    const reqId = ++profileSeqRef.current;
    setLoadingStudent1(true);
    try {
      const myThesisRes = await thesisApi.getMyThesis({
        academicTermId: currentTerm._id,
      });
      if (reqId !== profileSeqRef.current) return;
      if (myThesisRes.success) {
        setStudent1(myThesisRes.student);
        setThesisEligibility(myThesisRes.eligibility || null);
        if (myThesisRes.data && !['REJECTED'].includes(myThesisRes.data.status)) {
          setExistingThesis(myThesisRes.data);
        } else {
          setExistingThesis(null);
        }
      }
    } catch (err) {
      if (reqId === profileSeqRef.current) {
        console.warn('Student profile fetch error:', err.message);
      }
    } finally {
      if (reqId === profileSeqRef.current) {
        setLoadingStudent1(false);
      }
    }
  }, [currentTerm?._id, termLoading]);

  // 2. Fetch Approved Topics
  const fetchApprovedTopics = useCallback(async () => {
    if (termLoading) return;
    if (!currentTerm?._id) {
      setApprovedTopics([]);
      setLoadingApprovedTopics(false);
      return;
    }

    const reqId = ++topicsSeqRef.current;
    setLoadingApprovedTopics(true);
    try {
      const res = await thesisApi.getApprovedTopics({
        search: topicSearch,
        academicTermId: currentTerm._id,
      });
      if (reqId !== topicsSeqRef.current) return;
      if (res.success) {
        setApprovedTopics(res.data || []);
      }
    } catch (err) {
      if (reqId === topicsSeqRef.current) {
        console.warn('Cannot fetch approved topics:', err.message);
      }
    } finally {
      if (reqId === topicsSeqRef.current) {
        setLoadingApprovedTopics(false);
      }
    }
  }, [topicSearch, currentTerm?._id, termLoading]);

  useEffect(() => {
    fetchStudentProfile();
  }, [fetchStudentProfile]);

  useEffect(() => {
    fetchApprovedTopics();
  }, [fetchApprovedTopics]);

  // Search students from DB in real time
  const handleSearchTopicStudents = async (keyword) => {
    setTopicSv2Code(keyword);
    setTopicSv2Error('');
    if (!keyword || !keyword.trim()) {
      setTopicSearchResults([]);
      return;
    }

    setSearchingStudents(true);
    try {
      const res = await thesisApi.searchStudents({
        query: keyword.trim(),
        ...(currentTerm?._id ? { academicTermId: currentTerm._id } : {}),
      });
      if (res.success) {
        setTopicSearchResults(res.data || []);
      }
    } catch (err) {
      console.warn('Student search error:', err.message);
    } finally {
      setSearchingStudents(false);
    }
  };

  const isPassedThesis = thesisEligibility?.status === 'PASSED';
  const isPendingPreviousThesis = thesisEligibility?.status === 'PENDING_PREVIOUS_RESULT';
  const isFailedPreviousThesis = thesisEligibility?.status === 'FAILED';
  const isBlockedByEligibility = Boolean(
    existingThesis || (thesisEligibility && thesisEligibility.canRegister === false)
  );

  const handleSelectPartner = (student) => {
    if (student.canJoinThesisGroup === false || student.isInActiveThesis) {
      setTopicSv2Error(
        student.ineligibleReason ||
          `Sinh viên ${student.fullName} (${student.studentCode}) không đủ điều kiện tham gia nhóm KLTN!`,
      );
      return;
    }
    setTopicStudent2(student);
    setTopicSv2Code(student.studentCode);
    setTopicSearchResults([]);
    setTopicSv2Error('');
    showToast(`Đã chọn thành viên nhóm: ${student.fullName}`, 'success');
  };

  // Submit Topic Selection
  const handleConfirmTopicRegistration = async () => {
    if (!selectedTopicForRegistration) return;
    if (isClosedOrLocked) {
      showToast(lockInfo?.desc || 'Cổng đăng ký đề tài KLTN hiện đang đóng', 'error');
      return;
    }
    if (isBlockedByEligibility) {
      showToast(
        thesisEligibility?.reason || 'Bạn không đủ điều kiện đăng ký đề tài khóa luận mới!',
        'error',
      );
      return;
    }
    if (topicStudentCount === 2 && !topicStudent2) {
      showToast('Vui lòng chọn hoặc tra cứu thông tin Sinh viên 2', 'warning');
      return;
    }

    setRegisteringTopic(true);
    try {
      const payload = {
        studentCount: topicStudentCount,
        secondStudentId: topicStudentCount === 2 ? topicStudent2?._id : null,
        secondStudentCode: topicStudentCount === 2 ? topicStudent2?.studentCode : null,
      };

      const res = await thesisApi.registerTopic(selectedTopicForRegistration._id, payload);
      if (res.success) {
        if (topicStudentCount === 2) {
          showToast(
            `Đăng ký đề tài "${selectedTopicForRegistration.title}" thành công! Hệ thống đã gửi lời mời đến Sinh viên 2 (${topicStudent2?.fullName}). Vui lòng chờ SV2 xác nhận.`,
            'success',
          );
        } else {
          showToast(
            `Đăng ký đề tài "${selectedTopicForRegistration.title}" thành công! Đang chờ Giảng viên hướng dẫn xác nhận.`,
            'success',
          );
        }
        setRegisterTopicModalOpen(false);
        setSelectedTopicForRegistration(null);
        navigate('/student/thesis');
      }
    } catch (err) {
      showToast(err.message || 'Đăng ký đề tài thất bại', 'error');
      fetchApprovedTopics();
    } finally {
      setRegisteringTopic(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Header Banner */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-[#123891] flex items-center justify-center font-bold text-xl shadow-xs shrink-0">
            <GraduationCap className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 leading-tight">
              Đăng Ký Đề Tài Khóa Luận Tốt Nghiệp (KLTN)
            </h1>
          </div>
        </div>
      </div>

      {/* Registration Locked / Closed / Upcoming Banner */}
      {isClosedOrLocked && lockInfo && (
        <div className={`p-4 rounded-2xl border text-xs flex items-start gap-3 shadow-2xs ${
          lockInfo.type === 'UPCOMING'
            ? 'bg-amber-50/90 border-amber-200 text-amber-950'
            : 'bg-rose-50/90 border-rose-200 text-rose-950'
        }`}>
          <div className="p-2 rounded-xl bg-white border border-rose-100 shadow-2xs shrink-0 mt-0.5">
            <Lock className={`w-5 h-5 ${lockInfo.type === 'UPCOMING' ? 'text-amber-600' : 'text-rose-600'}`} />
          </div>
          <div>
            <div className="font-bold text-sm text-slate-900">{lockInfo.title}</div>
            <div className="mt-1 leading-relaxed text-slate-700">
              {lockInfo.desc}
            </div>
          </div>
        </div>
      )}

      {/* Eligibility Status Banners (PASSED / PENDING_PREVIOUS / FAILED / ACTIVE_IN_TERM) */}
      {isPassedThesis && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs flex items-start gap-3 shadow-2xs">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">Bạn đã hoàn thành và đạt Khóa luận tốt nghiệp!</div>
            <div className="mt-0.5 leading-relaxed text-slate-700">
              {thesisEligibility?.reason || 'Bạn đã đạt Khóa luận tốt nghiệp ở học kỳ trước và không cần đăng ký lại học phần này.'}
            </div>
          </div>
        </div>
      )}

      {!isPassedThesis && isPendingPreviousThesis && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex items-start gap-3 shadow-2xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">Hồ sơ KLTN học kỳ trước chưa có kết quả cuối cùng</div>
            <div className="mt-0.5 leading-relaxed text-slate-700">
              {thesisEligibility?.reason || 'Hồ sơ Khóa luận tốt nghiệp của bạn ở học kỳ trước chưa có kết quả cuối cùng. Vui lòng chờ kết quả trước khi đăng ký học kỳ mới.'}
            </div>
          </div>
        </div>
      )}

      {!isPassedThesis && !isPendingPreviousThesis && isFailedPreviousThesis && !existingThesis && (
        <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 text-blue-950 text-xs flex items-start gap-3 shadow-2xs">
          <ShieldAlert className="w-5 h-5 text-[#123891] shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">Đủ điều kiện đăng ký lại Khóa luận tốt nghiệp</div>
            <div className="mt-0.5 leading-relaxed text-slate-700">
              {thesisEligibility?.reason || 'Bạn chưa đạt Khóa luận tốt nghiệp ở học kỳ trước. Bạn có thể đăng ký lại ở học kỳ hiện tại nếu cổng đăng ký đang mở.'}
            </div>
          </div>
        </div>
      )}

      {/* Existing Active Thesis Warning */}
      {!isPassedThesis && !isPendingPreviousThesis && existingThesis && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex items-start gap-3 shadow-2xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">Bạn đã có đề tài khóa luận đang hoạt động!</div>
            <div className="mt-0.5 leading-relaxed text-slate-700">
              Đề tài: <strong>"{existingThesis.thesisTitle}"</strong>
            </div>
          </div>
        </div>
      )}

      {/* APPROVED TOPICS LIST */}
      <div className="space-y-4">
        {/* Search & Filter Bar */}
        <div className="p-3.5 sm:p-4 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row gap-2.5 sm:gap-3 items-stretch sm:items-center justify-between">
          <div className="w-full sm:w-80 md:w-96">
            <SearchInput
              value={topicSearch}
              onChange={(val) => setTopicSearch(val)}
              placeholder="Tìm tên đề tài, GVHD..."
            />
          </div>

          <div className="text-xs text-slate-500 font-medium whitespace-nowrap">
            Hiển thị <strong>{approvedTopics.length}</strong> đề tài có sẵn
          </div>
        </div>

        {/* Table & Mobile Cards */}
        <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
          {loadingApprovedTopics ? (
            <div className="p-6">
              <LoadingSkeleton rows={5} cols={6} />
            </div>
          ) : approvedTopics.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="Chưa có đề tài nào được duyệt"
                description="Khi Giảng viên đề xuất đề tài và được Trưởng Bộ Môn (TBM) phê duyệt, danh sách sẽ hiển thị tại đây để bạn đăng ký."
              />
            </div>
          ) : (
            <>
              {/* Mobile Card View (< 768px) */}
              <div className="block md:hidden divide-y divide-slate-100">
                {approvedTopics.map((topic, idx) => {
                  const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                  const maxCount = topic.maxGroups || 1;
                  const isFull = topic.isFull || currentCount >= maxCount;
                  const lecturerName = formatLecturerDisplay(
                    topic.supervisor?.academicTitle || topic.supervisorId?.academicTitle,
                    topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName
                  );

                  return (
                    <div key={topic._id} className="p-4 space-y-3 hover:bg-slate-50/50 transition">
                      {/* Header: STT + Title */}
                      <div className="flex items-start gap-2.5">
                        <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#123891] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm leading-snug break-words flex-1">
                          {formatTopicTitle(topic.title)}
                        </h4>
                      </div>

                      {/* Supervisor & Group Capacity Badges */}
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-800 font-medium">
                          <User className="w-3.5 h-3.5 text-[#123891]" />
                          <span>GVHD: <strong>{lecturerName}</strong></span>
                        </div>

                        {isFull ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            Đã đủ nhóm ({currentCount}/{maxCount})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Còn nhận ({currentCount}/{maxCount})
                          </span>
                        )}
                      </div>

                      {/* Description (if any) */}
                      {topic.description ? (
                        <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 leading-relaxed break-words">
                          {topic.description}
                        </p>
                      ) : null}

                      {/* Register Action Button */}
                      <div className="pt-1">
                        <button
                          type="button"
                          disabled={isFull || isBlockedByEligibility || isClosedOrLocked}
                          onClick={() => {
                            if (isClosedOrLocked) {
                              showToast(lockInfo?.desc || 'Cổng đăng ký đề tài KLTN hiện đang đóng', 'error');
                              return;
                            }
                            setSelectedTopicForRegistration(topic);
                            setTopicStudentCount(1);
                            setTopicStudent2(null);
                            setTopicSv2Code('');
                            setTopicSv2Error('');
                            setTopicSearchResults([]);
                            setRegisterTopicModalOpen(true);
                          }}
                          className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 ${
                            isFull || isBlockedByEligibility || isClosedOrLocked
                              ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                              : 'bg-[#123891] hover:bg-blue-700 text-white shadow-xs active:scale-98'
                          }`}
                          title={
                            isClosedOrLocked
                              ? lockInfo?.title || 'Cổng đăng ký đề tài KLTN hiện đang đóng'
                              : isFull
                              ? 'Đề tài đã đủ số lượng nhóm đăng ký'
                              : existingThesis
                              ? 'Bạn đã có đề tài khóa luận trong kỳ'
                              : 'Đăng ký đề tài này'
                          }
                        >
                          <BookOpen className="w-4 h-4" />
                          <span>
                            {isClosedOrLocked
                              ? 'Đã khóa'
                              : isFull
                              ? 'Đã đủ nhóm'
                              : existingThesis
                              ? 'Đã có đề tài'
                              : 'Chọn đề tài'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tablet & Desktop Table View (>= 768px) */}
              <div className="hidden md:block overflow-x-auto custom-scrollbar">
                <table className="w-full min-w-[720px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200/80 uppercase text-[10px] tracking-wider">
                      <th className="py-3.5 px-4 text-center w-12">STT</th>
                      <th className="py-3.5 px-4">Tên đề tài KLTN</th>
                      <th className="py-3.5 px-4">Giáo viên hướng dẫn</th>
                      <th className="py-3.5 px-4">Mô tả / Yêu cầu</th>
                      <th className="py-3.5 px-4 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {approvedTopics.map((topic, idx) => {
                      const currentCount = topic.currentGroups || topic.registeredGroups?.length || 0;
                      const maxCount = topic.maxGroups || 1;
                      const isFull = topic.isFull || currentCount >= maxCount;

                      return (
                        <tr key={topic._id} className="hover:bg-slate-50/80 transition">
                          <td className="py-3.5 px-4 text-center font-medium text-slate-500">
                            {idx + 1}
                          </td>

                          <td className="py-3.5 px-4 min-w-[240px] max-w-sm">
                            <div className="font-bold text-slate-900 leading-snug">
                              {formatTopicTitle(topic.title)}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {formatLecturerDisplay(
                                topic.supervisor?.academicTitle || topic.supervisorId?.academicTitle,
                                topic.supervisor?.fullName || topic.supervisorId?.userId?.fullName
                              )}
                            </div>
                            
                          </td>

                          <td className="py-3.5 px-4 max-w-xs">
                            <p className="text-slate-600 line-clamp-2 text-xs">
                              {topic.description || <span className="text-slate-400 italic">Không có mô tả</span>}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap text-right">
                            <button
                              type="button"
                              disabled={isFull || isBlockedByEligibility || isClosedOrLocked}
                              onClick={() => {
                                if (isClosedOrLocked) {
                                  showToast(lockInfo?.desc || 'Cổng đăng ký đề tài KLTN hiện đang đóng', 'error');
                                  return;
                                }
                                setSelectedTopicForRegistration(topic);
                                setTopicStudentCount(1);
                                setTopicStudent2(null);
                                setTopicSv2Code('');
                                setTopicSv2Error('');
                                setTopicSearchResults([]);
                                setRegisterTopicModalOpen(true);
                              }}
                              className={`px-3.5 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer shadow-xs ${
                                isFull || isBlockedByEligibility || isClosedOrLocked
                                  ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed shadow-none'
                                  : 'bg-[#123891] hover:bg-blue-700 text-white'
                              }`}
                              title={
                                isClosedOrLocked
                                  ? lockInfo?.title || 'Cổng đăng ký đề tài KLTN hiện đang đóng'
                                  : isFull
                                  ? 'Đề tài đã đủ số lượng nhóm đăng ký'
                                  : existingThesis
                                  ? 'Bạn đã có đề tài khóa luận trong kỳ'
                                  : 'Đăng ký đề tài này'
                              }
                            >
                              {isClosedOrLocked
                                ? 'Đã khóa'
                                : isFull
                                ? 'Đã đủ nhóm'
                                : existingThesis
                                ? 'Đã có đề tài'
                                : 'Chọn đề tài'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL: REGISTER SELECTED APPROVED TOPIC */}
      {/* ========================================================================= */}
      {registerTopicModalOpen && selectedTopicForRegistration && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-lg w-full p-4 sm:p-6 shadow-2xl border border-slate-100 space-y-4 max-h-[92vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#123891] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Xác nhận chọn Đề tài KLTN</h3>
                  <p className="text-xs text-slate-500">Áp dụng thứ tự ưu tiên đăng ký</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRegisterTopicModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Topic Info Card */}
            <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200/80 text-xs space-y-2">
              <div className="font-bold text-slate-900 text-sm leading-snug">{selectedTopicForRegistration.title}</div>
              <div className="grid grid-cols-2 gap-2 text-slate-700 pt-1 border-t border-blue-200/50">
                <div>
                  <span className="text-slate-400 block text-[10px]">Giảng viên hướng dẫn:</span>
                  <strong className="text-slate-900">
                    {formatLecturerDisplay(
                      selectedTopicForRegistration.supervisor?.academicTitle || selectedTopicForRegistration.supervisorId?.academicTitle,
                      selectedTopicForRegistration.supervisor?.fullName || selectedTopicForRegistration.supervisorId?.userId?.fullName
                    )}
                  </strong>
                </div>
                
              </div>
              <div className="text-blue-800 text-[11px] font-semibold">
                Hình thức: Đăng ký theo nhóm (1 hoặc 2 SV)
              </div>
            </div>

            {/* Member count choice */}
            <div className="space-y-3">
              <label className="block text-xs font-bold text-slate-800">
                Số lượng sinh viên tham gia nhóm:
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTopicStudentCount(1);
                    setTopicStudent2(null);
                    setTopicSv2Code('');
                    setTopicSv2Error('');
                    setTopicSearchResults([]);
                  }}
                  className={`p-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    topicStudentCount === 1
                      ? 'bg-blue-50 border-[#123891] text-[#123891]'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <User className="w-4 h-4" />
                  <span>1 Sinh viên (Cá nhân)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTopicStudentCount(2)}
                  className={`p-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    topicStudentCount === 2
                      ? 'bg-blue-50 border-[#123891] text-[#123891]'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>2 Sinh viên (Nhóm)</span>
                </button>
              </div>
            </div>

            {/* Student 1 Info */}
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
              <span className="text-[10px] text-slate-400 block uppercase font-bold">Sinh viên 1 (Bạn):</span>
              <div className="font-bold text-slate-900 mt-0.5 flex items-center gap-2 flex-wrap">
                <span>{student1?.userId?.fullName}</span>
                <span className="font-mono text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded text-[11px]">
                  ({student1?.studentCode})
                </span>
                <span className="text-slate-500 font-normal text-[11px]">
                  • Lớp: {student1?.className} • Ngành: {student1?.major || 'Công nghệ Thông tin'}
                </span>
              </div>
            </div>

            {/* Student 2 Selection (if 2 students) */}
            {topicStudentCount === 2 && (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Tìm kiếm & Chọn Sinh viên 2 (Nhập MSSV hoặc Họ tên) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={topicSv2Code}
                    onChange={(e) => handleSearchTopicStudents(e.target.value)}
                    placeholder="Gõ MSSV (VD: 22635201...) hoặc họ tên để tìm kiếm..."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                  />
                  {searchingStudents && (
                    <span className="absolute right-3 top-3 text-[11px] text-blue-600 font-medium animate-pulse">
                      Đang tìm...
                    </span>
                  )}
                </div>

                {/* Live Database Search Results */}
                {topicSearchResults.length > 0 && (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50 border border-slate-200 rounded-2xl shadow-inner">
                    <div className="text-[10px] font-bold text-slate-400 uppercase px-1">
                      Kết quả tìm kiếm ({topicSearchResults.length} sinh viên):
                    </div>
                    {topicSearchResults.map((st) => {
                      const isSelected = topicStudent2?._id === st._id;
                      return (
                        <div
                          key={st._id}
                          onClick={() => !st.isInActiveThesis && handleSelectPartner(st)}
                          className={`p-2.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition ${
                            st.isInActiveThesis
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                              : isSelected
                              ? 'bg-blue-50 border-[#123891] text-[#123891] shadow-xs cursor-pointer'
                              : 'bg-white border-slate-200 hover:bg-blue-50/40 hover:border-blue-200 cursor-pointer text-slate-800'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="radio"
                              name="selectedPartner"
                              checked={isSelected}
                              disabled={st.isInActiveThesis}
                              onChange={() => handleSelectPartner(st)}
                              className="accent-[#123891] mt-1 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <strong className="text-slate-900 font-bold text-xs">{st.fullName}</strong>
                                <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                  MSSV: {st.studentCode}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                                <span>📅 Ngày sinh: <strong>{formatDOB(st.dateOfBirth)}</strong></span>
                                <span>•</span>
                                <span>🎓 Ngành: <strong>{st.major || 'Công nghệ Thông tin'}</strong></span>
                                <span>•</span>
                                <span>Lớp: {st.className}</span>
                              </div>
                            </div>
                          </div>

                          <div className="self-end sm:self-center shrink-0">
                            {st.isInActiveThesis ? (
                              <span className="text-[10px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                                Đã có đề tài
                              </span>
                            ) : isSelected ? (
                              <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-2.5 py-1 rounded-lg flex items-center gap-1">
                                <Check className="w-3 h-3" /> Đã chọn
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                                Chọn
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {topicSv2Error && (
                  <div className="text-[11px] text-rose-600 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                    {topicSv2Error}
                  </div>
                )}

                {/* Selected Partner Card */}
                {topicStudent2 && (
                  <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-2xl text-xs text-emerald-950 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-emerald-800 font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        THÀNH VIÊN ĐÃ CHỌN (SINH VIÊN 2)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTopicStudent2(null);
                          setTopicSv2Code('');
                          setTopicSearchResults([]);
                        }}
                        className="text-xs text-rose-600 font-bold hover:underline cursor-pointer"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-emerald-200/60">
                      <div>
                        <span className="text-[10px] text-emerald-700 block">Họ và tên:</span>
                        <strong className="text-slate-900 text-xs">{topicStudent2.fullName}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-emerald-700 block">Mã số SV (MSSV):</span>
                        <strong className="font-mono text-blue-700 text-xs">{topicStudent2.studentCode}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-emerald-700 block">Ngày tháng năm sinh:</span>
                        <strong className="text-slate-800 text-xs">{formatDOB(topicStudent2.dateOfBirth)}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-emerald-700 block">Ngành học:</span>
                        <strong className="text-slate-800 text-xs">{topicStudent2.major || 'Công nghệ Thông tin'}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-emerald-700 block">Lớp:</span>
                        <strong className="text-slate-800 text-xs">{topicStudent2.className}</strong>
                      </div>
                    </div>
                  </div>
                )}

                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-[11px] text-amber-950 leading-relaxed flex items-center gap-2">
                  <span><strong>Lưu ý:</strong> Sau khi xác nhận đăng ký, vui lòng đợi SV2 xác nhận.</span>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRegisterTopicModalOpen(false)}
                className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer text-center"
              >
                Hủy
              </button>

              <button
                type="button"
                disabled={registeringTopic || (topicStudentCount === 2 && !topicStudent2)}
                onClick={handleConfirmTopicRegistration}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-bold text-white bg-[#123891] hover:bg-blue-700 disabled:opacity-50 rounded-xl transition cursor-pointer shadow-sm text-center"
              >
                {registeringTopic ? 'Đang đăng ký...' : 'Xác nhận đăng ký'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RegisterThesisPage;
