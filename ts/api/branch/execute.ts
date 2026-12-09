import { BranchModule } from '../../src/modules/branch/BranchModule.js';
import { BranchSafetyGuard } from '../../src/modules/branch/guards/BranchSafetyGuard.js';
import { postHandler } from '../../src/modules/branch/http.js';

export default postHandler(async (body) => {
  const mod = await BranchModule.create();
  const input = mod.guard.validate(BranchSafetyGuard.schemas.execute, body);
  const octokit = await mod.auth.getInstallationOctokit(input.owner, input.repo);

  // Always plan again: a plan sent by the browser is never trusted.
  const plan = await mod.plans.createPlan(octokit, {
    owner: input.owner,
    repo: input.repo,
    ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
    ...(input.exclude ? { exclude: input.exclude } : {}),
  });
  const { branchName, commitSha, prNumber, prUrl, audited } = await mod.workflow.execute(octokit, plan, input);
  return { branchName, commitSha, prNumber, prUrl, audited };
});
