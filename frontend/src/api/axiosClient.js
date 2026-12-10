import axios from 'axios';
import {
  clearClientAuthStorage,
  isLogoutTransitionActive,
  isMissingAccessTokenError,
} from '../utils/authSession';

const axiosClient = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

const REFRESH_LOCK_KEY = 'auth_refresh_in_progress';
const REFRESH_LOCK_TTL_MS = 10000;
const CROSS_TAB_WAIT_TIMEOUT_MS = 8000;

let isRefreshing = false;
let failedQueue = [];
let authAbortController =
  typeof AbortController !== 'undefined' ? new AbortController() : null;

const createLogoutSilentError = () => ({
  message: '',
  status: 401,
  isLogoutCancelled: true,
});

export const abortPendingAuthRequests = () => {
  if (authAbortController) {
    try {
      authAbortController.abort('AUTH_LOGOUT');
    } catch {
      // Ignore abort errors
    }
    authAbortController =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
  }
  isRefreshing = false;
  if (failedQueue.length > 0) {
    const silentErr = createLogoutSilentError();
    failedQueue.forEach((prom) => prom.reject(silentErr));
    failedQueue = [];
  }
  if (axiosClient.defaults?.headers?.common) {
    delete axiosClient.defaults.headers.common.Authorization;
    delete axiosClient.defaults.headers.common.authorization;
  }
};

const isPublicUnauthenticatedRequest = (config) => {
  const rawUrl = String(config?.url || '');
  const method = String(config?.method || 'get').toLowerCase();
  if (
    rawUrl.includes('/auth/captcha') ||
    rawUrl.includes('/auth/login') ||
    rawUrl.includes('/auth/register') ||
    rawUrl.includes('/auth/resend-registration-email')
  ) {
    return true;
  }
  if (method === 'get' && /^\/?news(\/|$|\?)/.test(rawUrl) && !rawUrl.includes('/news/manage')) {
    return true;
  }
  return false;
};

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

const isAnotherTabRefreshing = () => {
  try {
    const lockTs = Number(localStorage.getItem(REFRESH_LOCK_KEY));
    return Boolean(lockTs && Date.now() - lockTs < REFRESH_LOCK_TTL_MS);
  } catch {
    return false;
  }
};

const hasFresherToken = (failedAuthHeader) => {
  const latestToken = localStorage.getItem('accessToken');
  if (!latestToken) return null;
  if (failedAuthHeader && failedAuthHeader !== `Bearer ${latestToken}`) {
    return latestToken;
  }
  return null;
};

const waitForCrossTabRefresh = (failedAuthHeader) => {
  return new Promise((resolve) => {
    const immediate = hasFresherToken(failedAuthHeader);
    if (immediate) {
      resolve(immediate);
      return;
    }

    let settled = false;
    const finish = (token) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('storage', onStorage);
      clearTimeout(timeoutId);
      resolve(token);
    };

    const onStorage = (e) => {
      if (e.key === 'accessToken') {
        if (e.newValue && (!failedAuthHeader || failedAuthHeader !== `Bearer ${e.newValue}`)) {
          finish(e.newValue);
        } else if (!e.newValue) {
          finish(null);
        }
      } else if (e.key === REFRESH_LOCK_KEY && !e.newValue) {
        finish(hasFresherToken(failedAuthHeader));
      }
    };

    window.addEventListener('storage', onStorage);
    const timeoutId = setTimeout(() => {
      finish(hasFresherToken(failedAuthHeader));
    }, CROSS_TAB_WAIT_TIMEOUT_MS);
  });
};

