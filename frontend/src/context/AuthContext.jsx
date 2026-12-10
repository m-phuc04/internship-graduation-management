import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import authApi from '../api/authApi';
import { abortPendingAuthRequests } from '../api/axiosClient';
import { useToast } from './ToastContext';
import {
  beginLogoutTransition,
  endLogoutTransition,
  isLogoutTransitionActive,
  clearClientAuthStorage,
} from '../utils/authSession';

const clearAcademicTermKeys = () => {
  ['selectedAcademicTermId', 'lastKnownActiveTermId', 'selectedTermIsManual'].forEach((k) =>
    localStorage.removeItem(k),
  );
};

const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 phút không hoạt động -> tự động logout
const ACTIVITY_THROTTLE_MS = 2000; // Throttle 2 giây để tránh ghi localStorage quá nhiều
const LAST_ACTIVITY_KEY = 'lastActivityAt';
const IDLE_MESSAGE = 'Phiên đăng nhập đã hết hạn do không hoạt động. Vui lòng đăng nhập lại.';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const { showToast, clearToasts } = useToast();
  const navigate = useNavigate();

  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem('user');
      const savedToken = localStorage.getItem('accessToken');
      const savedLast = localStorage.getItem(LAST_ACTIVITY_KEY);

      if (savedToken && savedUser) {
        if (savedLast && Date.now() - Number(savedLast) >= IDLE_TIMEOUT_MS) {
          localStorage.removeItem('user');
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem(LAST_ACTIVITY_KEY);
      clearAcademicTermKeys();
          return null;
        }
        return JSON.parse(savedUser);
      }
    } catch {
      return null;
    }
    return null;
  });

  const [token, setToken] = useState(() => {
    const savedToken = localStorage.getItem('accessToken');
    const savedUser = localStorage.getItem('user');
    const savedLast = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!savedToken || !savedUser) {
      return null;
    }
    if (savedLast && Date.now() - Number(savedLast) >= IDLE_TIMEOUT_MS) {
      return null;
    }
    try {
      JSON.parse(savedUser);
      return savedToken;
    } catch {
      return null;
    }
  });

  const [loading, setLoading] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const idleTimerRef = useRef(null);
  const lastRecordedTimeRef = useRef(0);
  const isLoggingOutRef = useRef(false);

  // Đồng bộ trạng thái khi khởi tạo và kiểm tra phiên đăng nhập đã hết hạn chưa
  useEffect(() => {
    const savedToken = localStorage.getItem('accessToken');
    const savedUser = localStorage.getItem('user');
    const savedLast = localStorage.getItem(LAST_ACTIVITY_KEY);

    if (savedToken && savedUser) {
      if (savedLast && Date.now() - Number(savedLast) >= IDLE_TIMEOUT_MS) {
        setUser(null);
        setToken(null);
        localStorage.removeItem('user');
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      clearAcademicTermKeys();
        showToast(IDLE_MESSAGE, 'error', 6000);
        navigate('/login', { replace: true });
      } else {
        try {
          setUser(JSON.parse(savedUser));
          setToken(savedToken);
          if (!savedLast) {
            localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
          }
        } catch {
          setUser(null);
          setToken(null);
          localStorage.removeItem('user');
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem(LAST_ACTIVITY_KEY);
      clearAcademicTermKeys();
        }
      }
    }
    setLoading(false);
  }, [showToast, navigate]);

  const login = async (accountCodeOrCreds, password, captchaId, captchaAnswer) => {
    endLogoutTransition();
    isLoggingOutRef.current = false;
    setIsLoggingOut(false);

    let payload;
    if (typeof accountCodeOrCreds === 'object' && accountCodeOrCreds !== null) {
      payload = accountCodeOrCreds;
    } else {
      payload = {
        accountCode: accountCodeOrCreds,
        password,
        captchaId,
        captchaAnswer,
      };
    }

    const res = await authApi.login(payload);
    if (res.success && res.data) {
      const { user: userData, accessToken, refreshToken } = res.data;
      const now = Date.now();
      clearAcademicTermKeys();
      localStorage.setItem('user', JSON.stringify(userData));
      localStorage.setItem('accessToken', accessToken);
      localStorage.setItem('refreshToken', refreshToken);
      localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      lastRecordedTimeRef.current = now;
      setUser(userData);
      setToken(accessToken);
      return userData;
    }
    throw new Error(res.message || 'Đăng nhập không thành công');
  };

  const performBackendLogoutFireAndForget = useCallback((capturedUserId, capturedToken) => {
    if (!capturedUserId || !capturedToken) return;
    axios
      .post(
        '/api/auth/logout',
        { userId: capturedUserId },
        {
          headers: { Authorization: `Bearer ${capturedToken}` },
          withCredentials: true,
          timeout: 5000,
        },
      )
      .catch(() => {
        // Không chặn luồng đăng xuất khi mạng chậm hoặc token đã hết hạn
      });
  }, []);

  const logout = useCallback(() => {
    if (isLoggingOutRef.current) {
      navigate('/login', { replace: true });
      return;
    }
    isLoggingOutRef.current = true;
    beginLogoutTransition();

    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }

    const currentUserId =
      user?._id ||
      (() => {
        try {
          const u = JSON.parse(localStorage.getItem('user'));
          return u?._id || null;
        } catch {
          return null;
        }
      })();
    const currentToken = token || localStorage.getItem('accessToken');

    // 1. Hủy ngay mọi request xác thực đang bay & xóa toàn bộ toast cũ
    abortPendingAuthRequests();
    if (clearToasts) {
      clearToasts();
    }

    // 2. Xóa đồng bộ toàn bộ token, storage và cookie phía client
    clearClientAuthStorage();

    // 3. Reset state React đồng bộ để ProtectedRoute/Layout unmount ngay lập tức
    try {
      flushSync(() => {
        setIsLoggingOut(true);
        setUser(null);
        setToken(null);
        setLoading(false);
      });
    } catch {
      setIsLoggingOut(true);
      setUser(null);
      setToken(null);
      setLoading(false);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:logout'));
    }

    // 4. Điều hướng tức thì về trang đăng nhập, không cần F5
    navigate('/login', { replace: true });

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const path = window.location.pathname;
        if (path !== '/login' && path !== '/register') {
          window.location.replace('/login');
        }
      }, 60);
    }

    // 5. Gửi thông báo hủy phiên lên backend ở chế độ không chặn (fire-and-forget)
    performBackendLogoutFireAndForget(currentUserId, currentToken);

    setTimeout(() => {
      isLoggingOutRef.current = false;
      setIsLoggingOut(false);
    }, 150);
  }, [user?._id, token, clearToasts, navigate, performBackendLogoutFireAndForget]);

  const handleIdleLogout = useCallback(() => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    beginLogoutTransition();

    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }

    const currentUserId =
      user?._id ||
      (() => {
        try {
          const u = JSON.parse(localStorage.getItem('user'));
          return u?._id || null;
        } catch {
          return null;
        }
      })();
    const currentToken = token || localStorage.getItem('accessToken');

    abortPendingAuthRequests();
    if (clearToasts) {
      clearToasts();
    }
    clearClientAuthStorage();

    try {
      flushSync(() => {
        setIsLoggingOut(true);
        setUser(null);
        setToken(null);
        setLoading(false);
      });
    } catch {
      setIsLoggingOut(true);
      setUser(null);
      setToken(null);
      setLoading(false);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:logout'));
    }

    navigate('/login', { replace: true });

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const path = window.location.pathname;
        if (path !== '/login' && path !== '/register') {
          window.location.replace('/login');
        }
      }, 60);
    }

    performBackendLogoutFireAndForget(currentUserId, currentToken);

    // Hiển thị thông báo hết hạn không hoạt động sau khi đã hủy các request nền
    setTimeout(() => {
      endLogoutTransition();
      isLoggingOutRef.current = false;
      setIsLoggingOut(false);
      showToast(IDLE_MESSAGE, 'error', 6000);
    }, 120);
  }, [user?._id, token, clearToasts, showToast, navigate, performBackendLogoutFireAndForget]);

  const recordActivity = useCallback(() => {
    if (
      isLoggingOutRef.current ||
      isLogoutTransitionActive() ||
      !localStorage.getItem('accessToken')
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastRecordedTimeRef.current > ACTIVITY_THROTTLE_MS) {
      lastRecordedTimeRef.current = now;
      localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    }
  }, []);

  // Quản lý thời gian chờ không hoạt động và lắng nghe thao tác người dùng
  useEffect(() => {
    if (!user || !token) {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    let lastActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    if (!lastActivity || isNaN(lastActivity)) {
      lastActivity = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivity));
    }

    const checkIdleStatus = () => {
      const currentLast = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || Date.now());
      const timeElapsed = Date.now() - currentLast;

      if (timeElapsed >= IDLE_TIMEOUT_MS) {
        handleIdleLogout();
      } else {
        const remaining = IDLE_TIMEOUT_MS - timeElapsed;
        if (idleTimerRef.current) {
          clearTimeout(idleTimerRef.current);
        }
        idleTimerRef.current = setTimeout(checkIdleStatus, Math.max(remaining, 1000));
      }
    };

    // Lên lịch kiểm tra thời gian chờ dựa trên thời gian còn lại
    const initialElapsed = Date.now() - lastActivity;
    if (initialElapsed >= IDLE_TIMEOUT_MS) {
      handleIdleLogout();
      return;
    }
    const initialRemaining = IDLE_TIMEOUT_MS - initialElapsed;
    idleTimerRef.current = setTimeout(checkIdleStatus, Math.max(initialRemaining, 1000));

    const handleUserActivity = () => {
      if (
        isLoggingOutRef.current ||
        isLogoutTransitionActive() ||
        !localStorage.getItem('accessToken')
      ) {
        return;
      }
      recordActivity();
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = setTimeout(checkIdleStatus, IDLE_TIMEOUT_MS);
    };

    // Đồng bộ giữa các tab qua sự kiện storage của localStorage
    const handleStorageChange = (e) => {
      if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        const otherTabLastActivity = Number(e.newValue);
        const remaining = IDLE_TIMEOUT_MS - (Date.now() - otherTabLastActivity);
        if (remaining > 0) {
          if (idleTimerRef.current) {
            clearTimeout(idleTimerRef.current);
          }
          idleTimerRef.current = setTimeout(checkIdleStatus, remaining);
        } else {
          handleIdleLogout();
        }
      } else if (e.key === 'accessToken') {
        if (!e.newValue) {
          setUser(null);
          setToken(null);
          if (idleTimerRef.current) {
            clearTimeout(idleTimerRef.current);
            idleTimerRef.current = null;
          }
          if (window.location.pathname !== '/login') {
            navigate('/login', { replace: true });
          }
        } else {
          setToken(e.newValue);
        }
      } else if (e.key === 'user') {
        if (!e.newValue) {
          setUser(null);
          setToken(null);
          if (idleTimerRef.current) {
            clearTimeout(idleTimerRef.current);
            idleTimerRef.current = null;
          }
          if (window.location.pathname !== '/login') {
            navigate('/login', { replace: true });
          }
        }
      }
    };

    // Kiểm tra khi hiển thị hoặc chuyển đổi tab
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        const currentLast = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || Date.now());
        if (Date.now() - currentLast >= IDLE_TIMEOUT_MS) {
          handleIdleLogout();
        } else {
          handleUserActivity();
        }
      }
    };

    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach((evt) => {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    });

    window.addEventListener('storage', handleStorageChange);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      events.forEach((evt) => {
        window.removeEventListener(evt, handleUserActivity);
      });
      window.removeEventListener('storage', handleStorageChange);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [user, token, handleIdleLogout, recordActivity, navigate]);

  // Đồng bộ trạng thái React khi axiosClient làm mới token hoặc báo hết phiên (HF-003)
  useEffect(() => {
    const handleSessionExpired = (event) => {
      if (isLoggingOutRef.current || isLogoutTransitionActive()) {
        return;
      }
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      setUser(null);
      setToken(null);
      clearClientAuthStorage();

      if (window.location.pathname !== '/login') {
        const msg =
          event?.detail?.message ||
          'Phiên đăng nhập đã hết hạn hoặc tài khoản bị thay đổi quyền. Vui lòng đăng nhập lại.';
        showToast(msg, 'error', 5000);
        navigate('/login', { replace: true });
      }
    };

    const handleTokenRefreshed = (event) => {
      if (
        isLoggingOutRef.current ||
        isLogoutTransitionActive() ||
        !localStorage.getItem('user')
      ) {
        return;
      }
      const nextToken = event?.detail?.accessToken || localStorage.getItem('accessToken');
      if (nextToken) {
        setToken(nextToken);
      }
    };

    window.addEventListener("auth:session-expired", handleSessionExpired);
    window.addEventListener("auth:token-refreshed", handleTokenRefreshed);

    return () => {
      window.removeEventListener("auth:session-expired", handleSessionExpired);
      window.removeEventListener("auth:token-refreshed", handleTokenRefreshed);
    };
  }, [navigate, showToast]);

  const updateUser = useCallback((updatedUserData) => {
    setUser((prev) => {
      const merged = { ...prev, ...updatedUserData };
      localStorage.setItem('user', JSON.stringify(merged));
      return merged;
    });
  }, []);

  const hasRole = useCallback(
    (...roles) => {
      return user && roles.includes(user.role);
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        accessToken: token,
        isAuthenticated: !isLoggingOut && !!user && !!token,
        isLoggingOut,
        role: user?.role || null,
        loading,
        login,
        logout,
        hasRole,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
