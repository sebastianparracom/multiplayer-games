import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, get, patch, post } from './api';
import { setLang, type Lang } from '../i18n';

export interface Me {
  user: { id: string; email: string; name: string; role: string; isSuperadmin: boolean; locale: Lang };
  organization: { id: string; name: string };
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  setMe(me: Me | null): void;
  logout(): Promise<void>;
  changeLang(lang: Lang): void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const setMe = useCallback((value: Me | null) => {
    setMeState(value);
    if (value) setLang(value.user.locale);
  }, []);

  useEffect(() => {
    get<Me>('/api/auth/me')
      .then(setMe)
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 401)) console.error(err);
        setMeState(null);
      })
      .finally(() => setLoading(false));
  }, [setMe]);

  const logout = useCallback(async () => {
    await post('/api/auth/logout').catch(() => {});
    setMeState(null);
  }, []);

  const changeLang = useCallback(
    (lang: Lang) => {
      setLang(lang);
      if (me) {
        setMeState({ ...me, user: { ...me.user, locale: lang } });
        void patch('/api/auth/me', { locale: lang }).catch(() => {});
      }
    },
    [me],
  );

  return <AuthContext.Provider value={{ me, loading, setMe, logout, changeLang }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
