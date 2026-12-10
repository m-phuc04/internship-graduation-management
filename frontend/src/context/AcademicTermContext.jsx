import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import academicTermApi from '../api/academicTermApi';
import { useAuth } from './AuthContext';
import { isLogoutTransitionActive } from '../utils/authSession';

const AcademicTermContext = createContext(null);

const KEY_SELECTED = 'selectedAcademicTermId';
const KEY_LAST_ACTIVE = 'lastKnownActiveTermId';
const KEY_MANUAL = 'selectedTermIsManual';
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

const hasValidStoredSession = () => {
  if (isLogoutTransitionActive()) return false;
  const storedToken = localStorage.getItem('accessToken');
  if (!storedToken) return false;
  const savedLast = Number(localStorage.getItem('lastActivityAt'));
  if (savedLast && Date.now() - savedLast >= IDLE_TIMEOUT_MS) {
    return false;
  }
  return true;
};

export const AcademicTermProvider = ({ children }) => {
  const { token, user, isAuthenticated, loading: authLoading } = useAuth();
  const isStudent = user?.role === 'STUDENT';
  const [terms, setTerms] = useState([]);
  const [activeTerm, setActiveTerm] = useState(null);
  const [selectedTermId, setSelectedTermId] = useState(() => localStorage.getItem(KEY_SELECTED) || null);
  const [loading, setLoading] = useState(() => Boolean(token && user));
  const [error, setError] = useState(null);
  const reqRef = useRef(0);

  const persistSelected = (id, manual) => {
    if (id) localStorage.setItem(KEY_SELECTED, id);
    else localStorage.removeItem(KEY_SELECTED);
    if (manual) localStorage.setItem(KEY_MANUAL, '1');
    else localStorage.removeItem(KEY_MANUAL);
  };

  const refreshTerms = useCallback(async (opts = {}) => {
    if (!isAuthenticated || !token || !hasValidStoredSession()) {
      setLoading(false);
      return;
    }

    const reqId = ++reqRef.current;
    const silent = opts && opts.silent === true;
    try {
      if (!silent) setLoading(true);

      // Role STUDENT chỉ sử dụng đúng học kỳ ACTIVE từ Backend, không tự fallback sang CLOSED/UPCOMING
      if (isStudent) {
        const activeRes = await academicTermApi.getActiveTerm();
        if (reqId !== reqRef.current) return;
        const act = activeRes?.success && activeRes.data && activeRes.data.status === 'ACTIVE'
          ? activeRes.data
          : null;
        if (act) {
          setActiveTerm(act);
          setTerms([act]);
          setSelectedTermId(act._id);
          persistSelected(act._id, false);
          localStorage.setItem(KEY_LAST_ACTIVE, act._id);
          setError(null);
        } else {
          setActiveTerm(null);
          setTerms([]);
          setSelectedTermId(null);
          persistSelected(null, false);
          setError('Hiện tại hệ thống chưa xác định được học kỳ đang hoạt động. Vui lòng liên hệ quản trị viên.');
        }
        return;
      }

      const res = await academicTermApi.getAllTerms();
      if (reqId !== reqRef.current) return;
      if (res?.success && Array.isArray(res.data)) {
        const termList = res.data;
        setTerms(termList);
        setError(null);

        const currentActive = termList.find((t) => t.status === 'ACTIVE') || null;
        setActiveTerm(currentActive);

        const lastKnown = localStorage.getItem(KEY_LAST_ACTIVE);
        const savedId = localStorage.getItem(KEY_SELECTED);
        const savedTerm = savedId ? termList.find((t) => String(t._id) === String(savedId)) : null;
        const manual = localStorage.getItem(KEY_MANUAL) === '1';
        const activeChanged = !!currentActive && lastKnown && String(currentActive._id) !== String(lastKnown);

        if (currentActive) localStorage.setItem(KEY_LAST_ACTIVE, currentActive._id);

        let nextId = null;
        let nextManual = false;
        if (activeChanged) {
          nextId = currentActive._id;
        } else if (savedTerm) {
          if (savedTerm.status === 'CLOSED' && !manual && currentActive) {
            nextId = currentActive._id;
          } else {
            nextId = savedTerm._id;
            nextManual = manual;
          }
        } else if (currentActive) {
          nextId = currentActive._id;
        } else if (termList.length > 0) {
          // Không có ACTIVE: chọn học kỳ mới nhất để xem (không coi là "hiện tại" của hệ thống)
          nextId = termList[0]._id;
        }
        setSelectedTermId(nextId);
        persistSelected(nextId, nextManual);
      } else {
        throw new Error('Phản hồi học kỳ không hợp lệ');
      }
    } catch (err) {
      if (reqId !== reqRef.current) return;
      if (!hasValidStoredSession()) {
        setActiveTerm(null);
        setTerms([]);
        setSelectedTermId(null);
        setError(null);
        return;
      }
      try {
        const activeRes = await academicTermApi.getActiveTerm();
        if (reqId !== reqRef.current) return;
        if (activeRes?.success && activeRes.data && activeRes.data.status === 'ACTIVE') {
          const act = activeRes.data;
          setActiveTerm(act);
          setTerms([act]);
          setSelectedTermId(act._id);
          persistSelected(act._id, false);
          localStorage.setItem(KEY_LAST_ACTIVE, act._id);
          setError(null);
        } else {
          setActiveTerm(null);
          setTerms([]);
          setSelectedTermId(null);
          setError(err?.message || 'Không tải được học kỳ');
        }
      } catch (fallbackErr) {
        if (reqId !== reqRef.current) return;
        console.error('Lỗi khi tải thông tin học kỳ:', fallbackErr);
        setActiveTerm(null);
        setTerms([]);
        setSelectedTermId(null);
        setError(fallbackErr?.message || 'Không tải được học kỳ');
      }
    } finally {
      if (reqId === reqRef.current) setLoading(false);
    }
  }, [isStudent, isAuthenticated, token]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleAuthLogout = () => {
      reqRef.current += 1;
      setTerms([]);
      setActiveTerm(null);
      setSelectedTermId(null);
      setError(null);
      setLoading(false);
    };
    window.addEventListener('auth:logout', handleAuthLogout);
    return () => {
      window.removeEventListener('auth:logout', handleAuthLogout);
    };
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || !token || !hasValidStoredSession()) {
      reqRef.current += 1;
      setTerms([]);
      setActiveTerm(null);
      setSelectedTermId(null);
      setError(null);
      setLoading(false);
      return;
    }
    refreshTerms();
  }, [authLoading, isAuthenticated, token, refreshTerms]);

  // Làm mới khi tab được focus lại hoặc định kỳ để phát hiện Admin chuyển học kỳ ACTIVE
  useEffect(() => {
    if (authLoading || !isAuthenticated || !token) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && hasValidStoredSession()) {
        refreshTerms({ silent: true });
      }
    };
    const onFocus = () => {
      if (hasValidStoredSession()) {
        refreshTerms({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    const intervalId = isStudent
      ? setInterval(() => {
          if (hasValidStoredSession()) refreshTerms({ silent: true });
        }, 60000)
      : null;
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      if (intervalId) clearInterval(intervalId);
    };
  }, [authLoading, isAuthenticated, token, isStudent, refreshTerms]);

  // Chọn học kỳ (chủ động từ UI). Role STUDENT không được phép đổi học kỳ.
  const setCurrentTerm = useCallback(
    (termOrId) => {
      if (isStudent) return;
      const id = typeof termOrId === 'object' && termOrId !== null ? termOrId._id : termOrId;
      if (!id) return;
      setSelectedTermId(id);
      const target = terms.find((t) => String(t._id) === String(id)) ||
        (typeof termOrId === 'object' ? termOrId : null);
      const manual = target ? target.status === 'CLOSED' : true;
      persistSelected(id, manual);
    },
    [terms, isStudent],
  );

  const currentTerm = useMemo(() => {
    if (isStudent) {
      return activeTerm || null;
    }
    if (!terms.length) return activeTerm || null;
    if (selectedTermId) {
      const found = terms.find((t) => String(t._id) === String(selectedTermId));
      if (found) return found;
    }
    return activeTerm || terms[0] || null;
  }, [terms, selectedTermId, activeTerm, isStudent]);

  const isReady = !loading && !!currentTerm?._id;
  const isReadOnly = currentTerm?.status === 'CLOSED';

  const value = useMemo(
    () => ({
      terms,
      activeTerm,
      currentTerm,
      selectedTermId: currentTerm?._id || null,
      setCurrentTerm,
      refreshTerms,
      loading,
      error,
      isReady,
      isReadOnly,
    }),
    [terms, activeTerm, currentTerm, setCurrentTerm, refreshTerms, loading, error, isReady, isReadOnly],
  );

  return <AcademicTermContext.Provider value={value}>{children}</AcademicTermContext.Provider>;
};

export const useAcademicTerm = () => {
  const context = useContext(AcademicTermContext);
  if (!context) {
    return {
      terms: [],
      activeTerm: null,
      currentTerm: null,
      selectedTermId: null,
      setCurrentTerm: () => {},
      refreshTerms: () => {},
      loading: false,
      error: null,
      isReady: false,
      isReadOnly: false,
    };
  }
  return context;
};

export default AcademicTermContext;
