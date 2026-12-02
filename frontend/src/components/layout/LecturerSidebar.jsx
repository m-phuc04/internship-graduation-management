import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  BookOpen,
  FileText,
  Briefcase,
  GraduationCap,
  LayoutDashboard,
  Users,
  Award,
  ChevronDown,
  Shield,
  Sliders,
  Newspaper,
  FolderOpen,
  X,
} from 'lucide-react';
import IUHLogo from '../common/IUHLogo';

const LecturerSidebar = ({ onCloseMobile, onToggleCollapse }) => {
  const { user } = useAuth();
  const location = useLocation();

  // Trạng thái Accordion: mở mặc định nếu trùng khớp tuyến đường hiện tại
  const isInternshipRoute =
    location.pathname.startsWith('/lecturer/internships') ||
    location.pathname.startsWith('/lecturer/reports') ||
    location.pathname.startsWith('/lecturer/internship-documents') ||
    location.pathname.startsWith('/lecturer/internship-dossiers');
  const isThesisRoute = location.pathname.includes('/lecturer/theses');

  const [internshipOpen, setInternshipOpen] = useState(true);
  const [thesisOpen, setThesisOpen] = useState(true);

  useEffect(() => {
    if (isInternshipRoute) setInternshipOpen(true);
    if (isThesisRoute) setThesisOpen(true);
  }, [location.pathname, isInternshipRoute, isThesisRoute]);

  // Hàm kiểm tra trạng thái kích hoạt chính xác theo query string
  const isItemActive = (path, requiredSearch = '') => {
    if (location.pathname !== path) return false;
    if (requiredSearch === '?tab=topics') {
      return location.search.includes('tab=topics');
    }
    if (requiredSearch === '?tab=review') {
      return (
        location.search.includes('tab=review') ||
        location.search.includes('tab=council') ||
        location.search.includes('tab=reviewer1') ||
        location.search.includes('tab=reviewer2')
      );
    }
    if (requiredSearch === '?view=evaluation') {
      return location.search.includes('view=evaluation');
    }
    if (requiredSearch === '?tab=supervisor') {
      return (
        location.search.includes('tab=supervisor') ||
        (!location.search.includes('tab=topics') &&
          !location.search.includes('tab=review') &&
          !location.search.includes('tab=council') &&
          !location.search.includes('tab=reviewer1') &&
          !location.search.includes('tab=reviewer2') &&
          !location.search.includes('view=evaluation') &&
          !location.search.includes('view=progress'))
      );
    }
    if (requiredSearch) {
      return location.search === requiredSearch;
    }
    return (
      !location.search ||
      (location.search !== '?view=evaluation' &&
        location.search !== '?view=progress' &&
        !location.search.includes('tab=topics') &&
        !location.search.includes('tab=review') &&
        !location.search.includes('tab=council') &&
        !location.search.includes('tab=reviewer1') &&
        !location.search.includes('tab=reviewer2'))
    );
  };

  const getSubLinkClass = (active) =>
    `flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer ${
      active
        ? 'bg-[#ECA124] text-slate-950 font-bold shadow-xs'
        : 'text-slate-300 hover:text-white hover:bg-white/10'
    }`;

  const isAdmin = user?.role === 'ADMIN';
  const isTbm = user?.role === 'TBM';

  return (
    <aside className="w-full h-full bg-[#123891] text-slate-200 flex flex-col shrink-0 min-h-0 select-none">
      {/* Tiêu đề thương hiệu hệ thống */}
      <div className="h-16 flex items-center justify-between px-4 border-b border-[#0e2c73] bg-[#0e2c73]">
        <Link
          to={isAdmin ? '/admin/permissions' : isTbm ? '/tbm/dashboard' : '/lecturer/dashboard'}
          onClick={onCloseMobile}
          className="flex items-center gap-3 cursor-pointer group transition min-w-0"
        >
          <div className="p-1 bg-white rounded-xl border border-slate-100 flex items-center justify-center shadow-xs group-hover:scale-105 transition shrink-0">
            <IUHLogo className="h-7 w-auto object-contain" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white tracking-tight leading-tight group-hover:text-amber-300 transition truncate">
              Cổng Giảng Viên
            </div>
            <div className="text-[10.5px] text-blue-200/90 font-medium truncate mt-0.5">
              Quản lý Hướng dẫn TTDN & KLTN
            </div>
          </div>
        </Link>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Đóng menu"
            className="lg:hidden p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition cursor-pointer shrink-0 ml-2"
            title="Đóng menu"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Danh sách điều hướng */}
      <div className="flex-1 py-4 px-3 space-y-4 overflow-y-auto custom-scrollbar">
        {/* 1. Tổng quan & Dashboard Quản Trị */}
        <div className="space-y-1">
          <Link
            to="/lecturer/dashboard"
            onClick={onCloseMobile}
            className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs transition-all cursor-pointer ${
              location.pathname === '/lecturer/dashboard'
                ? 'bg-[#ECA124] text-slate-950 font-bold shadow-md'
                : 'text-slate-200 hover:text-white hover:bg-white/10 font-semibold'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>Tổng quan</span>
          </Link>

          {/* Dashboard Quản Trị (TBM / ADMIN) */}
          {(isTbm || isAdmin) && (
            <Link
              to={isAdmin ? '/admin/permissions' : '/tbm/dashboard'}
              onClick={onCloseMobile}
              className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs transition-all cursor-pointer ${
                location.pathname.startsWith('/admin') || location.pathname.startsWith('/tbm')
                  ? 'bg-[#ECA124] text-slate-950 font-bold shadow-md'
                  : 'text-slate-200 hover:text-white hover:bg-white/10 font-semibold'
              }`}
            >
              <div className="flex items-center gap-3">
                <Sliders className="w-4 h-4 text-[#ECA124]" />
                <span>Dashboard {isAdmin ? 'Admin' : 'TBM'}</span>
              </div>
              <span className="text-[10px] bg-white/20 text-white px-1.5 py-0.5 rounded-md font-bold uppercase tracking-wide">
                {isAdmin ? 'ADMIN' : 'TBM'}
              </span>
            </Link>
          )}
        </div>

        {/* 2. Thực tập Doanh nghiệp (Dropdown Parent) */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setInternshipOpen(!internshipOpen)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <Briefcase className="w-4 h-4 text-[#ECA124]" />
              <span>Thực tập Doanh nghiệp</span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                internshipOpen ? 'rotate-180 text-[#ECA124]' : ''
              }`}
            />
          </button>

          {internshipOpen && (
            <div className="pl-4 pr-1 py-1 space-y-0.5 border-l-2 border-white/20 ml-5 animate-in slide-in-from-top-1 duration-150">
              {/* Item 1: Sinh viên thực tập */}
              <Link
                to="/lecturer/internships"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/internships'))}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Sinh viên thực tập</span>
              </Link>

              {/* Item: Tài liệu thực tập */}
              <Link
                to="/lecturer/internship-documents"
                onClick={onCloseMobile}
                className={getSubLinkClass(location.pathname === '/lecturer/internship-documents')}
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Tài liệu thực tập</span>
              </Link>

              {/* Item 2: Nhật ký thực tập */}
              <Link
                to="/lecturer/reports"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/reports'))}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Nhật ký thực tập</span>
              </Link>

              {/* Item 3: Hồ sơ thực tập (Prompt 2 - Requirement 1) */}
              <Link
                to="/lecturer/internship-dossiers"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/internship-dossiers'))}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Hồ sơ thực tập</span>
              </Link>

              {/* Item 4: Đánh giá thực tập */}
              <Link
                to="/lecturer/internships?view=evaluation"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/internships', '?view=evaluation'))}
              >
                <Award className="w-3.5 h-3.5 shrink-0" />
                <span>Đánh giá thực tập</span>
              </Link>
            </div>
          )}
        </div>

        {/* 3. Khóa luận Tốt nghiệp (Dropdown Parent) */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setThesisOpen(!thesisOpen)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-200 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <GraduationCap className="w-4 h-4 text-[#ECA124]" />
              <span>Khóa luận Tốt nghiệp</span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                thesisOpen ? 'rotate-180 text-[#ECA124]' : ''
              }`}
            />
          </button>

          {thesisOpen && (
            <div className="pl-4 pr-1 py-1 space-y-0.5 border-l-2 border-white/20 ml-5 animate-in slide-in-from-top-1 duration-150">
              {/* Item 1: Đề xuất đề tài KLTN */}
              <Link
                to="/lecturer/theses?tab=topics"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/theses', '?tab=topics'))}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Đề xuất đề tài KLTN</span>
              </Link>

              {/* Item 2: Đề tài hướng dẫn */}
              <Link
                to="/lecturer/theses?tab=supervisor"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/theses', '?tab=supervisor'))}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Đề tài hướng dẫn</span>
              </Link>

              {/* Item: Tài liệu khóa luận */}
              <Link
                to="/lecturer/theses/documents"
                onClick={onCloseMobile}
                className={getSubLinkClass(location.pathname === '/lecturer/theses/documents')}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Tài liệu khóa luận</span>
              </Link>

              {/* Item 3: Nhật ký khóa luận */}
              <Link
                to="/lecturer/theses/progress"
                onClick={onCloseMobile}
                className={getSubLinkClass(location.pathname === '/lecturer/theses/progress')}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Nhật ký khóa luận</span>
              </Link>

              {/* Item 4: Phản biện khóa luận */}
              <Link
                to="/lecturer/theses?tab=review"
                onClick={onCloseMobile}
                className={getSubLinkClass(isItemActive('/lecturer/theses', '?tab=review'))}
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span>Phản biện khóa luận</span>
              </Link>
            </div>
          )}
        </div>

        {/* 4. Bản tin & Thông báo */}
        <div className="space-y-1">
          <Link
            to="/lecturer/news"
            onClick={onCloseMobile}
            className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs transition-all cursor-pointer ${
              location.pathname === '/lecturer/news'
                ? 'bg-[#ECA124] text-slate-950 font-bold shadow-md'
                : 'text-slate-200 hover:text-white hover:bg-white/10 font-semibold'
            }`}
          >
            <Newspaper className="w-4 h-4 text-[#ECA124]" />
            <span>Bản tin & Thông báo</span>
          </Link>
        </div>
      </div>
    </aside>
  );
};

export default LecturerSidebar;
