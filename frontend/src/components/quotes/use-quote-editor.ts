"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api, ApiError, errorMessage } from "@/lib/api";
import type { QuoteState } from "@/lib/types";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";

export interface QuoteEditor {
  versionId: string;
  state: QuoteState | undefined;
  loading: boolean;
  loadError: string | null;
  status: SaveStatus;
  readOnly: boolean;
  /**
   * Ejecuta una modificación con control de concurrencia optimista. Las llamadas se encadenan para que
   * cada una use el `lock_version` devuelto por la anterior. Devuelve true si se guardó.
   */
  mutate: <T = QuoteState>(
    action: (lock: number) => Promise<T>,
    options?: { pick?: (result: T) => QuoteState; success?: string; onDone?: (result: T) => void },
  ) => Promise<boolean>;
  /** Vuelve a cargar el estado del servidor (tras un conflicto o al cambiar de versión). */
  reload: () => Promise<void>;
  path: (suffix?: string) => string;
}

/**
 * Estado del editor de una versión de presupuesto.
 *
 * El servidor es la única fuente de cálculo: cada cambio se envía con `If-Match`, el servidor recalcula
 * dentro de la transacción y devuelve el estado completo, que sustituye al local. Si otra persona ha
 * modificado la versión (409 VERSION_CONFLICT) se bloquean nuevas escrituras hasta recargar.
 */
export function useQuoteEditor(versionId: string): QuoteEditor {
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => [`/quote-versions/${versionId}`, "state"], [versionId]);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<QuoteState>(`/quote-versions/${versionId}`, undefined, signal),
    staleTime: Infinity,
  });

  const [pending, setPending] = useState(0);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const conflicted = useRef(false);

  const mutate = useCallback<QuoteEditor["mutate"]>(
    (action, options) => {
      const job = chain.current.then(async () => {
        if (conflicted.current) return false;
        const current = queryClient.getQueryData<QuoteState>(queryKey);
        if (!current) return false;
        setPending((count) => count + 1);
        setStatus("saving");
        try {
          const result = await action(current.version.lock_version);
          const next = options?.pick ? options.pick(result) : (result as unknown as QuoteState);
          queryClient.setQueryData(queryKey, next);
          setStatus("saved");
          if (options?.success) toast.success(options.success);
          options?.onDone?.(result);
          return true;
        } catch (error) {
          if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
            conflicted.current = true;
            setStatus("conflict");
          } else {
            setStatus("error");
            toast.error(errorMessage(error));
          }
          return false;
        } finally {
          setPending((count) => count - 1);
        }
      });
      chain.current = job;
      return job;
    },
    [queryClient, queryKey],
  );

  const reload = useCallback(async () => {
    await chain.current;
    conflicted.current = false;
    await queryClient.invalidateQueries({ queryKey });
    setStatus("idle");
  }, [queryClient, queryKey]);

  const state = query.data;
  return {
    versionId,
    state,
    loading: query.isLoading,
    loadError: query.error ? errorMessage(query.error) : null,
    status: status === "saved" && pending > 0 ? "saving" : status,
    readOnly: !state?.can.edit || status === "conflict",
    mutate,
    reload,
    path: (suffix = "") => `/quote-versions/${versionId}${suffix}`,
  };
}
