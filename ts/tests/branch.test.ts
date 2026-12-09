import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import type { Octokit } from '@octokit/rest';
import { AuditLoggerService, InMemoryAuditRepository } from '../src/modules/branch/audit/AuditLoggerService.js';
import { GitHubAppAuthService } from '../src/modules/branch/auth/GitHubAppAuthService.js';
import { BranchWorkflow } from '../src/modules/branch/BranchWorkflow.js';
import { CoreProcessClient, type ICore } from '../src/modules/branch/core/CoreClient.js';
import type { AnalyzeResponse, Plan } from '../src/modules/branch/core/contract.js';
import { GitDataBranchService } from '../src/modules/branch/engine/GitDataBranchService.js';
import { WriteThrottler } from '../src/modules/branch/engine/WriteThrottler.js';
import {
  AuditUnavailableError,
  BranchValidationError,
  ConfigurationError,
  CoreRejectedError,
  ForceUpdateError,
  GitHubApiExecutionError,
  PlanNotExecutableError,
  ProtectedBranchError,
  ProtectedPathError,
  RollbackNotPossibleError,
  StaleBaseError,
  UnsafeCodeMoveError,
  UnsafeDeleteError,
} from '../src/modules/branch/errors/BranchErrors.js';
import { BranchSafetyGuard } from '../src/modules/branch/guards/BranchSafetyGuard.js';
import { PlanService } from '../src/modules/branch/planner/PlanService.js';
import { postHandler } from '../src/modules/branch/http.js';
import { createLocalServer } from '../src/server.js';
import type { BranchOperation } from '../src/modules/branch/types/BranchTypes.js';

const guard = new BranchSafetyGuard();
const fastThrottle = () => new WriteThrottler({ minIntervalMs: 0, sleep: async () => undefined });

const move = (from: string, to: string, mode = '100644'): BranchOperation => ({ key: `move:${to}`, type: 'move', path: to, oldPath: from, sha: `sha-${from}`, mode, reason: 'r' });
const create = (path: string, content = 'x', mode = '100644'): BranchOperation => ({ key: `create:${path}`, type: 'create', path, content, mode, reason: 'r' });
const update = (path: string, mode = '100644'): BranchOperation => ({ key: `update:${path}`, type: 'update', path, mode, before: 'a', content: 'b', reason: 'r' });
const remove = (path: string, sensitive = false): BranchOperation => ({ key: `delete:${path}`, type: 'delete', path, sha: `sha-${path}`, sensitive, reason: 'r' });

const emptySummary = { createdCount: 0, movedCount: 0, updatedCount: 0, deletedCount: 0, gitignoreEntriesCount: 0, keptInPlaceCount: 0, suggestionCount: 0 };
const makePlan = (operations: BranchOperation[], extra: Partial<Plan> = {}): Plan => ({
  owner: 'o',
  repo: 'r',
  baseBranch: 'main',
  baseSha: 'base123',
  proposedBranchName: 'orbithub/cleanup-20261124-k3x9a2',
  executable: true,
  blockers: [],
  detectedStack: [],
  operations,
  suggestions: [],
  gitignorePatterns: [],
  warnings: [],
  summary: { ...emptySummary, movedCount: 1, createdCount: 1 },
  ...extra,
});
const plan = makePlan([create('README.md', '# hi'), move('logo.png', 'assets/logo.png')]);

function mockOctokit() {
  const calls: string[] = [];
  const git = {
    getRef: vi.fn(async () => (calls.push('getRef'), { data: { object: { sha: 'base123' } } })),
    createBlob: vi.fn(async () => (calls.push('createBlob'), { data: { sha: 'blob1' } })),
    createTree: vi.fn(async () => (calls.push('createTree'), { data: { sha: 'tree1' } })),
    createCommit: vi.fn(async () => (calls.push('createCommit'), { data: { sha: 'commit1' } })),
    createRef: vi.fn(async () => (calls.push('createRef'), { data: {} })),
    deleteRef: vi.fn(async () => (calls.push('deleteRef'), { data: {} })),
    getCommit: vi.fn(async () => ({ data: { message: 'chore\n\nOrbitHub-Tree: tree1', tree: { sha: 'tree1' }, parents: [{ sha: 'base123' }] } })),
  };
  const pulls = {
    create: vi.fn(async () => (calls.push('createPull'), { data: { number: 7, html_url: 'https://github.com/o/r/pull/7' } })),
    list: vi.fn(async () => ({ data: [] as Array<{ merged_at: string | null }> })),
  };
  return { octokit: { rest: { git, pulls } } as unknown as Octokit, git, pulls, calls };
}

