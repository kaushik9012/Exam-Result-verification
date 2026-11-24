import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Activate from './pages/Activate';
import AdminDashboard from './pages/admin/AdminDashboard';
import RegisterFaculty from './pages/admin/RegisterFaculty';
import RegisterStudents from './pages/admin/RegisterStudents';
import RegisterExaminers from './pages/admin/RegisterExaminers';
import ManageUsers from './pages/admin/ManageUsers';
import AdminRevaluations from './pages/admin/AdminRevaluations';
import AdminCorrections from './pages/admin/AdminCorrections';
import AdminAudit from './pages/admin/AdminAudit';
import FacultyClasses from './pages/faculty/FacultyClasses';
import EnterResults from './pages/faculty/EnterResults';
import FacultyRevaluations from './pages/faculty/FacultyRevaluations';
import FacultyCorrections from './pages/faculty/FacultyCorrections';
import FacultyAudit from './pages/faculty/FacultyAudit';
import StudentResult from './pages/student/StudentResult';
import StudentHistory from './pages/student/StudentHistory';
import StudentRevaluation from './pages/student/StudentRevaluation';
import ExaminerDashboard from './pages/examiner/ExaminerDashboard';
import ExaminerQueue from './pages/examiner/ExaminerQueue';
import ExaminerRequestDetail from './pages/examiner/ExaminerRequestDetail';
import ExaminerAudit from './pages/examiner/ExaminerAudit';
import VerifyPage from './pages/VerifyPage';
import Layout from './components/Layout';

function ProtectedRoute({ children, allowedRoles }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="empty-state"><span className="spinner"></span></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (allowedRoles && !allowedRoles.includes(user.role)) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const { user } = useAuth();

  function getDefaultRoute() {
    if (!user) return '/login';
    if (user.role === 'admin') return '/admin';
    if (user.role === 'faculty') return '/faculty';
    if (user.role === 'student') return '/student';
    if (user.role === 'examiner') return '/examiner';
    return '/login';
  }

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/activate" element={<Activate />} />
      <Route path="/verify" element={<VerifyPage />} />

      {/* Admin Portal */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <Layout role="admin" />
          </ProtectedRoute>
        }
      >
        <Route index element={<AdminDashboard />} />
        <Route path="register-faculty" element={<RegisterFaculty />} />
        <Route path="register-students" element={<RegisterStudents />} />
        <Route path="register-examiners" element={<RegisterExaminers />} />
        <Route path="manage-users" element={<ManageUsers />} />
        <Route path="revaluations" element={<AdminRevaluations />} />
        <Route path="corrections" element={<AdminCorrections />} />
        <Route path="audit" element={<AdminAudit />} />
      </Route>

      {/* Faculty Portal */}
      <Route
        path="/faculty"
        element={
          <ProtectedRoute allowedRoles={['faculty']}>
            <Layout role="faculty" />
          </ProtectedRoute>
        }
      >
        <Route index element={<FacultyClasses />} />
        <Route path="enter-results" element={<EnterResults />} />
        <Route path="revaluations" element={<FacultyRevaluations />} />
        <Route path="corrections" element={<FacultyCorrections />} />
        <Route path="audit" element={<FacultyAudit />} />
      </Route>

      {/* Student Portal */}
      <Route
        path="/student"
        element={
          <ProtectedRoute allowedRoles={['student']}>
            <Layout role="student" />
          </ProtectedRoute>
        }
      >
        <Route index element={<StudentResult />} />
        <Route path="history" element={<StudentHistory />} />
        <Route path="revaluation" element={<StudentRevaluation />} />
      </Route>

      {/* Examiner Portal */}
      <Route
        path="/examiner"
        element={
          <ProtectedRoute allowedRoles={['examiner']}>
            <Layout role="examiner" />
          </ProtectedRoute>
        }
      >
        <Route index element={<ExaminerDashboard />} />
        <Route path="queue" element={<ExaminerQueue />} />
        <Route path="request/:id" element={<ExaminerRequestDetail />} />
        <Route path="audit" element={<ExaminerAudit />} />
      </Route>

      <Route path="*" element={<Navigate to={getDefaultRoute()} replace />} />
    </Routes>
  );
}
