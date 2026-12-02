/**
 * Hàm tiện ích xây dựng URL backend đầy đủ cho các file đã tải lên
 * Xử lý cả đường dẫn tương đối (/uploads/...) và URL tuyệt đối
 */
export const getFileUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }

  const backendBase = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
  const cleanBase = backendBase.endsWith('/') ? backendBase.slice(0, -1) : backendBase;
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;

  // Các tệp riêng tư dưới /uploads/... được phục vụ qua endpoint có xác thực /api/files/...
  const securedPath = normalizedPath.startsWith('/uploads/')
    ? normalizedPath.replace(/^\/uploads\//, '/api/files/')
    : normalizedPath;

  const fullUrl = `${cleanBase}${securedPath}`;
  if (securedPath.startsWith('/api/files/')) {
    const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    if (token) {
      const separator = fullUrl.includes('?') ? '&' : '?';
      return `${fullUrl}${separator}token=${encodeURIComponent(token)}`;
    }
  }
  return fullUrl;
};

export default getFileUrl;