// ============================================================ BranchSafetyGuard

describe('BranchSafetyGuard', () => {
  it.each(['main', 'master', 'refs/heads/main', 'refs/heads/master', 'MAIN', ' Master '])('blocks %s', (name) => {
    expect(() => guard.assertSafeTargetBranch(name)).toThrow(ProtectedBranchError);
  });

  it.each(['develop', 'feature/x', 'orbithub', 'orbithub/', 'orbithub/../main', 'orbithub//x', 'refs/tags/orbithub/x'])('only orbithub/* is allowed: rejects %s', (name) => {
    expect(() => guard.assertSafeTargetBranch(name)).toThrow(ProtectedBranchError);
  });

  it('accepts orbithub branches', () => {
    expect(() => guard.assertSafeTargetBranch('orbithub/cleanup-20261124-ab12cd34ef')).not.toThrow();
    expect(() => guard.assertSafeTargetBranch('refs/heads/orbithub/x')).not.toThrow();
  });

  it('rejects force updates', () => {
    expect(() => guard.assertNoForce(true)).toThrow(ForceUpdateError);
    expect(() => guard.assertNoForce(false)).not.toThrow();
  });

  it.each([create('.github/workflows/x.yml'), update('.GitHub/CODEOWNERS'), remove('.github/x.log'), move('a.png', '.github/a.png'), move('.github/a.png', 'assets/a.png'), create('./.github/x')])(
    'nothing inside .github/ can be touched: %o',
    (op) => {
      expect(() => guard.assertSafeOperations([op])).toThrow(ProtectedPathError);
    },
  );

  it('code is never moved, and only junk or committed .env can be deleted', () => {
    for (const f of ['index.ts', 'a.js', 'x.py', 'm.cpp', 'p.html']) {
      expect(() => guard.assertSafeOperations([move(f, `src/${f}`)])).toThrow(UnsafeCodeMoveError);
    }
    expect(() => guard.assertSafeOperations([remove('src/index.ts')])).toThrow(UnsafeDeleteError);
    expect(() => guard.assertSafeOperations([remove('README.md')])).toThrow(UnsafeDeleteError);
    expect(() => guard.assertSafeOperations([remove('server.pem', true)])).toThrow(UnsafeDeleteError);
    expect(() => guard.assertSafeOperations([remove('a/node_modules/x.js'), remove('.env', true), move('a.png', 'assets/a.png')])).not.toThrow();
  });

  it('secrets are never written; duplicates and unsafe paths are rejected', () => {
    expect(() => guard.assertSafeOperations([create('.env', 'S=1')])).toThrow(ProtectedPathError);
    expect(() => guard.assertSafeOperations([create('A.md'), create('a.md')])).toThrow(BranchValidationError);
    for (const bad of ['../x', '/abs', 'a/../b', 'a\\b', 'a//b']) {
      expect(() => guard.assertSafeOperations([create(bad)])).toThrow(BranchValidationError);
    }
  });

  it('request schemas reject path traversal and require expectedBaseSha', () => {
    const s = BranchSafetyGuard.schemas;
    expect(() => guard.validate(s.repoRef, { owner: '..', repo: 'r' })).toThrow(BranchValidationError);
    expect(() => guard.validate(s.repoRef, { owner: 'o', repo: 'r', baseBranch: 'main/../../x' })).toThrow(BranchValidationError);
    expect(() => guard.validate(s.execute, { owner: 'o', repo: 'r' })).toThrow(BranchValidationError);
    expect(guard.validate(s.execute, { owner: 'o', repo: 'r', expectedBaseSha: 'f29978d' }).expectedBaseSha).toBe('f29978d');
    expect(() => guard.validate(s.rollback, { owner: 'o', repo: 'r', branchName: 'orbithub/cleanup-/../../main' })).toThrow(BranchValidationError);
  });
});

// ============================================================ GitDataBranchService

