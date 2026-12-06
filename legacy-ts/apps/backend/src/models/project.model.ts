import mongoose, { Schema, Document, Types } from 'mongoose';
import { ProjectDto } from '@assurance/shared';

export interface IProject extends Document {
  name: string;
  description?: string;
  repositoryUrl: string;
  defaultBranch: string;
  targetWhitelist: string[];
  organizationId: Types.ObjectId;
  createdByUserId: Types.ObjectId;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  toDto(): ProjectDto;
}

const ProjectSchema = new Schema<IProject>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    repositoryUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    defaultBranch: {
      type: String,
      required: true,
      trim: true,
      default: 'main',
    },
    targetWhitelist: {
      type: [String],
      required: true,
      default: [],
    },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    createdByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

ProjectSchema.index({ organizationId: 1, name: 1 });
ProjectSchema.index({ organizationId: 1, isArchived: 1 });

ProjectSchema.methods.toDto = function (): ProjectDto {
  return {
    id: this._id.toString(),
    name: this.name,
    description: this.description,
    repositoryUrl: this.repositoryUrl,
    defaultBranch: this.defaultBranch,
    targetWhitelist: this.targetWhitelist,
    organizationId: this.organizationId.toString(),
    createdByUserId: this.createdByUserId.toString(),
    isArchived: this.isArchived,
    createdAt: this.createdAt.toISOString(),
    updatedAt: this.updatedAt.toISOString(),
  };
};

export const Project = mongoose.model<IProject>('Project', ProjectSchema);
