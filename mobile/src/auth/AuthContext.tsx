import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiRequest } from "@/api/client";
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from "@/auth/tokenStore";
import type { AuthPayload, AuthUser } from "@/types";

interface RegisterInput {
  name: string;
  email: string;
  password: string;
  role: "CUSTOMER" | "AGENT" | "DEVELOPER";
  username?: string;
  companyName?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    const token = await getStoredToken();
    if (!token) {
      setUser(null);
      return;
    }
    try {
      const data = await apiRequest<{ user: AuthUser }>("/api/mobile/auth/me", {
        method: "GET",
      });
      setUser(data.user);
    } catch {
      await clearStoredToken();
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await refreshUser();
      } finally {
        setIsLoading(false);
      }
    })();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiRequest<AuthPayload>("/api/mobile/auth/login", {
      method: "POST",
      body: { email: email.trim(), password },
      auth: false,
    });
    await setStoredToken(data.token);
    setUser(data.user);
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const data = await apiRequest<AuthPayload>("/api/mobile/auth/register", {
      method: "POST",
      body: {
        name: input.name.trim(),
        email: input.email.trim(),
        password: input.password,
        role: input.role,
        username: input.username?.trim() || "",
        companyName: input.companyName?.trim() || "",
      },
      auth: false,
    });
    await setStoredToken(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    await clearStoredToken();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, isLoading, login, register, logout, refreshUser }),
    [user, isLoading, login, register, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