describe('GitDataBranchService', () => {
  const engine = () => new GitDataBranchService(guard, fastThrottle());

  it('runs the 6 steps in order; a move writes the new path and deletes the old one', async () => {
    const { octokit, git, pulls, calls } = mockOctokit();
    const result = await engine().executePlan(octokit, plan);
    expect(calls).toEqual(['getRef', 'createBlob', 'createTree', 'createCommit', 'createRef', 'createPull']);
    const tree = (git.createTree.mock.calls[0] as unknown as [{ base_tree: string; tree: unknown[] }])[0];
    expect(tree.base_tree).toBe('base123');
    expect(tree.tree).toEqual([
      { path: 'README.md', mode: '100644', type: 'blob', sha: 'blob1' },
      { path: 'assets/logo.png', mode: '100644', type: 'blob', sha: 'sha-logo.png' },
      { path: 'logo.png', mode: '100644', type: 'blob', sha: null },
    ]);
    expect(git.createRef).toHaveBeenCalledWith(expect.objectContaining({ ref: 'refs/heads/orbithub/cleanup-20261124-k3x9a2', sha: 'commit1' }));
    expect(pulls.create).toHaveBeenCalledWith(expect.objectContaining({ head: 'orbithub/cleanup-20261124-k3x9a2', base: 'main' }));
    expect(result).toMatchObject({ success: true, prNumber: 7, prUrl: 'https://github.com/o/r/pull/7' });
  });

  it('deletes are tree entries with sha null; moves and creates keep their mode', async () => {
    const { octokit, git } = mockOctokit();
    await engine().executePlan(octokit, makePlan([move('run.png', 'assets/run.png', '120000'), remove('debug.log'), create('setup.sh', '#!/bin/sh', '100755')]));
    const tree = (git.createTree.mock.calls[0] as unknown as [{ tree: unknown[] }])[0].tree;
    expect(tree).toEqual([
      { path: 'assets/run.png', mode: '120000', type: 'blob', sha: 'sha-run.png' },
      { path: 'run.png', mode: '120000', type: 'blob', sha: null },
      { path: 'debug.log', mode: '100644', type: 'blob', sha: null },
      { path: 'setup.sh', mode: '100755', type: 'blob', sha: 'blob1' },
    ]);
  });

  it('refuses when the base branch moved since the preview, and writes nothing', async () => {
    const { octokit, calls } = mockOctokit();
    await expect(engine().executePlan(octokit, plan, { expectedBaseSha: 'deadbee' })).rejects.toThrow(StaleBaseError);
    await expect(engine().executePlan(octokit, { ...plan, baseSha: 'old0000' })).rejects.toThrow(StaleBaseError);
    expect(calls).toEqual(['getRef', 'getRef']);
    await expect(engine().executePlan(octokit, plan, { expectedBaseSha: 'base123' })).resolves.toMatchObject({ success: true });
  });

  it('refuses plans that are not executable, forbidden branches and forbidden paths before any call', async () => {
    const { octokit, calls } = mockOctokit();
    await expect(engine().executePlan(octokit, { ...plan, executable: false, blockers: ['tree_truncated'] })).rejects.toThrow(PlanNotExecutableError);
    await expect(engine().executePlan(octokit, { ...plan, proposedBranchName: 'develop' })).rejects.toThrow(ProtectedBranchError);
    await expect(engine().executePlan(octokit, makePlan([create('.github/workflows/x.yml')]))).rejects.toThrow(ProtectedPathError);
    expect(calls).toEqual([]);
  });

  it('retries with a time suffix if the branch name already exists', async () => {
    const { octokit, git } = mockOctokit();
    git.createRef.mockRejectedValueOnce(Object.assign(new Error('Reference already exists'), { status: 422 }));
    const result = await engine().executePlan(octokit, plan);
    expect(result.branchName).toMatch(/^orbithub\/cleanup-20261124-k3x9a2-\d{6}$/);
  });

  it('rollback only deletes orbithub/cleanup-* names', async () => {
    const { octokit, git } = mockOctokit();
    for (const bad of ['main', 'feature/x', 'orbithub/cleanup-/../../main', 'orbithub/cleanup-a/b', 'orbithub/cleanup-', 'heads/main']) {
      await expect(engine().rollbackBranch(octokit, 'o', 'r', bad)).rejects.toThrow();
    }
    expect(git.deleteRef).not.toHaveBeenCalled();
    await engine().rollbackBranch(octokit, 'o', 'r', 'orbithub/cleanup-20261124-ab12cd34ef');
    expect(git.deleteRef).toHaveBeenCalledWith({ owner: 'o', repo: 'r', ref: 'heads/orbithub/cleanup-20261124-ab12cd34ef' });
  });

  it('the pull request body lists every change', async () => {
    const { octokit, pulls } = mockOctokit();
    await engine().executePlan(octokit, makePlan([remove('debug.log'), move('a.png', 'assets/a.png')]));
    const body = (pulls.create.mock.calls[0] as unknown as [{ body: string }])[0].body;
    expect(body).toContain('deleted / حذف');
    expect(body).toContain('moved / نقل');
  });
});

