import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Layout from './components/Layout'
import { PageLoader } from './components/ui'
import AuthPage from './pages/AuthPage'
import Dashboard from './pages/Dashboard'
import NewProject from './pages/NewProject'
import ProjectLayout from './pages/project/ProjectLayout'
import FilesTab from './pages/project/FilesTab'
import FindingsTab from './pages/project/FindingsTab'
import RepairTab from './pages/project/RepairTab'
import VerifyTab from './pages/project/VerifyTab'
import ExplainTab from './pages/project/ExplainTab'
import ReportTab from './pages/project/ReportTab'
import Fleet from './pages/Fleet'
import Reports from './pages/Reports'
import Cluster from './pages/Cluster'
import AdminUsers from './pages/AdminUsers'

function Protected({ children, roles }) {
  const { user, loading } = useAuth()
  const loc = useLocation()
  if (loading) return <PageLoader />
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />
  return children
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="projects/new" element={<Protected roles={['admin', 'developer']}><NewProject /></Protected>} />
        <Route path="projects/:id" element={<ProjectLayout />}>
          <Route index element={<FilesTab />} />
          <Route path="findings" element={<FindingsTab />} />
          <Route path="repair/:findingId?" element={<RepairTab />} />
          <Route path="verify/:patchId?" element={<VerifyTab />} />
          <Route path="explain/:patchId?" element={<ExplainTab />} />
          <Route path="report" element={<ReportTab />} />
        </Route>
        <Route path="fleet" element={<Fleet />} />
        <Route path="reports" element={<Reports />} />
        <Route path="cluster" element={<Cluster />} />
        <Route path="admin/users" element={<Protected roles={['admin']}><AdminUsers /></Protected>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
