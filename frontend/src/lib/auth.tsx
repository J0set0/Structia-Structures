"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { api, refreshSession, setAccessToken, setSessionLostHandler, takeSessionUser } from "./api";
import type { Permission, SessionUser } from "./types";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: Status;
  user: SessionUser | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Vuelve a leer el usuario (tras cambiar contraseña o permisos). */
  setSession: (token: string, user: SessionUser) => void;
  can: (...permissions: Permission[]) => boolean;
  canAny: (...permissions: Permission[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface TokenOut {
  access_token: string;
  user: SessionUser;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<SessionUser | null>(null);
  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    refreshSession().then((ok) => {
      if (cancelled) return;
      if (ok) {
        setUser(takeSessionUser<SessionUser>());
        setStatus("authenticated");
      } else {
        setStatus("anonymous");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setSessionLostHandler(() => {
      setAccessToken(null);
      setUser(null);
      setStatus("anonymous");
      queryClient.clear();
    });
    return () => setSessionLostHandler(null);
  }, [queryClient]);

  const setSession = useCallback((token: string, nextUser: SessionUser) => {
    setAccessToken(token);
    setUser(nextUser);
    setStatus("authenticated");
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api.post<TokenOut>("/auth/login", { email, password });
      queryClient.clear();
      setSession(data.access_token, data.user);
    },
    [queryClient, setSession],
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      /* la sesión local se cierra igualmente */
    }
    setAccessToken(null);
    setUser(null);
    setStatus("anonymous");
    queryClient.clear();
    router.replace("/login");
  }, [queryClient, router]);

  const value = useMemo<AuthContextValue>(() => {
    const granted = new Set(user?.permissions ?? []);
    return {
      status,
      user,
      login,
      logout,
      setSession,
      can: (...permissions) => permissions.every((p) => granted.has(p)),
      canAny: (...permissions) => permissions.some((p) => granted.has(p)),
    };
  }, [status, user, login, logout, setSession]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

const subscribeNever = () => () => {};

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  // El servidor siempre renderiza sin sesión. React hidrata cada límite de Suspense cuando le toca, quizá
  // después de recuperar la sesión: mientras hidrata se expone el mismo estado «cargando» que vio el
  // servidor y, acto seguido, el real. Así el HTML coincide y no se descarta el árbol.
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  return useMemo<AuthContextValue>(
    () => (hydrated ? context : { ...context, status: "loading", user: null, can: () => false, canAny: () => false }),
    [hydrated, context],
  );
}
