'use client';

import { ApiError } from './api-error';
import { publicApiUrl } from './env';
import type {
  AuthPayload,
  Lead,
  LeadSummary,
  OwnedPropertySummary,
  Paged,
  PropertyDetail,
  PropertyImage,
  Suggestion,
  User,
} from './types';

/**
 * Browser API client.
 *
 * Three design decisions worth calling out:
 *
 * 1. The access token lives in a module-scoped variable, not localStorage.
 *    Anything in localStorage is readable by any injected script; an in-memory
 *    token dies with the tab. Session continuity comes from the httpOnly
 *    refresh cookie instead, which JavaScript cannot read at all.
 *
 * 2. A 401 triggers exactly one refresh attempt, then replays the original
 *    request. This is transparent to callers — no component has to know that
 *    access tokens expire every 15 minutes.
 *
 * 3. Concurrent 401s share a single in-flight refresh (`refreshPromise`).
 *    Without that, a page issuing four parallel requests would fire four
 *    rotations; the first would succeed and the other three would present
 *    already-consumed tokens, which the server correctly interprets as token
 *    theft and would log the user out entirely.
 */

const BASE_URL = publicApiUrl;

let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;
const authListeners = new Set<(user: User | null) => void>();

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Lets the auth provider react to a session that expired mid-session. */
export function onAuthChange(listener: (user: User | null) => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function notifyAuthChange(user: User | null): void {
  for (const listener of authListeners) listener(user);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Set for the auth endpoints themselves, to avoid a refresh loop. */
  skipRefresh?: boolean;
  /** FormData bodies must not get a JSON Content-Type. */
  raw?: boolean;
}

interface Envelope<T> {
  success: boolean;
  data?: T;
  meta?: { pageInfo?: Paged<T>['pageInfo']; total?: Paged<T>['total'] };
  error?: {
    code: string;
    message: string;
    details?: Array<{ field: string; message: string }>;
    requestId?: string;
  };
}

async function rawRequest<T>(
  path: string,
  options: RequestOptions,
): Promise<{ response: Response; payload: Envelope<T> | null }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (options.body !== undefined && !options.raw) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    // Required for the httpOnly refresh cookie to travel with auth requests.
    credentials: 'include',
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.body !== undefined
      ? { body: options.raw ? (options.body as BodyInit) : JSON.stringify(options.body) }
      : {}),
  });

  // 204 has no body; parsing it would throw.
  const payload =
    response.status === 204
      ? null
      : ((await response.json().catch(() => null)) as Envelope<T> | null);

  return { response, payload };
}

async function refreshSession(): Promise<boolean> {
  // Single-flight: every concurrent caller awaits the same rotation.
  refreshPromise ??= (async () => {
    try {
      const { response, payload } = await rawRequest<AuthPayload>('/auth/refresh', {
        method: 'POST',
        skipRefresh: true,
      });

      if (!response.ok || !payload?.data) {
        accessToken = null;
        notifyAuthChange(null);
        return false;
      }

      accessToken = payload.data.accessToken;
      notifyAuthChange(payload.data.user);
      return true;
    } catch {
      accessToken = null;
      notifyAuthChange(null);
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let attempt = await rawRequest<T>(path, options);

  if (attempt.response.status === 401 && !options.skipRefresh) {
    const refreshed = await refreshSession();
    if (refreshed) attempt = await rawRequest<T>(path, options);
  }

  const { response, payload } = attempt;

  if (!response.ok || (payload && payload.success === false)) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'INTERNAL_ERROR',
      payload?.error?.message ?? `Request failed with status ${response.status}.`,
      payload?.error?.details ?? [],
      payload?.error?.requestId,
    );
  }

  return payload?.data as T;
}

async function requestPaged<T>(path: string, options: RequestOptions = {}): Promise<Paged<T>> {
  let attempt = await rawRequest<T[]>(path, options);

  if (attempt.response.status === 401 && !options.skipRefresh) {
    const refreshed = await refreshSession();
    if (refreshed) attempt = await rawRequest<T[]>(path, options);
  }

  const { response, payload } = attempt;

  if (!response.ok || payload?.success === false) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'INTERNAL_ERROR',
      payload?.error?.message ?? `Request failed with status ${response.status}.`,
      payload?.error?.details ?? [],
    );
  }

  const meta = payload?.meta as
    { pageInfo?: Paged<T>['pageInfo']; total?: Paged<T>['total'] } | undefined;

  return {
    items: (payload?.data as T[]) ?? [],
    pageInfo: meta?.pageInfo ?? { nextCursor: null, hasNextPage: false, limit: 0 },
    ...(meta?.total ? { total: meta.total } : {}),
  };
}

