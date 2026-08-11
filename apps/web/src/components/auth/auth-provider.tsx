'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, onAuthChange } from '@/lib/api-client';
import type { User } from '@/lib/types';

/**
 * Session state for the whole app.
 *
 * `status` is a three-state machine rather than a boolean, because "not signed
 * in" and "we don't know yet" must render differently. Treating the initial
 * unknown state as signed-out is what causes the sign-in button to flash on
 * every page load for an authenticated user.
 */
type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  login: (email: string, password: string) => Promise<User>;
  register: (input: {
    fullName: string;
    email: string;
    phone?: string;
    password: string;
  }) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): ReactNode {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  useEffect(() => {
    let cancelled = false;

    // On mount, try to trade the httpOnly refresh cookie for an access token.
    // This is what makes a page refresh preserve the session even though the
    // access token itself only ever lived in memory.
    void api
      .restoreSession()
      .then(async (restored) => {
        if (cancelled) return;
        if (!restored) {
          setStatus('anonymous');
          return;
        }
        const profile = await api.me();
        if (cancelled) return;
        setUser(profile);
        setStatus('authenticated');
      })
      .catch(() => {
        if (!cancelled) setStatus('anonymous');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // The API client emits here when a background refresh fails mid-session
    // (revoked token, password changed elsewhere), so the UI drops to signed-out
    // without waiting for the user's next action to fail.
    return onAuthChange((nextUser) => {
      setUser(nextUser);
      setStatus(nextUser ? 'authenticated' : 'anonymous');
    });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.login({ email, password });
    setUser(result.user);
    setStatus('authenticated');
    return result.user;
  }, []);

  const register = useCallback(
    async (input: { fullName: string; email: string; phone?: string; password: string }) => {
      const result = await api.register(input);
      setUser(result.user);
      setStatus('authenticated');
      return result.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const refreshUser = useCallback(async () => {
    const profile = await api.me();
    setUser(profile);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, login, register, logout, refreshUser }),
    [user, status, login, register, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return context;
}
