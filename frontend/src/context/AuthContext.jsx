import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useWeb3 } from './Web3Context';

const AuthContext = createContext(null);

const API_BASE = '/api';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => sessionStorage.getItem('token'));
  const [loading, setLoading] = useState(true);
  const { account } = useWeb3();

  useEffect(() => {
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        if (payload.exp * 1000 < Date.now()) {
          logout();
        } else {
          setUser({
            id: payload.id,
            role: payload.role,
            wallet: payload.wallet,
            mustChangePassword: payload.mustChangePassword || false,
          });
        }
      } catch {
        logout();
      }
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    if (user && account && user.wallet &&
        account.toLowerCase() !== user.wallet.toLowerCase()) {
      logout();
    }
  }, [account, user]);

  const login = useCallback(async (id, password) => {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');
    return data;
  }, []);

  const verify = useCallback(async (id, signature) => {
    const res = await fetch(`${API_BASE}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, signature }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Verification failed');

    setToken(data.token);
    sessionStorage.setItem('token', data.token);
    setUser({
      id: data.id || id,
      role: data.role,
      wallet: data.wallet,
      name: data.name,
      mustChangePassword: data.mustChangePassword || false,
    });
    return data;
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const res = await fetch(`${API_BASE}/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Password change failed');
    setUser(prev => prev ? { ...prev, mustChangePassword: false } : null);
    return data;
  }, [token]);

  const logout = useCallback(() => {
    setUser(null);
    setToken(null);
    sessionStorage.removeItem('token');
  }, []);

  const authFetch = useCallback(async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        ...options.headers,
      },
    });
    if (res.status === 401) {
      logout();
      throw new Error('Session expired');
    }
    return res;
  }, [token, logout]);

  return (
    <AuthContext.Provider value={{
      user, token, loading, login, verify, changePassword, logout, authFetch,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
