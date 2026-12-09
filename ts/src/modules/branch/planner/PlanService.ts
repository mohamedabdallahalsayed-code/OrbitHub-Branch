import { randomBytes } from 'node:crypto';
import type { Octokit } from '@octokit/rest';
import type { ICore } from '../core/CoreClient.js';
import type { CoreRequest, Plan } from '../core/contract.js';
import { BranchValidationError, CoreRejectedError, GitHubApiExecutionError } from '../errors/BranchErrors.js';
import { PathRules } from '../guards/PathRules.js';

export interface PlanRequest {
  owner: string;
  repo: string;
  baseBranch?: string;
  /** Operation keys the user unchecked in the preview. */
  exclude?: string[];
}

/**
 * The "Fetch" half of the workflow: reads the repository from GitHub, hands the data to the C++ core,
 * and returns the plan. It only reads from GitHub and never makes a decision itself.
 */
export class PlanService {
  constructor(
    private readonly core: ICore,
    /** The core has no clock and no randomness, so they come from here. */
    private readonly newId: () => string = () => randomBytes(5).toString('hex'),
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  public async createPlan(octokit: Octokit, request: PlanRequest): Promise<Plan> {
    const { owner, repo } = request;
    const baseBranch = request.baseBranch ?? (await this.read('getRepo', async () => (await octokit.rest.repos.get({ owner, repo })).data.default_branch));

    const baseSha = await this.read('getRef', async () => {
      const { data } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${baseBranch}` });
      return data.object.sha;
    });
    const { tree, truncated } = await this.read('getTree', async () => {
      const { data } = await octokit.rest.git.getTree({ owner, repo, tree_sha: baseSha, recursive: 'true' });
      return { tree: data.tree, truncated: Boolean(data.truncated) };
    });

    const entries = tree
      .filter((t) => t.path && t.sha && (t.type === 'blob' || t.type === 'tree' || t.type === 'commit'))
      .map((t) => ({ path: t.path as string, mode: t.mode ?? '100644', type: t.type as string, sha: t.sha as string, size: t.size ?? 0 }));
    const shaByPath = new Map(entries.map((e) => [e.path, e.sha]));

    const id = this.newId();
    const now = this.now();
    const files: Record<string, string> = {};

    // The core asks for the file contents it needs (README, html, .gitignore). Normally one round is enough.
    for (let round = 0; round < 3; round += 1) {
      const coreRequest: CoreRequest = {
        action: 'plan',
        owner,
        repo,
        baseBranch,
        baseSha,
        uniqueId: id,
        now,
        truncated,
        tree: entries,
        files,
        options: { exclude: request.exclude ?? [] },
      };
      const answer = await this.core.analyze(coreRequest);

      if (answer.status === 'error') throw new CoreRejectedError(answer.error.code, answer.error.httpStatus, answer.error.message);
      if (answer.status === 'ok' && answer.plan) return answer.plan;
      if (answer.status !== 'needs_files') break;

      for (const path of answer.paths) {
        const sha = shaByPath.get(path);
        if (!sha || PathRules.isSensitivePath(path)) throw new BranchValidationError([`the core asked for a file we will not send: ${path}`]);
        files[path] = await this.read('getBlob', async () => {
          const { data } = await octokit.rest.git.getBlob({ owner, repo, file_sha: sha });
          return Buffer.from(data.content, 'base64').toString('utf8');
        });
      }
    }
    throw new BranchValidationError(['the core could not build a plan']);
  }

  private async read<T>(step: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw new GitHubApiExecutionError(step, err);
    }
  }
}
