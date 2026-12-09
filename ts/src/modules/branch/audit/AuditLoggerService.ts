import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { branchAuditLogs } from '../../../db/schema/auditLogs.js';
import { AuditUnavailableError } from '../errors/BranchErrors.js';
import type { AuditRecord, IAuditRepository, NewAuditRecord } from '../types/BranchTypes.js';

/** Lost when the process ends. For local runs and tests only. */
export class InMemoryAuditRepository implements IAuditRepository {
  public readonly kind = 'memory';
  private readonly rows: AuditRecord[] = [];

  public async save(record: NewAuditRecord): Promise<AuditRecord> {
    const row: AuditRecord = { ...record, id: randomUUID(), createdAt: new Date() };
    this.rows.push(row);
    return row;
  }

  public async markRolledBack(owner: string, repo: string, branchName: string): Promise<boolean> {
    let changed = false;
    for (const r of this.rows) {
      if (r.repoOwner === owner && r.repoName === repo && r.branchName === branchName && r.status === 'executed') {
        r.status = 'rolled_back';
        changed = true;
      }
    }
    return changed;
  }

  public async recent(limit: number): Promise<AuditRecord[]> {
    return [...this.rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
  }
}

export class PostgresAuditRepository implements IAuditRepository {
  public readonly kind = 'postgres';

  constructor(
    private readonly db: NodePgDatabase,
    private readonly pool: pg.Pool,
  ) {}

  /** Connects and ensures the table exists. Throws if unreachable. */
  public static async connect(connectionString: string): Promise<PostgresAuditRepository> {
    const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 2000, max: 2 });
    // An idle connection that drops must not crash the process.
    pool.on('error', () => console.warn('[audit] a database connection was lost'));
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS branch_audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_id text,
        repo_owner text NOT NULL,
        repo_name text NOT NULL,
        base_branch text NOT NULL,
        branch_name text NOT NULL,
        pr_number integer,
        pr_url text,
        operations_summary jsonb NOT NULL,
        status text NOT NULL,
        created_at timestamp NOT NULL DEFAULT now()
      )`);
    } catch (err) {
      await pool.end().catch(() => undefined);
      throw err;
    }
    return new PostgresAuditRepository(drizzle(pool), pool);
  }

  public async save(record: NewAuditRecord): Promise<AuditRecord> {
    const [row] = await this.db.insert(branchAuditLogs).values(record).returning();
    return row as AuditRecord;
  }

  public async markRolledBack(owner: string, repo: string, branchName: string): Promise<boolean> {
    const res = await this.db
      .update(branchAuditLogs)
      .set({ status: 'rolled_back' })
      .where(
        and(
          eq(branchAuditLogs.repoOwner, owner),
          eq(branchAuditLogs.repoName, repo),
          eq(branchAuditLogs.branchName, branchName),
          eq(branchAuditLogs.status, 'executed'),
        ),
      )
      .returning({ id: branchAuditLogs.id });
    return res.length > 0;
  }

  public async recent(limit: number): Promise<AuditRecord[]> {
    const rows = await this.db.select().from(branchAuditLogs).orderBy(desc(branchAuditLogs.createdAt)).limit(limit);
    return rows as AuditRecord[];
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}

export interface AuditSettings {
  databaseUrl?: string | undefined;
  /** Refuse to run without PostgreSQL. */
  required?: boolean;
}

export class AuditLoggerService {
  constructor(private readonly repository: IAuditRepository) {}

  public static async create(
    settings: AuditSettings = {
      databaseUrl: process.env.DATABASE_URL,
      required: process.env.AUDIT_REQUIRED === 'true' || process.env.NODE_ENV === 'production',
    },
  ): Promise<AuditLoggerService> {
    const { databaseUrl, required = false } = settings;
    if (databaseUrl) {
      try {
        return new AuditLoggerService(await PostgresAuditRepository.connect(databaseUrl));
      } catch {
        if (required) throw new AuditUnavailableError('cannot connect to PostgreSQL.');
        console.warn('[audit] PostgreSQL unreachable: records are kept in memory and will be lost on exit.');
      }
    } else {
      if (required) throw new AuditUnavailableError('DATABASE_URL is not set.');
      console.warn('[audit] DATABASE_URL not set: records are kept in memory and will be lost on exit.');
    }
    return new AuditLoggerService(new InMemoryAuditRepository());
  }

  public get storageKind(): string {
    return this.repository.kind;
  }

  public logExecution(input: {
    actorId?: string | undefined;
    owner: string;
    repo: string;
    baseBranch: string;
    branchName: string;
    status: 'executed' | 'failed';
    prNumber?: number;
    prUrl?: string;
    summary: Record<string, unknown>;
  }): Promise<AuditRecord> {
    return this.repository.save({
      actorId: input.actorId ?? null,
      repoOwner: input.owner,
      repoName: input.repo,
      baseBranch: input.baseBranch,
      branchName: input.branchName,
      prNumber: input.prNumber ?? null,
      prUrl: input.prUrl ?? null,
      operationsSummary: input.summary,
      status: input.status,
    });
  }

  public getRecentLogs(limit = 20): Promise<AuditRecord[]> {
    const safe = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 20;
    return this.repository.recent(safe);
  }

  public logRollback(owner: string, repo: string, branchName: string): Promise<boolean> {
    return this.repository.markRolledBack(owner, repo, branchName);
  }
}
