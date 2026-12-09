import type { Octokit } from '@octokit/rest';
import type { AuditLoggerService } from './audit/AuditLoggerService.js';
import type { GitDataBranchService } from './engine/GitDataBranchService.js';
import { BranchModuleError } from './errors/BranchErrors.js';
import type { DryRunPlan, ExecutionResult } from './types/BranchTypes.js';

export interface Confirmation {
  expectedBaseSha: string;
  actorId?: string | undefined;
}

/**
 * Runs a confirmed action and records it. A change that already happened on GitHub is never reported as failed
 * because the audit database failed afterwards: the result says "audited: false" instead.
 */
export class BranchWorkflow {
  constructor(
    private readonly engine: GitDataBranchService,
    private readonly audit: AuditLoggerService,
  ) {}

  public async execute(octokit: Octokit, plan: DryRunPlan, confirmation: Confirmation): Promise<ExecutionResult & { audited: boolean }> {
    const record = {
      actorId: confirmation.actorId,
      owner: plan.owner,
      repo: plan.repo,
      baseBranch: plan.baseBranch,
    };
    let result: ExecutionResult;
    try {
      result = await this.engine.executePlan(octokit, plan, { expectedBaseSha: confirmation.expectedBaseSha });
    } catch (err) {
      const error = err instanceof BranchModuleError ? err.code : 'INTERNAL_ERROR';
      await this.tryRecord(() =>
        this.audit.logExecution({ ...record, branchName: plan.proposedBranchName, status: 'failed', summary: { ...plan.summary, error } }),
      );
      throw err;
    }
    const audited = await this.tryRecord(() =>
      this.audit.logExecution({
        ...record,
        branchName: result.branchName,
        status: 'executed',
        prNumber: result.prNumber,
        prUrl: result.prUrl,
        summary: { ...plan.summary, commitSha: result.commitSha },
      }),
    );
    return { ...result, audited };
  }

  public async rollback(octokit: Octokit, owner: string, repo: string, branchName: string): Promise<{ audited: boolean }> {
    await this.engine.rollbackBranch(octokit, owner, repo, branchName);
    return { audited: await this.tryRecord(() => this.audit.logRollback(owner, repo, branchName)) };
  }

  private async tryRecord(write: () => Promise<unknown>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch {
      console.error('[audit] could not write the audit record');
      return false;
    }
  }
}
