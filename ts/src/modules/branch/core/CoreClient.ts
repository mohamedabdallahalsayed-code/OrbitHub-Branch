import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AnalyzeResponse, Operation, type CoreRequest, type Plan } from './contract.js';
import { BranchModuleError, CoreRejectedError, CoreUnavailableError } from '../errors/BranchErrors.js';
import { analyzePlan } from '../planner/PlannerCore.js';

/** The planning interface used by PlanService. */
export interface ICore {
  analyze(request: CoreRequest | Record<string, unknown>): Promise<AnalyzeResponse>;
}

const BINARY = process.platform === 'win32' ? 'branch.exe' : 'branch';

/** C++ is kept as a small independent safety gate, called before a TypeScript plan is returned. */
export class NativeGuardClient {
  private readonly executable: string;

  constructor(executable?: string, private readonly timeoutMs = 30_000) {
    this.executable = executable ?? process.env.BRANCH_CORE_PATH ?? fileURLToPath(new URL('../../../../../cpp/bin/' + BINARY, import.meta.url));
  }

  public validate(branch: string, operations: Plan['operations'], force = false): Promise<void> {
    const lines = [branch, force ? '1' : '0', String(operations.length)];
    for (const operation of operations) {
      const oldPath = operation.type === 'move' ? operation.oldPath : '';
      const sensitive = operation.type === 'delete' && operation.sensitive ? '1' : '0';
      lines.push([operation.type, operation.path, oldPath, sensitive].join('\t'));
    }
    return this.run(`${lines.join('\n')}\n`);
  }

  private run(input: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.executable, ['--guard'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      const chunks: Buffer[] = [];
      let finished = false;
      const fail = (detail: string): void => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        child.kill();
        reject(new CoreUnavailableError(detail));
      };
      const timer = setTimeout(() => fail('timed out'), this.timeoutMs);
      child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.on('error', () => fail('cannot start the C++ safety gate'));
      child.on('close', () => {
        clearTimeout(timer);
        if (finished) return;
        finished = true;
        const answer = Buffer.concat(chunks).toString('utf8').trimEnd();
        if (answer === 'OK') { resolve(); return; }
        const [tag, code, rawStatus, ...messageParts] = answer.split('\t');
        const status = Number(rawStatus);
        if (tag === 'ERROR' && code && Number.isInteger(status) && status >= 400 && status <= 599) {
          reject(new CoreRejectedError(code, status, messageParts.join('\t')));
        } else {
          reject(new CoreUnavailableError('the safety gate returned an invalid answer'));
        }
      });
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input);
    });
  }
}

/** TypeScript builds the cleanup plan; the compact C++ guard checks its write operations independently. */
export class TypeScriptCoreClient implements ICore {
  constructor(private readonly nativeGuard = new NativeGuardClient()) {}

  public async analyze(request: CoreRequest | Record<string, unknown>): Promise<AnalyzeResponse> {
    const answer = analyzePlan(request);
    if (answer.status !== 'ok' || !answer.plan) return answer;
    try {
      await this.nativeGuard.validate(answer.plan.proposedBranchName, answer.plan.operations);
      return AnalyzeResponse.parse(answer);
    } catch (error) {
      if (error instanceof BranchModuleError) {
        return AnalyzeResponse.parse({ contractVersion: 1, status: 'error', error: { code: error.code, httpStatus: error.statusCode, message: error.message } });
      }
      return AnalyzeResponse.parse({ contractVersion: 1, status: 'error', error: { code: 'INTERNAL_ERROR', httpStatus: 500, message: 'unexpected error' } });
    }
  }
}
