export const TEST_RUN_STATUS = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;

export type TestRunStatus = (typeof TEST_RUN_STATUS)[keyof typeof TEST_RUN_STATUS];

export const VALID_RUN_TRANSITIONS: Record<TestRunStatus, readonly TestRunStatus[]> = {
  QUEUED: [TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.CANCELLED],
  RUNNING: [TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.SUCCEEDED, TEST_RUN_STATUS.FAILED, TEST_RUN_STATUS.CANCELLED],
  SUCCEEDED: [], // Terminal state - immutable
  FAILED: [],    // Terminal state - immutable
  CANCELLED: [], // Terminal state - immutable
};

export function isValidRunTransition(from: TestRunStatus, to: TestRunStatus): boolean {
  return VALID_RUN_TRANSITIONS[from].includes(to);
}

export function isTerminalRunStatus(status: TestRunStatus): boolean {
  return VALID_RUN_TRANSITIONS[status].length === 0;
}

export interface TestRunLifecycleTimestamps {
  queuedAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface TestRunDto {
  id: string;
  projectId: string;
  organizationId: string;
  triggeredByUserId: string;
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
  fencingToken?: number;
  leaseExpiresAt?: string;
  timestamps: TestRunLifecycleTimestamps;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTestRunInput {
  targetUrl: string;
  targetBranch?: string;
  targetCommitSha?: string;
  idempotencyKey?: string;
  jobType?: 'ORCHESTRATION_LIFECYCLE_TEST';
}
