import { api } from '../api/client'
import { useApi } from '../hooks/useApi'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import { PageLoader } from '../components/ui'
import { timeAgo } from '../lib/format'

const ROLE_INFO = { admin: 'everything, incl. all projects and user roles', developer: 'own projects: upload, scan, repair, deploy', viewer: 'read-only access to all projects and reports' }

export default function AdminUsers() {
  const { user } = useAuth()
  const toast = useToast()
  const { data, loading, reload } = useApi('/api/auth/users')
  if (loading) return <PageLoader />
  const setRole = async (id, role) => {
    try {
      await api.patch(`/api/auth/users/${id}`, { role })
      toast('Role updated', 'success')
      reload()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-8">
      <div><h1 className="text-2xl font-semibold text-slate-100">Users & roles</h1><p className="text-sm text-slate-500">Role-based access control.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">{Object.entries(ROLE_INFO).map(([r, d]) => <div key={r} className="card p-3"><div className="text-sm font-medium capitalize text-slate-200">{r}</div><div className="text-xs text-slate-500">{d}</div></div>)}</div>
      <div className="card">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Name</th><th>Email</th><th>Joined</th><th>Role</th></tr></thead>
          <tbody>
            {data.users.map((u) => (
              <tr key={u.id} className="border-t border-slate-800">
                <td className="px-4 py-2 text-slate-200">{u.name}</td><td className="text-slate-400">{u.email}</td><td className="text-xs text-slate-500">{timeAgo(u.createdAt)}</td>
                <td><select className="input w-36 py-1 text-xs" value={u.role} disabled={u.id === user.id} onChange={(e) => setRole(u.id, e.target.value)}>{['admin', 'developer', 'viewer'].map((r) => <option key={r}>{r}</option>)}</select></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
