import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { branchAuditLogs } from '../../../db/schema/auditLogs.js';
import type { AuditRecord, IAuditRepository, NewAuditRecord } from '../types/BranchTypes.js';

/** Polymorphic storage base: shared template, storage-specific hooks. */
export abstract class AuditRepositoryBase implements IAuditRepository {
  public abstract readonly kind: string;
  public abstract save(record: NewAuditRecord): Promise<AuditRecord>;
  public abstract markRolledBack(owner: string, repo: string, branchName: string): Promise<boolean>;
  public abstract list(owner: string, repo: string): Promise<AuditRecord[]>;
  public abstract recent(limit: number): Promise<AuditRecord[]>;
}

export class InMemoryAuditRepository extends AuditRepositoryBase {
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

  public async list(owner: string, repo: string): Promise<AuditRecord[]> {
    return this.rows.filter((r) => r.repoOwner === owner && r.repoName === repo);
  }

  public async recent(limit: number): Promise<AuditRecord[]> {
    return [...this.rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
  }
}

export class PostgresAuditRepository extends AuditRepositoryBase {
  public readonly kind = 'postgres';

  constructor(
    private readonly db: NodePgDatabase,
    private readonly pool: pg.Pool,
  ) {
    super();
  }

  /** Connects and ensures the table exists. Throws if unreachable. */
  public static async connect(connectionString: string): Promise<PostgresAuditRepository> {
    const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 2000, max: 2 });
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
        ),
      )
      .returning({ id: branchAuditLogs.id });
    return res.length > 0;
  }

  public async list(owner: string, repo: string): Promise<AuditRecord[]> {
    const rows = await this.db
      .select()
      .from(branchAuditLogs)
      .where(and(eq(branchAuditLogs.repoOwner, owner), eq(branchAuditLogs.repoName, repo)))
      .orderBy(desc(branchAuditLogs.createdAt));
    return rows as AuditRecord[];
  }

  /** Parameterized by drizzle: limit is bound as a query parameter, never concatenated. */
  public async recent(limit: number): Promise<AuditRecord[]> {
    const rows = await this.db.select().from(branchAuditLogs).orderBy(desc(branchAuditLogs.createdAt)).limit(limit);
    return rows as AuditRecord[];
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Facade over an injected repository. */
export class AuditLoggerService {
  constructor(private readonly repository: IAuditRepository) {}

  /** Picks Postgres if reachable, else falls back to memory with a console notice. */
  public static async create(databaseUrl = process.env.DATABASE_URL): Promise<AuditLoggerService> {
    if (databaseUrl) {
      try {
        return new AuditLoggerService(await PostgresAuditRepository.connect(databaseUrl));
      } catch {
        console.warn('[audit] PostgreSQL unreachable, using in-memory audit log.');
      }
    } else {
      console.warn('[audit] DATABASE_URL not set, using in-memory audit log.');
    }
    return new AuditLoggerService(new InMemoryAuditRepository());
  }

  public get storageKind(): string {
    return this.repository.kind;
  }

  public logExecution(input: {
    actorId?: string;
    owner: string;
    repo: string;
    baseBranch: string;
    branchName: string;
    prNumber: number;
    prUrl: string;
    summary: Record<string, unknown>;
  }): Promise<AuditRecord> {
    return this.repository.save({
      actorId: input.actorId ?? null,
      repoOwner: input.owner,
      repoName: input.repo,
      baseBranch: input.baseBranch,
      branchName: input.branchName,
      prNumber: input.prNumber,
      prUrl: input.prUrl,
      operationsSummary: input.summary,
      status: 'executed',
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