const clearSessionStorage = () => {
  clearClientAuthStorage();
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
    config.headers = config.headers || {};

    if (!token && isLogoutTransitionActive() && !isPublicUnauthenticatedRequest(config)) {
      return Promise.reject(createLogoutSilentError());
    }

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
      if (!config.signal && authAbortController) {
        config.signal = authAbortController.signal;
      }
    } else if (!config._retry) {
      delete config.headers.Authorization;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

// Bộ chặn phản hồi: Xử lý an toàn khi hết hạn token hoặc lỗi
axiosClient.interceptors.response.use(
  (response) => response.data,
  async (error) => {
    if (error?.isLogoutCancelled) {
      return Promise.reject(error);
    }

    const isCanceledRequest =
      axios.isCancel(error) ||
      error?.code === 'ERR_CANCELED' ||
      error?.name === 'CanceledError' ||
      error?.name === 'AbortError';

    if (isCanceledRequest && isLogoutTransitionActive()) {
      return Promise.reject(createLogoutSilentError());
    }

    if (
      isLogoutTransitionActive() &&
      (error?.response?.status === 401 || isMissingAccessTokenError(error))
    ) {
      return Promise.reject(createLogoutSilentError());
    }

    const originalRequest = error.config;

    // Xử lý mã lỗi 401 và thử làm mới token một lần nếu người dùng đã đăng nhập
    if (
      originalRequest &&
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/')
    ) {
      const failedAuthHeader =
        originalRequest.headers?.Authorization || originalRequest.headers?.authorization || null;

      // Nếu tab khác hoặc yêu cầu trước đó đã làm mới token, thử lại ngay bằng token mới nhất
      const alreadyRefreshedToken = hasFresherToken(failedAuthHeader);
      if (alreadyRefreshedToken) {
        originalRequest._retry = true;
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${alreadyRefreshedToken}`;
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('auth:token-refreshed', { detail: { accessToken: alreadyRefreshedToken } }),
          );
        }
        return axiosClient(originalRequest);
      }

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

        // Phối hợp làm mới token giữa nhiều tab để tránh xung đột Refresh Token Rotation
        if (typeof window !== 'undefined' && isAnotherTabRefreshing()) {
          originalRequest._retry = true;
          const syncedToken = await waitForCrossTabRefresh(failedAuthHeader);
          if (syncedToken) {
            window.dispatchEvent(
              new CustomEvent('auth:token-refreshed', { detail: { accessToken: syncedToken } }),
            );
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${syncedToken}`;
            return axiosClient(originalRequest);
          }
          // Nếu tab kia làm mới thất bại và đã xóa phiên, từ chối luôn không gọi lại
          if (!localStorage.getItem('refreshToken')) {
            return Promise.reject(normalizeAxiosError(error));
          }
        }

        originalRequest._retry = true;
        isRefreshing = true;
        try {
          localStorage.setItem(REFRESH_LOCK_KEY, String(Date.now()));
        } catch {
          // Bỏ qua lỗi ghi localStorage
        }

        try {
          const latestRefreshToken = localStorage.getItem('refreshToken') || refreshToken;
          const res = await axios.post(
            '/api/auth/refresh',
            { refreshToken: latestRefreshToken },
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
          // Kiểm tra lần cuối xem tab khác có vừa làm mới thành công trong cùng thời điểm không
          const recoveredToken = hasFresherToken(failedAuthHeader);
          if (recoveredToken) {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('auth:token-refreshed', { detail: { accessToken: recoveredToken } }),
              );
            }
            processQueue(null, recoveredToken);
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${recoveredToken}`;
            return axiosClient(originalRequest);
          }

          const normalized = normalizeAxiosError(refreshErr);
          processQueue(normalized, null);
          clearSessionStorage();
          if (isLogoutTransitionActive()) {
            return Promise.reject(createLogoutSilentError());
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('auth:session-expired', { detail: { message: normalized.message } }),
            );
          }
          return Promise.reject(normalized);
        } finally {
          isRefreshing = false;
          try {
            localStorage.removeItem(REFRESH_LOCK_KEY);
          } catch {
            // Bỏ qua lỗi xóa localStorage
          }
        }
      }
    }

    return Promise.reject(normalizeAxiosError(error));
  },
);

export default axiosClient;
