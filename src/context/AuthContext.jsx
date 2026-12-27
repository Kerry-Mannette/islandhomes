// Authentication provider: loads the current user and provides login/logout helpers.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../services/api'
import { AuthContext } from './context'

// State and callbacks used to keep the authenticated browser session in React.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    api.get('/auth/me')
      .then(({ data }) => {
        if (active) setUser(data.data?.user ?? data.user ?? data.data ?? null)
      })
      .catch(() => {
        if (active) setUser(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const signIn = useCallback(async (credentials) => {
    const { data } = await api.post('/auth/login', credentials)
    setUser(data.data?.user ?? data.user ?? data.data)
  }, [])

  const register = useCallback(async (details) => {
    const { data } = await api.post('/auth/register', details)
    setUser(data.data?.user ?? data.user ?? data.data)
  }, [])

  const updateProfile = useCallback(async (details) => {
    const { data } = await api.patch('/auth/me', details)
    const updatedUser = data.data?.user ?? data.user ?? data.data
    setUser(updatedUser)
    return updatedUser
  }, [])

  const changePassword = useCallback(async (details) => {
    await api.patch('/auth/password', details)
  }, [])

  const signOut = useCallback(async () => {
    await api.post('/auth/logout')
    setUser(null)
  }, [])

  const value = useMemo(() => ({ user, loading, signIn, register, updateProfile, changePassword, signOut }), [user, loading, signIn, register, updateProfile, changePassword, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
// Authentication provider: loads the current user and provides login/logout helpers.
// State and callbacks used to keep the authenticated browser session in React.
