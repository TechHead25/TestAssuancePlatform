import { Types } from 'mongoose';
import { Finding, IFinding } from '../models/finding.model.js';
import { TestRun } from '../models/test-run.model.js';
import { TEST_RUN_STATUS, NormalizedFindingInput, isTerminalRunStatus } from '@assurance/shared';
import { NotFoundError, BadRequestError, FencingError } from '../errors/app-error.js';
import { logger } from '../config/logger.js';

export class FindingService {
  /**
   * Records findings emitted by a worker.
   * Strictly enforces worker fencing:
   * 1. Run must exist and currently be in RUNNING state (terminal or cancelled runs are locked).
   * 2. WorkerId must match the currently assigned worker.
   * 3. FencingToken must match the current active lease fencing token.
   * 4. Worker lease must not have expired.
   */
  public static async recordFindings(
    runId: string,
    workerId: string,
    fencingToken: number,
    findings: NormalizedFindingInput[]
  ): Promise<IFinding[]> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new BadRequestError('Invalid test run ID.');
    }

    const run = await TestRun.findById(new Types.ObjectId(runId));
    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found.`, 'RUN_NOT_FOUND');
    }

    // Fencing Guard 1: Run state must be RUNNING
    if (isTerminalRunStatus(run.status) || run.status !== TEST_RUN_STATUS.RUNNING) {
      throw new FencingError(
        `Cannot record findings for test run '${runId}' in state '${run.status}'. Run is locked.`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    // Fencing Guard 2: Worker identity match
    if (run.workerId && run.workerId !== workerId) {
      throw new FencingError(
        `Worker '${workerId}' does not own run '${runId}' (active owner is '${run.workerId}').`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    // Fencing Guard 3: Fencing token match
    if (run.fencingToken !== fencingToken) {
      throw new FencingError(
        `Stale fencing token ${fencingToken} for run '${runId}' (current active token is ${run.fencingToken}).`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    // Fencing Guard 4: Active lease check
    if (run.leaseExpiresAt && run.leaseExpiresAt.getTime() < Date.now()) {
      throw new FencingError(
        `Worker lease for run '${runId}' has expired at ${run.leaseExpiresAt.toISOString()}.`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    if (!findings || findings.length === 0) {
      return [];
    }

    const createdFindings: IFinding[] = [];

    for (const item of findings) {
      const doc = await Finding.create({
        findingId: item.findingId,
        runId: run._id,
        jobId: item.jobId,
        projectId: run.projectId,
        organizationId: run.organizationId,
        tool: item.tool,
        category: item.category,
        severity: item.severity,
        confidence: item.confidence,
        fingerprint: item.fingerprint,
        title: item.title,
        description: item.description,
        location: item.location,
        evidence: item.evidence,
        remediation: item.remediation,
        cwe: item.taxonomies?.cwe,
        cve: item.taxonomies?.cve,
      });
      createdFindings.push(doc);
    }

    logger.info(
      { runId, workerId, fencingToken, count: createdFindings.length },
      'Successfully recorded findings under verified worker fencing token'
    );

    return createdFindings;
  }
}
