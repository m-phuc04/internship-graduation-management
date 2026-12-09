/**
 * Các hàm tiện ích xử lý và định dạng ngày theo chuẩn Việt Nam (DD/MM/YYYY)
 */

/**
 * Phân tích ngày an toàn từ đối tượng Date, chuỗi ISO hoặc 'YYYY-MM-DD' tránh lệch múi giờ UTC
 * @param {Date|string|number} d
 * @returns {Date|null}
 */
export const parseLocalDate = (d) => {
  if (!d) return null;
  if (d instanceof Date) {
    if (isNaN(d.getTime())) return null;
    return d;
  }
  if (typeof d === 'string') {
    // Nếu định dạng là YYYY-MM-DD hoặc YYYY-MM-DDTHH:mm:ss...
    const datePart = d.split('T')[0];
    const parts = datePart.split('-');
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
        return new Date(year, month, day);
      }
    }
  }
  const parsed = new Date(d);
  return isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Định dạng ngày theo chuẩn Việt Nam DD/MM/YYYY (ví dụ: 11/08/2026)
 * @param {Date|string|number} d
 * @returns {string}
 */
export const formatDateVN = (d) => {
  if (!d) return '—';
  const dateObj = parseLocalDate(d);
  if (!dateObj) return '—';

  const day = String(dateObj.getDate()).padStart(2, '0');
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const year = dateObj.getFullYear();
  return `${day}/${month}/${year}`;
};

/**
 * Format date to clear Vietnamese text (e.g. "Ngày 11 tháng 08, 2026")
 * @param {Date|string|number} d
 * @returns {string}
 */
export const formatFullDateVN = (d) => {
  if (!d) return '';
  const dateObj = parseLocalDate(d);
  if (!dateObj) return '';

  const day = String(dateObj.getDate()).padStart(2, '0');
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const year = dateObj.getFullYear();
  return `Ngày ${day} tháng ${month}, ${year}`;
};

/**
 * Định dạng ngày cho HTML <input type="date"> (YYYY-MM-DD) an toàn theo giờ địa phương
 * @param {Date|string|number} d
 * @returns {string}
 */
export const formatDateForInput = (d) => {
  if (!d) return '';
  const dateObj = parseLocalDate(d);
  if (!dateObj) return '';

  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Tự động tính các mốc chấm điểm TTDN dựa vào ngày kết thúc đăng ký
 * - Bắt đầu chấm điểm = Ngày kết thúc đăng ký + 10 tuần (70 ngày)
 * - Kết thúc chấm điểm = Bắt đầu chấm điểm + 15 ngày
 * @param {Date|string|number} regEndDate
 * @returns {{ gradingStart: string, gradingEnd: string }}
 */
export const calculateInternshipGradingDates = (regEndDate) => {
  if (!regEndDate) return { gradingStart: '', gradingEnd: '' };
  const d = parseLocalDate(regEndDate);
  if (!d || isNaN(d.getTime())) return { gradingStart: '', gradingEnd: '' };

  const startObj = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 70);
  const endObj = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 70 + 15);

  return {
    gradingStart: formatDateForInput(startObj),
    gradingEnd: formatDateForInput(endObj),
  };
};

/**
 * Kiểm tra xem thời gian báo cáo / bảo vệ của phòng Hội đồng đã kết thúc chưa
 * @param {Object} council
 * @returns {boolean}
 */
