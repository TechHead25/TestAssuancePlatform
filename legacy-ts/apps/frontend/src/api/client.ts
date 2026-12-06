let inMemoryAccessToken: string | null = null;
let onTokenExpiredCallback: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setOnTokenExpired(callback: () => void): void {
  onTokenExpiredCallback = callback;
}

export class ApiError extends Error {
  public status: number;
  public code: string;
  public details?: unknown;

  constructor(status: number, message: string, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions extends RequestInit {
  retryOn401?: boolean;
}

export async function apiClient<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const { retryOn401 = true, ...fetchOptions } = options;

  const headers = new Headers(fetchOptions.headers || {});
  headers.set('Content-Type', 'application/json');

  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  const url = endpoint.startsWith('http') ? endpoint : `/api/v1${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const response = await fetch(url, {
    ...fetchOptions,
    headers,
    credentials: 'include', // Ensures HTTP-only refresh token cookies are sent
  });

  // Attempt automatic refresh token rotation on 401 if retries allowed
  if (response.status === 401 && retryOn401 && !endpoint.includes('/auth/login') && !endpoint.includes('/auth/refresh')) {
    try {
      const refreshResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      if (refreshResponse.ok) {
        const refreshData = await refreshResponse.json();
        const newToken = refreshData?.data?.accessToken;
        if (newToken) {
          setAccessToken(newToken);
          // Retry the original request with the new access token
          return apiClient<T>(endpoint, { ...options, retryOn401: false });
        }
      }
    } catch {
      // Refresh failed, notify listener to clear session
    }

    if (onTokenExpiredCallback) {
      onTokenExpiredCallback();
    }
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const message = data?.error?.message || response.statusText || 'Request failed';
    const code = data?.error?.code || `HTTP_${response.status}`;
    throw new ApiError(response.status, message, code, data?.error?.details);
  }

  return data as T;
}
