import { apiClient } from './client.js';
import {
  RegisterInput,
  LoginInput,
  AuthSession,
  UserSummary,
  ApiResponse,
} from '@assurance/shared';

export async function registerApi(input: RegisterInput): Promise<ApiResponse<AuthSession>> {
  return apiClient<ApiResponse<AuthSession>>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
    retryOn401: false,
  });
}

export async function loginApi(input: LoginInput): Promise<ApiResponse<AuthSession>> {
  return apiClient<ApiResponse<AuthSession>>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
    retryOn401: false,
  });
}

export async function refreshApi(): Promise<ApiResponse<AuthSession>> {
  return apiClient<ApiResponse<AuthSession>>('/auth/refresh', {
    method: 'POST',
    retryOn401: false,
  });
}

export async function logoutApi(): Promise<ApiResponse<void>> {
  return apiClient<ApiResponse<void>>('/auth/logout', {
    method: 'POST',
    retryOn401: false,
  });
}

export async function getMeApi(): Promise<ApiResponse<{ user: UserSummary }>> {
  return apiClient<ApiResponse<{ user: UserSummary }>>('/auth/me');
}
