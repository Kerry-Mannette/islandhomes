// Hook that exposes the authentication context to React components.
import { useContext } from 'react'
import { AuthContext } from './context'

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
// Hook that exposes the authentication context to React components.