// ============================================================ failure and rollback safety

describe('rollback and partial failure', () => {
  const branch = 'orbithub/cleanup-20261124-ab12cd34ef';
  const engine = () => new GitDataBranchService(guard, fastThrottle());

  it('refuses to delete a branch that holds someone else\'s commit', async () => {
    for (const commit of [
      { message: 'my own work', tree: { sha: 'tree1' }, parents: [{ sha: 'a' }] },
      { message: 'amended\n\nOrbitHub-Tree: tree1', tree: { sha: 'tree2' }, parents: [{ sha: 'a' }] },
      { message: 'merge\n\nOrbitHub-Tree: tree1', tree: { sha: 'tree1' }, parents: [{ sha: 'a' }, { sha: 'b' }] },
    ]) {
      const { octokit, git } = mockOctokit();
      git.getCommit.mockResolvedValueOnce({ data: commit });
      await expect(engine().rollbackBranch(octokit, 'o', 'r', branch)).rejects.toThrow(RollbackNotPossibleError);
      expect(git.deleteRef).not.toHaveBeenCalled();
    }
  });

  it('refuses after the pull request was merged, and when the branch is gone', async () => {
    const merged = mockOctokit();
    merged.pulls.list.mockResolvedValueOnce({ data: [{ merged_at: '2026-01-01T00:00:00Z' }] });
    await expect(engine().rollbackBranch(merged.octokit, 'o', 'r', branch)).rejects.toThrow(RollbackNotPossibleError);
    expect(merged.git.deleteRef).not.toHaveBeenCalled();

    const gone = mockOctokit();
    gone.git.getRef.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { status: 404 }));
    await expect(engine().rollbackBranch(gone.octokit, 'o', 'r', branch)).rejects.toThrow(GitHubApiExecutionError);
    expect(gone.git.deleteRef).not.toHaveBeenCalled();
  });

  it('removes the new branch when the pull request cannot be opened', async () => {
    const { octokit, git, pulls } = mockOctokit();
    pulls.create.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
    await expect(engine().executePlan(octokit, plan)).rejects.toThrow(GitHubApiExecutionError);
    expect(git.deleteRef).toHaveBeenCalledWith({ owner: 'o', repo: 'r', ref: 'heads/orbithub/cleanup-20261124-k3x9a2' });
  });

  it('a commit made by executePlan is accepted by rollback', async () => {
    const { octokit, git } = mockOctokit();
    await engine().executePlan(octokit, plan);
    const sent = (git.createCommit.mock.calls[0] as unknown as [{ message: string }])[0];
    git.getCommit.mockResolvedValueOnce({ data: { message: sent.message, tree: { sha: 'tree1' }, parents: [{ sha: 'base123' }] } });
    await engine().rollbackBranch(octokit, 'o', 'r', branch);
    expect(git.deleteRef).toHaveBeenCalledOnce();
  });

  it('an updated file keeps its mode', async () => {
    const { octokit, git } = mockOctokit();
    await engine().executePlan(octokit, makePlan([update('README.md', '100755')]));
    expect((git.createTree.mock.calls[0] as unknown as [{ tree: unknown[] }])[0].tree).toEqual([{ path: 'README.md', mode: '100755', type: 'blob', sha: 'blob1' }]);
  });

  it('refuses two operations on the same source and any write into .git', () => {
    expect(() => guard.assertSafeOperations([move('a.png', 'assets/a.png'), move('a.png', 'docs/a.png')])).toThrow(BranchValidationError);
    expect(() => guard.assertSafeOperations([create('.git/config')])).toThrow(BranchValidationError);
    expect(() => guard.assertSafeOperations([remove('.env.sample', true)])).toThrow(UnsafeDeleteError);
  });
});