export const isCouncilReportTimeExpired = (council) => {
  if (!council) return false;

  try {
    const now = new Date();

    // 1. Nếu có cấu hình reportDate
    if (council.reportDate) {
      const dateObj = parseLocalDate(council.reportDate);
      if (dateObj) {
        let endHour = 23;
        let endMinute = 59;

        if (council.reportEndTime && typeof council.reportEndTime === 'string') {
          const [h, m] = council.reportEndTime.split(':').map(Number);
          if (!isNaN(h)) endHour = h;
          if (!isNaN(m)) endMinute = m;
        } else if (council.endHour && council.endPeriod) {
          let h = parseInt(council.endHour, 10);
          const m = parseInt(council.endMinute || '0', 10);
          if (council.endPeriod === 'PM' && h < 12) h += 12;
          if (council.endPeriod === 'AM' && h === 12) h = 0;
          if (!isNaN(h)) endHour = h;
          if (!isNaN(m)) endMinute = m;
        }

        dateObj.setHours(endHour, endMinute, 59, 999);
        return now > dateObj;
      }
    }

    // 2. Phân tích từ chuỗi reportTime (ví dụ: "08:00 - 11:30, 07/10/2026")
    if (council.reportTime && typeof council.reportTime === 'string') {
      const dateMatchVN = council.reportTime.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      const dateMatchISO = council.reportTime.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
      const timeRangeMatch = council.reportTime.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);

      let year, month, day;
      if (dateMatchVN) {
        day = parseInt(dateMatchVN[1], 10);
        month = parseInt(dateMatchVN[2], 10) - 1;
        year = parseInt(dateMatchVN[3], 10);
      } else if (dateMatchISO) {
        year = parseInt(dateMatchISO[1], 10);
        month = parseInt(dateMatchISO[2], 10) - 1;
        day = parseInt(dateMatchISO[3], 10);
      }

      if (year !== undefined && month !== undefined && day !== undefined) {
        let endHour = 23;
        let endMinute = 59;
        if (timeRangeMatch && timeRangeMatch[2]) {
          const [h, m] = timeRangeMatch[2].split(':').map(Number);
          if (!isNaN(h)) endHour = h;
          if (!isNaN(m)) endMinute = m;
        }
        const endDateTime = new Date(year, month, day, endHour, endMinute, 59, 999);
        return now > endDateTime;
      }
    }

    // 3. Dự phòng: Sử dụng defenseDate
    if (council.defenseDate) {
      const defDate = parseLocalDate(council.defenseDate);
      if (defDate) {
        defDate.setHours(23, 59, 59, 999);
        return now > defDate;
      }
    }
  } catch (err) {
    console.warn('Error checking council expiry:', err);
  }

  return false;
};

/**
 * Check GVGS grading window status for an AcademicTerm
 * Rules:
 * - TBM chưa cấu hình đủ ngày bắt đầu và hạn chót: allowed = false, reason = "TBM chưa cấu hình thời gian chấm điểm"
 * - Cấu hình thời gian không hợp lệ (start > end or invalid dates): allowed = false, reason = "Cấu hình thời gian chấm điểm không hợp lệ"
 * - Chưa đến ngày bắt đầu (00:00:00 Asia/Ho_Chi_Minh): allowed = false, reason = "Chưa đến thời gian chấm điểm (Mở từ ngày DD/MM/YYYY)"
 * - Đã quá hạn chấm điểm (23:59:59.999 Asia/Ho_Chi_Minh): allowed = false, reason = "Đã hết hạn chấm điểm (Hạn chót: DD/MM/YYYY)"
 * - Trong thời gian cho phép: allowed = true, reason = "Đang trong thời gian chấm điểm"
 *
 * @param {Object} term - AcademicTerm object or internship cfg
 * @param {Date} [checkDate=new Date()]
 * @returns {{ allowed: boolean, reason: string, status: 'UNCONFIGURED'|'INVALID'|'NOT_STARTED'|'EXPIRED'|'OPEN', start: Date|null, end: Date|null }}
 */
