import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AnalyzeResponse } from './contract.js';
import { CoreUnavailableError } from '../errors/BranchErrors.js';

/** The C++ core as the rest of the code sees it: JSON in, validated JSON out. */
export interface ICore {
  analyze(request: unknown): Promise<AnalyzeResponse>;
}

/** Runs cpp/bin/branch.exe for every call. Later this can be replaced by a WebAssembly client with the same interface. */
export class CoreProcessClient implements ICore {
  private readonly executable: string;

  constructor(
    executable?: string,
    private readonly timeoutMs = 30_000,
  ) {
    this.executable =
      executable ??
      process.env.BRANCH_CORE_PATH ??
      fileURLToPath(new URL('../../../../../cpp/bin/branch.exe', import.meta.url));
  }

  public analyze(request: unknown): Promise<AnalyzeResponse> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.executable, ['-', '--json'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const chunks: Buffer[] = [];
      let finished = false;
      const fail = (detail: string): void => {
        if (finished) return;
        finished = true;
        child.kill();
        reject(new CoreUnavailableError(detail));
      };
      const timer = setTimeout(() => fail('timed out'), this.timeoutMs);

      child.stdout.on('data', (c: Buffer) => chunks.push(c));
      child.on('error', () => fail('cannot start the core executable'));
      child.on('close', () => {
        clearTimeout(timer);
        if (finished) return;
        finished = true;
        try {
          resolve(AnalyzeResponse.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        } catch {
          reject(new CoreUnavailableError('the answer does not match the contract'));
        }
      });
      child.stdin.on('error', () => undefined); // the process may exit before reading everything
      child.stdin.end(JSON.stringify(request));
    });
  }
}