// ============================================================ BranchWorkflow

describe('BranchWorkflow', () => {
  const workflow = (audit: AuditLoggerService) => new BranchWorkflow(new GitDataBranchService(guard, fastThrottle()), audit);

  it('records success and failure', async () => {
    const audit = new AuditLoggerService(new InMemoryAuditRepository());
    const ok = await workflow(audit).execute(mockOctokit().octokit, plan, { expectedBaseSha: 'base123', actorId: 'u1' });
    expect(ok.audited).toBe(true);
    await expect(workflow(audit).execute(mockOctokit().octokit, plan, { expectedBaseSha: 'deadbee' })).rejects.toThrow(StaleBaseError);
    const rows = await audit.getRecentLogs();
    expect(rows.map((r) => r.status).sort()).toEqual(['executed', 'failed']);
    expect(rows.find((r) => r.status === 'failed')?.operationsSummary).toMatchObject({ error: 'BASE_CHANGED' });
  });

  it('still reports a created pull request when the database fails afterwards', async () => {
    const broken = new InMemoryAuditRepository();
    broken.save = async () => Promise.reject(new Error('db down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await workflow(new AuditLoggerService(broken)).execute(mockOctokit().octokit, plan, { expectedBaseSha: 'base123' });
    expect(result).toMatchObject({ prNumber: 7, audited: false });
    error.mockRestore();
  });
});

// ============================================================ GitHub App authentication

describe('GitHubAppAuthService', () => {
  it('names the missing setting', () => {
    expect(() => new GitHubAppAuthService({ appId: '' })).toThrow(ConfigurationError);
    expect(() => new GitHubAppAuthService({ appId: '1', privateKeyPath: 'no-such-file.pem' })).toThrow('GITHUB_PRIVATE_KEY_PATH');
  });

  it('asks for a token limited to one repository and two permissions', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const auth = new GitHubAppAuthService({ appId: '1', privateKey });
    const request = vi.fn(async (route: string, _parameters: unknown) => ({ data: route.startsWith('GET') ? { id: 42 } : { token: 't' } }));
    (auth as unknown as { app: { octokit: { request: unknown } } }).app.octokit.request = request;
    await auth.getInstallationOctokit('o', 'r');
    expect(request.mock.calls[1]?.[1]).toEqual({ installation_id: 42, repositories: ['r'], permissions: { contents: 'write', pull_requests: 'write' } });
  });
});

// ============================================================ WriteThrottler

describe('WriteThrottler', () => {
  it('spaces writes and honors Retry-After, then gives up', async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const t = new WriteThrottler({ minIntervalMs: 100, maxRetries: 2, now: () => clock, sleep: async (ms) => void (sleeps.push(ms), (clock += ms)) });
    await t.run(async () => 1);
    await t.run(async () => 2);
    expect(sleeps).toEqual([100]);

    sleeps.length = 0;
    let n = 0;
    const limited = Object.assign(new Error('secondary rate limit'), { status: 403, response: { headers: { 'retry-after': '3' } } });
    await expect(t.run(async () => (++n < 3 ? Promise.reject(limited) : 'ok'))).resolves.toBe('ok');
    expect(sleeps.filter((s) => s === 3000)).toHaveLength(2);

    n = 0;
    await expect(t.run(async () => (n++, Promise.reject(limited)))).rejects.toBe(limited);
    expect(n).toBe(3);
    n = 0;
    const notFound = Object.assign(new Error('Not Found'), { status: 404 });
    await expect(t.run(async () => (n++, Promise.reject(notFound)))).rejects.toBe(notFound);
    expect(n).toBe(1);
  });
});

// ============================================================ PlanService (fake core)

