/**
 * Cliente de la API de STRUCTIA.
 *
 * - El token de acceso vive solo en memoria (nunca en localStorage); la sesión se recupera con la
 *   cookie httpOnly de refresco, que exige la cabecera X-Requested-With (defensa CSRF).
 * - Respuestas normalizadas: {data} y {data, meta}. Errores: {error: {code, message, details}}.
 */

export interface PageMeta {
  page: number;
  page_size: number;
  total: number;
  pages: number;
}

export interface Page<T> {
  data: T[];
  meta: PageMeta;
}

export type Query = Record<string, string | number | boolean | null | undefined | string[]>;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const API_BASE = "/api/v1";

let accessToken: string | null = null;
/** true cuando ya se ha intentado recuperar la sesión con la cookie de refresco. */
let sessionChecked = false;
let refreshing: Promise<boolean> | null = null;
let onSessionLost: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
  sessionChecked = true;
}

export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler;
}

function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else params.set(key, String(value));
  }
  const search = params.toString();
  return `${API_BASE}${path}${search ? `?${search}` : ""}`;
}

async function toError(response: Response): Promise<ApiError> {
  let code = "HTTP_ERROR";
  let message = response.status >= 500 ? "Error del servidor. Inténtelo de nuevo." : "No se pudo completar la operación.";
  let details: unknown;
  try {
    const body = await response.json();
    if (body?.error) {
      code = body.error.code ?? code;
      message = body.error.message ?? message;
      details = body.error.details;
    }
  } catch {
    /* respuesta sin JSON */
  }
  return new ApiError(response.status, code, message, details);
}

/** Renueva el token con la cookie de refresco. Las llamadas simultáneas comparten una única petición. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (!response.ok) {
        // Se descarta el cuerpo para liberar la conexión: sin sesión, la respuesta no aporta nada.
        void response.body?.cancel();
        accessToken = null;
        return false;
      }
      const body = await response.json();
      accessToken = body.data.access_token;
      sessionUser = body.data.user;
      return true;
    } catch {
      return false;
    } finally {
      sessionChecked = true;
      refreshing = null;
    }
  })();
  return refreshing;
}

// Usuario devuelto por el último refresco (lo recoge el proveedor de sesión al arrancar).
let sessionUser: unknown = null;
export function takeSessionUser<T>(): T | null {
  return sessionUser as T | null;
}

interface RequestOptions {
  query?: Query;
  body?: unknown;
  form?: FormData;
  lock?: number;
  signal?: AbortSignal;
}

async function send(method: string, path: string, options: RequestOptions, retry = true): Promise<Response> {
  const isAuthCall = path.startsWith("/auth/");
  if (!accessToken && !isAuthCall) {
    // Las páginas pueden pedir datos antes de que termine la recuperación de sesión: se espera a ella.
    const active = sessionChecked ? false : await refreshSession();
    if (!active) {
      onSessionLost?.();
      throw new ApiError(401, "UNAUTHORIZED", "Sesión no iniciada");
    }
  }
  const headers: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (options.lock !== undefined) headers["If-Match"] = String(options.lock);
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method, headers, body, credentials: "same-origin", signal: options.signal, cache: "no-store",
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "NETWORK_ERROR", "Sin conexión con el servidor. Compruebe la red e inténtelo de nuevo.");
  }

  if (response.status === 401 && retry && !isAuthCall) {
    if (await refreshSession()) return send(method, path, options, false);
    onSessionLost?.();
  }
  if (!response.ok) throw await toError(response);
  return response;
}

async function json<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(method, path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  get: async <T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> =>
    (await json<{ data: T }>("GET", path, { query, signal })).data,
  page: <T>(path: string, query?: Query, signal?: AbortSignal): Promise<Page<T>> =>
    json<Page<T>>("GET", path, { query, signal }),
  post: async <T>(path: string, body?: unknown, options: { lock?: number; query?: Query } = {}): Promise<T> =>
    (await json<{ data: T }>("POST", path, { body: body ?? {}, ...options })).data,
  patch: async <T>(path: string, body: unknown, options: { lock?: number } = {}): Promise<T> =>
    (await json<{ data: T }>("PATCH", path, { body, ...options })).data,
  put: async <T>(path: string, body: unknown, options: { lock?: number } = {}): Promise<T> =>
    (await json<{ data: T }>("PUT", path, { body, ...options })).data,
  /** DELETE que devuelve 204 (maestros) o el nuevo estado (editor de presupuestos). */
  del: async <T = void>(path: string, options: { lock?: number } = {}): Promise<T> => {
    const result = await json<{ data: T } | undefined>("DELETE", path, options);
    return (result?.data ?? undefined) as T;
  },
  upload: async <T>(path: string, file: File, options: { lock?: number } = {}): Promise<T> => {
    const form = new FormData();
    form.append("file", file);
    return (await json<{ data: T }>("POST", path, { form, ...options })).data;
  },
  /** Descarga binaria (PDF). Devuelve el blob, el nombre de archivo y la huella SHA-256 si el servidor la envía. */
  blob: async (path: string, query?: Query): Promise<{ blob: Blob; filename: string | null; sha256: string | null }> => {
    const response = await send("GET", path, { query });
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    return {
      blob: await response.blob(),
      filename: match ? decodeURIComponent(match[1]) : null,
      sha256: response.headers.get("x-document-sha256"),
    };
  },
  text: async (path: string, query?: Query): Promise<string> => (await send("GET", path, { query })).text(),
};

/** Mensaje legible para mostrar al usuario a partir de cualquier error. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "VALIDATION_ERROR" && Array.isArray(error.details) && error.details.length) {
      const first = error.details[0] as { field?: string; message?: string };
      return first.field ? `${first.field}: ${first.message ?? error.message}` : (first.message ?? error.message);
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Ha ocurrido un error inesperado.";
}

/** Descarga un blob como archivo. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
