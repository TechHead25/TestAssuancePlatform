/**
 * [PARTH] Fetch wrapper reading VITE_API_URL. When VITE_USE_MOCK=true every call is
 * served by mockAdapter.js instead, so the UI works without a backend.
 */
import {
  API_PREFIX,
  Endpoints,
  buildAddTargetRequest,
  buildCreateProjectRequest,
  buildCreateRunRequest,
} from '@assurance/shared';
import { mockApi } from './mockAdapter.js';

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';
const BASE_URL = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}${API_PREFIX}`;
export const API_DOCS_URL = `${BASE_URL}/docs`;

const TOKEN_KEY = 'assurance.token';

export const tokenStore = {
  get() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(method, path, body) {
  const headers = { Accept: 'application/json' };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the API server. Is the backend running?');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = data?.error ?? {};
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, err.code ?? 'HTTP_ERROR', err.message ?? `Request failed (${res.status})`, err.details);
  }
  return data;
}

const liveApi = {
  login: (email, password) => request('POST', Endpoints.login, { email, password }),
  register: (body) => request('POST', Endpoints.register, body),
  me: () => request('GET', Endpoints.me),
  listProjects: () => request('GET', Endpoints.projects),
  createProject: (p) => request('POST', Endpoints.projects, buildCreateProjectRequest(p)),
  deleteProject: (id) => request('DELETE', Endpoints.project(id)),
  addTarget: (projectId, t) => request('POST', Endpoints.projectTargets(projectId), buildAddTargetRequest(t)),
  removeTarget: (projectId, targetId) => request('DELETE', Endpoints.projectTarget(projectId, targetId)),
  listRuns: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
    return request('GET', `${Endpoints.runs}${qs ? `?${qs}` : ''}`);
  },
  createRun: (r) => request('POST', Endpoints.runs, buildCreateRunRequest(r)),
  getRun: (id) => request('GET', Endpoints.run(id)),
  cancelRun: (id) => request('POST', Endpoints.cancelRun(id)),
  getStats: () => request('GET', Endpoints.stats),
  health: () => request('GET', Endpoints.health),
  aiStatus: () => request('GET', Endpoints.aiStatus),
  suggestFix: (runId, findingId, { refresh = false } = {}) =>
    request('POST', `${Endpoints.suggestFix(runId, findingId)}${refresh ? '?refresh=true' : ''}`),
};

export const api = USE_MOCK ? mockApi : liveApi;

/** RFC4122 v4 UUID; falls back when crypto.randomUUID is unavailable (non-secure origins). */
export function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
