import { z } from 'zod';
import type { BranchOperation } from '../types/BranchTypes.js';
import {
  BranchValidationError,
  ForceUpdateError,
  ProtectedBranchError,
  ProtectedPathError,
  UnsafeCodeMoveError,
  UnsafeDeleteError,
} from '../errors/BranchErrors.js';
import { PathRules } from './PathRules.js';

const ownerRepo = (field: string) => z.string().refine(PathRules.isValidOwnerOrRepo, `${field} is invalid`);
const branchName = (field: string) => z.string().refine(PathRules.isSafeRefName, `${field} is invalid`);

/**
 * Last check before anything is written to GitHub. It repeats the rules of the C++ core on purpose:
 * the core decides what to plan, this class refuses to execute anything unsafe even if a plan is forged.
 *
 * Rejects: main/master, any branch outside refs/heads/orbithub/*, force updates, anything inside .github/,
 * moving source code, deleting anything except junk and committed .env files, writing secret files.
 */
export class BranchSafetyGuard {
  public static readonly MAX_OPERATIONS = 6000;

  private static readonly CODE_EXTENSIONS: ReadonlySet<string> = new Set([
    'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java', 'kt', 'cpp', 'cc', 'c', 'h', 'hpp',
    'cs', 'go', 'rs', 'php', 'rb', 'swift', 'dart', 'css', 'scss', 'sass', 'less', 'html',
    'htm', 'vue', 'svelte',
  ]);

  /** Shapes of the incoming API requests. */
  public static readonly schemas = {
    repoRef: z.object({
      owner: ownerRepo('owner'),
      repo: ownerRepo('repo'),
      baseBranch: branchName('baseBranch').optional(),
    }),
    execute: z.object({
      owner: ownerRepo('owner'),
      repo: ownerRepo('repo'),
      baseBranch: branchName('baseBranch').optional(),
      /** baseSha of the plan the user confirmed. Execution is refused if the branch moved since. */
      expectedBaseSha: z.string().regex(/^[0-9a-f]{7,64}$/, 'expectedBaseSha is invalid'),
      actorId: z.string().max(200).optional(),
      exclude: z.array(z.string().max(300)).max(500).optional(),
    }),
    rollback: z.object({
      owner: ownerRepo('owner'),
      repo: ownerRepo('repo'),
      branchName: branchName('branchName'),
    }),
    logs: z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }),
  } as const;

  public validate<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
    const result = schema.safeParse(input);
    if (!result.success) {
      throw new BranchValidationError(result.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`));
    }
    return result.data;
  }

  /** main/master first, then an allow-list: only refs/heads/orbithub/<safe-name>. */
  public assertSafeTargetBranch(name: string): void {
    const normalized = name.trim().toLowerCase();
    for (const protectedName of ['main', 'master', 'refs/heads/main', 'refs/heads/master']) {
      if (normalized.startsWith(protectedName)) throw new ProtectedBranchError(name);
    }
    const short = name.replace(/^refs\/heads\//, '');
    if (!short.startsWith('orbithub/') || short.length <= 'orbithub/'.length || !PathRules.isSafeRefName(short)) {
      throw new ProtectedBranchError(name);
    }
  }

  public assertNoForce(force: boolean): void {
    if (force) throw new ForceUpdateError();
  }

  public assertSafeOperations(operations: readonly BranchOperation[]): void {
    if (operations.length > BranchSafetyGuard.MAX_OPERATIONS) throw new BranchValidationError(['too many operations']);
    const used = new Set<string>();

    for (const op of operations) {
      const touched = op.type === 'move' ? [op.path, op.oldPath] : [op.path];
      for (const p of touched) {
        if (PathRules.isUnderGithubDir(p)) throw new ProtectedPathError(p); // checked first, whatever the spelling
        if (!PathRules.isValidRepoPath(p)) throw new BranchValidationError([`invalid path: ${p}`]);
      }

      if (op.type === 'create' || op.type === 'update') {
        if (PathRules.isSensitivePath(op.path)) throw new ProtectedPathError(op.path); // secrets are never written
      } else if (op.type === 'move') {
        if (BranchSafetyGuard.isCodeFile(op.oldPath)) throw new UnsafeCodeMoveError(op.oldPath);
        if (PathRules.isSensitivePath(op.oldPath) || PathRules.isSensitivePath(op.path)) throw new ProtectedPathError(op.oldPath);
      } else {
        const committedEnv = op.sensitive && PathRules.envPattern(op.path) !== null;
        const junk = !op.sensitive && PathRules.junkPattern(op.path) !== null;
        if (!committedEnv && !junk) throw new UnsafeDeleteError(op.path);
      }

      for (const p of touched) {
        const key = p.toLowerCase();
        if (used.has(key)) throw new BranchValidationError([`two operations use the same path: ${p}`]);
        used.add(key);
      }
    }
  }

  public static isCodeFile(path: string): boolean {
    const name = path.split('/').pop() ?? '';
    const dot = name.lastIndexOf('.');
    return dot > 0 && BranchSafetyGuard.CODE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
  }
}
