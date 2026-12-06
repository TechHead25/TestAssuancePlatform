import { Types } from 'mongoose';
import { Project } from '../models/project.model.js';
import { AuditLog } from '../models/audit.model.js';
import {
  CreateProjectSchema,
  UpdateProjectSchema,
  ProjectDto,
} from '@assurance/shared';
import { NotFoundError, ConflictError, BadRequestError } from '../errors/app-error.js';

export class ProjectService {
  public static async createProject(
    organizationId: string,
    userId: string,
    input: CreateProjectSchema
  ): Promise<ProjectDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestError('Invalid organization or user identifier.');
    }

    const existing = await Project.findOne({
      organizationId: new Types.ObjectId(organizationId),
      name: input.name,
      isArchived: false,
    });

    if (existing) {
      throw new ConflictError(
        `An active project named '${input.name}' already exists in this organization.`,
        'PROJECT_NAME_EXISTS'
      );
    }

    const project = await Project.create({
      name: input.name,
      description: input.description,
      repositoryUrl: input.repositoryUrl,
      defaultBranch: input.defaultBranch,
      targetWhitelist: input.targetWhitelist,
      organizationId: new Types.ObjectId(organizationId),
      createdByUserId: new Types.ObjectId(userId),
      isArchived: false,
    });

    await AuditLog.create({
      organizationId: new Types.ObjectId(organizationId),
      userId: new Types.ObjectId(userId),
      action: 'PROJECT_CREATED',
      entityType: 'PROJECT',
      entityId: project._id.toString(),
      metadata: {
        name: project.name,
        repositoryUrl: project.repositoryUrl,
        targetWhitelist: project.targetWhitelist,
      },
    });

    return project.toDto();
  }

  public static async listProjects(
    organizationId: string,
    options: { includeArchived?: boolean } = {}
  ): Promise<ProjectDto[]> {
    if (!Types.ObjectId.isValid(organizationId)) {
      throw new BadRequestError('Invalid organization identifier.');
    }

    const query: Record<string, unknown> = {
      organizationId: new Types.ObjectId(organizationId),
    };

    if (!options.includeArchived) {
      query.isArchived = false;
    }

    const projects = await Project.find(query).sort({ createdAt: -1 });
    return projects.map((p) => p.toDto());
  }

  public static async getProjectById(
    organizationId: string,
    projectId: string
  ): Promise<ProjectDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(projectId)) {
      throw new BadRequestError('Invalid project or organization identifier.');
    }

    const project = await Project.findOne({
      _id: new Types.ObjectId(projectId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!project) {
      throw new NotFoundError(`Project '${projectId}' not found in authorized organization.`, 'PROJECT_NOT_FOUND');
    }

    return project.toDto();
  }

  public static async updateProject(
    organizationId: string,
    userId: string,
    projectId: string,
    input: UpdateProjectSchema
  ): Promise<ProjectDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(projectId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestError('Invalid identifier format.');
    }

    const project = await Project.findOne({
      _id: new Types.ObjectId(projectId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!project) {
      throw new NotFoundError(`Project '${projectId}' not found in authorized organization.`, 'PROJECT_NOT_FOUND');
    }

    if (input.name && input.name !== project.name) {
      const existing = await Project.findOne({
        _id: { $ne: project._id },
        organizationId: new Types.ObjectId(organizationId),
        name: input.name,
        isArchived: false,
      });

      if (existing) {
        throw new ConflictError(
          `An active project named '${input.name}' already exists in this organization.`,
          'PROJECT_NAME_EXISTS'
        );
      }
      project.name = input.name;
    }

    if (input.description !== undefined) {
      project.description = input.description;
    }
    if (input.repositoryUrl !== undefined) {
      project.repositoryUrl = input.repositoryUrl;
    }
    if (input.defaultBranch !== undefined) {
      project.defaultBranch = input.defaultBranch;
    }
    if (input.targetWhitelist !== undefined) {
      project.targetWhitelist = input.targetWhitelist;
    }
    if (input.isArchived !== undefined) {
      project.isArchived = input.isArchived;
    }

    await project.save();

    await AuditLog.create({
      organizationId: new Types.ObjectId(organizationId),
      userId: new Types.ObjectId(userId),
      action: 'PROJECT_UPDATED',
      entityType: 'PROJECT',
      entityId: project._id.toString(),
      metadata: {
        updatedFields: Object.keys(input),
      },
    });

    return project.toDto();
  }

  public static async archiveProject(
    organizationId: string,
    userId: string,
    projectId: string
  ): Promise<ProjectDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(projectId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestError('Invalid identifier format.');
    }

    const project = await Project.findOne({
      _id: new Types.ObjectId(projectId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!project) {
      throw new NotFoundError(`Project '${projectId}' not found in authorized organization.`, 'PROJECT_NOT_FOUND');
    }

    project.isArchived = true;
    await project.save();

    await AuditLog.create({
      organizationId: new Types.ObjectId(organizationId),
      userId: new Types.ObjectId(userId),
      action: 'PROJECT_ARCHIVED',
      entityType: 'PROJECT',
      entityId: project._id.toString(),
      metadata: {
        name: project.name,
      },
    });

    return project.toDto();
  }
}
