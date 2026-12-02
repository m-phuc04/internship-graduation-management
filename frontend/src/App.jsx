import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { AcademicTermProvider } from './context/AcademicTermContext';
import { UserProfileProvider } from './context/UserProfileContext';
import ErrorBoundary from './components/common/ErrorBoundary';

// Bố cục và các trang giao diện
import TbmLayout from './components/layout/TbmLayout';
import StudentLayout from './components/layout/StudentLayout';
import LecturerLayout from './components/layout/LecturerLayout';
import UnauthorizedPage from './pages/UnauthorizedPage';
import NotFoundPage from './pages/NotFoundPage';
import AdminPermissionsPage from './pages/admin/AdminPermissionsPage';
import AdminUsersPage from './pages/admin/AdminUsersPage';
import AdminEmailSettingsPage from './pages/admin/AdminEmailSettingsPage';
import AdminLogsPage from './pages/admin/AdminLogsPage';
import AcademicTermManagement from './pages/admin/AcademicTermManagement';
import StudentManagement from './pages/tbm/StudentManagement';
import LecturerManagement from './pages/tbm/LecturerManagement';
import InternshipManagement from './pages/tbm/InternshipManagement';
import TbmEvaluationManagement from './pages/tbm/TbmEvaluationManagement';
import TbmThesisManagement from './pages/tbm/TbmThesisManagement';
import TbmThesisEvaluationManagement from './pages/tbm/TbmThesisEvaluationManagement';
import TbmDashboard from './pages/tbm/TbmDashboard';
import TbmLecturerFieldsPage from './pages/tbm/TbmLecturerFieldsPage';
import MyInternshipPage from './pages/student/MyInternshipPage';
import StudentInternshipDocumentsPage from './pages/student/StudentInternshipDocumentsPage';
import RegisterInternshipPage from './pages/student/RegisterInternshipPage';
import StudentReportPage from './pages/student/StudentReportPage';
import MyThesisPage from './pages/student/MyThesisPage';
import StudentThesisDocumentsPage from './pages/student/StudentThesisDocumentsPage';
import RegisterThesisPage from './pages/student/RegisterThesisPage';
import StudentThesisProgressPage from './pages/student/StudentThesisProgressPage';
import StudentDashboard from './pages/student/StudentDashboard';
import LecturerInternshipPage from './pages/lecturer/LecturerInternshipPage';
import LecturerInternshipDossiersPage from './pages/lecturer/LecturerInternshipDossiersPage';
import LecturerInternshipDocumentsPage from './pages/lecturer/LecturerInternshipDocumentsPage';
import LecturerReportPage from './pages/lecturer/LecturerReportPage';
import LecturerThesesPage from './pages/lecturer/LecturerThesesPage';
import LecturerThesisDocumentsPage from './pages/lecturer/LecturerThesisDocumentsPage';
import LecturerThesisProgressPage from './pages/lecturer/LecturerThesisProgressPage';
import LecturerThesisEvaluationDetailPage from './pages/lecturer/LecturerThesisEvaluationDetailPage';
import LecturerDashboard from './pages/lecturer/LecturerDashboard';
import LecturerNewsManagement from './pages/lecturer/LecturerNewsManagement';
import ProfilePage from './pages/ProfilePage';
import PublicProfilePage from './pages/PublicProfilePage';
import LoginPage from './pages/LoginPage';
import NewsDetailPage from './pages/NewsDetailPage';


// Component điều hướng hồ sơ cá nhân linh hoạt
const RoleBasedProfileRedirect = () => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  switch (user?.role) {
    case 'ADMIN':
      return <Navigate to="/admin/profile" replace />;
    case 'TBM':
      return <Navigate to="/tbm/profile" replace />;
    case 'LECTURER':
      return <Navigate to="/lecturer/profile" replace />;
    case 'STUDENT':
      return <Navigate to="/student/profile" replace />;
    default:
      return <Navigate to="/login" replace />;
  }
};

// Bộ bảo vệ tuyến đường yêu cầu xác thực
const ProtectedRoute = ({ children, allowedRoles = [] }) => {
  const { user, isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-[#123891] border-t-transparent rounded-full animate-spin" />
          <div className="text-xs text-slate-500 font-medium">Đang tải thông tin xác thực...</div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user?.role)) {
    if (user?.role === 'ADMIN') {
      return <Navigate to="/admin/permissions" replace />;
    }
    return <Navigate to="/unauthorized" replace />;
  }

  // Bắt buộc sinh viên chưa hoàn thiện hồ sơ phải truy cập trang hồ sơ cá nhân để hoàn tất
  if (user?.role === 'STUDENT' && user?.isProfileCompleted === false) {
    if (location.pathname !== '/student/profile') {
      return <Navigate to="/student/profile" replace />;
    }
  }

  return children;
};

