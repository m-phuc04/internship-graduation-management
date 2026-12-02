import axiosClient from '../api/axiosClient';

const getBackendBase = () => {
  const backendBase = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
  return backendBase.endsWith('/') ? backendBase.slice(0, -1) : backendBase;
};

export const isExternalFileUrl = (url) => {
  if (!url || typeof url !== 'string') return false;
  return (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('blob:') ||
    url.startsWith('data:')
  );
};

/**
 * Chuẩn hóa đường dẫn tệp riêng tư thành endpoint `/files/<folder>/<filename>`
 * (dùng với axiosClient vốn đã có baseURL `/api`).
 * Trả về null nếu là URL bên ngoài hoặc không thuộc thư mục riêng tư.
 */
export const getSecuredFileEndpoint = (url) => {
  if (!url || typeof url !== 'string') return null;
  let clean = url.trim().split('?')[0].split('#')[0];

  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    try {
      const parsed = new URL(clean);
      const baseOrigin = new URL(getBackendBase()).origin;
      if (parsed.origin !== baseOrigin) return null;
      clean = parsed.pathname;
    } catch {
      return null;
    }
  }

  const normalized = clean.startsWith('/') ? clean : `/${clean}`;
  if (normalized.startsWith('/uploads/')) {
    return normalized.replace(/^\/uploads\//, '/files/');
  }
  if (normalized.startsWith('/api/files/')) {
    return normalized.replace(/^\/api\/files\//, '/files/');
  }
  return null;
};

/**
 * Xây dựng URL đầy đủ cho tệp (KHÔNG gắn accessToken hay refreshToken vào query string).
 */
export const getFileUrl = (url) => {
  if (!url) return '';
  if (isExternalFileUrl(url)) {
    return url;
  }

  const cleanBase = getBackendBase();
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;
  const securedPath = normalizedPath.startsWith('/uploads/')
    ? normalizedPath.replace(/^\/uploads\//, '/api/files/')
    : normalizedPath;

  return `${cleanBase}${securedPath}`;
};

const extractDownloadFileName = (url, explicitName) => {
  if (explicitName && typeof explicitName === 'string' && explicitName.trim()) {
    return explicitName.trim();
  }
  try {
    const clean = String(url || '').split('?')[0].split('#')[0];
    const parts = clean.split('/').filter(Boolean);
    return decodeURIComponent(parts[parts.length - 1] || 'document');
  } catch {
    return 'document';
  }
};

/**
 * Tải tệp bảo mật bằng axiosClient (Authorization: Bearer header + responseType: 'blob').
 */
export const downloadSecuredFile = async (url, fileName) => {
  if (!url) return;

  const endpoint = getSecuredFileEndpoint(url);
  if (!endpoint) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  const blob = await axiosClient.get(`${endpoint}?download=1`, {
    responseType: 'blob',
  });

  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = extractDownloadFileName(url, fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60_000);
};

/**
 * Mở xem tệp PDF ở tab mới bằng ticket dùng một lần (thời hạn ngắn, gắn với user + file).
 * Với tệp không phải PDF, tự động tải xuống bằng downloadSecuredFile.
 */
export const openSecuredFile = async (url, fileName) => {
  if (!url) return;

  const endpoint = getSecuredFileEndpoint(url);
  if (!endpoint) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  const isPdf = /\.pdf($|\?)/i.test(url) || /\.pdf$/i.test(fileName || '');
  if (!isPdf) {
    await downloadSecuredFile(url, fileName);
    return;
  }

  // Mở sẵn tab trống trong gesture click để tránh popup blocker
  const previewTab = window.open('', '_blank', 'noopener,noreferrer');
  try {
    const res = await axiosClient.post('/files/ticket', { fileUrl: url });
    const ticket = res?.data?.ticket;
    if (!ticket) {
      throw new Error('Không thể cấp liên kết xem tệp.');
    }

    const baseFileUrl = getFileUrl(url);
    const separator = baseFileUrl.includes('?') ? '&' : '?';
    const ticketUrl = `${baseFileUrl}${separator}ticket=${encodeURIComponent(ticket)}`;

    if (previewTab) {
      previewTab.location.href = ticketUrl;
    } else {
      window.open(ticketUrl, '_blank', 'noopener,noreferrer');
    }
  } catch (err) {
    if (previewTab) {
      previewTab.close();
    }
    throw err;
  }
};

/**
 * Handler tiện lợi cho thẻ <a> hoặc <button> khi xem/tải tệp riêng tư.
 */
export const handleSecuredFileClick = async (event, url, fileName, { download = false } = {}) => {
  if (event?.preventDefault) {
    event.preventDefault();
  }
  if (!url) return;

  if (download) {
    await downloadSecuredFile(url, fileName);
  } else {
    await openSecuredFile(url, fileName);
  }
};

export default getFileUrl;
