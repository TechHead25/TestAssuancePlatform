export interface ProjectDto {
  id: string;
  name: string;
  description?: string;
  repositoryUrl: string;
  defaultBranch: string;
  targetWhitelist: string[];
  organizationId: string;
  createdByUserId: string;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  repositoryUrl: string;
  defaultBranch?: string;
  targetWhitelist: string[];
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  repositoryUrl?: string;
  defaultBranch?: string;
  targetWhitelist?: string[];
  isArchived?: boolean;
}
