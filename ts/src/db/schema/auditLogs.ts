import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const branchAuditLogs = pgTable('branch_audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: text('actor_id'),
  repoOwner: text('repo_owner').notNull(),
  repoName: text('repo_name').notNull(),
  baseBranch: text('base_branch').notNull(),
  branchName: text('branch_name').notNull(),
  prNumber: integer('pr_number'),
  prUrl: text('pr_url'),
  operationsSummary: jsonb('operations_summary').notNull(),
  status: text('status', { enum: ['executed', 'failed', 'rolled_back'] }).notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});