export const getInternshipGradingWindowStatus = (term, checkDate = new Date()) => {
  const internshipCfg = term?.internship || (term?.gradingStart !== undefined || term?.gradingEnd !== undefined ? term : {});
  const startRaw = internshipCfg?.gradingStart;
  const endRaw = internshipCfg?.gradingEnd;

  // 1. TBM chưa cấu hình đủ ngày bắt đầu và hạn chót
  if (!startRaw || !endRaw) {
    return {
      allowed: false,
      status: 'UNCONFIGURED',
      reason: 'TBM chưa cấu hình thời gian chấm điểm',
      start: null,
      end: null,
    };
  }

  const extractDateStr = (raw) => {
    if (!raw) return null;
    if (typeof raw === 'string') {
      const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
      if (match) return match[0];
    }
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  };

  const startDateStr = extractDateStr(startRaw);
  const endDateStr = extractDateStr(endRaw);

  if (!startDateStr || !endDateStr) {
    return {
      allowed: false,
      status: 'INVALID',
      reason: 'Cấu hình thời gian chấm điểm không hợp lệ',
      start: null,
      end: null,
    };
  }

  const start = new Date(`${startDateStr}T00:00:00+07:00`);
  const end = new Date(`${endDateStr}T23:59:59.999+07:00`);

  // 2. Cấu hình ngày không hợp lệ hoặc ngày bắt đầu sau hạn chót
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
    return {
      allowed: false,
      status: 'INVALID',
      reason: 'Cấu hình thời gian chấm điểm không hợp lệ',
      start: null,
      end: null,
    };
  }

  const now = checkDate instanceof Date ? checkDate : new Date(checkDate);

  const formatDateStr = (d) =>
    new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(d);

  // 3. Chưa đến ngày bắt đầu
  if (now.getTime() < start.getTime()) {
    return {
      allowed: false,
      status: 'NOT_STARTED',
      reason: `Chưa đến thời gian chấm điểm (Mở từ ngày ${formatDateStr(start)})`,
      start,
      end,
    };
  }

  // 4. Đã quá hạn chấm điểm
  if (now.getTime() > end.getTime()) {
    return {
      allowed: false,
      status: 'EXPIRED',
      reason: `Đã hết hạn chấm điểm (Hạn chót: ${formatDateStr(end)})`,
      start,
      end,
    };
  }

  // 5. Trong thời gian cho phép
  return {
    allowed: true,
    status: 'OPEN',
    reason: `Đang trong thời gian chấm điểm (Hạn chót: ${formatDateStr(end)})`,
    start,
    end,
  };
};

/**
 * Xác định trạng thái cổng đăng ký Thực tập Doanh nghiệp (TTDN) theo múi giờ Việt Nam (Asia/Ho_Chi_Minh, +07:00).
 * - Trước ngày bắt đầu (00:00:00+07:00): status = 'UPCOMING' ("Sắp mở")
 * - Trong khoảng [ngày bắt đầu 00:00:00+07:00, ngày kết thúc 23:59:59.999+07:00]: status = 'OPEN' ("Đang mở")
 * - Sau ngày kết thúc (23:59:59.999+07:00): status = 'CLOSED' ("Đã đóng")
 * - Chưa cấu hình cả ngày bắt đầu và ngày kết thúc: status = 'UNRESTRICTED' ("Mở tự do")
 *
 * @param {Object} termOrCfg - AcademicTerm object hoặc object chứa { registrationStart, registrationEnd }
 * @param {Date} [checkDate=new Date()]
 * @returns {{ status: 'UNRESTRICTED'|'UPCOMING'|'OPEN'|'CLOSED', isBeforeStart: boolean, isPastEnd: boolean, isOpen: boolean, start: Date|null, end: Date|null, startDateStr: string|null, endDateStr: string|null }}
 */
