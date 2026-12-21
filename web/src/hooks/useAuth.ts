import { useCallback, useEffect, useState } from 'react';
import type { AuthStatusDTO } from '../../../shared/types';
import {
  getAuthStatus,
  login as apiLogin,
  logout as apiLogout,
  setupAdmin as apiSetupAdmin,
} from '../lib/api';

const DEFAULT_AUTH: AuthStatusDTO = {
  initialized: true,
  authenticated: false,
  user: null,
};

export interface UseAuthResult {
  auth: AuthStatusDTO;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<AuthStatusDTO>;
  login: (username: string, password: string) => Promise<AuthStatusDTO>;
  setup: (username: string, password: string) => Promise<AuthStatusDTO>;
  logout: () => Promise<void>;
}

export function useAuth(): UseAuthResult {
  const [auth, setAuth] = useState<AuthStatusDTO>(DEFAULT_AUTH);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<AuthStatusDTO> => {
    try {
      const status = await getAuthStatus();
      setAuth(status);
      setError(null);
      return status;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法获取认证状态';
      setError(msg);
      return DEFAULT_AUTH;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiLogin(username, password);
    const next: AuthStatusDTO = {
      initialized: true,
      authenticated: true,
      user: res.user,
    };
    setAuth(next);
    setError(null);
    return next;
  }, []);

  const setup = useCallback(async (username: string, password: string) => {
    const res = await apiSetupAdmin(username, password);
    const next: AuthStatusDTO = {
      initialized: true,
      authenticated: true,
      user: res.user,
    };
    setAuth(next);
    setError(null);
    return next;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      await refresh();
    }
  }, [refresh]);

  return {
    auth,
    loading,
    error,
    refresh,
    login,
    setup,
    logout,
  };
}
