/**
 * Tiện ích chuẩn hóa ngày/giờ theo múi giờ Việt Nam (UTC+07:00),
 * độc lập với timezone của máy chủ (server có thể chạy UTC hoặc local bất kỳ).
 */

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export const getVNDateParts = (dateInput) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
    seconds: shifted.getUTCSeconds(),
    ms: shifted.getUTCMilliseconds(),
  };
};

export const startOfDayVN = (dateInput) => {
  const p = getVNDateParts(dateInput);
  if (!p) return null;
  return new Date(Date.UTC(p.year, p.month, p.day, 0, 0, 0, 0) - VN_OFFSET_MS);
};

export const endOfDayVN = (dateInput) => {
  const p = getVNDateParts(dateInput);
  if (!p) return null;
  return new Date(Date.UTC(p.year, p.month, p.day, 23, 59, 59, 999) - VN_OFFSET_MS);
};

/**
 * Chuẩn hóa mốc bắt đầu (registrationStart):
 * - Nếu lưu dạng date-only 00:00:00.000Z (UTC midnight) -> lấy đầu ngày dương lịch đó theo +07:00 (00:00:00.000+07:00)
 * - Nếu lưu dạng 00:00:00.000+07:00 (VN midnight) -> giữ nguyên đầu ngày đó theo +07:00
 * - Nếu đã có giờ cụ thể -> giữ nguyên mốc giờ chính xác
 */
export const normalizeStartBoundaryVN = (dateInput) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;

  const isUtcMidnight =
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0;

  if (isUtcMidnight) {
    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0) -
        VN_OFFSET_MS,
    );
  }

  return d;
};

/**
 * Chuẩn hóa mốc kết thúc (registrationEnd / deadline):
 * - Nếu lưu dạng date-only 00:00:00.000Z (UTC midnight) -> lấy cuối ngày đó theo +07:00
 * - Nếu lưu dạng 00:00:00.000+07:00 (VN midnight) -> lấy cuối ngày đó theo +07:00
 * - Nếu đã có giờ cụ thể (ví dụ 17:30+07:00) -> giữ nguyên mốc giờ chính xác
 */
export const normalizeEndBoundaryVN = (dateInput) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;

  const isUtcMidnight =
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0;

  if (isUtcMidnight) {
    // Ngày dạng YYYY-MM-DDT00:00:00.000Z -> giữ đúng ngày dương lịch đó kết thúc lúc 23:59:59.999+07:00
    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999) -
        VN_OFFSET_MS,
    );
  }

  const p = getVNDateParts(d);
  if (p && p.hours === 0 && p.minutes === 0 && p.seconds === 0 && p.ms === 0) {
    return endOfDayVN(d);
  }

  return d;
};

export default {
  VN_OFFSET_MS,
  getVNDateParts,
  startOfDayVN,
  endOfDayVN,
  normalizeStartBoundaryVN,
  normalizeEndBoundaryVN,
};
