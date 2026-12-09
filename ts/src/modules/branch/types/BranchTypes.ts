import type { Plan, Operation } from '../core/contract.js';

export type { Plan as DryRunPlan, Operation as BranchOperation };
export type DryRunSummary = Plan['summary'];

export interface ExecutionResult {
  success: boolean;
  branchName: string;
  commitSha: string;
  prNumber: number;
  prUrl: string;
  operationsApplied: number;
}

export type AuditStatus = 'executed' | 'rolled_back';

export interface AuditRecord {
  id: string;
  actorId: string | null;
  repoOwner: string;
  repoName: string;
  baseBranch: string;
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
  operationsSummary: DryRunSummary | Record<string, unknown>;
  status: AuditStatus;
  createdAt: Date;
}

export type NewAuditRecord = Omit<AuditRecord, 'id' | 'createdAt'>;

/** Where audit rows are stored. PostgreSQL in production, memory when no database is available. */
export interface IAuditRepository {
  readonly kind: string;
  save(record: NewAuditRecord): Promise<AuditRecord>;
  markRolledBack(owner: string, repo: string, branchName: string): Promise<boolean>;
  list(owner: string, repo: string): Promise<AuditRecord[]>;
  recent(limit: number): Promise<AuditRecord[]>;
}
