import { readFileSync } from 'node:fs';
import { App } from '@octokit/app';
import { Octokit } from '@octokit/rest';
import { ConfigurationError, GitHubApiExecutionError } from '../errors/BranchErrors.js';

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
      throw new ConfigurationError('GITHUB_APP_ID is not set');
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
      try {
        return readFileSync(path, 'utf8');
      } catch {
        throw new ConfigurationError('The file in GITHUB_PRIVATE_KEY_PATH cannot be read');
      }
    }
    const inline = process.env.GITHUB_PRIVATE_KEY;
    if (inline) return inline.replace(/\\n/g, '\n');
    throw new ConfigurationError('Set GITHUB_PRIVATE_KEY_PATH or GITHUB_PRIVATE_KEY');
  }

  /** The token is limited to this one repository and to the two permissions the module needs. */
  public async getInstallationOctokit(owner: string, repo: string): Promise<Octokit> {
    try {
      const { data: installation } = await this.app.octokit.request('GET /repos/{owner}/{repo}/installation', { owner, repo });
      const { data } = await this.app.octokit.request('POST /app/installations/{installation_id}/access_tokens', {
        installation_id: installation.id,
        repositories: [repo],
        permissions: { contents: 'write', pull_requests: 'write' },
      });
      return new Octokit({ auth: data.token });
    } catch (err) {
      throw new GitHubApiExecutionError('getInstallationToken', err);
    }
  }
}
