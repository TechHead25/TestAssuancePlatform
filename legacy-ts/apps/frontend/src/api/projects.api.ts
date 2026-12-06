import { apiClient } from './client.js';
import {
  ProjectDto,
  CreateProjectInput,
  UpdateProjectInput,
} from '@assurance/shared';

export interface ProjectListResponse {
  success: boolean;
  data: ProjectDto[];
  timestamp: string;
  requestId: string;
}

export interface ProjectResponse {
  success: boolean;
  data: ProjectDto;
  timestamp: string;
  requestId: string;
}

export async function fetchProjects(includeArchived: boolean = false): Promise<ProjectDto[]> {
  const query = includeArchived ? '?includeArchived=true' : '';
  const response = await apiClient<ProjectListResponse>(`/projects${query}`);
  return response.data;
}

export async function fetchProjectById(id: string): Promise<ProjectDto> {
  const response = await apiClient<ProjectResponse>(`/projects/${id}`);
  return response.data;
}

export async function createProject(payload: CreateProjectInput): Promise<ProjectDto> {
  const response = await apiClient<ProjectResponse>('/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return response.data;
}

export async function updateProject(id: string, payload: UpdateProjectInput): Promise<ProjectDto> {
  const response = await apiClient<ProjectResponse>(`/projects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return response.data;
}

export async function archiveProject(id: string): Promise<ProjectDto> {
  const response = await apiClient<ProjectResponse>(`/projects/${id}`, {
    method: 'DELETE',
  });
  return response.data;
}
