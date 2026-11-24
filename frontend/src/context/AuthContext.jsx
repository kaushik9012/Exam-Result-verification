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

  const parseResponse = async (res, defaultErrMsg) => {
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(
        res.status === 502 || res.status === 504 || res.status === 500
          ? 'Backend authentication service is unreachable. Ensure the backend is running on port 3001.'
          : defaultErrMsg
      );
    }
    if (!res.ok) {
      throw new Error(data.error || defaultErrMsg);
    }
    return data;
  };

  const login = useCallback(async (id, password) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, password }),
      });
    } catch {
      throw new Error('Unable to connect to authentication backend. Ensure backend is running.');
    }
    return await parseResponse(res, 'Login failed');
  }, []);

  const verify = useCallback(async (id, signature) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, signature }),
      });
    } catch {
      throw new Error('Unable to connect to authentication backend.');
    }
    const data = await parseResponse(res, 'Verification failed');

    setToken(data.token);
    sessionStorage.setItem('token', data.token);
    setUser({
      id: data.id || id,
      role: data.role,
      wallet: data.wallet,
      name: data.name,
    });
    return data;
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    } catch {
      throw new Error('Unable to connect to authentication backend.');
    }
    const data = await parseResponse(res, 'Password change failed');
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
