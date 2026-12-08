import React from 'react';
import { useAcademicTerm } from '../../context/AcademicTermContext';
import { useAuth } from '../../context/AuthContext';
import { GraduationCap, Lock, RotateCcw } from 'lucide-react';

const AcademicTermSelector = ({ className = '' }) => {
  const { user } = useAuth();
  const isStudent = user?.role === 'STUDENT';
  const { terms, activeTerm, currentTerm, loading, setCurrentTerm, isReadOnly } = useAcademicTerm();

  if (loading && !currentTerm) {
    return (
      <div className={`h-9 px-3 bg-slate-100 rounded-xl animate-pulse flex items-center gap-2 min-w-0 max-w-full ${className}`}>
        <div className="w-4 h-4 rounded-full bg-slate-200 shrink-0" />
        <div className="w-24 h-3 bg-slate-200 rounded" />
      </div>
    );
  }

  // Role STUDENT: Chỉ hiển thị học kỳ ACTIVE ở dạng chỉ đọc, ẩn hoàn toàn dropdown chuyển học kỳ
  if (isStudent) {
    const displayTerm = activeTerm || currentTerm;
    return (
      <div
        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/90 shadow-2xs select-none min-w-0 max-w-full w-full sm:w-auto ${className}`}
        title={displayTerm ? `Học kỳ hiện tại: ${displayTerm.code}` : 'Chưa có học kỳ hoạt động'}
      >
        <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-[#123891] border border-blue-100 shrink-0">
          <GraduationCap className="w-4 h-4" />
        </div>

        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 leading-none min-w-0 flex-1 sm:flex-initial">
          {displayTerm ? (
            <>
              <span className="truncate min-w-0">{displayTerm.code} (hiện tại)</span>
              <span
                className="w-2 h-2 rounded-full bg-emerald-500 inline-block shrink-0"
                title="Học kỳ đang hoạt động (ACTIVE)"
              />
            </>
          ) : (
            <>
              <span className="text-amber-700 truncate min-w-0">Chưa có học kỳ hoạt động</span>
              <span
                className="w-2 h-2 rounded-full bg-amber-500 inline-block shrink-0"
                title="Hệ thống chưa có học kỳ ACTIVE"
              />
            </>
          )}
        </div>
      </div>
    );
  }

  const differsFromActive =
    !!currentTerm && !!activeTerm && String(currentTerm._id) !== String(activeTerm._id);
  const canPick = Array.isArray(terms) && terms.length > 1;

  return (
    <div
      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/90 shadow-2xs min-w-0 max-w-full w-full sm:w-auto ${className}`}
      title="Học kỳ đang làm việc"
    >
      <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center text-[#123891] border border-blue-100 shrink-0">
        <GraduationCap className="w-4 h-4" />
      </div>

      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 leading-none min-w-0 flex-1 sm:flex-initial">
        {canPick ? (
          <select
            value={currentTerm?._id || ''}
            onChange={(e) => setCurrentTerm(e.target.value)}
            className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer w-full min-w-0 flex-1 sm:flex-none sm:w-auto sm:min-w-36 md:min-w-44 lg:min-w-48 max-w-full sm:max-w-52 lg:max-w-64 truncate pr-1"
            aria-label="Chọn học kỳ"
          >
            {terms.map((t) => (
              <option key={t._id} value={t._id}>
                {t.code}
                {t.status === 'ACTIVE' ? ' (hiện tại)' : t.status === 'CLOSED' ? ' (đã đóng)' : ''}
              </option>
            ))}
          </select>
        ) : (
          <span className="truncate min-w-0">{currentTerm?.code || 'Chưa có học kỳ'}</span>
        )}
        {currentTerm && (
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              currentTerm.status === 'ACTIVE' ? 'bg-emerald-500' : 'bg-amber-500'
            } inline-block`}
            title={currentTerm.status === 'ACTIVE' ? 'Đang diễn ra (ACTIVE)' : currentTerm.status}
          />
        )}
        {isReadOnly && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold shrink-0 whitespace-nowrap">
            <Lock className="w-3 h-3 shrink-0" /> Chỉ xem
          </span>
        )}
      </div>

      {differsFromActive && (
        <button
          type="button"
          onClick={() => setCurrentTerm(activeTerm)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#123891] text-white text-[10px] font-bold hover:bg-[#0d2a6e] transition cursor-pointer shrink-0 whitespace-nowrap"
          title={`Học kỳ hiện tại: ${activeTerm.code}`}
        >
          <RotateCcw className="w-3 h-3 shrink-0" />
          <span className="hidden sm:inline">Về học kỳ hiện tại</span>
        </button>
      )}
    </div>
  );
};

export default AcademicTermSelector;
