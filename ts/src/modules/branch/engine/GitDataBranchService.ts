import type { Octokit } from '@octokit/rest';
import type { BranchSafetyGuard } from '../guards/BranchSafetyGuard.js';
import type { BranchOperation, DryRunPlan, ExecutionResult } from '../types/BranchTypes.js';
import {
  BranchModuleError,
  BranchValidationError,
  GitHubApiExecutionError,
  PlanNotExecutableError,
  RollbackNotPossibleError,
  StaleBaseError,
} from '../errors/BranchErrors.js';
import { PathRules } from '../guards/PathRules.js';
import { WriteThrottler } from './WriteThrottler.js';

type FileMode = '100644' | '100755' | '120000';

interface TreeEntry {
  path: string;
  mode: FileMode;
  type: 'blob';
  sha: string | null;
}

const asMode = (mode: string): FileMode => (mode === '100755' || mode === '120000' ? mode : '100644');

export interface ExecuteOptions {
  /** baseSha the user saw in the preview. Execution is refused if the base branch moved since. */
  expectedBaseSha?: string;
}

/** Written into the commit message so a rollback can tell whether the branch still holds only our commit. */
const TREE_MARKER = 'OrbitHub-Tree: ';

/** Git Data API pipeline without a clone: ref, blobs, tree, one commit, new branch, pull request. */
export class GitDataBranchService {
  constructor(
    private readonly guard: BranchSafetyGuard,
    private readonly throttler: WriteThrottler = new WriteThrottler(),
  ) {}