function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AcademicTermProvider>
            <UserProfileProvider>
              <ErrorBoundary>
                <Routes>
                {/* Các tuyến đường công khai (Public) */}
                <Route path="/" element={<Navigate to="/login" replace />} />
                <Route path="/news/:id" element={<NewsDetailPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<LoginPage initialMode="REGISTER" />} />
                <Route path="/unauthorized" element={<UnauthorizedPage />} />

                {/* Tuyến đường hồ sơ người dùng công khai */}
                <Route
                  path="/profile/user/:id"
                  element={
                    <ProtectedRoute>
                      <PublicProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/user/:id"
                  element={
                    <ProtectedRoute>
                      <PublicProfilePage />
                    </ProtectedRoute>
                  }
                />

                {/* Điều hướng toàn cục /profile */}
                <Route
                  path="/profile"
                  element={
                    <ProtectedRoute>
                      <RoleBasedProfileRedirect />
                    </ProtectedRoute>
                  }
                />

              {/* Các tuyến đường quản lý của TBM (Bảo vệ bởi vai trò TBM) */}
              <Route
                path="/tbm"
                element={
                  <ProtectedRoute allowedRoles={['TBM']}>
                    <TbmLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Navigate to="/tbm/dashboard" replace />} />
                <Route path="dashboard" element={<TbmDashboard />} />
                <Route path="students" element={<StudentManagement />} />
                <Route path="lecturers" element={<LecturerManagement />} />
                <Route path="internship-documents" element={<Navigate to="/tbm/internships" replace />} />
                <Route path="internships" element={<InternshipManagement />} />
                <Route path="evaluations" element={<TbmEvaluationManagement />} />
                <Route path="theses" element={<TbmThesisManagement />} />
                <Route path="thesis-evaluations" element={<TbmThesisEvaluationManagement />} />
                <Route path="fields" element={<TbmLecturerFieldsPage />} />
                <Route path="news" element={<LecturerNewsManagement />} />
                <Route path="profile" element={<ProfilePage />} />
              </Route>

            {/* Các tuyến đường thực tập và báo cáo của sinh viên (Bảo vệ bởi vai trò STUDENT) */}
            <Route
              path="/student"
              element={
                <ProtectedRoute allowedRoles={['STUDENT']}>
                  <StudentLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/student/dashboard" replace />} />
              <Route path="dashboard" element={<StudentDashboard />} />
              <Route path="internship/documents" element={<StudentInternshipDocumentsPage />} />
              <Route path="internship" element={<MyInternshipPage />} />
              <Route path="internship/register" element={<RegisterInternshipPage />} />
              <Route path="reports" element={<StudentReportPage />} />
              <Route path="thesis/documents" element={<StudentThesisDocumentsPage />} />
              <Route path="thesis" element={<MyThesisPage />} />
              <Route path="thesis/register" element={<RegisterThesisPage />} />
              <Route path="thesis/progress" element={<StudentThesisProgressPage />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>

            {/* Các tuyến đường hướng dẫn và báo cáo của giảng viên (Bảo vệ bởi vai trò LECTURER, TBM) */}
            <Route
              path="/lecturer"
              element={
                <ProtectedRoute allowedRoles={['LECTURER', 'TBM']}>
                  <LecturerLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/lecturer/dashboard" replace />} />
              <Route path="dashboard" element={<LecturerDashboard />} />
              <Route path="internships" element={<LecturerInternshipPage />} />
              <Route path="internship-documents" element={<LecturerInternshipDocumentsPage />} />
              <Route path="internship-dossiers" element={<LecturerInternshipDossiersPage />} />
              <Route path="reports" element={<LecturerReportPage />} />
              <Route path="theses" element={<LecturerThesesPage />} />
              <Route path="theses/documents" element={<LecturerThesisDocumentsPage />} />
              <Route path="theses/:id/evaluate" element={<LecturerThesisEvaluationDetailPage />} />
              <Route path="theses/:id" element={<LecturerThesisEvaluationDetailPage />} />
              <Route path="theses/progress" element={<LecturerThesisProgressPage />} />
              <Route path="news" element={<LecturerNewsManagement />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>

            {/* Các tuyến đường quản trị hệ thống (Bảo vệ bởi vai trò ADMIN) */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <TbmLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/admin/permissions" replace />} />
              <Route path="permissions" element={<AdminPermissionsPage />} />
              <Route path="users" element={<AdminUsersPage />} />
              <Route path="email-settings" element={<AdminEmailSettingsPage />} />
              <Route path="academic-terms" element={<AcademicTermManagement />} />
              <Route path="students" element={<StudentManagement />} />
              <Route path="lecturers" element={<LecturerManagement />} />
              <Route path="fields" element={<Navigate to="/admin/lecturers" replace />} />
              <Route path="logs" element={<AdminLogsPage />} />
              <Route path="news" element={<LecturerNewsManagement />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>

            {/* Trang 404 mặc định khi không tìm thấy */}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </ErrorBoundary>
          </UserProfileProvider>
          </AcademicTermProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
