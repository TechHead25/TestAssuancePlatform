import mongoose, { Schema, Document, Types } from 'mongoose';
import { TEST_RUN_STATUS, TestRunStatus, TestRunDto } from '@assurance/shared';

export interface ITestRun extends Document {
  projectId: Types.ObjectId;
  organizationId: Types.ObjectId;
  triggeredByUserId: Types.ObjectId;
  status: TestRunStatus;
  jobType: string;
  targetUrl: string;
  targetBranch?: string;
  targetCommitSha?: string;
  progress: number;
  currentStep?: string;
  workerId?: string;
  attemptCount: number;
  maxAttempts: number;
  failureReason?: string;
  failureDetails?: Record<string, unknown>;
  idempotencyKey?: string;
  fencingToken: number;
  leaseExpiresAt?: Date;
  queuedAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  toDto(): TestRunDto;
}

const TestRunSchema = new Schema<ITestRun>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    triggeredByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(TEST_RUN_STATUS),
      default: TEST_RUN_STATUS.QUEUED,
      required: true,
      index: true,
    },
    jobType: {
      type: String,
      default: 'ORCHESTRATION_LIFECYCLE_TEST',
      required: true,
    },
    targetUrl: {
      type: String,
      required: true,
      trim: true,
    },
    targetBranch: {
      type: String,
      trim: true,
    },
    targetCommitSha: {
      type: String,
      trim: true,
    },
    progress: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    currentStep: {
      type: String,
      default: 'Enqueued in BullMQ broker',
    },
    workerId: {
      type: String,
    },
    attemptCount: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    failureReason: {
      type: String,
    },
    failureDetails: {
      type: Schema.Types.Mixed,
    },
    idempotencyKey: {
      type: String,
    },
    fencingToken: {
      type: Number,
      default: 0,
    },
    leaseExpiresAt: {
      type: Date,
    },
    queuedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    startedAt: {
      type: Date,
    },
    completedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

TestRunSchema.index({ organizationId: 1, createdAt: -1 });
TestRunSchema.index({ projectId: 1, createdAt: -1 });
TestRunSchema.index(
  { organizationId: 1, projectId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true }
);

TestRunSchema.methods.toDto = function (): TestRunDto {
  return {
    id: this._id.toString(),
    projectId: this.projectId.toString(),
    organizationId: this.organizationId.toString(),
    triggeredByUserId: this.triggeredByUserId.toString(),
    status: this.status,
    jobType: this.jobType,
    targetUrl: this.targetUrl,
    targetBranch: this.targetBranch,
    targetCommitSha: this.targetCommitSha,
    progress: this.progress,
    currentStep: this.currentStep,
    workerId: this.workerId,
    attemptCount: this.attemptCount,
    maxAttempts: this.maxAttempts,
    failureReason: this.failureReason,
    failureDetails: this.failureDetails,
    idempotencyKey: this.idempotencyKey,
    fencingToken: this.fencingToken,
    leaseExpiresAt: this.leaseExpiresAt?.toISOString(),
    timestamps: {
      queuedAt: this.queuedAt.toISOString(),
      startedAt: this.startedAt?.toISOString(),
      completedAt: this.completedAt?.toISOString(),
    },
    createdAt: this.createdAt.toISOString(),
    updatedAt: this.updatedAt.toISOString(),
  };
};

export const TestRun = mongoose.model<ITestRun>('TestRun', TestRunSchema);
