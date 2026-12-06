import { apiClient } from './client.js';
import {
  TestRunDto,
  CreateTestRunInput,
} from '@assurance/shared';

export interface TestRunListResponse {
  success: boolean;
  data: TestRunDto[];
  timestamp: string;
  requestId: string;
}

export interface TestRunResponse {
  success: boolean;
  data: TestRunDto;
  timestamp: string;
  requestId: string;
}

export async function fetchTestRuns(filters?: {
  projectId?: string;
  status?: string;
}): Promise<TestRunDto[]> {
  const params = new URLSearchParams();
  if (filters?.projectId) params.append('projectId', filters.projectId);
  if (filters?.status) params.append('status', filters.status);

  const queryString = params.toString() ? `?${params.toString()}` : '';
  const response = await apiClient<TestRunListResponse>(`/runs${queryString}`);
  return response.data;
}

export async function fetchTestRunById(id: string): Promise<TestRunDto> {
  const response = await apiClient<TestRunResponse>(`/runs/${id}`);
  return response.data;
}

export async function triggerTestRun(
  projectId: string,
  payload: CreateTestRunInput
): Promise<TestRunDto> {
  const response = await apiClient<TestRunResponse>(`/projects/${projectId}/runs`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return response.data;
}

export async function cancelTestRun(id: string, reason?: string): Promise<TestRunDto> {
  const response = await apiClient<TestRunResponse>(`/runs/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  return response.data;
}
