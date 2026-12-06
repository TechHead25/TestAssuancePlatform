import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Role } from '@assurance/shared';
import { api, setUnauthorizedHandler, tokenStore } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  const logout = useCallback(() => {
    tokenStore.set(null);
    api.logout?.();
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) return;
    api
      .me()
      .then(({ user: u }) => setUser(u))
      .catch(() => logout())
      .finally(() => setLoading(false));
  }, [logout]);

  const handleAuth = useCallback(({ token, user: u }) => {
    tokenStore.set(token);
    setUser(u);
    return u;
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAdmin: user?.role === Role.ADMIN,
      canRun: user?.role === Role.ADMIN || user?.role === Role.TESTER,
      login: async (email, password) => handleAuth(await api.login(email, password)),
      register: async (body) => handleAuth(await api.register(body)),
      logout,
    }),
    [user, loading, handleAuth, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Like useAuth, but returns null outside <AuthProvider> (for components that also render standalone). */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
