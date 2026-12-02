/**
 * Escape các ký tự đặc biệt của biểu thức chính quy (RegExp) từ dữ liệu người dùng
 * nhằm ngăn chặn ReDoS và Regex Injection (BUG-023).
 */
export const escapeRegex = (value) => {
  if (typeof value !== "string") return "";
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

export default escapeRegex;
