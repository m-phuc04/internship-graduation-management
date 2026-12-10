import React, { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { isLogoutTransitionActive, isMissingAccessTokenError } from '../utils/authSession';

const ToastContext = createContext(null);

export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    setToasts([]);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('auth:logout', clearToasts);
    return () => {
      window.removeEventListener('auth:logout', clearToasts);
    };
  }, [clearToasts]);

  const showToast = useCallback((message, type = 'success', duration = 4000) => {
    if (!message) return;
    if (
      isLogoutTransitionActive() &&
      (isMissingAccessTokenError(message) || type === 'error' || type === 'warning')
    ) {
      return;
    }
    const cleanMessage = String(message)
      .replace(/\s*\(MSSV\)/g, '')
      .replace(/\s*\(CLOSED\)/gi, '');
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message: cleanMessage, type }]);

    if (duration > 0) {
      setTimeout(() => {
        removeToast(id);
      }, duration);
    }
  }, [removeToast]);

  const showSuccess = useCallback((message, duration) => {
    showToast(message, 'success', duration);
  }, [showToast]);

  const showError = useCallback((message, duration) => {
    showToast(message, 'error', duration);
  }, [showToast]);

  const showWarning = useCallback((message, duration) => {
    showToast(message, 'warning', duration);
  }, [showToast]);

  const showInfo = useCallback((message, duration) => {
    showToast(message, 'info', duration);
  }, [showToast]);

  const toast = useMemo(() => ({
    success: (msg, duration) => showToast(msg, 'success', duration),
    error: (msg, duration) => showToast(msg, 'error', duration),
    warning: (msg, duration) => showToast(msg, 'warning', duration),
    info: (msg, duration) => showToast(msg, 'info', duration),
  }), [showToast]);

  const value = useMemo(() => ({
    showToast,
    showSuccess,
    showError,
    showWarning,
    showInfo,
    toast,
    removeToast,
    clearToasts,
  }), [showToast, showSuccess, showError, showWarning, showInfo, toast, removeToast, clearToasts]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Container hiển thị Toast Notification: căn giữa ngang viewport, responsive và giữ khoảng cách an toàn */}
      <div className="fixed top-4 sm:top-5 left-1/2 -translate-x-1/2 z-[9999] flex flex-col items-center gap-2.5 w-full max-w-[calc(100vw-2rem)] sm:max-w-md pointer-events-none px-0">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto w-full flex items-start gap-3 p-4 rounded-2xl shadow-xl border backdrop-blur-md transition-all duration-300 transform translate-y-0 opacity-100 animate-slide-in ${
              item.type === 'success'
                ? 'bg-emerald-50/95 border-emerald-200 text-emerald-900'
                : item.type === 'error'
                ? 'bg-rose-50/95 border-rose-200 text-rose-900'
                : item.type === 'warning'
                ? 'bg-amber-50/95 border-amber-200 text-amber-900'
                : 'bg-blue-50/95 border-blue-200 text-[#123891]'
            }`}
          >
            <div className="shrink-0 mt-0.5">
              {item.type === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
              {item.type === 'error' && <AlertCircle className="w-5 h-5 text-rose-600" />}
              {item.type === 'warning' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
              {item.type === 'info' && <Info className="w-5 h-5 text-[#123891]" />}
            </div>
            <div className="flex-1 text-xs font-semibold leading-relaxed break-words">
              {item.message}
            </div>
            <button
              onClick={() => removeToast(item.id)}
              className="shrink-0 text-slate-400 hover:text-slate-700 transition p-0.5 rounded-lg cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};

export default ToastContext;