export const getInternshipRegistrationWindowStatus = (termOrCfg, checkDate = new Date()) => {
  const internshipCfg =
    termOrCfg?.internship ||
    (termOrCfg?.registrationStart !== undefined || termOrCfg?.registrationEnd !== undefined ? termOrCfg : {});

  const startRaw = internshipCfg?.registrationStart;
  const endRaw = internshipCfg?.registrationEnd;

  if (!startRaw && !endRaw) {
    return {
      status: 'UNRESTRICTED',
      isBeforeStart: false,
      isPastEnd: false,
      isOpen: true,
      start: null,
      end: null,
      startDateStr: null,
      endDateStr: null,
    };
  }

  const extractDateStr = (raw) => {
    if (!raw) return null;
    if (typeof raw === 'string') {
      const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
      if (match) return match[0];
    }
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  };

  const startDateStr = extractDateStr(startRaw);
  const endDateStr = extractDateStr(endRaw);

  const start = startDateStr ? new Date(`${startDateStr}T00:00:00+07:00`) : null;
  const end = endDateStr ? new Date(`${endDateStr}T23:59:59.999+07:00`) : null;

  const validStart = start && !isNaN(start.getTime()) ? start : null;
  const validEnd = end && !isNaN(end.getTime()) ? end : null;

  const now = checkDate instanceof Date ? checkDate : new Date(checkDate);
  const nowMs = now.getTime();

  const isBeforeStart = Boolean(validStart && nowMs < validStart.getTime());
  const isPastEnd = Boolean(validEnd && nowMs > validEnd.getTime());

  if (isBeforeStart) {
    return {
      status: 'UPCOMING',
      isBeforeStart: true,
      isPastEnd: false,
      isOpen: false,
      start: validStart,
      end: validEnd,
      startDateStr,
      endDateStr,
    };
  }

  if (isPastEnd) {
    return {
      status: 'CLOSED',
      isBeforeStart: false,
      isPastEnd: true,
      isOpen: false,
      start: validStart,
      end: validEnd,
      startDateStr,
      endDateStr,
    };
  }

  return {
    status: 'OPEN',
    isBeforeStart: false,
    isPastEnd: false,
    isOpen: true,
    start: validStart,
    end: validEnd,
    startDateStr,
    endDateStr,
  };
};

/**
 * Xác định trạng thái cổng đăng ký Khóa luận Tốt nghiệp (KLTN) theo múi giờ Việt Nam (Asia/Ho_Chi_Minh, +07:00).
 * - Nếu bị khóa thủ công bởi TBM: status = 'LOCKED' ("Đã khóa")
 * - Chưa cấu hình cả ngày bắt đầu và ngày kết thúc: status = 'UNRESTRICTED' ("Mở tự do")
 * - Trước ngày bắt đầu (00:00:00+07:00): status = 'UPCOMING' ("Sắp mở")
 * - Trong khoảng [ngày bắt đầu 00:00:00+07:00, ngày kết thúc 23:59:59.999+07:00]: status = 'OPEN' ("Đang mở")
 * - Sau ngày kết thúc (23:59:59.999+07:00): status = 'CLOSED' ("Hết hạn")
 *
 * @param {Object} termOrCfg - AcademicTerm object hoặc object chứa { registrationStart, registrationEnd, isRegistrationLocked }
 * @param {Date} [checkDate=new Date()]
 */
export const getThesisRegistrationWindowStatus = (termOrCfg, checkDate = new Date()) => {
  const thesisCfg =
    termOrCfg?.thesis ||
    (termOrCfg?.registrationStart !== undefined ||
    termOrCfg?.registrationEnd !== undefined ||
    termOrCfg?.isRegistrationLocked !== undefined
      ? termOrCfg
      : {});

  const isRegistrationLocked = Boolean(thesisCfg?.isRegistrationLocked);
  const baseStatus = getInternshipRegistrationWindowStatus(
    {
      registrationStart: thesisCfg?.registrationStart,
      registrationEnd: thesisCfg?.registrationEnd,
    },
    checkDate,
  );

  if (isRegistrationLocked) {
    return {
      ...baseStatus,
      status: 'LOCKED',
      isLocked: true,
      isOpen: false,
    };
  }

  return {
    ...baseStatus,
    isLocked: baseStatus.status === 'CLOSED',
  };
};

