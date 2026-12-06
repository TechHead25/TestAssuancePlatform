import mongoose from 'mongoose';
import { AdapterType, RunStatus, Severity, countBySeverity } from '@assurance/shared';

const findingSchema = new mongoose.Schema(
  {
    id: String,
    toolName: String,
    category: String,
    severity: { type: String, enum: Object.values(Severity) },
    title: String,
    evidence: String,
    remediation: String,
    ruleId: String,
    location: String,
    metadata: mongoose.Schema.Types.Mixed,
    // Optional AI explanation, cached so repeat views cost nothing.
    aiSuggestion: { type: { text: String, model: String, createdAt: Date }, default: undefined, _id: false },
  },
  { _id: false },
);

const logSchema = new mongoose.Schema(
  { at: { type: Date, default: Date.now }, level: { type: String, default: 'info' }, message: String },
  { _id: false },
);

const timelineSchema = new mongoose.Schema(
  { status: String, at: { type: Date, default: Date.now }, note: String, attempt: Number },
  { _id: false },
);

const testRunSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    targetUrl: { type: String, required: true },
    adapterType: { type: String, enum: Object.values(AdapterType), required: true },
    config: { type: mongoose.Schema.Types.Mixed, default: {} },
    idempotencyKey: { type: String, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    status: { type: String, enum: Object.values(RunStatus), default: RunStatus.QUEUED, index: true },

    // --- reliability / fencing (owned by the worker) ---
    attemptToken: { type: String, default: null },
    attemptCount: { type: Number, default: 0 },
    workerId: { type: String, default: null },
    heartbeatAt: { type: Date, default: null },
    cancelRequested: { type: Boolean, default: false },

    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    error: { type: { code: String, message: String }, default: null, _id: false },

    findings: { type: [findingSchema], default: [] },
    severityCounts: { type: mongoose.Schema.Types.Mixed, default: () => countBySeverity([]) },
    logs: { type: [logSchema], default: [] },
    timeline: { type: [timelineSchema], default: [] },
  },
  { timestamps: true, minimize: false },
);

// Idempotency: one run per (project, client-generated key).
testRunSchema.index({ projectId: 1, idempotencyKey: 1 }, { unique: true });
// Stale-run sweeper query.
testRunSchema.index({ status: 1, heartbeatAt: 1 });

const iso = (d) => (d ? new Date(d).toISOString() : null);

testRunSchema.methods.toSummary = function toSummary(projectName) {
  return {
    id: String(this._id),
    projectId: String(this.projectId?._id ?? this.projectId),
    projectName: projectName ?? this.projectId?.name ?? null,
    targetUrl: this.targetUrl,
    adapterType: this.adapterType,
    status: this.status,
    attemptCount: this.attemptCount,
    cancelRequested: this.cancelRequested,
    severityCounts: this.severityCounts ?? countBySeverity(this.findings),
    createdAt: iso(this.createdAt),
    startedAt: iso(this.startedAt),
    finishedAt: iso(this.finishedAt),
    error: this.error?.code ? { code: this.error.code, message: this.error.message } : null,
  };
};

testRunSchema.methods.toDetail = function toDetail(projectName) {
  return {
    ...this.toSummary(projectName),
    config: this.config ?? {},
    idempotencyKey: this.idempotencyKey,
    heartbeatAt: iso(this.heartbeatAt),
    timeline: (this.timeline ?? []).map((t) => ({ status: t.status, at: iso(t.at), note: t.note, attempt: t.attempt })),
    logs: (this.logs ?? []).map((l) => ({ at: iso(l.at), level: l.level, message: l.message })),
    findings: (this.findings ?? []).map((f) => (f.toObject ? f.toObject() : f)),
  };
};

export const TestRun = mongoose.models.TestRun ?? mongoose.model('TestRun', testRunSchema);