  public async executePlan(octokit: Octokit, plan: DryRunPlan, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    if (!plan.executable) throw new PlanNotExecutableError(plan.blockers);
    this.guard.assertSafeTargetBranch(plan.proposedBranchName);
    this.guard.assertSafeOperations(plan.operations);
    if (!PathRules.isSafeRefName(plan.baseBranch)) throw new BranchValidationError(['baseBranch is invalid']);

    const { owner, repo } = plan;
    const writes = plan.operations;
    if (writes.length === 0) throw new PlanNotExecutableError(['no_changes']);

    // Step 1: base commit SHA (and proof that nothing moved since the preview)
    const baseSha = await this.step('getRef', async () => {
      const { data } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${plan.baseBranch}` });
      return data.object.sha;
    });
    const expected = options.expectedBaseSha;
    const matchesExpected =
      expected === undefined || baseSha === expected || (expected.length >= 7 && baseSha.startsWith(expected));
    if (baseSha !== plan.baseSha || !matchesExpected) throw new StaleBaseError();

    // Step 2: blobs for create/update
    const blobShas = new Map<BranchOperation, string>();
    for (const op of writes) {
      if (op.type === 'move' || op.type === 'delete') continue;
      const sha = await this.step('createBlob', async () => {
        const { data } = await this.throttler.run(() =>
          octokit.rest.git.createBlob({ owner, repo, content: op.content ?? '', encoding: 'utf-8' }),
        );
        return data.sha;
      });
      blobShas.set(op, sha);
    }

    // Step 3: tree
    const entries: TreeEntry[] = [];
    for (const op of writes) {
      if (op.type === 'move') {
        // new path keeps the blob AND its mode (symlink / executable); the old path is deleted atomically
        entries.push({ path: op.path, mode: asMode(op.mode), type: 'blob', sha: op.sha });
        entries.push({ path: op.oldPath, mode: asMode(op.mode), type: 'blob', sha: null });
      } else if (op.type === 'delete') {
        entries.push({ path: op.path, mode: '100644', type: 'blob', sha: null });
      } else {
        entries.push({ path: op.path, mode: asMode(op.mode), type: 'blob', sha: blobShas.get(op) as string });
      }
    }
    const treeSha = await this.step('createTree', async () => {
      const { data } = await this.throttler.run(() =>
        octokit.rest.git.createTree({ owner, repo, base_tree: baseSha, tree: entries }),
      );
      return data.sha;
    });

    // Step 4: commit
    const commitSha = await this.step('createCommit', async () => {
      const { data } = await this.throttler.run(() =>
        octokit.rest.git.createCommit({
          owner,
          repo,
          message: `chore(orbithub): organize repository structure\n\n${TREE_MARKER}${treeSha}`,
          tree: treeSha,
          parents: [baseSha],
        }),
      );
      return data.sha;
    });

    // Step 5: isolated branch (retry with -HHmmss if today's name is taken)
    const branchName = await this.createBranch(octokit, owner, repo, plan.proposedBranchName, commitSha);

    // Step 6: pull request. Without it the new branch is useless, so a failure removes the branch again.
    let pr: { number: number; html_url: string };
    try {
      pr = await this.step('createPull', async () => {
        const { data } = await this.throttler.run(() =>
          octokit.rest.pulls.create({
            owner,
            repo,
            title: 'OrbitHub: organize repository / تنظيم المستودع',
            head: branchName,
            base: plan.baseBranch,
            body: this.buildPrBody(plan, branchName),
          }),
        );
        return data;
      });
    } catch (err) {
      await this.throttler
        .run(() => octokit.rest.git.deleteRef({ owner, repo, ref: `heads/${branchName}` }))
        .catch(() => console.warn(`[branch] could not remove ${branchName} after the pull request failed`));
      throw err;
    }

    return {
      success: true,
      branchName,
      commitSha,
      prNumber: pr.number,
      prUrl: pr.html_url,
      operationsApplied: writes.length,
    };
  }

  /**
   * Deletes a cleanup branch, only while that loses nothing: the branch must still hold exactly the commit OrbitHub
   * made and its pull request must not be merged. GitHub has no conditional delete, so a push that lands between the
   * check and the delete cannot be detected.
   */
  public async rollbackBranch(octokit: Octokit, owner: string, repo: string, branchName: string): Promise<void> {
    this.guard.assertSafeTargetBranch(branchName);
    const short = branchName.replace(/^refs\/heads\//, '');
    if (!/^orbithub\/cleanup-[A-Za-z0-9._-]+$/.test(short) || !PathRules.isSafeRefName(short)) {
      throw new BranchValidationError(['only orbithub/cleanup-* branches can be rolled back']);
    }

    const head = await this.step('getRef', async () => (await octokit.rest.git.getRef({ owner, repo, ref: `heads/${short}` })).data.object.sha);
    const commit = await this.step('getCommit', async () => (await octokit.rest.git.getCommit({ owner, repo, commit_sha: head })).data);
    const ours = commit.parents.length === 1 && commit.message.split('\n').includes(`${TREE_MARKER}${commit.tree.sha}`);
    if (!ours) throw new RollbackNotPossibleError(`${short} has commits that OrbitHub did not create.`);

    const pulls = await this.step('listPulls', async () => (await octokit.rest.pulls.list({ owner, repo, head: `${owner}:${short}`, state: 'all' })).data);
    if (pulls.some((p) => p.merged_at)) {
      throw new RollbackNotPossibleError('the pull request is already merged; revert it on GitHub instead.');
    }

    await this.step('deleteRef', async () => {
      await this.throttler.run(() => octokit.rest.git.deleteRef({ owner, repo, ref: `heads/${short}` }));
    });
  }

  private async createBranch(
    octokit: Octokit,
    owner: string,
    repo: string,
    wanted: string,
    sha: string,
  ): Promise<string> {
    const attempt = async (name: string): Promise<void> => {
      await this.throttler.run(() => octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${name}`, sha }));
    };
    try {
      await attempt(wanted);
      return wanted;
    } catch (err) {
      if (!this.isAlreadyExists(err)) throw new GitHubApiExecutionError('createRef', err);
    }
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const suffix = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
    const retryName = `${wanted}-${suffix}`;
    this.guard.assertSafeTargetBranch(retryName);
    try {
      await attempt(retryName);
    } catch (err) {
      throw new GitHubApiExecutionError('createRef', err);
    }
    return retryName;
  }

  private isAlreadyExists(err: unknown): boolean {
    const e = err as { status?: number; message?: string };
    return e?.status === 422 && /already exists/i.test(e.message ?? '');
  }

  private async step<T>(name: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof BranchModuleError) throw err;
      throw new GitHubApiExecutionError(name, err);
    }
  }

  private buildPrBody(plan: DryRunPlan, branchName: string): string {
    const rows = plan.operations.map((o) => {
        const action =
          o.type === 'move'
            ? `moved / نقل: \`${o.oldPath}\` → \`${o.path}\``
            : `${o.type === 'create' ? 'created / إنشاء' : o.type === 'delete' ? 'deleted / حذف' : 'updated / تحديث'}: \`${o.path}\``;
        return `| ${action} | ${o.reason.replace(/\|/g, '\\|')} |`;
      });
    const s = plan.summary;
    return [
      '## OrbitHub cleanup / تنظيم OrbitHub',
      '',
      `Created ${s.createdCount} · Moved ${s.movedCount} · Updated ${s.updatedCount} · Deleted ${s.deletedCount} · Gitignore entries ${s.gitignoreEntriesCount}`,
      `إنشاء ${s.createdCount} · نقل ${s.movedCount} · تحديث ${s.updatedCount} · حذف ${s.deletedCount}`,
      '',
      '| Change / التغيير | Reason / السبب |',
      '| --- | --- |',
      ...rows,
      '',
      '### How to proceed / كيف تكمل',
      `- **Merge** this PR to accept the changes. / ادمج الطلب لقبول التغييرات.`,
      `- **Close** this PR and delete branch \`${branchName}\` to discard everything. / أغلق الطلب واحذف الفرع لتجاهل كل شيء.`,
      '',
      `\`${plan.baseBranch}\` was not modified. / لم يتم تعديل \`${plan.baseBranch}\`.`,
    ].join('\n');
  }
}
