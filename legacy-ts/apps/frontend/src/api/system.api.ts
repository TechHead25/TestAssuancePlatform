import { apiClient } from './client.js';
import { LivenessStatus, ReadinessStatus } from '@assurance/shared';

export async function getLivenessApi(): Promise<LivenessStatus> {
  return apiClient<LivenessStatus>('/system/health', { retryOn401: false });
}

export async function getReadinessApi(): Promise<ReadinessStatus> {
  return apiClient<ReadinessStatus>('/system/readiness', { retryOn401: false });
}
