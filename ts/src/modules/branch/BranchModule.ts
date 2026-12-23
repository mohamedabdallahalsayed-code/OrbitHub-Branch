import 'dotenv/config';
import { AuditLoggerService } from './audit/AuditLoggerService.js';
import { BranchWorkflow } from './BranchWorkflow.js';
import { GitHubAppAuthService } from './auth/GitHubAppAuthService.js';
import { TypeScriptCoreClient, type ICore } from './core/CoreClient.js';
import { GitDataBranchService } from './engine/GitDataBranchService.js';
import { BranchSafetyGuard } from './guards/BranchSafetyGuard.js';
import { PlanService } from './planner/PlanService.js';

/** Creates every object once and passes each one what it needs through its constructor. */
export class BranchModule {
  private static instance: Promise<BranchModule> | undefined;

  private constructor(
    public readonly guard: BranchSafetyGuard,
    public readonly auth: GitHubAppAuthService,
    public readonly plans: PlanService,
    public readonly workflow: BranchWorkflow,
    public readonly audit: AuditLoggerService,
  ) {}

  public static create(core: ICore = new TypeScriptCoreClient()): Promise<BranchModule> {
    // A failed start (missing key, database down) is retried by the next request instead of being cached.
    BranchModule.instance ??= BranchModule.build(core).catch((err: unknown) => {
      BranchModule.instance = undefined;
      throw err;
    });
    return BranchModule.instance;
  }

  private static async build(core: ICore): Promise<BranchModule> {
    const guard = new BranchSafetyGuard();
    const audit = await AuditLoggerService.create();
    const workflow = new BranchWorkflow(new GitDataBranchService(guard), audit);
    return new BranchModule(guard, new GitHubAppAuthService(), new PlanService(core), workflow, audit);
  }
}
