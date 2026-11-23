import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import ChangePassword from './pages/ChangePassword';
import AdminDashboard from './pages/admin/AdminDashboard';
import RegisterFaculty from './pages/admin/RegisterFaculty';
import RegisterStudents from './pages/admin/RegisterStudents';
import ManageUsers from './pages/admin/ManageUsers';
import AdminCorrections from './pages/admin/AdminCorrections';
import AdminAudit from './pages/admin/AdminAudit';
import FacultyClasses from './pages/faculty/FacultyClasses';
import EnterResults from './pages/faculty/EnterResults';
import FacultyCorrections from './pages/faculty/FacultyCorrections';
import FacultyAudit from './pages/faculty/FacultyAudit';
import StudentResult from './pages/student/StudentResult';
import StudentHistory from './pages/student/StudentHistory';
import VerifyPage from './pages/VerifyPage';
import Layout from './components/Layout';

function ProtectedRoute({ children, allowedRoles }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="empty-state"><span className="spinner"></span></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (allowedRoles && !allowedRoles.includes(user.role)) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const { user } = useAuth();

  function getDefaultRoute() {
    if (!user) return '/login';
    if (user.mustChangePassword) return '/change-password';
    if (user.role === 'admin') return '/admin';
    if (user.role === 'faculty') return '/faculty';
    if (user.role === 'student') return '/student';
    return '/login';
  }

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={<ChangePassword />} />
      <Route path="/verify" element={<VerifyPage />} />

      <Route path="/admin" element={
        <ProtectedRoute allowedRoles={['admin']}>
          <Layout role="admin" />
        </ProtectedRoute>
      }>
        <Route index element={<AdminDashboard />} />
        <Route path="register-faculty" element={<RegisterFaculty />} />
        <Route path="register-students" element={<RegisterStudents />} />
        <Route path="manage-users" element={<ManageUsers />} />
        <Route path="corrections" element={<AdminCorrections />} />
        <Route path="audit" element={<AdminAudit />} />
      </Route>

      <Route path="/faculty" element={
        <ProtectedRoute allowedRoles={['faculty']}>
          <Layout role="faculty" />
        </ProtectedRoute>
      }>
        <Route index element={<FacultyClasses />} />
        <Route path="enter-results" element={<EnterResults />} />
        <Route path="corrections" element={<FacultyCorrections />} />
        <Route path="audit" element={<FacultyAudit />} />
      </Route>

      <Route path="/student" element={
        <ProtectedRoute allowedRoles={['student']}>
          <Layout role="student" />
        </ProtectedRoute>
      }>
        <Route index element={<StudentResult />} />
        <Route path="history" element={<StudentHistory />} />
      </Route>

      <Route path="*" element={<Navigate to={getDefaultRoute()} replace />} />
    </Routes>
  );
}
