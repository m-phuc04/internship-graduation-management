import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import academicTermApi from '../api/academicTermApi';
import { useAuth } from './AuthContext';

const AcademicTermContext = createContext(null);

const KEY_SELECTED = 'selectedAcademicTermId';
const KEY_LAST_ACTIVE = 'lastKnownActiveTermId';
const KEY_MANUAL = 'selectedTermIsManual';

export const AcademicTermProvider = ({ children }) => {
  const { token } = useAuth();
  const [terms, setTerms] = useState([]);
  const [activeTerm, setActiveTerm] = useState(null);
  const [selectedTermId, setSelectedTermId] = useState(() => localStorage.getItem(KEY_SELECTED) || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const reqRef = useRef(0);

  const persistSelected = (id, manual) => {
    if (id) localStorage.setItem(KEY_SELECTED, id);
    else localStorage.removeItem(KEY_SELECTED);
    if (manual) localStorage.setItem(KEY_MANUAL, '1');
    else localStorage.removeItem(KEY_MANUAL);
  };

  const refreshTerms = useCallback(async (opts = {}) => {
    const reqId = ++reqRef.current;
    const silent = opts && opts.silent === true;
    try {
      if (!silent) setLoading(true);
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
      try {
        const activeRes = await academicTermApi.getActiveTerm();
        if (reqId !== reqRef.current) return;
        if (activeRes?.success && activeRes.data) {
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
  }, []);

  useEffect(() => {
    if (!token) {
      setSelectedTermId(null);
    }
    refreshTerms();
  }, [refreshTerms, token]);

  // Làm mới khi tab được focus lại để phát hiện Admin chuyển học kỳ
  useEffect(() => {
    if (!token) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshTerms({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [token, refreshTerms]);

  // Chọn học kỳ (chủ động từ UI). Chọn học kỳ ACTIVE => bỏ cờ thủ công.
  const setCurrentTerm = useCallback(
    (termOrId) => {
      const id = typeof termOrId === 'object' && termOrId !== null ? termOrId._id : termOrId;
      if (!id) return;
      setSelectedTermId(id);
      const target = terms.find((t) => String(t._id) === String(id)) ||
        (typeof termOrId === 'object' ? termOrId : null);
      const manual = target ? target.status === 'CLOSED' : true;
      persistSelected(id, manual);
    },
    [terms],
  );

  const currentTerm = useMemo(() => {
    if (!terms.length) return activeTerm || null;
    if (selectedTermId) {
      const found = terms.find((t) => String(t._id) === String(selectedTermId));
      if (found) return found;
    }
    return activeTerm || terms[0] || null;
  }, [terms, selectedTermId, activeTerm]);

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