describe('PlanService', () => {
  const tree = [
    { path: 'logo.png', mode: '100644', type: 'blob', sha: 'sha-logo.png', size: 10 },
    { path: 'README.md', mode: '100644', type: 'blob', sha: 'sha-README.md', size: 10 },
    { path: '.env', mode: '100644', type: 'blob', sha: 'sha-.env', size: 5 },
  ];
  const makeOctokit = (truncated = false) =>
    ({
      rest: {
        repos: { get: vi.fn(async () => ({ data: { default_branch: 'main' } })) },
        git: {
          getRef: vi.fn(async () => ({ data: { object: { sha: 'f29978d0c1e2' } } })),
          getTree: vi.fn(async () => ({ data: { tree, truncated } })),
          getBlob: vi.fn(async () => ({ data: { content: Buffer.from('![l](logo.png)').toString('base64') } })),
        },
      },
    }) as unknown as Octokit;
  const okAnswer = (p: Plan): AnalyzeResponse => ({ contractVersion: 1, status: 'ok', plan: p });

  it('sends the repository to the core, fetches the files it asks for, and returns its plan', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const core: ICore = {
      analyze: async (request) => {
        requests.push(request as Record<string, unknown>);
        return requests.length === 1 ? { contractVersion: 1, status: 'needs_files', paths: ['README.md'] } : okAnswer(plan);
      },
    };
    const octokit = makeOctokit();
    const result = await new PlanService(core, () => 'k3x9a2b7', () => 1795528800).createPlan(octokit, { owner: 'o', repo: 'r' });
    expect(result).toEqual(plan);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ action: 'plan', owner: 'o', repo: 'r', baseBranch: 'main', baseSha: 'f29978d0c1e2', uniqueId: 'k3x9a2b7', now: 1795528800, truncated: false, files: {} });
    expect(requests[1]).toMatchObject({ files: { 'README.md': '![l](logo.png)' } });
    expect((octokit.rest.git.getBlob as unknown as { mock: { calls: unknown[][] } }).mock.calls).toHaveLength(1);
  });

  it('passes truncated and exclude to the core', async () => {
    const analyze = vi.fn(async (_request: unknown) => okAnswer(plan));
    await new PlanService({ analyze }).createPlan(makeOctokit(true), { owner: 'o', repo: 'r', exclude: ['move:docs/a.pdf'] });
    expect(analyze.mock.calls[0]?.[0]).toMatchObject({ truncated: true, options: { exclude: ['move:docs/a.pdf'] } });
  });

  it('turns a core error into a typed error with the same code and status', async () => {
    const core: ICore = { analyze: async () => ({ contractVersion: 1, status: 'error', error: { code: 'PROTECTED_PATH', message: 'no', httpStatus: 403 } }) };
    await expect(new PlanService(core).createPlan(makeOctokit(), { owner: 'o', repo: 'r' })).rejects.toMatchObject({ code: 'PROTECTED_PATH', statusCode: 403 });
    await expect(new PlanService(core).createPlan(makeOctokit(), { owner: 'o', repo: 'r' })).rejects.toBeInstanceOf(CoreRejectedError);
  });

  it('never sends secret files even if the core asks for them', async () => {
    const core: ICore = { analyze: async () => ({ contractVersion: 1, status: 'needs_files', paths: ['.env'] }) };
    const octokit = makeOctokit();
    await expect(new PlanService(core).createPlan(octokit, { owner: 'o', repo: 'r' })).rejects.toThrow(BranchValidationError);
    expect((octokit.rest.git.getBlob as unknown as { mock: { calls: unknown[][] } }).mock.calls).toHaveLength(0);
  });
});

// ============================================================ the real C++ core

const coreExe = new CoreProcessClient();
const binary = process.platform === 'win32' ? 'branch.exe' : 'branch';
const coreBuilt = existsSync(new URL(`../../cpp/bin/${binary}`, import.meta.url));

