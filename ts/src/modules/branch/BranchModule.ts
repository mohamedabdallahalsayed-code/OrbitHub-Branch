import 'dotenv/config';
import { AuditLoggerService } from './audit/AuditLoggerService.js';
import { GitHubAppAuthService } from './auth/GitHubAppAuthService.js';
import { CoreProcessClient, type ICore } from './core/CoreClient.js';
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
    public readonly engine: GitDataBranchService,
    public readonly audit: AuditLoggerService,
  ) {}

  public static create(core: ICore = new CoreProcessClient()): Promise<BranchModule> {
    BranchModule.instance ??= BranchModule.build(core);
    return BranchModule.instance;
  }

  private static async build(core: ICore): Promise<BranchModule> {
    const guard = new BranchSafetyGuard();
    return new BranchModule(guard, new GitHubAppAuthService(), new PlanService(core), new GitDataBranchService(guard), await AuditLoggerService.create());
  }
}
