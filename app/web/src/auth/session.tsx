import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorMessage, requestJSON, SESSION_EXPIRED } from '../shared/api';
import type { Account } from './types';
type Session = {
  account: Account | null;
  loading: boolean;
  error: string;
  expired: boolean;
  refresh: () => Promise<void>;
  signIn: (account: Account) => void;
  signOut: () => Promise<void>;
  switchDemoRole: (role: 'manager' | 'employee') => Promise<Account>;
};
const Context = createContext<Session | null>(null);
export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const current = useRef<Account | null>(null);
  const signedOutManually = useRef(false);
  const generation = useRef(0);
  const update = useCallback((value: Account | null) => { current.current = value; setAccount(value); }, []);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const value = await requestJSON<Account>('/api/auth/me', { auth: false });
      if (version !== generation.current) return;
      signedOutManually.current = false;
      update(value); setError('');
    } catch (e) {
      if (version !== generation.current) return;
      if (e instanceof ApiError && e.status === 401) {
        if (current.current) setExpired(true);
        update(null); setError('');
      } else setError(errorMessage(e));
    } finally { if (version === generation.current) setLoading(false); }
  }, [update]);
  useEffect(() => {
    void refresh();
    const expire = () => { ++generation.current; setExpired(true); update(null); setLoading(false); };
    const check = () => {
      if (signedOutManually.current && !current.current) return;
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener(SESSION_EXPIRED, expire);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    const interval = window.setInterval(check, 60000);
    return () => { ++generation.current; clearInterval(interval); window.removeEventListener(SESSION_EXPIRED, expire); window.removeEventListener('focus', check); window.removeEventListener('pageshow', check); document.removeEventListener('visibilitychange', check); };
  }, [refresh, update]);
  const signIn = (value: Account) => {
    ++generation.current;
    signedOutManually.current = false;
    update(value);
    setError('');
    setExpired(false);
    setLoading(false);
  };
  const signOut = async () => {
    await requestJSON('/api/auth/logout', { method: 'POST' });
    ++generation.current;
    signedOutManually.current = true;
    update(null);
    setError('');
    setExpired(false);
  };
  const switchDemoRole = async (role: 'manager' | 'employee') => {
    const next = await requestJSON<Account>('/api/auth/demo-switch', {
      method: 'POST',
      body: { role },
      auth: false,
    });
    signIn(next);
    return next;
  };
  return <Context.Provider value={{ account, loading, error, expired, refresh, signIn, signOut, switchDemoRole }}>{children}</Context.Provider>;
}
export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error('SessionProvider is required');
  return session;
}
