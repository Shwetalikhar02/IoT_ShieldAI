import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api, getToken, setToken } from '../api/client'
import { disconnectSocket } from '../socket'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(Boolean(getToken()))

  useEffect(() => {
    if (!getToken()) return
    api.get('/api/auth/me').then((d) => setUser(d.user)).catch(() => setToken(null)).finally(() => setLoading(false))
  }, [])

  const logout = useCallback(() => {
    setToken(null)
    setUser(null)
    disconnectSocket()
  }, [])

  useEffect(() => {
    window.addEventListener('shieldai:logout', logout)
    return () => window.removeEventListener('shieldai:logout', logout)
  }, [logout])

  const login = async (email, password) => {
    const d = await api.post('/api/auth/login', { email, password })
    setToken(d.token)
    setUser(d.user)
    return d.user
  }
  const register = async (payload) => {
    const d = await api.post('/api/auth/register', payload)
    setToken(d.token)
    setUser(d.user)
    return d.user
  }
  const can = (...roles) => Boolean(user && roles.includes(user.role))
  return <AuthCtx.Provider value={{ user, loading, login, register, logout, can }}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
