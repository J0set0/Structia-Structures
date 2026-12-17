"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { api, errorMessage, type Page, type Query } from "./api";

/**
 * Borrador local de un valor que viene de fuera (servidor, props): se puede editar libremente y se
 * reinicia cuando el valor externo cambia. Ajusta el estado durante el render, sin efectos.
 */
export function useDraft<T>(value: T): [T, (next: T) => void] {
  const [draft, setDraft] = useState(value);
  const [source, setSource] = useState(value);
  if (!Object.is(source, value)) {
    setSource(value);
    setDraft(value);
  }
  return [draft, setDraft];
}

export interface ListState {
  page: number;
  sort: string;
  q: string;
  filters: Record<string, string>;
}

/** Estado de un listado con paginación, ordenación, búsqueda y filtros en servidor. */
export function useListState(initial: { sort?: string; filters?: Record<string, string> } = {}) {
  const [state, setState] = useState<ListState>({ page: 1, sort: initial.sort ?? "", q: "", filters: initial.filters ?? {} });
  const setPage = useCallback((page: number) => setState((s) => ({ ...s, page })), []);
  const setSort = useCallback((sort: string) => setState((s) => ({ ...s, sort, page: 1 })), []);
  const setSearch = useCallback((q: string) => setState((s) => ({ ...s, q, page: 1 })), []);
  const setFilter = useCallback(
    (key: string, value: string) => setState((s) => ({ ...s, page: 1, filters: { ...s.filters, [key]: value } })),
    [],
  );
  const query: Query = { page: state.page, sort: state.sort, q: state.q, ...state.filters };
  return { state, query, setPage, setSort, setSearch, setFilter };
}

/** Consulta paginada: mantiene la página anterior visible mientras llega la siguiente. */
export function usePage<T>(path: string, query: Query = {}, options: { enabled?: boolean; pageSize?: number } = {}) {
  const fullQuery = { page_size: options.pageSize ?? 25, ...query };
  return useQuery({
    queryKey: [path, "page", fullQuery],
    queryFn: ({ signal }) => api.page<T>(path, fullQuery, signal),
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
}

/** Consulta de un recurso o lista sin paginar. */
export function useGet<T>(path: string | null, query?: Query, options: { enabled?: boolean; staleTime?: number } = {}) {
  return useQuery({
    queryKey: [path, "get", query ?? null],
    queryFn: ({ signal }) => api.get<T>(path as string, query, signal),
    enabled: (options.enabled ?? true) && path !== null,
    staleTime: options.staleTime,
  });
}

/** Todas las filas de un listado paginado (para selectores): recorre las páginas hasta el final. */
export async function fetchAll<T>(path: string, query: Query = {}, signal?: AbortSignal): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const result: Page<T> = await api.page<T>(path, { ...query, page, page_size: 100 }, signal);
    rows.push(...result.data);
    if (page >= result.meta.pages) break;
  }
  return rows;
}

export function useAll<T>(path: string, query: Query = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [path, "all", query],
    queryFn: ({ signal }) => fetchAll<T>(path, query, signal),
    enabled: options.enabled ?? true,
    staleTime: 60_000,
  });
}

/**
 * Mutación con el tratamiento habitual: invalida las consultas afectadas, avisa del resultado
 * y muestra el mensaje del servidor si falla.
 */
export function useApiMutation<TInput, TOutput = unknown>(
  mutationFn: (input: TInput) => Promise<TOutput>,
  options: {
    /** Prefijos de consulta a invalidar, p. ej. ["/clients"]. */
    invalidate?: string[];
    success?: string | ((output: TOutput) => string | null);
    onSuccess?: (output: TOutput, input: TInput) => void;
    /** Si es true no muestra el aviso de error (lo gestiona el llamador). */
    silent?: boolean;
  } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (output, input) => {
      await Promise.all(
        (options.invalidate ?? []).map((prefix) =>
          queryClient.invalidateQueries({ predicate: (query) => matchesPrefix(query.queryKey, prefix) }),
        ),
      );
      const message = typeof options.success === "function" ? options.success(output) : options.success;
      if (message) toast.success(message);
      options.onSuccess?.(output, input);
    },
    onError: (error) => {
      if (!options.silent) toast.error(errorMessage(error));
    },
  });
}

function matchesPrefix(key: QueryKey, prefix: string): boolean {
  const head = key[0];
  return typeof head === "string" && (head === prefix || head.startsWith(`${prefix}/`) || head.startsWith(`${prefix}?`));
}
