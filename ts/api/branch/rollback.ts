import { BranchModule } from '../../src/modules/branch/BranchModule.js';
import { BranchSafetyGuard } from '../../src/modules/branch/guards/BranchSafetyGuard.js';
import { postHandler } from '../../src/modules/branch/http.js';

export default postHandler(async (body) => {
  const mod = await BranchModule.create();
  const input = mod.guard.validate(BranchSafetyGuard.schemas.rollback, body);
  mod.guard.assertSafeTargetBranch(input.branchName);
  const octokit = await mod.auth.getInstallationOctokit(input.owner, input.repo);
  await mod.engine.rollbackBranch(octokit, input.owner, input.repo, input.branchName);
  await mod.audit.logRollback(input.owner, input.repo, input.branchName);
  return { success: true, branchName: input.branchName, status: 'rolled_back' };
});