export const api = {
  // ─── Auth ───────────────────────────────────────────────────────────────
  async register(input: {
    fullName: string;
    email: string;
    phone?: string;
    password: string;
  }): Promise<AuthPayload> {
    const result = await request<AuthPayload>('/auth/register', {
      method: 'POST',
      body: input,
      skipRefresh: true,
    });
    setAccessToken(result.accessToken);
    return result;
  },

  async login(input: { email: string; password: string }): Promise<AuthPayload> {
    const result = await request<AuthPayload>('/auth/login', {
      method: 'POST',
      body: input,
      skipRefresh: true,
    });
    setAccessToken(result.accessToken);
    return result;
  },

  async logout(): Promise<void> {
    await request<void>('/auth/logout', { method: 'POST', skipRefresh: true }).catch(
      () => undefined,
    );
    setAccessToken(null);
    notifyAuthChange(null);
  },

  /** Restores a session on page load using only the httpOnly cookie. */
  restoreSession: refreshSession,

  me(): Promise<User> {
    return request<User>('/auth/me');
  },

  updateProfile(input: { fullName?: string; phone?: string | null }): Promise<User> {
    return request<User>('/auth/me', { method: 'PATCH', body: input });
  },

  // ─── Properties ─────────────────────────────────────────────────────────
  searchProperties(query: string): Promise<Paged<import('./types').PropertySummary>> {
    return requestPaged(`/properties?${query}`);
  },

  listMyProperties(
    params: { status?: string; cursor?: string; limit?: number } = {},
  ): Promise<Paged<OwnedPropertySummary>> {
    const search = new URLSearchParams();
    if (params.status) search.set('status', params.status);
    if (params.cursor) search.set('cursor', params.cursor);
    if (params.limit) search.set('limit', String(params.limit));
    return requestPaged<OwnedPropertySummary>(`/properties/mine?${search.toString()}`);
  },

  getMyProperty(id: string): Promise<PropertyDetail> {
    return request<PropertyDetail>(`/properties/mine/${id}`);
  },

  createProperty(input: Record<string, unknown>): Promise<PropertyDetail> {
    return request<PropertyDetail>('/properties', { method: 'POST', body: input });
  },

  updateProperty(id: string, input: Record<string, unknown>): Promise<PropertyDetail> {
    return request<PropertyDetail>(`/properties/${id}`, { method: 'PATCH', body: input });
  },

  deleteProperty(id: string): Promise<void> {
    return request<void>(`/properties/${id}`, { method: 'DELETE' });
  },

  uploadImages(id: string, files: File[]): Promise<PropertyImage[]> {
    const form = new FormData();
    for (const file of files) form.append('images', file);
    // `raw` keeps fetch from setting Content-Type, so the browser can generate
    // the multipart boundary itself.
    return request<PropertyImage[]>(`/properties/${id}/images`, {
      method: 'POST',
      body: form,
      raw: true,
    });
  },

  deleteImage(propertyId: string, imageId: string): Promise<void> {
    return request<void>(`/properties/${propertyId}/images/${imageId}`, { method: 'DELETE' });
  },

  suggest(term: string, signal?: AbortSignal): Promise<Suggestion[]> {
    return request<Suggestion[]>(`/properties/suggest?q=${encodeURIComponent(term)}`, {
      ...(signal ? { signal } : {}),
    });
  },

  // ─── Leads ──────────────────────────────────────────────────────────────
  createLead(input: {
    propertyId: string;
    name: string;
    email: string;
    phone: string;
    message: string;
    website?: string;
  }): Promise<Lead> {
    return request<Lead>('/leads', { method: 'POST', body: input });
  },

  listLeads(
    params: { role?: 'received' | 'sent'; status?: string; cursor?: string } = {},
  ): Promise<Paged<Lead>> {
    const search = new URLSearchParams();
    search.set('role', params.role ?? 'received');
    if (params.status) search.set('status', params.status);
    if (params.cursor) search.set('cursor', params.cursor);
    return requestPaged<Lead>(`/leads?${search.toString()}`);
  },

  leadSummary(): Promise<LeadSummary> {
    return request<LeadSummary>('/leads/summary');
  },

  updateLeadStatus(id: string, status: string): Promise<Lead> {
    return request<Lead>(`/leads/${id}/status`, { method: 'PATCH', body: { status } });
  },
};
