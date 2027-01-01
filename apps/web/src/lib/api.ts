import { ALL_CAMPUSES, CAMPUS_HEADER, CSRF_COOKIE, CSRF_HEADER, TWO_STEP_SETUP_REQUIRED } from '@school/shared';

export interface ValidationIssue {
  path: string;
  message: string;
}

/** Error thrown for non-2xx API responses, carrying the server's friendly message. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: ValidationIssue[] = [],
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export const CAMPUS_COOKIE = 'erp_campus';
/** Where users go when a role requires two-step sign-in that they haven't turned on. */
export const TWO_STEP_SETUP_PATH = '/two-step-setup';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

export function getSelectedCampus(): string {
  return readCookie(CAMPUS_COOKIE) ?? ALL_CAMPUSES;
}

export function setSelectedCampus(campusId: string): void {
  document.cookie = `${CAMPUS_COOKIE}=${encodeURIComponent(campusId)}; path=/; max-age=31536000; samesite=lax`;
}

type Query = Record<string, string | number | boolean | null | undefined>;

export function toQueryString(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

let onUnauthorized: (() => void) | undefined;
/** Registered by the app shell: redirect to sign-in when the session expires. */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const form = body instanceof FormData;
  const headers: Record<string, string> = {
    accept: 'application/json',
    [CAMPUS_HEADER]: getSelectedCampus(),
  };
  // The browser sets the content type of a form itself, with its boundary.
  if (body !== undefined && !form) headers['content-type'] = 'application/json';
  if (method !== 'GET') {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`/api/v1${path}${toQueryString(query)}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data ?? {}) as {
      message?: string;
      issues?: ValidationIssue[];
      requestId?: string;
      code?: string;
    };
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized?.();
    // The organization requires two-step sign-in and it isn't on yet: only the set-up page works.
    if (res.status === 403 && err.code === TWO_STEP_SETUP_REQUIRED && typeof window !== 'undefined' && window.location.pathname !== TWO_STEP_SETUP_PATH) {
      window.location.assign(TWO_STEP_SETUP_PATH);
    }
    throw new ApiError(
      res.status,
      err.message ?? `Request failed (${res.status})`,
      err.issues ?? [],
      err.requestId,
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T = void>(path: string) => request<T>('DELETE', path),
};

/** A message for a toast: the first field problem when the server rejected the input, else the error's own message. */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.issues.length) return error.issues[0]!.message;
  return error instanceof Error ? error.message : fallback;
}

/** POST that returns a file (e.g. a CSV export) and saves it in the browser. */
export async function downloadFile(path: string, body: unknown, fallbackName: string): Promise<void> {
  const headers: Record<string, string> = { 'content-type': 'application/json', [CAMPUS_HEADER]: getSelectedCampus() };
  const csrf = readCookie(CSRF_COOKIE);
  if (csrf) headers[CSRF_HEADER] = csrf;
  const res = await fetch(`/api/v1${path}`, { method: 'POST', headers, credentials: 'same-origin', body: JSON.stringify(body) });
  if (!res.ok) {
    const err = ((await res.json().catch(() => null)) ?? {}) as { message?: string; issues?: ValidationIssue[]; requestId?: string };
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(res.status, err.message ?? `Request failed (${res.status})`, err.issues ?? [], err.requestId);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
