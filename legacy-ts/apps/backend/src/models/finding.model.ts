import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IFinding extends Document {
  findingId: string;
  runId: Types.ObjectId;
  jobId: string;
  projectId: Types.ObjectId;
  organizationId: Types.ObjectId;
  tool: {
    name: string;
    version?: string;
    ruleId: string;
  };
  category: 'SAST' | 'DAST' | 'SCA' | 'FUNCTIONAL' | 'PERFORMANCE' | 'FUZZ';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  confidence: 'CONFIRMED' | 'HIGH' | 'MEDIUM' | 'LOW';
  fingerprint: string;
  title: string;
  description: string;
  location: Record<string, unknown>;
  evidence: Record<string, unknown>;
  remediation?: Record<string, unknown>;
  cwe?: string[];
  cve?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const FindingSchema = new Schema<IFinding>(
  {
    findingId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    runId: {
      type: Schema.Types.ObjectId,
      ref: 'TestRun',
      required: true,
      index: true,
    },
    jobId: {
      type: String,
      required: true,
    },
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
    tool: {
      name: { type: String, required: true },
      version: { type: String },
      ruleId: { type: String, required: true },
    },
    category: {
      type: String,
      enum: ['SAST', 'DAST', 'SCA', 'FUNCTIONAL', 'PERFORMANCE', 'FUZZ'],
      required: true,
    },
    severity: {
      type: String,
      enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'],
      required: true,
      index: true,
    },
    confidence: {
      type: String,
      enum: ['CONFIRMED', 'HIGH', 'MEDIUM', 'LOW'],
      required: true,
    },
    fingerprint: {
      type: String,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
    },
    location: {
      type: Schema.Types.Mixed,
      required: true,
    },
    evidence: {
      type: Schema.Types.Mixed,
      required: true,
    },
    remediation: {
      type: Schema.Types.Mixed,
    },
    cwe: [{ type: String }],
    cve: [{ type: String }],
  },
  {
    timestamps: true,
  }
);

FindingSchema.index({ organizationId: 1, projectId: 1, severity: 1 });
FindingSchema.index({ runId: 1, fingerprint: 1 });

export const Finding = mongoose.model<IFinding>('Finding', FindingSchema);
