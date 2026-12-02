import axios from 'axios';

const axiosClient = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

const clearSessionStorage = () => {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('user');
  localStorage.removeItem('lastActivityAt');
  try {
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('selectedTermId_') || k === 'lastSelectedTermId') {
        localStorage.removeItem(k);
      }
    });
  } catch {
    // Bỏ qua lỗi đọc localStorage
  }
};

const normalizeAxiosError = (error) => {
  let rawMessage = error?.response?.data?.message || error?.message || 'Đã có lỗi xảy ra';
  if (typeof rawMessage === 'string') {
    rawMessage = rawMessage
      .replace(/\s*\(MSSV\)/g, '')
      .replace(/\s*\(CLOSED\)/gi, '');
  }
  return {
    message: rawMessage,
    status: error?.response?.status || error?.status || 500,
    data: error?.response?.data || error?.data,
  };
};

// Bộ chặn yêu cầu: Đính kèm Bearer token
axiosClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('accessToken');
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

// Bộ chặn phản hồi: Xử lý an toàn khi hết hạn token hoặc lỗi
axiosClient.interceptors.response.use(
  (response) => response.data,
  async (error) => {
    const originalRequest = error.config;

    // Xử lý mã lỗi 401 và thử làm mới token một lần nếu người dùng đã đăng nhập
    if (
      originalRequest &&
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/')
    ) {
      const refreshToken = localStorage.getItem('refreshToken');

      if (refreshToken) {
        if (isRefreshing) {
          return new Promise((resolve, reject) => {
            failedQueue.push({ resolve, reject });
          }).then((newToken) => {
            originalRequest._retry = true;
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${newToken}`;
            return axiosClient(originalRequest);
          });
        }

        originalRequest._retry = true;
        isRefreshing = true;

        try {
          const res = await axios.post(
            '/api/auth/refresh',
            { refreshToken },
            { withCredentials: true },
          );
          const newAccessToken = res.data?.data?.accessToken;
          const newRefreshToken = res.data?.data?.refreshToken;

          if (!newAccessToken) {
            throw new Error('Không nhận được access token mới');
          }

          localStorage.setItem('accessToken', newAccessToken);
          if (newRefreshToken) {
            localStorage.setItem('refreshToken', newRefreshToken);
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('auth:token-refreshed', { detail: { accessToken: newAccessToken } }),
            );
          }

          processQueue(null, newAccessToken);

          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return axiosClient(originalRequest);
        } catch (refreshErr) {
          const normalized = normalizeAxiosError(refreshErr);
          processQueue(normalized, null);
          clearSessionStorage();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('auth:session-expired', { detail: { message: normalized.message } }),
            );
          }
          return Promise.reject(normalized);
        } finally {
          isRefreshing = false;
        }
      }
    }

    return Promise.reject(normalizeAxiosError(error));
  },
);

export default axiosClient;
