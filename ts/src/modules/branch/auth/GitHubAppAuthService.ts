import { readFileSync } from 'node:fs';
import { App } from '@octokit/app';
import { Octokit } from '@octokit/rest';
import { GitHubApiExecutionError } from '../errors/BranchErrors.js';

export interface GitHubAppAuthOptions {
  appId?: string;
  privateKey?: string;
  privateKeyPath?: string;
}

/**
 * Authenticates as the OrbitHub GitHub App and hands out short-lived,
 * installation-scoped Octokit clients. Tokens are never stored or logged.
 */
export class GitHubAppAuthService {
  private readonly appId: string;
  private readonly privateKey: string;
  private readonly app: App;

  constructor(options: GitHubAppAuthOptions = {}) {
    this.appId = options.appId ?? process.env.GITHUB_APP_ID ?? '';
    if (!this.appId) {
      throw new Error('GITHUB_APP_ID is not set');
    }
    this.privateKey = GitHubAppAuthService.loadPrivateKey(options);
    this.app = new App({
      appId: this.appId,
      privateKey: this.privateKey,
      Octokit: Octokit as never,
    });
  }

  private static loadPrivateKey(options: GitHubAppAuthOptions): string {
    if (options.privateKey) return options.privateKey.replace(/\\n/g, '\n');
    const path = options.privateKeyPath ?? process.env.GITHUB_PRIVATE_KEY_PATH;
    if (path) {
      return readFileSync(path, 'utf8');
    }
    const inline = process.env.GITHUB_PRIVATE_KEY;
    if (inline) return inline.replace(/\\n/g, '\n');
    throw new Error('Set GITHUB_PRIVATE_KEY_PATH or GITHUB_PRIVATE_KEY');
  }

  public async getInstallationOctokit(owner: string, repo: string): Promise<Octokit> {
    try {
      const { data } = await this.app.octokit.request('GET /repos/{owner}/{repo}/installation', {
        owner,
        repo,
      });
      const client = await this.app.getInstallationOctokit(data.id);
      return client as unknown as Octokit;
    } catch (err) {
      throw new GitHubApiExecutionError('getRepoInstallation', err);
    }
  }
}
