import mongoose from 'mongoose';

const targetSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, trim: true },
    label: { type: String, default: '', trim: true },
    // IPs the hostname resolved to when the target was authorized (audit trail only;
    // the guard re-resolves at execution time to defeat DNS rebinding).
    resolvedAddresses: { type: [String], default: [] },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

const projectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: '', maxlength: 2000 },
    targets: { type: [targetSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

projectSchema.methods.toPublic = function toPublic() {
  return {
    id: String(this._id),
    name: this.name,
    description: this.description,
    targets: this.targets.map((t) => ({
      id: String(t._id),
      url: t.url,
      label: t.label,
      createdAt: t.createdAt?.toISOString?.() ?? null,
    })),
    createdAt: this.createdAt?.toISOString?.() ?? null,
  };
};

export const Project = mongoose.models.Project ?? mongoose.model('Project', projectSchema);