describe.skipIf(!coreBuilt)('real C++ core (cpp/bin)', () => {
  const request = {
    action: 'plan',
    owner: 'o',
    repo: 'r',
    baseBranch: 'main',
    baseSha: 'f29978d0c1e2',
    uniqueId: 'k3x9a2b7',
    now: 1795528800,
    tree: [
      { path: 'logo.png', type: 'blob', sha: 'a1', mode: '100644', size: 10 },
      { path: '.env', type: 'blob', sha: 'a2', mode: '100644', size: 10 },
      { path: 'index.ts', type: 'blob', sha: 'a3', mode: '100644', size: 10 },
      { path: '.github/workflows/ci.yml', type: 'blob', sha: 'a4', mode: '100644', size: 10 },
    ],
  };

  it('answers with a plan that matches the contract, and the guard accepts it', async () => {
    const answer = await coreExe.analyze(request);
    expect(answer.status).toBe('ok');
    if (answer.status !== 'ok' || !answer.plan) throw new Error('no plan');
    const keys = answer.plan.operations.map((o) => o.key);
    expect(keys).toContain('move:assets/logo.png');
    expect(keys).toContain('delete:.env');
    expect(keys.some((k) => k.includes('.github'))).toBe(false);
    expect(answer.plan.proposedBranchName).toBe('orbithub/cleanup-20261124-k3x9a2b7');
    expect(() => guard.assertSafeOperations(answer.plan?.operations ?? [])).not.toThrow();
  });

  it('asks for files and reports errors as data', async () => {
    const needs = await coreExe.analyze({ ...request, tree: [...request.tree, { path: 'README.md', type: 'blob', sha: 'a5', mode: '100644', size: 10 }] });
    expect(needs).toMatchObject({ status: 'needs_files', paths: ['README.md'] });
    const bad = await coreExe.analyze({ ...request, owner: '..' });
    expect(bad).toMatchObject({ status: 'error', error: { code: 'VALIDATION_ERROR' } });
  });

  it('rewrites links and both guards agree on hostile operations', async () => {
    const tree = [...request.tree, { path: 'README.md', type: 'blob', sha: 'a5', mode: '100644', size: 10 }];
    const answer = await coreExe.analyze({ ...request, tree, files: { 'README.md': '![l](logo.png)' } });
    if (answer.status !== 'ok' || !answer.plan) throw new Error('no plan');
    expect(answer.plan.operations.find((o) => o.key === 'update:README.md')).toMatchObject({ content: '![l](assets/logo.png)', mode: '100644' });

    for (const op of [create('.git/config'), create('../x'), create('.env', 'S=1'), remove('README.md'), move('a.ts', 'src/a.ts'), create('.GITHUB/x')]) {
      expect(() => guard.assertSafeOperations([op])).toThrow();
      expect(await coreExe.analyze({ action: 'guard', targetBranch: 'orbithub/x', operations: [op] })).toMatchObject({ status: 'error' });
    }
  });

  it('the core guard action refuses main and .github', async () => {
    expect(await coreExe.analyze({ action: 'guard', targetBranch: 'main', operations: [] })).toMatchObject({ status: 'error', error: { code: 'PROTECTED_BRANCH' } });
    expect(await coreExe.analyze({ action: 'guard', targetBranch: 'orbithub/x', operations: [{ type: 'create', path: '.github/a.yml', content: 'x' }] })).toMatchObject({ error: { code: 'PROTECTED_PATH' } });
  });
});

// ============================================================ audit log

describe('AuditLoggerService', () => {
  it('records executions, marks rollbacks and lists recent rows', async () => {
    const svc = new AuditLoggerService(new InMemoryAuditRepository());
    await svc.logExecution({ owner: 'o', repo: 'r', baseBranch: 'main', branchName: 'orbithub/x', status: 'executed', prNumber: 1, prUrl: 'u', summary: { movedCount: 1 } });
    expect(await svc.logRollback('o', 'r', 'orbithub/x')).toBe(true);
    const rows = await svc.getRecentLogs(5);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('rolled_back');
  });

  it('refuses to start without a database when one is required', async () => {
    await expect(AuditLoggerService.create({ required: true })).rejects.toThrow(AuditUnavailableError);
    await expect(AuditLoggerService.create({ databaseUrl: 'postgresql://x:y@127.0.0.1:1/none', required: true })).rejects.toThrow(AuditUnavailableError);
  });

  it('falls back to memory when no database is configured', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await AuditLoggerService.create({})).storageKind).toBe('memory');
    warn.mockRestore();
  });
});

// ============================================================ local API server

describe('local API server', () => {
  it('serves JSON posts on the loopback host only', async () => {
    const server = createLocalServer({ '/echo': postHandler(async (body) => body) });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const call = (path: string, headers: Record<string, string>, body = '{"a":1}') =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
        });
        req.on('error', reject);
        req.end(body);
      });
    const json = { 'content-type': 'application/json' };

    expect(await call('/echo', json)).toEqual({ status: 200, body: '{"a":1}' });
    expect((await call('/echo', json, '{')).status).toBe(400);
    expect((await call('/echo', { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await call('/echo', { ...json, host: 'evil.example' })).status).toBe(403);
    expect((await call('/nope', json)).status).toBe(404);
    expect((await call('/echo', json, 'x'.repeat(70_000))).status).toBe(413);
    server.close();
  });
});
