export const WORKER_CONTRACT_VERSION = '1.0.0';

export const ORCHESTRATION_QUEUE_NAME = 'assurance-orchestration-queue';

export const JOB_TYPES = {
  ORCHESTRATION_LIFECYCLE_TEST: 'ORCHESTRATION_LIFECYCLE_TEST',
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

export interface OrchestrationJobPayload {
  contractVersion: typeof WORKER_CONTRACT_VERSION;
  runId: string;
  projectId: string;
  organizationId: string;
  jobType: JobType;
  targetUrl: string;
  targetBranch?: string;
  targetCommitSha?: string;
  enqueuedAt: string;
  attemptCount: number;
}

export interface WorkerHeartbeatPayload {
  runId: string;
  workerId: string;
  timestamp: string;
  progress: number;
  currentStep: string;
}

export interface WorkerCancellationSignal {
  runId: string;
  requestedAt: string;
  reason: string;
}
