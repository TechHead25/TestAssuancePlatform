import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { UserSummary, LoginInput, RegisterInput } from '@assurance/shared';
import { loginApi, registerApi, refreshApi, logoutApi } from '../api/auth.api.js';
import { setAccessToken, setOnTokenExpired } from '../api/client.js';

interface AuthContextType {
  user: UserSummary | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserSummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const clearSession = () => {
    setAccessToken(null);
    setUser(null);
  };

  useEffect(() => {
    setOnTokenExpired(() => {
      clearSession();
    });

    // Attempt initial silent session hydration via HTTP-only cookie
    const initSession = async () => {
      try {
        const response = await refreshApi();
        if (response?.data?.accessToken && response?.data?.user) {
          setAccessToken(response.data.accessToken);
          setUser(response.data.user);
        } else {
          clearSession();
        }
      } catch {
        clearSession();
      } finally {
        setIsLoading(false);
      }
    };

    initSession();
  }, []);

  const login = async (input: LoginInput): Promise<void> => {
    const response = await loginApi(input);
    setAccessToken(response.data.accessToken);
    setUser(response.data.user);
  };

  const register = async (input: RegisterInput): Promise<void> => {
    const response = await registerApi(input);
    setAccessToken(response.data.accessToken);
    setUser(response.data.user);
  };

  const logout = async (): Promise<void> => {
    try {
      await logoutApi();
    } finally {
      clearSession();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
