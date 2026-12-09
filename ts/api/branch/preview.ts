import { BranchModule } from '../../src/modules/branch/BranchModule.js';
import { BranchSafetyGuard } from '../../src/modules/branch/guards/BranchSafetyGuard.js';
import { postHandler } from '../../src/modules/branch/http.js';

export default postHandler(async (body) => {
  const mod = await BranchModule.create();
  const input = mod.guard.validate(BranchSafetyGuard.schemas.repoRef, body);
  const octokit = await mod.auth.getInstallationOctokit(input.owner, input.repo);
  return mod.plans.createPlan(octokit, {
    owner: input.owner,
    repo: input.repo,
    ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
  });
});
